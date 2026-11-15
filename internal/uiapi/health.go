// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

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
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

// The health model (slice E5, decisions E5.1 to E5.6 in
// docs/architecture.md). It reads what the engine already knows: the
// controllers' read-only checks (output/health, through the sink), what
// is sent to each (DDP counters), the frame loop's timing and the power
// stage's estimates. It sends nothing to any controller and starts no
// check of its own, so it adds nothing to what reaches a controller.
//
// The rule (plan E5): a controller that does not answer is powered off
// when none of its strips is recorded as working, or when the owner marked
// it as expected to be off; otherwise it is not answering. Not answering
// never means dark: its lights' state is unknown, and its last figures
// are kept with their time.

// healthHour is how long the frame history is kept, a minute a point.
const healthHour = 60

// windowStart is the first minute of the window every hour's figure is
// counted over, at now: the last healthHour whole minutes, and the minute
// under way (FX3a review 1, M5). A minute is in the window by its start,
// however long ago the last sample was.
func windowStart(now time.Time) time.Time {
	return now.Truncate(time.Minute).Add(-healthHour * time.Minute)
}

// minuteCount is one controller's late and sent frames over the minute
// that starts at at.
type minuteCount struct {
	at         time.Time
	late, sent uint64
}

// frameHour is one controller's frames over the window, a minute a count
// (FX3a, WS2): the late share's part and its whole, aged together by each
// minute's start (review 1, M5).
type frameHour struct {
	done []minuteCount // finished minutes, oldest first
	cur  minuteCount   // the minute under way
}

// add counts frames into the minute that starts at minute; a new minute
// finishes the one under way.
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

// prune drops the minutes that started before the window at now.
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

// total is the late and sent frames of the minutes in the window at now.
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

// healthModel keeps what Health needs between reads: each
// controller's last good figures and its state's start, the frames
// counted a second ago, and the last hour by the minute.
type healthModel struct {
	a   *app.App
	now func() time.Time

	mu sync.Mutex
	// From the last sample.
	at    time.Time
	sent  map[string]uint64  // DDP frames sent, by controller
	fps   map[string]float64 // frames a second over the last sample
	last  map[string]*LastFigures
	seen  map[string]time.Time // the check the last figures were taken at
	since map[string]time.Time // when its state began
	state map[string]string
	late  uint64 // the ticker's count at the last sample
	// Late frames by controller (WP16): the sender's count at the last
	// sample. ctlHour is each controller's late and sent frames over the
	// window, by the minute, each minute with its start (FX3a, WS2; review
	// 1, M5).
	ctlLate map[string]uint64
	ctlHour map[string]*frameHour
	// lateNeed is the share of a controller's frames over the window
	// that, when late, makes a need (FX3a, WS2); lateNeedMin the frames
	// sent before a share is judged. Parameters, never on a screen.
	lateNeed    float64
	lateNeedMin uint64
	drawn       uint64 // the loop's frame count at the last sample
	// newest is the newest sample of what is sent (the claim store's);
	// litFrom is the one seen last, and litSeen when it was first seen,
	// by every sample and every read. A newest sample unchanged for longer
	// than litStale means sampling has stopped, and what is lit is not
	// known (FX3a review 1, M4).
	newest  func() *claim.Snap
	litFrom *claim.Snap
	litSeen time.Time
	// wasSampling is sampling as samplingChanged last read it.
	wasSampling bool
	minDrawn    uint64
	minutes     []MinuteFrames
	minute      time.Time // start of the minute being counted
	minLate     uint64
	minFPS      float64
	minCount    int
}

