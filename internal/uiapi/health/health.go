// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package health tracks controller reachability, frame-rate history, power
// draw estimates, and strip conditions to build the UI API's health topic.
package health

import (
	"cmp"
	"fmt"
	"maps"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
	"github.com/jerejones/glowstack/internal/uiapi/power"
	"github.com/jerejones/glowstack/internal/uiapi/site"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

const (
	// HealthHour is how many whole minutes the frame-rate history window keeps.
	HealthHour = 60

	// DefaultLateNeed is the share of a controller's frames over the window
	// that, when slow sends, the Workshop says needs the owner (FX3a, WS2).
	DefaultLateNeed = 0.02

	// DefaultLateNeedMin is how many frames must have been sent in the window
	// before its share is judged: about ten seconds at 20 a second.
	DefaultLateNeedMin = 200

	// LitStale is how long the newest sample of what is sent may stay the
	// newest before Health says what is lit is not known.
	LitStale = 10 * power.RereadEvery
)

func windowStart(now time.Time) time.Time {
	return now.Truncate(time.Minute).Add(-HealthHour * time.Minute)
}

type minuteCount struct {
	at         time.Time
	late, sent uint64
}

type frameHour struct {
	done []minuteCount
	cur  minuteCount
}

func (f *frameHour) add(minute time.Time, late, sent uint64) {
	if !f.cur.at.Equal(minute) {
		if !f.cur.at.IsZero() && (f.cur.late > 0 || f.cur.sent > 0) {
			f.done = append(f.done, f.cur)
		}
		f.cur = minuteCount{at: minute}
	}
	f.cur.late += late
	f.cur.sent += sent
}

func (f *frameHour) prune(now time.Time) {
	start := windowStart(now)
	i := 0
	for i < len(f.done) && f.done[i].at.Before(start) {
		i++
	}
	if i > 0 {
		f.done = slices.Clone(f.done[i:])
	}
}

func (f *frameHour) total(now time.Time) (late, sent uint64) {
	if f == nil {
		return 0, 0
	}
	start := windowStart(now)
	in := func(c minuteCount) {
		if !c.at.IsZero() && !c.at.Before(start) {
			late += c.late
			sent += c.sent
		}
	}
	for _, c := range f.done {
		in(c)
	}
	in(f.cur)
	return late, sent
}

// Model keeps what Health needs between reads: each controller's last good
// figures and its state's start, the frames counted a second ago, and the
// last hour by the minute.
type Model struct {
	a   *app.App
	now func() time.Time

	mu          sync.Mutex
	at          time.Time
	sent        map[string]uint64
	fps         map[string]float64
	last        map[string]*wire.LastFigures
	seen        map[string]time.Time
	since       map[string]time.Time
	state       map[string]string
	late        uint64
	ctlLate     map[string]uint64
	ctlHour     map[string]*frameHour
	lateNeed    float64
	lateNeedMin uint64
	drawn       uint64
	newest      func() *claim.Snap
	litFrom     *claim.Snap
	litSeen     time.Time
	wasSampling bool
	minDrawn    uint64
	minutes     []wire.MinuteFrames
	minute      time.Time
	minLate     uint64
	minFPS      float64
	minCount    int
}

// NewModel creates a health Model for a.
func NewModel(a *app.App) *Model {
	return &Model{
		a:           a,
		now:         a.Clock.Now,
		sent:        map[string]uint64{},
		fps:         map[string]float64{},
		last:        map[string]*wire.LastFigures{},
		ctlLate:     map[string]uint64{},
		ctlHour:     map[string]*frameHour{},
		seen:        map[string]time.Time{},
		since:       map[string]time.Time{},
		state:       map[string]string{},
		lateNeed:    DefaultLateNeed,
		lateNeedMin: DefaultLateNeedMin,
	}
}

// SetNewest configures how the model reads the latest claim snapshot.
func (m *Model) SetNewest(fn func() *claim.Snap) {
	m.mu.Lock()
	m.newest = fn
	m.mu.Unlock()
}

// SetNow overrides the clock source used by the model (tests).
func (m *Model) SetNow(fn func() time.Time) {
	m.mu.Lock()
	m.now = fn
	m.mu.Unlock()
}

// SetControllerHour seeds a controller's current-minute late/sent counts (tests).
func (m *Model) SetControllerHour(id string, late, sent uint64) {
	m.mu.Lock()
	m.ctlHour[id] = &frameHour{cur: minuteCount{at: m.now().Truncate(time.Minute), late: late, sent: sent}}
	m.mu.Unlock()
}

// SetSent overrides the last observed sent frame counter for a controller (tests).
func (m *Model) SetSent(id string, sent uint64) {
	m.mu.Lock()
	m.sent[id] = sent
	m.mu.Unlock()
}

// HealthOf is the sink's or stage's controller health, if it has one.
func HealthOf(a *app.App) map[string]output.ControllerHealth {
	if h := a.HealthReporter(); h != nil {
		return h.Health()
	}
	return nil
}

// PowerOf is the stage's power estimates, by controller.
func PowerOf(a *app.App) map[string]*wire.ControllerDraw {
	pr, ok := a.Stage().(output.PowerReporter)
	if !ok {
		return nil
	}
	r := pr.Power()
	if sr, ok := a.Stage().(output.StripRequester); ok {
		sr.RequestStrips()
	}
	cfg := a.Current().Config
	out := map[string]*wire.ControllerDraw{}
	for _, c := range r.Controllers {
		out[c.Controller] = &wire.ControllerDraw{
			Known: c.Known, DrawnMA: roundMA(c.DrawnMA), MaxMA: c.MaxMA,
			Held: c.MaxMA > 0 && c.Need < power.AtLimit, Outputs: []wire.OutputDraw{}, Strips: []wire.StripDraw{},
		}
	}
	for _, o := range r.Outputs {
		if d := out[o.Controller]; d != nil {
			d.Outputs = append(d.Outputs, wire.OutputDraw{
				Output: o.Output, DrawnMA: roundMA(o.DrawnMA), MaxMA: o.MaxMA,
				Held: o.MaxMA > 0 && o.Need < power.AtLimit, FullMA: fullOn(cfg, o.Controller, o.Output),
			})
		}
	}
	for k, s := range r.Strips {
		if d := out[s.Controller]; d != nil {
			d.Strips = append(d.Strips, wire.StripDraw{Strip: k, DrawnMA: roundMA(s.DrawnMA)})
		}
	}
	return out
}

func fullOn(cfg *config.Config, id string, n int) float64 {
	c, ok := cfg.Controller(id)
	if !ok || !c.Power.KnowsCurrent() {
		return 0
	}
	ma := c.Power.LedMA
	light := ma.R + ma.G + ma.B
	if c.Channels == "rgbw" {
		light += ma.W
	}
	for _, o := range c.Outputs {
		if o.Number == n {
			return float64(o.Count) * (light + ma.Idle)
		}
	}
	return 0
}

func roundMA(ma float64) float64 { return math.Round(ma/10) * 10 }

// Sample takes the second's readings: frames sent to each controller
// since the last sample, each one's last good figures, and the minute's
// frames. The hub calls it once a second.
func (m *Model) Sample() {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	checks := HealthOf(m.a)
	pwr := PowerOf(m.a)
	stats := m.a.Stats()
	late := m.a.Ticker.Late()
	dt := now.Sub(m.at).Seconds()
	if m.minute.IsZero() {
		m.minute = now.Truncate(time.Minute)
	}
	for id, h := range checks {
		var sent, lateN uint64
		if prev, ok := m.sent[id]; ok && h.Frames >= prev {
			if dt > 0 {
				m.fps[id] = math.Round(float64(h.Frames-prev) / dt)
			}
			sent = h.Frames - prev
		}
		m.sent[id] = h.Frames
		if prev, ok := m.ctlLate[id]; ok && h.Late >= prev {
			lateN = h.Late - prev
		}
		m.ctlLate[id] = h.Late
		fh := m.ctlHour[id]
		if fh == nil {
			fh = &frameHour{}
			m.ctlHour[id] = fh
		}
		fh.add(m.minute, lateN, sent)
		m.keepLast(id, h, pwr[id])
	}
	if !m.at.IsZero() && late >= m.late {
		m.minLate += late - m.late
	}
	if !m.at.IsZero() && stats.Frames >= m.drawn {
		m.minDrawn += stats.Frames - m.drawn
	}
	m.drawn = stats.Frames
	m.minFPS += stats.FPS
	m.minCount++
	if now.Sub(m.minute) >= time.Minute {
		m.minutes = append(m.minutes, wire.MinuteFrames{At: m.minute, FPS: math.Round(m.minFPS / float64(m.minCount)), Late: m.minLate, Drawn: m.minDrawn})
		m.minDrawn = 0
		m.minute, m.minLate, m.minFPS, m.minCount = now.Truncate(time.Minute), 0, 0, 0
	}
	start := windowStart(now)
	m.minutes = slices.DeleteFunc(m.minutes, func(mf wire.MinuteFrames) bool { return mf.At.Before(start) })
	for _, fh := range m.ctlHour {
		fh.prune(now)
	}
	m.at, m.late = now, late
	m.sampling(now)
}

func (m *Model) sampling(now time.Time) bool {
	if m.newest == nil {
		return false
	}
	if n := m.newest(); n != m.litFrom {
		m.litFrom, m.litSeen = n, now
	}
	return m.litFrom != nil && now.Sub(m.litSeen) <= LitStale
}

// SamplingChanged reports whether sampling has stopped or started again
// since it was last asked.
func (m *Model) SamplingChanged() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sampling(m.now())
	changed := s != m.wasSampling
	m.wasSampling = s
	return changed
}

