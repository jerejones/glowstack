// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package power samples frame-loop output and power-limit scales to compute
// delivered brightness figures and power-limit explanations for the UI API.
package power

import (
	"math"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
	"github.com/jerejones/glowstack/internal/uiapi/site"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

// RereadEvery is how often the hub reads again what changes with no
// event: a new sample of what the power limit lets through at each
// reread, and the strips and presence at every second one. A sample is
// the only thing that changes the delivered figures, so they are
// published at most twice a second, however fast the house changes
// (decision E3b.2).
const RereadEvery = 500 * time.Millisecond

// AtLimit is the need below which a limit counts as holding lights back:
// what would show as less than 100%.
const AtLimit = 0.995

// Sampler takes, when asked, one sample of a frame: which look alone
// set each light, the dimmers' gain on it, and the scale the power limit
// gave it. Everything the power topic says about delivered brightness is
// computed from the latest sample, and from nothing else.
//
// A sample takes two frames. The frame it is asked in is read from the
// compositor by an observer, which runs before the output stage; the
// stage's scales for that same frame are read at the next frame.
type Sampler struct {
	app      *app.App
	onSample func()
	// Measures, when set, keeps what each look did to each light, from
	// the same sample (claim's record).
	Measures *claim.Store
	// Paused, when set and true, stops Request (Options.NoSampling).
	Paused  *atomic.Bool
	pending *Sample // the frame loop's alone

	mu     sync.Mutex
	seq    uint64
	latest *Sample
	figs   *Figures // computed from latest when first asked for
}

// Sample is one frame, as the power figures need it.
type Sample struct {
	layout *layout.Layout
	// sole is, per light, the index into looks of the look that alone set
	// it (render.Compositor.Sole), or -1; gain is the dimmers' product on
	// it.
	sole  []int32
	gain  []float32
	looks []sampledLook
	// Scales are the stage's for the same frame; Known is false when the
	// stage does not say.
	Scales output.LightScales
	Known  bool
	// Drawn is what the compositor drew in the frame, and gen its
	// generation (claim/record.go).
	Drawn *claim.Snap
	Seq   uint64 // the frame's number
}

type sampledLook struct {
	id     string
	bright float64 // its brightness then
	lights int     // every light of its place
}

// NewSampler creates a Sampler attached to a's frame loop.
func NewSampler(a *app.App, onSample func()) *Sampler {
	s := &Sampler{app: a, onSample: onSample}
	a.OnFrame(s.onFrame)
	return s
}

// Request asks for a sample at the next frame. When it also measures what
// each look did (Measures), that frame draws covered lights too.
func (s *Sampler) Request() {
	if s.Paused != nil && s.Paused.Load() {
		return
	}
	s.app.RequestSample()
}

// Latest returns the most recently completed sample, if any.
func (s *Sampler) Latest() *Sample {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.latest
}

// onFrame runs on the frame loop. It copies a few slices, and only when a
// sample is being taken.
func (s *Sampler) onFrame(_ clock.Frame, _ *render.Buffer) {
	if p := s.pending; p != nil {
		// The stage has sent the frame captured last time.
		s.pending = nil
		if ls, ok := s.app.Stage().(output.LightScaler); ok {
			sc := ls.LightScales()
			if sc.Layout == p.layout && len(sc.Class) == len(p.sole) {
				p.Scales, p.Known = sc, true
			}
		}
		s.mu.Lock()
		s.seq++
		s.latest, s.figs = p, nil
		s.mu.Unlock()
		if s.Measures != nil && p.Drawn != nil {
			if c, ok := s.app.Stage().(output.Capturer); ok && p.Drawn.Attach(c.Captured()) {
				s.Measures.Add(p.Drawn)
			}
		}
		if s.onSample != nil {
			s.onSample()
		}
	}
	o := s.app.Observed()
	if !o.Sampled {
		return
	}
	n := len(o.Layout.Pixels)
	p := &Sample{layout: o.Layout, sole: make([]int32, n), gain: make([]float32, n), Seq: o.Seq}
	for _, L := range o.Compositor.Sole(p.sole) {
		lights := 0
		if g := L.Geometry; g != nil {
			lights = len(g.Pixels) + len(g.Dark)
		}
		p.looks = append(p.looks, sampledLook{id: L.ID, bright: float64(L.Common.Brightness), lights: lights})
	}
	o.Compositor.Gains(p.gain)
	if s.Measures != nil {
		p.Drawn = claim.NewSnap(s.app, o)
	}
	s.pending = p
}

// Figures is what the power topic carries from one sample.
type Figures struct {
	Looks       map[string]LookFigures
	Controllers []wire.ControllerPower
}

// LookFigures is one look's delivered brightness and power-limit explanation.
type LookFigures struct {
	Delivered float64
	Held      *wire.Held
}

// ComputeFigures computes look and controller power figures from this sample.
func (p *Sample) ComputeFigures(st *wire.Site) *Figures {
	return &Figures{Looks: lookPower(p, CannotLight(len(p.sole), st)), Controllers: controllerPower(p.Scales, st)}
}

// Figures returns the latest sample's figures for v, computed once per
// sample; nil when none are known (no sample yet, a stage that does not
// say, or a sample from before a reload).
func (s *Sampler) Figures(v app.Snapshot, st *wire.Site) *Figures {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.latest
	if p == nil || !p.Known || p.layout != v.Layout {
		return nil
	}
	if s.figs == nil {
		s.figs = p.ComputeFigures(st)
	}
	return s.figs
}

// Topic builds the power topic for the looks currently on the house.
func (s *Sampler) Topic(v app.Snapshot, st *wire.Site, measured *claim.Store, sampling bool) wire.Power {
	out := wire.Power{Looks: []wire.LookPower{}}
	win := measured.Window(v.Gen)
	if m := win.Newest(); m != nil {
		out.Measured = m.Version().String() + "/" + win.Evidence(m.Version())
		if !sampling {
			out.Measured += "/not-lately"
		}
	}
	figs := s.Figures(v, st)
	if figs == nil {
		return out
	}
	out.Controllers = figs.Controllers
	for _, l := range s.app.Stack.List() {
		if f, ok := figs.Looks[l.ID]; ok {
			out.Looks = append(out.Looks, wire.LookPower{ID: l.ID, Delivered: f.Delivered, Held: f.Held})
		}
	}
	return out
}

// WholePercent is x (0 to 1) in whole percent, the precision every brightness
// figure is published at.
func WholePercent(x float64) float64 { return math.Round(x * 100) }

func lookPower(p *Sample, cannot []bool) map[string]LookFigures {
	type acc struct {
		alone, held      int
		cannot           int
		low              float64
		heldLow, heldAsk float64
		heldSame         bool
		classes          []bool
		firstHeld        bool
	}
	accs := make([]acc, len(p.looks))
	for i := range accs {
		accs[i] = acc{low: 100, heldLow: 100, heldSame: true, firstHeld: true}
	}
	sc := p.Scales
	for px, i := range p.sole {
		if i < 0 {
			continue
		}
		if cannot != nil && cannot[px] {
			accs[i].cannot++
			continue
		}
		a, L := &accs[i], p.looks[i]
		cl := sc.Class[px]
		asked := WholePercent(L.bright * float64(p.gain[px]))
		shows := WholePercent(L.bright * float64(p.gain[px]) * float64(sc.Scale[cl]))
		a.alone++
		a.low = min(a.low, shows)
		if shows >= asked {
			continue
		}
		a.held++
		if a.classes == nil {
			a.classes = make([]bool, len(sc.Scale))
		}
		a.classes[cl] = true
		switch {
		case a.firstHeld:
			a.firstHeld, a.heldLow, a.heldAsk = false, shows, asked
		case shows != a.heldLow || asked != a.heldAsk:
			a.heldSame = false
			if shows < a.heldLow {
				a.heldLow, a.heldAsk = shows, asked
			}
		}
	}
	out := make(map[string]LookFigures, len(p.looks))
	for i, L := range p.looks {
		a := accs[i]
		if a.alone == 0 {
			continue
		}
		f := LookFigures{Delivered: a.low / 100}
		if a.held > 0 {
			f.Held = held(sc, a.classes, a.held, a.heldLow, a.heldAsk, WholePercent(L.bright),
				a.held < L.lights-a.cannot || !a.heldSame)
		}
		out[L.id] = f
	}
	return out
}

// CannotLight marks, of n lights, each on a strip the site records as not working.
func CannotLight(n int, st *wire.Site) []bool {
	out := make([]bool, n)
	if st == nil {
		return out
	}
	for _, s := range st.Strips {
		if s.Condition == "" || s.Condition == site.ConditionWorking {
			continue
		}
		for px := s.First; px <= s.Last && int(px) < n; px++ {
			if px >= 0 {
				out[px] = true
			}
		}
	}
	return out
}

func held(sc output.LightScales, classes []bool, lights int, shows, asked, bright float64, part bool) *wire.Held {
	var by []int32
	for c, in := range classes {
		if !in {
			continue
		}
		for _, mi := range sc.Limits[c] {
			if sc.Need[mi] == sc.Scale[c] && !slices.Contains(by, mi) {
				by = append(by, mi)
			}
		}
	}
	slices.Sort(by)
	h := &wire.Held{Lights: lights, Shows: shows / 100, By: make([]wire.PowerLimit, 0, len(by)), Reason: "output"}
	supplies := map[string]bool{}
	outputs := 0
	for _, mi := range by {
		m := sc.Meters[mi]
		h.By = append(h.By, wire.PowerLimit{Controller: m.Controller, Output: m.Output})
		if m.Output == 0 {
			supplies[m.Controller] = true
		} else {
			outputs++
		}
	}
	if len(supplies) > 0 {
		h.Reason = "supply"
	}
	dimmed := -1.0
	if asked != bright {
		dimmed = asked
	}
	h.Text = HeldText(bright, dimmed, shows, part, len(supplies), outputs)
	return h
}

// HeldText is the line under a look's brightness when the power limit holds it back.
func HeldText(asked, dimmed, shows float64, part bool, supplies, outputs int) string {
	pct := func(x float64) string { return strconv.Itoa(int(x)) + "%" }
	s := "You asked for " + pct(asked)
	if dimmed >= 0 {
		s += " and the dimmers leave " + pct(dimmed)
	}
	if part {
		s += ". Part of it shows " + pct(shows)
	} else {
		s += ". The house shows " + pct(shows)
	}
	switch {
	case supplies == 1:
		s += ": the power supply is at its limit."
	case supplies > 1:
		s += ": the power supplies are at their limit."
	case outputs == 1:
		s += ": a controller's output is at its limit."
	default:
		s += ": controllers' outputs are at their limit."
	}
	return s
}

func controllerPower(s output.LightScales, st *wire.Site) []wire.ControllerPower {
	low := make(map[string]float64, len(s.Layout.Controllers))
	for _, c := range s.Layout.Controllers {
		k := float32(1)
		for _, cl := range s.Class[c.Base : int(c.Base)+c.Pixels] {
			k = min(k, s.Scale[cl])
		}
		low[c.ID] = float64(k)
	}
	out := make([]wire.ControllerPower, 0, len(st.Controllers))
	for _, c := range st.Controllers {
		k, ok := low[c.ID]
		if c.Unassigned || !ok {
			continue
		}
		p := wire.ControllerPower{Controller: c.ID, Scale: WholePercent(k) / 100, AtLimit: []int{}}
		for mi, m := range s.Meters {
			if m.Controller == c.ID && m.MaxMA > 0 && float64(s.Need[mi]) < AtLimit {
				p.AtLimit = append(p.AtLimit, m.Output)
			}
		}
		slices.Sort(p.AtLimit)
		out = append(out, p)
	}
	return out
}
