// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/output"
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

// MarksFile holds the "expected to be off" marks, in the data folder.
const MarksFile = "expected-off.json"

// healthHour is how long the frame history is kept, a minute a point.
const healthHour = 60

// healthModel keeps what Health needs between reads: the marks, each
// controller's last good figures and its state's start, the frames
// counted a second ago, and the last hour by the minute.
type healthModel struct {
	a   *app.App
	now func() time.Time

	mu    sync.Mutex
	marks map[string]bool
	// From the last sample.
	at       time.Time
	sent     map[string]uint64  // DDP frames sent, by controller
	fps      map[string]float64 // frames a second over the last sample
	last     map[string]*LastFigures
	seen     map[string]time.Time // the check the last figures were taken at
	since    map[string]time.Time // when its state began
	state    map[string]string
	late     uint64 // the ticker's count at the last sample
	minutes  []MinuteFrames
	minute   time.Time // start of the minute being counted
	minLate  uint64
	minFPS   float64
	minCount int
}

func newHealthModel(a *app.App) *healthModel {
	m := &healthModel{a: a, now: a.Clock.Now, marks: map[string]bool{}, sent: map[string]uint64{},
		fps: map[string]float64{}, last: map[string]*LastFigures{}, seen: map[string]time.Time{}, since: map[string]time.Time{}, state: map[string]string{}}
	m.loadMarks()
	return m
}

// marksFile is expected-off.json.
type marksFile struct {
	Schema      int      `json:"schema"`
	Controllers []string `json:"controllers"`
}

// loadMarks reads the marks. A file that does not read is a warning: the
// marks are notes, and must never stop the lights.
func (m *healthModel) loadMarks() {
	data, err := m.a.Store.Read(MarksFile)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	var f marksFile
	if err == nil {
		err = json.Unmarshal(data, &f)
	}
	if err != nil {
		m.a.Log.Warn("reading the expected-to-be-off marks; starting with none", "file", MarksFile, "err", err)
		return
	}
	for _, id := range f.Controllers {
		m.marks[id] = true
	}
}

// marked reports whether controller id carries the mark.
func (m *healthModel) marked(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.marks[id]
}

// writeMarks sets the marks in set and writes the file, inside a
// command's transaction. undo puts the file and the marks back; tell
// records the change once the command is committed. Nothing is sent to
// any controller.
func (m *healthModel) writeMarks(set map[string]bool) (undo func(), tell func(by journal.By, text string), err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	old := m.marks
	next := maps.Clone(old)
	var ids []string
	for id, on := range set {
		if on {
			next[id] = true
		} else {
			delete(next, id)
		}
		ids = append(ids, id)
	}
	slices.Sort(ids)
	oldData, readErr := m.a.Store.Read(MarksFile)
	if err := m.a.Store.Write(MarksFile, encodeMarks(next)); err != nil {
		return nil, nil, err
	}
	m.marks = next
	undo = func() {
		var err error
		if readErr == nil {
			err = m.a.Store.Write(MarksFile, oldData)
		} else {
			err = m.a.Store.Write(MarksFile, encodeMarks(old))
		}
		if err != nil {
			m.a.Log.Warn("putting the marks back", "file", MarksFile, "err", err)
		}
		m.mu.Lock()
		m.marks = old
		m.mu.Unlock()
	}
	tell = func(by journal.By, text string) {
		m.a.Journal.Record(journal.Entry{By: by, What: journal.MarkOff, IDs: ids, Text: text})
	}
	return undo, tell, nil
}

// encodeMarks is expected-off.json for marks.
func encodeMarks(marks map[string]bool) []byte {
	f := marksFile{Schema: 1, Controllers: slices.Sorted(maps.Keys(marks))}
	if f.Controllers == nil {
		f.Controllers = []string{}
	}
	data, _ := json.MarshalIndent(f, "", "  ")
	return append(data, '\n')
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
	out := map[string]*ControllerDraw{}
	for _, c := range r.Controllers {
		out[c.Controller] = &ControllerDraw{Known: c.Known, DrawnMA: roundMA(c.DrawnMA), MaxMA: c.MaxMA,
			Held: c.MaxMA > 0 && c.Need < atLimit, Outputs: []OutputDraw{}}
	}
	for _, o := range r.Outputs {
		if d := out[o.Controller]; d != nil {
			d.Outputs = append(d.Outputs, OutputDraw{Output: o.Output, DrawnMA: roundMA(o.DrawnMA), MaxMA: o.MaxMA,
				Held: o.MaxMA > 0 && o.Need < atLimit})
		}
	}
	return out
}

