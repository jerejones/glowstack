// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"cmp"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
)

// The session's steps (decision E6.6). Every confirm, answer and skip is
// one step of the session, shared by every screen: Undo takes back the
// session's last step, whoever made it. A step that saved something keeps
// the measurements it changed, as they were before and as it left them,
// and Undo writes back the before (checked like any write); every step
// keeps where the session was (its target, the walk's skips, a pass), and
// Undo goes back there. Saved steps are recorded in the history.

// maxSteps is how far back the session's Undo goes.
const maxSteps = 20

// step is one step of the session.
type step struct {
	id       uint64 // the session's count of steps when it was made (Expect.Step)
	by       journal.By
	text     string // what was done, "Corner 2 measured at light 570"
	undoText string // what Undo does, "Put corner 2 back to light 566"
	// before and after are the measurements the step changed, by key (see
	// flat); a key missing from one is a measurement that was not there.
	before, after map[string]any
	keys          []string
	// held are the measurements the step holds as it left them: those it
	// changed, or, for a save that changed nothing (a corner, a gap or a
	// pass confirmed as it was), its point's as they were. What a stop says
	// was kept counts them (FX5b review 1, M1).
	held  []string
	saved bool
	lit   uint64 // the lighting its call was accepted in (litSteps.id; 0 none)
	// Where the session was before the step.
	target *Target
	origin string
	back   *Target
	walk   walkState
	pass   *pass
}

// flat lists measurements by key: one per anchor, run end, gap, and per
// controller its dead ranges. Positions in the file are left out.
func flat(ms *measurements) map[string]any {
	out := map[string]any{}
	for _, a := range ms.Anchors {
		// Pixels (the run's count when measured) is bookkeeping, left out:
		// a value written back is recorded at the count of the day.
		out["anchor\x00"+a.Run+"\x00"+a.Node] = config.AnchorOverride{Run: a.Run, Node: a.Node, Index: a.Index, Source: cmpOr(a.Source, config.SourceMeasured)}
	}
	for _, e := range ms.Ends {
		out["end\x00"+e.Run] = config.EndOverride{Run: e.Run, FirstIndex: cloneInt(e.FirstIndex), LastIndex: cloneInt(e.LastIndex)}
	}
	for _, g := range ms.Gaps {
		a, b := min(g.From, g.To), max(g.From, g.To)
		out["gap\x00"+a+"\x00"+b] = config.GapOverride{From: g.From, To: g.To, Length: g.Length}
	}
	dead := map[string][]config.Dead{}
	for _, d := range ms.Dead {
		dead[d.Controller] = append(dead[d.Controller], config.Dead{Controller: d.Controller, Indices: d.Indices})
	}
	for c, ds := range dead {
		slices.SortFunc(ds, func(a, b config.Dead) int { return cmp.Compare(a.Indices[0], b.Indices[0]) })
		out["dead\x00"+c] = ds
	}
	return out
}

// unflat is the measurements flat lists.
func unflat(f map[string]any) *measurements {
	ms := &measurements{}
	keys := slices.Sorted(func(yield func(string) bool) {
		for k := range f {
			if !yield(k) {
				return
			}
		}
	})
	for _, k := range keys {
		switch v := f[k].(type) {
		case config.AnchorOverride:
			ms.Anchors = append(ms.Anchors, v)
		case config.EndOverride:
			v.FirstIndex, v.LastIndex = cloneInt(v.FirstIndex), cloneInt(v.LastIndex)
			ms.Ends = append(ms.Ends, v)
		case config.GapOverride:
			ms.Gaps = append(ms.Gaps, v)
		case []config.Dead:
			ms.Dead = append(ms.Dead, v...)
		}
	}
	return ms
}

// changedKeys lists the keys whose values differ between a and b.
func changedKeys(a, b map[string]any) []string {
	var out []string
	for k, v := range a {
		if w, ok := b[k]; !ok || !reflect.DeepEqual(v, w) {
			out = append(out, k)
		}
	}
	for k := range b {
		if _, ok := a[k]; !ok {
			out = append(out, k)
		}
	}
	slices.Sort(out)
	return out
}