// DefaultLateNeed is the share of a controller's frames over the window
// that, when slow sends, the Workshop says needs the owner (FX3a, WS2): a
// fiftieth. On a healthy system the sender counts none (a send rarely
// outlasts a controller's frame period: measured on the fictional site at
// 30 and 40 a second, 1,200 to 4,680 lights, none in ten seconds of each),
// so a fiftieth is a controller persistently fed slower than its period.
// It is a provisional budget, not one measured against what a person
// sees, and a rule about the window's history, not a detector of stutter
// now: in a full window about 72 seconds of every send slow passes it,
// and a controller that has recovered keeps the need until the slow
// minutes leave the window (review 1, N1; docs/architecture.md, W5b.4).
const DefaultLateNeed = 0.02

// litStale is how long the newest sample of what is sent may stay the
// newest before Health says what is lit is not known: ten of the hub's
// asks for a sample (rereadEvery), so a frame loop that stopped, or a
// sampler that did, is not read as now (FX3a review 1, M4).
const litStale = 10 * rereadEvery

// DefaultLateNeedMin is how many frames must have been sent in the window
// before its share is judged: about ten seconds at 20 a second.
const DefaultLateNeedMin = 200

func newHealthModel(a *app.App) *healthModel {
	m := &healthModel{a: a, now: a.Clock.Now, sent: map[string]uint64{},
		fps: map[string]float64{}, last: map[string]*LastFigures{}, ctlLate: map[string]uint64{}, ctlHour: map[string]*frameHour{}, seen: map[string]time.Time{}, since: map[string]time.Time{}, state: map[string]string{},
		lateNeed: DefaultLateNeed, lateNeedMin: DefaultLateNeedMin}
	return m
}

// healthOf is the sink's or stage's controller health, if it has one.
func healthOf(a *app.App) map[string]output.ControllerHealth {
	for _, x := range []any{a.Sink(), a.Stage()} {
		if h, ok := x.(output.HealthReporter); ok {
			return h.Health()
		}
	}
	return nil
}

// powerOf is the stage's power estimates, by controller.
func powerOf(a *app.App) map[string]*ControllerDraw {
	pr, ok := a.Stage().(output.PowerReporter)
	if !ok {
		return nil
	}
	r := pr.Power()
	// Each strip's estimate is made on a frame asked for it (WP16): ask for the next, read when health is read again.
	if sr, ok := a.Stage().(output.StripRequester); ok {
		sr.RequestStrips()
	}
	cfg := a.Current().Config
	out := map[string]*ControllerDraw{}
	for _, c := range r.Controllers {
		out[c.Controller] = &ControllerDraw{Known: c.Known, DrawnMA: roundMA(c.DrawnMA), MaxMA: c.MaxMA,
			Held: c.MaxMA > 0 && c.Need < atLimit, Outputs: []OutputDraw{}, Strips: []StripDraw{}}
	}
	for _, o := range r.Outputs {
		if d := out[o.Controller]; d != nil {
			d.Outputs = append(d.Outputs, OutputDraw{Output: o.Output, DrawnMA: roundMA(o.DrawnMA), MaxMA: o.MaxMA,
				Held: o.MaxMA > 0 && o.Need < atLimit, FullMA: fullOn(cfg, o.Controller, o.Output)})
		}
	}
	// Each strip's share, by the same estimate (WP16), in the site's order of strips (the layout's runs).
	for k, s := range r.Strips {
		if d := out[s.Controller]; d != nil {
			d.Strips = append(d.Strips, StripDraw{Strip: k, DrawnMA: roundMA(s.DrawnMA)})
		}
	}
	return out
}

// fullOn is what output n of controller id draws with every light fully
// on, by the config's figures for a light (each channel at full, white
// only on a light that has it), with its idle current: one of the three
// figures the Power view's scale takes its top from (W5b, S7). 0 when the
// config does not say what a light draws.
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

// roundMA is a current to the 10 mA, the precision figures are read at,
// so a figure that wavers by a little is not a new topic every second.
func roundMA(ma float64) float64 { return math.Round(ma/10) * 10 }

