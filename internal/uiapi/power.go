// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"github.com/jerejones/glowstack/internal/uiapi/claim"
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
)

// rereadEvery is how often the hub reads again what changes with no
// event: a new sample of what the power limit lets through at each
// reread, and the strips and presence at every second one. A sample is
// the only thing that changes the delivered figures, so they are
// published at most twice a second, however fast the house changes
// (decision E3b.2).
const rereadEvery = 500 * time.Millisecond

// powerSampler takes, when asked, one sample of a frame: which look alone
// set each light, the dimmers' gain on it, and the scale the power limit
// gave it. Everything the power topic says about delivered brightness is
// computed from the latest sample, and from nothing else.
//
// A sample takes two frames. The frame it is asked in is read from the
// compositor by an observer, which runs before the output stage; the
// stage's scales for that same frame are read at the next frame.
type powerSampler struct {
	app      *app.App
	onSample func()
	// measures, when set, keeps what each look did to each light, from
	// the same sample (claim's record).
	measures *claim.Store
	// paused, when set and true, stops request (Options.NoSampling).
	paused  *atomic.Bool
	pending *powerSample // the frame loop's alone

	mu     sync.Mutex
	seq    uint64
	latest *powerSample
	figs   *powerFigures // computed from latest when first asked for
}

// powerSample is one frame, as the power figures need it.
type powerSample struct {
	layout *layout.Layout
	// sole is, per light, the index into looks of the look that alone set
	// it (render.Compositor.Sole), or -1; gain is the dimmers' product on
	// it.
	sole  []int32
	gain  []float32
	looks []sampledLook
	// scales are the stage's for the same frame; known is false when the
	// stage does not say.
	scales output.LightScales
	known  bool
	// drawn is what the compositor drew in the frame, and gen its
	// generation (claim/record.go).
	drawn *claim.Snap
	seq   uint64 // the frame's number
}

// sampledLook is a look as it was drawn in the sampled frame.
type sampledLook struct {
	id     string
	bright float64 // its brightness then
	lights int     // every light of its place
}

func newPowerSampler(a *app.App, onSample func()) *powerSampler {
	s := &powerSampler{app: a, onSample: onSample}
	a.OnFrame(s.onFrame)
	return s
}

// request asks for a sample at the next frame. When it also measures what
// each look did (measures), that frame draws covered lights too.
//
// The request is the app's (App.RequestSample), consumed at the start of
// a frame, so the sample is taken whole from one frame: drawn with its
// covered lights, and kept by the stage (output.Capture) under the same
// frame number (review 3 of WP2, M2).
func (s *powerSampler) request() {
	if s.paused != nil && s.paused.Load() {
		return // a test server's seam (Options.NoSampling)
	}
	s.app.RequestSample()
}