// mark notes where the session is, for the step about to be taken.
func (m *Manager) mark(o Op, text, undoText string) *step {
	s := &step{by: o.c.By, text: text, undoText: undoText, origin: m.origin, walk: m.walk.clone()}
	if m.target != nil {
		t := *m.target
		s.target = &t
	}
	if m.back != nil {
		b := *m.back
		s.back = &b
	}
	if m.pass != nil {
		s.pass = m.pass.clone()
	}
	return s
}

// push adds a step to the session's Undo, and says what was done.
func (m *Manager) push(o Op, s *step) {
	m.stepN++
	s.id = m.stepN
	s.lit = m.callLit
	m.steps = append(m.steps, s)
	if len(m.steps) > maxSteps {
		for _, d := range m.steps[:len(m.steps)-maxSteps] {
			// Off the end of Undo: what this lighting saved there is held for good (FX5b, WR5).
			if d.saved && m.lit.of(d) {
				if m.lit.dropped == nil {
					m.lit.dropped = map[string]bool{}
				}
				for _, k := range d.held {
					m.lit.dropped[k] = true
				}
			}
		}
		m.steps = slices.Delete(m.steps, 0, len(m.steps)-maxSteps)
	}
	if s.saved && m.lit.of(s) {
		m.lit.made++ // what the idle screen says was made (State.Stopped)
	}
	m.setDone(o, s.text, s.saved)
}

// setDone sets the line every screen shows.
func (m *Manager) setDone(o Op, text string, saved bool) {
	m.doneN++
	m.done = &Done{Seq: m.doneN, Text: text, By: o.c.By.Name(), At: m.now(), Saved: saved, Strip: m.doneStrip()}
}

// doneStrip is the strip of the point the session is on as a step's line
// is set (mu held): every step sets its line before the walk moves on, and
// an Undo after it is back on the step's point (FX5b, WR3).
func (m *Manager) doneStrip() string {
	if m.target == nil || m.target.Kind == KindGap {
		return ""
	}
	return m.target.Run
}

// lastStep is the session's newest step, or nil.
func (m *Manager) lastStep() *step {
	if len(m.steps) == 0 {
		return nil
	}
	return m.steps[len(m.steps)-1]
}

// saveStep writes what fn does to the measurements as one step: checked
// before it is written (Confirm still checks before it writes), recorded
// in the history, and undone as one.
func (m *Manager) saveStep(o Op, text string, fn func(*measurements) error) error {
	if o.c.Practice {
		return errPractice
	}
	s := m.mark(o, text, "")
	before := flat(loaded(m.app.Current().Config))
	var after map[string]any
	err := m.change(func(ms *measurements) error {
		if err := fn(ms); err != nil {
			return err
		}
		after = flat(ms)
		return nil
	}, o.check)
	if err != nil {
		return err
	}
	s.keys = changedKeys(before, after)
	s.before, s.after = map[string]any{}, map[string]any{}
	for _, k := range s.keys {
		if v, ok := before[k]; ok {
			s.before[k] = v
		}
		if v, ok := after[k]; ok {
			s.after[k] = v
		}
	}
	s.held = s.keys
	if len(s.keys) == 0 {
		// Confirmed as it was: the step holds its point's measurement unchanged (M1).
		for _, k := range pointKeys(s.target, s.pass) {
			if _, ok := after[k]; ok {
				s.held = append(s.held, k)
			}
		}
	}
	s.saved = true
	s.undoText = "Take back: " + lowerFirst(text)
	m.push(o, s)
	m.app.Journal.Record(journal.Entry{By: o.c.By, What: journal.Calibrate, Text: o.c.By.Name() + ": " + lowerFirst(text)})
	return nil
}

// pointKeys are the measurement keys of the point a step was on (see
// flat): a corner's, an end's, a gap's, and a pass's corners.
func pointKeys(t *Target, p *pass) []string {
	var out []string
	if p != nil {
		for _, c := range p.corners {
			out = append(out, "anchor\x00"+p.run+"\x00"+c.node)
		}
	}
	if t == nil {
		return out
	}
	switch t.Kind {
	case KindAnchor:
		out = append(out, "anchor\x00"+t.Run+"\x00"+t.Node)
	case KindEnd:
		out = append(out, "end\x00"+t.Run)
	case KindGap:
		out = append(out, "gap\x00"+min(t.From, t.To)+"\x00"+max(t.From, t.To))
	}
	return out
}