// Sampling reports whether frame samples are arriving regularly.
func (m *Model) Sampling() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sampling(m.now())
}

func (m *Model) keepLast(id string, h output.ControllerHealth, pwr *wire.ControllerDraw) {
	if h.Reachable != nil && *h.Reachable && h.LastSeen != nil && h.LastSeen.After(m.seen[id]) {
		m.seen[id] = *h.LastSeen
		m.last[id] = &wire.LastFigures{At: *h.LastSeen, Power: pwr, FPS: m.fps[id]}
	}
}

// RoundDone keeps each controller's last good figures at the end of a round of checks.
func (m *Model) RoundDone() {
	m.mu.Lock()
	defer m.mu.Unlock()
	checks := HealthOf(m.a)
	pwr := PowerOf(m.a)
	for id, h := range checks {
		m.keepLast(id, h, pwr[id])
	}
}

func (m *Model) lateMatters(f *wire.ControllerFrames) bool {
	return f != nil && f.SentHour >= m.lateNeedMin && float64(f.LateHour) > m.lateNeed*float64(f.SentHour)
}

func litStrips(st *wire.Site, strips []int, lit []bool) *int {
	if lit == nil {
		return nil
	}
	n := 0
	for _, k := range strips {
		s := st.Strips[k]
		if s.Condition != site.ConditionWorking || s.Unassigned {
			continue
		}
		for p := int(s.First); p <= int(s.Last) && p < len(lit); p++ {
			if p >= 0 && lit[p] {
				n++
				break
			}
		}
	}
	return &n
}