// onFrame runs on the frame loop. It copies a few slices, and only when a
// sample is being taken.
func (s *powerSampler) onFrame(_ clock.Frame, _ *render.Buffer) {
	if p := s.pending; p != nil {
		// The stage has sent the frame captured last time.
		s.pending = nil
		if ls, ok := s.app.Stage().(output.LightScaler); ok {
			sc := ls.LightScales()
			if sc.Layout == p.layout && len(sc.Class) == len(p.sole) {
				p.scales, p.known = sc, true
			}
		}
		s.mu.Lock()
		s.seq++
		s.latest, s.figs = p, nil
		s.mu.Unlock()
		if s.measures != nil && p.drawn != nil {
			// What the stage did to that frame, by its number: what each
			// light was sent, and the conversion to work out what it would
			// have been sent otherwise.
			// Only with its frame's capture: a snapshot the stage did not
			// keep (no capturer, or a capture of another frame) is no
			// record, and the window keeps what it had.
			if c, ok := s.app.Stage().(output.Capturer); ok && p.drawn.Attach(c.Captured()) {
				s.measures.Add(p.drawn)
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
	p := &powerSample{layout: o.Layout, sole: make([]int32, n), gain: make([]float32, n), seq: o.Seq}
	for _, L := range o.Compositor.Sole(p.sole) {
		lights := 0
		if g := L.Geometry; g != nil {
			lights = len(g.Pixels) + len(g.Dark)
		}
		p.looks = append(p.looks, sampledLook{id: L.ID, bright: float64(L.Common.Brightness), lights: lights})
	}
	o.Compositor.Gains(p.gain)
	if s.measures != nil {
		p.drawn = claim.NewSnap(s.app, o)
	}
	s.pending = p
}

// powerFigures is what the power topic carries from one sample.
type powerFigures struct {
	looks       map[string]lookFigures
	controllers []ControllerPower
}

type lookFigures struct {
	delivered float64
	held      *Held
}

// figures returns the latest sample's figures for v, computed once per
// sample; nil when none are known (no sample yet, a stage that does not
// say, or a sample from before a reload).
func (s *powerSampler) figures(v app.View, site *Site) *powerFigures {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.latest
	if p == nil || !p.known || p.layout != v.Layout {
		return nil
	}
	if s.figs == nil {
		s.figs = &powerFigures{looks: lookPower(p, cannotLight(len(p.sole), site)), controllers: controllerPower(p.scales, site)}
	}
	return s.figs
}

// powerTopic is the power topic: the latest sample's figures for the
// looks on the house now, top first. Only a sample marks it.
func (u *ui) powerTopic() Power {
	v := u.app.Current()
	out := Power{Looks: []LookPower{}}
	// The measurement the claims about light rest on (decision 20): it
	// changes whenever a sample adds to what is known, and only then.
	win := u.measured.Window(v.Gen)
	if m := win.Newest(); m != nil {
		out.Measured = m.Version().String() + "/" + win.Evidence(m.Version())
		// Sampling stopped: what is measured is not taken as now, and a claim made from it is asked for again
		// (FX3a review 2, M4).
		if !u.health.Sampling() {
			out.Measured += "/not-lately"
		}
	}
	figs := u.power.figures(v, u.gens.get(u.app).site)
	if figs == nil {
		return out
	}
	out.Controllers = figs.controllers
	for _, l := range u.app.Stack.List() {
		if f, ok := figs.looks[l.ID]; ok {
			out.Looks = append(out.Looks, LookPower{ID: l.ID, Delivered: f.delivered, Held: f.held})
		}
	}
	return out
}

// wholePercent is x (0 to 1) in whole percent, the precision every brightness
// figure is published at.
func wholePercent(x float64) float64 { return math.Round(x * 100) }

// atLimit is the need below which a limit counts as holding lights back:
// what would show as less than 100%.
const atLimit = 0.995

// lookPower is, for each look in the sample, how bright the house shows
// it and what the power limit does to that (decision E3b.1). Only the
// lights a look alone set count: there the light is the look's color
// times its brightness, the dimmers' gain and the limit's scale, exactly.
// Where it is covered, mixes with another look, is fading or is at part
// opacity, nothing is claimed.
//
// A light on a strip the records say cannot light (not wired yet, needing
// repair, to be replaced: cannot) is not counted either: nothing there
// shows, so no figure is said of it (WP21: a look on strips not wired
// behind a held output was told "The house shows N%"). The limit itself
// still counts what such a strip would draw, the safe side for a supply.
func lookPower(p *powerSample, cannot []bool) map[string]lookFigures {
	type acc struct {
		alone, held      int
		cannot           int     // lights it alone set on strips that cannot light
		low              float64 // lowest figure on a light it alone set
		heldLow, heldAsk float64 // lowest figure held back, and what was asked there
		heldSame         bool    // every held light shows heldLow, asked heldAsk
		classes          []bool  // classes of its held lights
		firstHeld        bool
	}
	accs := make([]acc, len(p.looks))
	for i := range accs {
		accs[i] = acc{low: 100, heldLow: 100, heldSame: true, firstHeld: true}
	}
	sc := p.scales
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
		asked := wholePercent(L.bright * float64(p.gain[px])) // the look and the dimmers
		shows := wholePercent(L.bright * float64(p.gain[px]) * float64(sc.Scale[cl]))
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
	out := make(map[string]lookFigures, len(p.looks))
	for i, L := range p.looks {
		a := accs[i]
		if a.alone == 0 {
			continue
		}
		f := lookFigures{delivered: a.low / 100}
		if a.held > 0 {
			f.held = held(sc, a.classes, a.held, a.heldLow, a.heldAsk, wholePercent(L.bright),
				a.held < L.lights-a.cannot || !a.heldSame)
		}
		out[L.id] = f
	}
	return out
}

// cannotLight marks, of n lights, each on a strip the site records as not
// working (Strip.Condition): those show nothing whatever is sent.
func cannotLight(n int, site *Site) []bool {
	out := make([]bool, n)
	if site == nil {
		return out
	}
	for _, st := range site.Strips {
		if st.Condition == "" || st.Condition == ConditionWorking {
			continue
		}
		for px := st.First; px <= st.Last && int(px) < n; px++ {
			if px >= 0 {
				out[px] = true
			}
		}
	}
	return out
}

// held says what holds back a look's held lights: the limits at their
// limit that set those lights' scale, and the line.
func held(sc output.LightScales, classes []bool, lights int, shows, asked, bright float64, part bool) *Held {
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
	h := &Held{Lights: lights, Shows: shows / 100, By: make([]PowerLimit, 0, len(by)), Reason: "output"}
	supplies := map[string]bool{}
	outputs := 0
	for _, mi := range by {
		m := sc.Meters[mi]
		h.By = append(h.By, PowerLimit{Controller: m.Controller, Output: m.Output})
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
	h.Text = heldText(bright, dimmed, shows, part, len(supplies), outputs)
	return h
}

// heldText is the line under a look's brightness when the power limit
// holds it back, in the design's words: "You asked for 80%. The house
// shows 66%: the power supply is at its limit." Every figure in it is the
// light the house is sent. dimmed is what the dimmers leave of what was
// asked there, or -1 when they leave all of it. part is set when the
// figure is not every light's (some are not held back, are covered or mix
// with another look, or show a different figure).
func heldText(asked, dimmed, shows float64, part bool, supplies, outputs int) string {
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

// controllerPower is each controller's scale: the lowest the power limit
// gave any of its lights, and which of its own limits are at their limit.
// A controller can be held back by another's limit when the power group
// shares one scale (glowstack.yaml power.group); its own list is then
// empty. In the site document's controller order, without stand-ins.
func controllerPower(s output.LightScales, site *Site) []ControllerPower {
	low := make(map[string]float64, len(s.Layout.Controllers))
	for _, c := range s.Layout.Controllers {
		k := float32(1)
		for _, cl := range s.Class[c.Base : int(c.Base)+c.Pixels] {
			k = min(k, s.Scale[cl])
		}
		low[c.ID] = float64(k)
	}
	out := make([]ControllerPower, 0, len(site.Controllers))
	for _, c := range site.Controllers {
		k, ok := low[c.ID]
		if c.Unassigned || !ok {
			continue
		}
		p := ControllerPower{Controller: c.ID, Scale: wholePercent(k) / 100, AtLimit: []int{}}
		for mi, m := range s.Meters {
			if m.Controller == c.ID && m.MaxMA > 0 && float64(s.Need[mi]) < atLimit {
				p.AtLimit = append(p.AtLimit, m.Output)
			}
		}
		slices.Sort(p.AtLimit)
		out = append(out, p)
	}
	return out
}