// sample takes the second's readings: frames sent to each controller
// since the last sample, each one's last good figures, and the minute's
// frames. The hub calls it once a second.
func (m *healthModel) sample() {
	// Read under the model's lock, as roundDone reads (T-power review 1, M1): a sample's reading of the checks is
	// kept, or not, before a round can keep a newer one. Nothing these reads take ever waits for m.mu.
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	checks := healthOf(m.a)
	power := powerOf(m.a)
	stats := m.a.Stats()
	late := m.a.Ticker.Late()
	dt := now.Sub(m.at).Seconds()
	if m.minute.IsZero() {
		m.minute = now.Truncate(time.Minute)
	}
	// What was counted since the last sample goes into that sample's minute, the minute under way until it closes below:
	// counts across a gap (a process suspended, a hub stopped) age with the minute before the gap, so after more than
	// an hour they are no part of the window (FX3a review 1, M5).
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
		m.keepLast(id, h, power[id])
	}
	// The minute's frames: late frames counted, the rate averaged.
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
		m.minutes = append(m.minutes, MinuteFrames{At: m.minute, FPS: math.Round(m.minFPS / float64(m.minCount)), Late: m.minLate, Drawn: m.minDrawn})
		m.minDrawn = 0
		m.minute, m.minLate, m.minFPS, m.minCount = now.Truncate(time.Minute), 0, 0, 0
	}
	// Every figure of the hour is aged by its minute's start, together (M5).
	start := windowStart(now)
	m.minutes = slices.DeleteFunc(m.minutes, func(mf MinuteFrames) bool { return mf.At.Before(start) })
	for _, fh := range m.ctlHour {
		fh.prune(now)
	}
	m.at, m.late = now, late
	m.sampling(now)
}

// sampling reports whether what is sent is being sampled: the newest
// sample changed within litStale of now (M4). Under m.mu.
func (m *healthModel) sampling(now time.Time) bool {
	if m.newest == nil {
		return false
	}
	if n := m.newest(); n != m.litFrom {
		m.litFrom, m.litSeen = n, now
	}
	return m.litFrom != nil && now.Sub(m.litSeen) <= litStale
}

// samplingChanged reports whether sampling has stopped or started again
// since it was last asked: the hub then marks the power topic, whose
// measured says it, so a screen with a claim open asks for it again
// (FX3a review 2, M4).
func (m *healthModel) samplingChanged() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sampling(m.now())
	changed := s != m.wasSampling
	m.wasSampling = s
	return changed
}

// Sampling is sampling, for a reading outside the model (a strip's claim).
func (m *healthModel) Sampling() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sampling(m.now())
}

// keepLast takes a controller's last good figures when a check has just
// answered, carrying that check's time: between checks Glowstack does not
// know that it still answers (S1). The once-a-second sample takes them, and
// so does the end of every round of checks (roundDone, T-power): a check
// that answered has its figures kept, so when the next check finds the
// controller down they are said as then, whether or not a sample fell
// between the two checks. Only a newer answered check replaces what is
// kept: a reading of an older one, however late it arrives, never does
// (T-power review 1, M1). Under m.mu.
func (m *healthModel) keepLast(id string, h output.ControllerHealth, power *ControllerDraw) {
	if h.Reachable != nil && *h.Reachable && h.LastSeen != nil && h.LastSeen.After(m.seen[id]) {
		m.seen[id] = *h.LastSeen
		m.last[id] = &LastFigures{At: *h.LastSeen, Power: power, FPS: m.fps[id]}
	}
}

// roundDone keeps each controller's last good figures at the end of a
// round of checks (output.RoundWatcher; T-power).
func (m *healthModel) roundDone() {
	m.mu.Lock()
	defer m.mu.Unlock()
	checks := healthOf(m.a)
	power := powerOf(m.a)
	for id, h := range checks {
		m.keepLast(id, h, power[id])
	}
}