// Topic builds the health topic snapshot for view v and site st.
func (m *Model) Topic(v app.Snapshot, st *wire.Site, measured *claim.Store) wire.Health {
	cfg := v.Config
	checks := HealthOf(m.a)
	pwr := PowerOf(m.a)
	win := measured.Window(v.Gen)
	litNow := win.LitAt(m.a.HouseVersion())

	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	if !m.sampling(now) {
		litNow = nil
	}
	out := wire.Health{
		Needs:       []wire.Need{},
		Controllers: []wire.ControllerHealth{},
		Unassigned:  wire.StripGroup{Strips: []int{}},
		Strips:      []wire.ConditionStrips{},
	}
	for _, c := range st.Controllers {
		if c.Unassigned {
			out.Unassigned.Strips = append(out.Unassigned.Strips, c.Strips...)
			for _, k := range c.Strips {
				out.Unassigned.Lights += st.Strips[k].Lights
			}
			continue
		}
		ch := wire.ControllerHealth{ID: c.ID, Name: c.Name, Lights: c.Lights, Strips: slices.Clone(c.Strips), Notes: []string{}, Problems: []string{}}
		for _, k := range c.Strips {
			if st.Strips[k].Condition == site.ConditionWorking && !st.Strips[k].Unassigned {
				ch.Working++
			}
		}
		if cc, ok := cfg.Controller(c.ID); ok {
			ch.Host = cc.Host
		}
		ch.Lit = litStrips(st, c.Strips, litNow)
		h, checked := checks[c.ID]
		ch.Sending = checked && h.Sending
		if checked {
			ch.Answers = h.Reachable
			ch.LastAnswered = h.LastSeen
			ch.Reboots, ch.Board = h.Reboots, h.Version
			if len(h.Mismatches) > 0 {
				ch.Problems = slices.Clone(h.Mismatches)
			}
		}
		ch.Expected = slices.Contains(cfg.Places.ExpectedOff, c.ID)
		answers := ch.Answers == nil || *ch.Answers
		switch {
		case !answers && ch.Working == 0:
			ch.State, ch.Why = "powered_off", "no_working_strip"
		case !answers && ch.Expected:
			ch.State, ch.Why = "powered_off", "expected"
		case !answers:
			ch.State = "not_answering"
		case ch.Sending && ch.Lit != nil && *ch.Lit > 0:
			ch.State = "lighting"
		default:
			ch.State = "idle"
		}
		ch.LightUnknown = !answers
		ch.CanMark = ch.State == "not_answering" || ch.Expected
		if ch.Expected && answers {
			ch.Notes = append(ch.Notes, "expected_off")
		}
		if ch.Reboots > 0 {
			ch.Notes = append(ch.Notes, "rebooted")
		}
		if !ch.Sending {
			ch.Notes = append(ch.Notes, "not_sent")
		}
		if answers {
			ch.Power = pwr[c.ID]
			if ch.Sending {
				maxFPS := 0.0
				if cc, ok := cfg.Controller(c.ID); ok {
					maxFPS = cc.MaxFPS
				}
				ch.Frames = &wire.ControllerFrames{FPS: m.fps[c.ID], Max: maxFPS, Dropped: h.Coalesced, Late: h.Late}
				ch.Frames.LateHour, ch.Frames.SentHour = m.ctlHour[c.ID].total(now)
			}
		} else {
			ch.Last = m.last[c.ID]
		}
		if m.state[c.ID] != ch.State {
			m.state[c.ID], m.since[c.ID] = ch.State, now
		}
		if t, ok := m.since[c.ID]; ok {
			ch.Since = &t
		}
		if ch.State == "not_answering" && ch.LastAnswered != nil && ch.LastAnswered.Before(*ch.Since) {
			ch.Since = ch.LastAnswered
		}
		out.Controllers = append(out.Controllers, ch)
	}
	rank := map[string]int{"not_answering": 0, "lighting": 1, "idle": 2, "powered_off": 3}
	slices.SortStableFunc(out.Controllers, func(x, y wire.ControllerHealth) int { return cmp.Compare(rank[x.State], rank[y.State]) })

	for _, ch := range out.Controllers {
		if ch.State == "not_answering" {
			out.Needs = append(out.Needs, wire.Need{Kind: "not_answering", Tile: "controllers", Controller: ch.ID, Since: ch.Since,
				Text: ch.Name + " is not answering"})
		}
	}
	for _, ch := range out.Controllers {
		if ch.Power != nil && ch.Power.Known && ch.Power.Held {
			out.Needs = append(out.Needs, wire.Need{Kind: "at_limit", Tile: "power", Controller: ch.ID,
				Text: ch.Name + " is at its power limit"})
		}
	}
	out.Needs = append(out.Needs, lightsOutNeeds(v, st)...)
	for _, ch := range out.Controllers {
		if m.lateMatters(ch.Frames) {
			out.Needs = append(out.Needs, wire.Need{Kind: "late_frames", Tile: "frames", Controller: ch.ID,
				Text: ch.Name + "'s sends are slow"})
		}
	}
	for _, ch := range out.Controllers {
		if len(ch.Problems) > 0 && ch.Answers != nil && *ch.Answers {
			out.Needs = append(out.Needs, wire.Need{Kind: "settings", Tile: "controllers", Controller: ch.ID,
				Text: ch.Name + "'s settings need changing"})
		}
	}

	for _, cond := range []string{site.ConditionWorking, site.ConditionNotWired, site.ConditionRepair, site.ConditionReplace} {
		cs := wire.ConditionStrips{Condition: cond, StripGroup: wire.StripGroup{Strips: []int{}}}
		for k, s := range st.Strips {
			if s.Condition == cond {
				cs.Strips = append(cs.Strips, k)
				cs.Lights += s.Lights
			}
		}
		if len(cs.Strips) > 0 {
			out.Strips = append(out.Strips, cs)
		}
	}

	stats := m.a.Stats()
	start := windowStart(now)
	out.Frames = wire.HouseFrames{FPS: math.Round(stats.FPS), Target: m.a.Ticker.FPS(), Late: m.a.Ticker.Late(), Hour: []wire.MinuteFrames{}}
	for _, mf := range m.minutes {
		if !mf.At.Before(start) {
			out.Frames.Hour = append(out.Frames.Hour, mf)
			out.Frames.LateHour += mf.Late
			out.Frames.DrawnHour += mf.Drawn
		}
	}
	if !m.minute.IsZero() && !m.minute.Before(start) {
		out.Frames.LateHour += m.minLate
		out.Frames.DrawnHour += m.minDrawn
	}
	return out
}

func lightsOutNeeds(v app.Snapshot, st *wire.Site) []wire.Need {
	out := map[int]int{}
	for _, d := range v.Config.MeasuredDead {
		base, ok := v.Layout.PixelID(d.Controller, d.Indices[0])
		if !ok {
			continue
		}
		for k := 0; k <= d.Indices[1]-d.Indices[0]; k++ {
			if r := v.Layout.Pixels[base+int32(k)].Strip; r >= 0 {
				out[int(r)]++
			}
		}
	}
	var needs []wire.Need
	for _, k := range slices.Sorted(maps.Keys(out)) {
		kk := k
		needs = append(needs, wire.Need{Kind: "light_out", Tile: "strips", Strip: &kk, Text: lightsOut(out[k]) + " out on " + st.Strips[k].Name})
	}
	return needs
}

func lightsOut(n int) string {
	if n == 1 {
		return "A light is"
	}
	return fmt.Sprint(n) + " lights are"
}