// sessionStep is a step that saves nothing: a skip, a strip left for
// now. Undo puts the session back where it was.
func (m *Manager) sessionStep(o Op, text string) *step {
	s := m.mark(o, text, "Take back: "+lowerFirst(text))
	m.push(o, s)
	return s
}

// UndoOptions are optional for Undo.
type UndoOptions struct {
	// Confirm takes the step back even where a measurement it changed was
	// changed again since, by another hand (the reply to needs_confirm).
	Confirm bool `json:"confirm,omitempty"`
}

// Undo takes back the session's last step, whoever made it: the
// measurements it changed go back to what they were (written and checked
// as one), and the session goes back to where it was. A pending
// confirmation inside a pass is taken back by Back, not here.
func (o Op) Undo(opts UndoOptions) (State, error) {
	m := o.m
	return o.doFree(func() error {
		s := m.lastStep()
		if s == nil {
			return refused("nothing_to_undo", "there is nothing of calibration's to undo")
		}
		if s.saved && o.c.Practice {
			return errPractice
		}
		if s.saved {
			cur := flat(loaded(m.app.Current().Config))
			var conflicts []string
			for _, k := range s.keys {
				if v, ok := cur[k]; ok != hasKey(s.after, k) || ok && !reflect.DeepEqual(v, s.after[k]) {
					conflicts = append(conflicts, keyName(k))
				}
			}
			if len(conflicts) > 0 && !opts.Confirm {
				return refused("needs_confirm", "since that step, %s changed again; Undo puts back what it was before the step",
					strings.Join(conflicts, ", "))
			}
			for _, k := range s.keys {
				if v, ok := s.before[k]; ok {
					cur[k] = v
				} else {
					delete(cur, k)
				}
			}
			err := m.change(func(ms *measurements) error { *ms = *unflat(cur); return nil }, o.check)
			if err != nil {
				return err
			}
			m.app.Journal.Record(journal.Entry{By: o.c.By, What: journal.Calibrate, Text: o.c.By.Name() + " undid: " + lowerFirst(s.text)})
		} else if err := o.check(); err != nil {
			return err
		}
		m.steps = m.steps[:len(m.steps)-1]
		if s.saved && m.lit.of(s) {
			m.lit.undone++ // the lighting's step taken back, before or after it ended (FX5b, WR5)
		}
		m.walk, m.pass, m.back = s.walk.clone(), nil, nil
		if s.pass != nil {
			m.pass = s.pass.clone()
		}
		m.target, m.plan = nil, nil
		if s.target != nil && (o.c.legacy || !forbidden(s.target)) {
			if p, err := m.resolveTarget(*s.target); err == nil {
				m.setTarget(*s.target, p, s.origin)
				if s.back != nil {
					b := *s.back
					m.back = &b
				}
			}
		}
		m.flash = nil
		m.message = "undone: " + s.text
		m.setDone(o, "Undone: "+lowerFirst(s.text), s.saved)
		return nil
	})
}

func hasKey(f map[string]any, k string) bool {
	_, ok := f[k]
	return ok
}

// keyName is a measurement's key as a person reads it.
func keyName(k string) string {
	parts := strings.Split(k, "\x00")
	switch parts[0] {
	case "anchor":
		return fmt.Sprintf("%s on %s", parts[2], parts[1])
	case "end":
		return "the end of " + parts[1]
	case "gap":
		return fmt.Sprintf("the gap %s–%s", parts[1], parts[2])
	case "dead":
		return "the lights recorded as out on " + parts[1]
	}
	return k
}

func lowerFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToLower(s[:1]) + s[1:]
}

func cmpOr(a, b string) string { return cmp.Or(a, b) }

// errPractice refuses a write in practice mode (decision E6.10): the real
// lights are not connected, so nothing is saved, read back or reloaded.
var errPractice = &Error{Status: StatusConflict, Code: "practice",
	Message: "practice mode: the real lights are not connected, so nothing is saved"}