// roundMA is a current to the 10 mA, the precision figures are read at,
// so a figure that wavers by a little is not a new topic every second.
func roundMA(ma float64) float64 { return math.Round(ma/10) * 10 }

// sample takes the second's readings: frames sent to each controller
// since the last sample, each one's last good figures, and the minute's
// frames. The hub calls it once a second.
func (m *healthModel) sample() {
	now := m.now()
	checks := healthOf(m.a)
	power := powerOf(m.a)
	stats := m.a.Stats()
	late := m.a.Ticker.Late()
	m.mu.Lock()
	defer m.mu.Unlock()
	dt := now.Sub(m.at).Seconds()
	for id, h := range checks {
		if prev, ok := m.sent[id]; ok && dt > 0 && h.Frames >= prev {
			m.fps[id] = math.Round(float64(h.Frames-prev) / dt)
		}
		m.sent[id] = h.Frames
		// The last good figures are taken when a check has just answered,
		// and carry that check's time: between checks Glowstack does not
		// know that it still answers (S1).
		if h.Reachable != nil && *h.Reachable && h.LastSeen != nil && !h.LastSeen.Equal(m.seen[id]) {
			m.seen[id] = *h.LastSeen
			m.last[id] = &LastFigures{At: *h.LastSeen, Power: power[id], FPS: m.fps[id]}
		}
	}
	// The minute's frames: late frames counted, the rate averaged.
	if !m.at.IsZero() && late >= m.late {
		m.minLate += late - m.late
	}
	m.minFPS += stats.FPS
	m.minCount++
	if m.minute.IsZero() {
		m.minute = now.Truncate(time.Minute)
	}
	if now.Sub(m.minute) >= time.Minute {
		m.minutes = append(m.minutes, MinuteFrames{At: m.minute, FPS: math.Round(m.minFPS / float64(m.minCount)), Late: m.minLate})
		if len(m.minutes) > healthHour {
			m.minutes = slices.Clone(m.minutes[len(m.minutes)-healthHour:])
		}
		m.minute, m.minLate, m.minFPS, m.minCount = now.Truncate(time.Minute), 0, 0, 0
	}
	m.at, m.late = now, late
}

// healthTopic is the health topic now.
func (u *ui) healthTopic() Health {
	m := u.health
	g := u.gens.get(u.app)
	site, cfg := g.site, g.view.Config
	checks := healthOf(u.app)
	power := powerOf(u.app)
	now := m.now()

	m.mu.Lock()
	defer m.mu.Unlock()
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
		ch.Expected = m.marks[c.ID]
		answers := ch.Answers == nil || *ch.Answers
		switch {
		case !answers && ch.Working == 0:
			ch.State, ch.Why = "powered_off", "no_working_strip"
		case !answers && ch.Expected:
			ch.State, ch.Why = "powered_off", "expected"
		case !answers:
			ch.State = "not_answering"
		case ch.Sending && ch.Working > 0:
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
				ch.Frames = &ControllerFrames{FPS: m.fps[c.ID], Max: max, Dropped: h.Coalesced}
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
	out.Frames = HouseFrames{FPS: math.Round(stats.FPS), Target: u.app.Ticker.FPS(), Late: u.app.Ticker.Late(),
		Hour: slices.Clone(m.minutes)}
	if out.Frames.Hour == nil {
		out.Frames.Hour = []MinuteFrames{}
	}
	for _, mf := range m.minutes {
		if now.Sub(mf.At) <= time.Hour {
			out.Frames.LateHour += mf.Late
		}
	}
	out.Frames.LateHour += m.minLate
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
		x.marksText = fmt.Sprintf("%s noted that %s is expected to be off", x.by.Name(), ch.Name)
	} else {
		x.marksText = fmt.Sprintf("%s took the expected-to-be-off note off %s", x.by.Name(), ch.Name)
		undo = "Mark " + ch.Name + " as expected to be off again"
	}
	x.change("mark/"+c.Controller, nil, c.Off, undo)
	return CommandReply{IDs: ids, Text: x.marksText}, nil
}