// lateMatters reports whether a controller's late frames over the window
// are a need: enough sent to judge, and a larger share late than lateNeed
// (FX3a, WS2). Under m.mu.
func (m *healthModel) lateMatters(f *ControllerFrames) bool {
	return f != nil && f.SentHour >= m.lateNeedMin && float64(f.LateHour) > m.lateNeed*float64(f.SentHour)
}

// litStrips is how many of strips (indexes in the site document) have a
// light sent lit in lit (Window.LitAt); nil when lit is (not known). A strip not wired yet has no light of its own
// that can be lit and is not counted (FX3a, WS1).
func litStrips(site *Site, strips []int, lit []bool) *int {
	if lit == nil {
		return nil
	}
	n := 0
	for _, k := range strips {
		s := site.Strips[k]
		if s.Condition != ConditionWorking || s.Unassigned {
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

// healthTopic is the health topic now.
func (u *ui) healthTopic() Health {
	m := u.health
	g := u.gens.get(u.app)
	site, cfg := g.site, g.view.Config
	checks := healthOf(u.app)
	power := powerOf(u.app)
	now := m.now()
	// What Glowstack sends lit now, light by light (FX3a, WS1): the samples of the house at its version now, over the
	// window a strip's card reads (review 1, M4). Not known (nil) with no sample at this version, or with sampling stopped.
	win := u.measured.Window(g.view.Gen)
	litNow := win.LitAt(u.app.HouseVersion())

	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.sampling(now) {
		litNow = nil
	}
	out := Health{Needs: []Need{}, Controllers: []ControllerHealth{}, Unassigned: StripGroup{Strips: []int{}}, Strips: []ConditionStrips{}}
	for _, c := range site.Controllers {
		if c.Unassigned {
			out.Unassigned.Strips = append(out.Unassigned.Strips, c.Strips...)
			for _, k := range c.Strips {
				out.Unassigned.Lights += site.Strips[k].Lights
			}
			continue
		}
		ch := ControllerHealth{ID: c.ID, Name: c.Name, Lights: c.Lights, Strips: slices.Clone(c.Strips), Notes: []string{}, Problems: []string{}}
		for _, k := range c.Strips {
			if site.Strips[k].Condition == ConditionWorking && !site.Strips[k].Unassigned {
				ch.Working++
			}
		}
		if cc, ok := cfg.Controller(c.ID); ok {
			ch.Host = cc.Host
		}
		ch.Lit = litStrips(site, c.Strips, litNow)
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
			ch.Power = power[c.ID]
			if ch.Sending {
				max := 0.0
				if cc, ok := cfg.Controller(c.ID); ok {
					max = cc.MaxFPS
				}
				ch.Frames = &ControllerFrames{FPS: m.fps[c.ID], Max: max, Dropped: h.Coalesced, Late: h.Late}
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
			ch.Since = ch.LastAnswered // not answering since it last did
		}
		out.Controllers = append(out.Controllers, ch)
	}
	rank := map[string]int{"not_answering": 0, "lighting": 1, "idle": 2, "powered_off": 3}
	slices.SortStableFunc(out.Controllers, func(x, y ControllerHealth) int { return cmp.Compare(rank[x.State], rank[y.State]) })

	// Needs, most urgent first.
	for _, ch := range out.Controllers {
		if ch.State == "not_answering" {
			out.Needs = append(out.Needs, Need{Kind: "not_answering", Tile: "controllers", Controller: ch.ID, Since: ch.Since,
				Text: ch.Name + " is not answering"})
		}
	}
	for _, ch := range out.Controllers {
		if ch.Power != nil && ch.Power.Known && ch.Power.Held {
			out.Needs = append(out.Needs, Need{Kind: "at_limit", Tile: "power", Controller: ch.ID,
				Text: ch.Name + " is at its power limit"})
		}
	}
	out.Needs = append(out.Needs, lightsOutNeeds(g.view, site)...)
	for _, ch := range out.Controllers {
		if m.lateMatters(ch.Frames) {
			out.Needs = append(out.Needs, Need{Kind: "late_frames", Tile: "frames", Controller: ch.ID,
				Text: ch.Name + "'s sends are slow"})
		}
	}
	for _, ch := range out.Controllers {
		if len(ch.Problems) > 0 && ch.Answers != nil && *ch.Answers {
			out.Needs = append(out.Needs, Need{Kind: "settings", Tile: "controllers", Controller: ch.ID,
				Text: ch.Name + "'s settings need changing"})
		}
	}

	// Strips by condition.
	for _, cond := range []string{ConditionWorking, ConditionNotWired, ConditionRepair, ConditionReplace} {
		cs := ConditionStrips{Condition: cond, StripGroup: StripGroup{Strips: []int{}}}
		for k, st := range site.Strips {
			if st.Condition == cond {
				cs.Strips = append(cs.Strips, k)
				cs.Lights += st.Lights
			}
		}
		if len(cs.Strips) > 0 {
			out.Strips = append(out.Strips, cs)
		}
	}

	// Frames.
	stats := u.app.Stats()
	// The house's hour, over the same window as the controllers' (M5).
	start := windowStart(now)
	out.Frames = HouseFrames{FPS: math.Round(stats.FPS), Target: u.app.Ticker.FPS(), Late: u.app.Ticker.Late(), Hour: []MinuteFrames{}}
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

// lightsOutNeeds are a card per strip with lights calibration recorded as
// out (anchors.yaml). Lights the config files list as dead are known and
// expected, so they are not cards.
func lightsOutNeeds(v app.View, site *Site) []Need {
	out := map[int]int{}
	for _, d := range v.Config.MeasuredDead {
		base, ok := v.Layout.PixelID(d.Controller, d.Indices[0])
		if !ok {
			continue
		}
		for k := 0; k <= d.Indices[1]-d.Indices[0]; k++ {
			if r := v.Layout.Pixels[base+int32(k)].Run; r >= 0 {
				out[int(r)]++
			}
		}
	}
	var needs []Need
	for _, k := range slices.Sorted(maps.Keys(out)) {
		kk := k
		needs = append(needs, Need{Kind: "light_out", Tile: "strips", Strip: &kk, Text: lightsOut(out[k]) + " out on " + site.Strips[k].Name})
	}
	return needs
}

func lightsOut(n int) string {
	if n == 1 {
		return "A light is"
	}
	return fmt.Sprint(n) + " lights are"
}

// controllerName is a controller as a person reads it.
func (u *ui) controllerName(id string) string { return names.Run(id) }

// controllerMarkOff is controller.mark_off. It is a note for Glowstack,
// never a power command: it switches nothing and sends nothing.
func controllerMarkOff(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ControllerMarkOff)
	var ch *ControllerHealth
	h := x.u.healthTopic()
	for i := range h.Controllers {
		if h.Controllers[i].ID == c.Controller {
			ch = &h.Controllers[i]
		}
	}
	if ch == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no controller " + c.Controller + "."}
	}
	ids := []string{c.Controller}
	if ch.Expected == c.Off {
		return CommandReply{IDs: ids, Text: "That is already noted."}, nil
	}
	if c.Off && !ch.CanMark {
		why := "it answers"
		if ch.Working == 0 {
			why = "none of its strips works, so it reads as powered off already"
		}
		return CommandReply{}, &ErrorDetail{Code: "not_offered", Text: "The mark changes nothing for " + ch.Name + ": " + why + "."}
	}
	undo := "Take the mark off " + ch.Name
	if c.Off {
		x.placesText = fmt.Sprintf("%s noted that %s is expected to be off", x.by.Name(), ch.Name)
	} else {
		x.placesText = fmt.Sprintf("%s took the expected-to-be-off note off %s", x.by.Name(), ch.Name)
		undo = "Mark " + ch.Name + " as expected to be off again"
	}
	x.change("mark/"+c.Controller, c.Off, undo)
	return CommandReply{IDs: ids, Text: x.placesText}, nil
}
