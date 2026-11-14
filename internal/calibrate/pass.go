// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"fmt"
	"slices"
	"strings"
)

// "Measure all again" (decision E6.5): a pass over one strip's corners,
// for a strip whose lights have shifted, saved as one step and undone as
// one. It walks the corners in the order of their lights. Inside it a
// corner is held only by the strip's ends and by the corners already
// confirmed in this pass, with a light kept for each corner still to come,
// so every corner always has a legal light. A confirmation inside it is
// held, not saved: it is lit blue on the strip and gets no flash. Nothing
// is written until the last corner is confirmed; then every held corner is
// saved at once, checked like any write. Back takes back the newest held
// confirmation; Undo, after the pass, puts every old measurement back.
//
// A corner skipped in the pass keeps its old light if that still lies
// between its new neighbors; otherwise the pass says so and saves nothing
// until that corner is measured. Stop (the X) and "the whole strip is
// dark" drop the pass and keep every old measurement; the lease's timeout
// keeps it, unsaved, and Start goes on with it. While a pass is open the
// session's target stays on its strip: another strip, the strip's end and
// "use the config's again" on it are refused with the reason. A light
// recorded as out is its own step, saved at once (it moves no corner).

type pass struct {
	run     string
	corners []passCorner // in the order of their lights
	order   []int        // the corners confirmed, in the order confirmed
	before  *Target      // where the session was when the pass began
	origin  string
}

type passCorner struct {
	node     string
	number   int
	old      int // its light before the pass
	oldIndex int
	measured bool // the old light was measured
	light    int  // held at this light; 0 not yet
	index    int
	skipped  bool
}

func (p *pass) clone() *pass {
	q := *p
	q.corners = slices.Clone(p.corners)
	q.order = slices.Clone(p.order)
	return &q
}

func (p *pass) find(node string) *passCorner {
	for i := range p.corners {
		if p.corners[i].node == node {
			return &p.corners[i]
		}
	}
	return nil
}

// heldList is the held corners as the effect's held parameter.
func (p *pass) heldList() []any {
	out := []any{}
	for _, c := range p.corners {
		if c.light > 0 {
			out = append(out, map[string]any{"index": c.index})
		}
	}
	return out
}

// PassState is a pass as the screens show it.
type PassState struct {
	Run     string       `json:"run"`
	Name    string       `json:"name"`
	Corners []PassCorner `json:"corners"`
	// At is the number of the corner being measured.
	At int `json:"at"`
	// Unresolved are the skipped corners whose old light no longer lies
	// between their new neighbors: nothing is saved until each is measured.
	Unresolved []string `json:"unresolved"`
	// Back is what Back would take back ("" for nothing).
	Back string `json:"back,omitempty"`
}

// PassCorner is one corner of a pass.
type PassCorner struct {
	Node   string `json:"node"`
	Number int    `json:"number"`
	Old    int    `json:"old"`    // its light before the pass
	Source string `json:"source"` // of the old light: "measured" or "estimated"
	// State is "to_do", "held" (confirmed in the pass, not saved), "keeps"
	// (skipped, its old light still fits) or "unresolved" (skipped, and its
	// old light no longer fits).
	State string `json:"state"`
	Light int    `json:"light,omitempty"` // where it is held
}

// Pass begins "measure all again" on run: the session aims at its first
// corner. It lights nothing that was not lit.
func (o Op) Pass(run string) (State, error) {
	m := o.m
	return o.doFree(func() error {
		if m.pass != nil {
			if m.pass.run == run {
				return nil // the pass is open already
			}
			return refused("pass_pending", "%s is being measured again; finish or stop that first", m.stripName(m.pass.run))
		}
		l := m.view.Layout
		r, err := findRun(l, run)
		if err != nil {
			return err
		}
		if !canLight(l, r) {
			return refused("cannot_light", "%s has to light before it can be measured", m.stripName(run))
		}
		cs := corners(l, r)
		if len(cs) == 0 {
			return refused("no_corners", "%s is straight: it has no corners to measure", m.stripName(run))
		}
		if err := o.check(); err != nil {
			return err
		}
		p := &pass{run: run, origin: m.origin}
		if m.target != nil {
			t := *m.target
			p.before = &t
		}
		for _, c := range cs {
			p.corners = append(p.corners, passCorner{node: c.node, number: c.number, old: c.light, oldIndex: c.index, measured: c.measured})
		}
		m.pass = p
		m.aimPass(0)
		m.message = fmt.Sprintf("measuring all %d corners of %s again; nothing is saved until the last", len(cs), m.stripName(run))
		return nil
	})
}

// aimPass aims the session at the pass's i-th corner.
func (m *Manager) aimPass(i int) {
	c := m.pass.corners[i]
	t := Target{Kind: KindAnchor, Run: m.pass.run, Node: c.node}
	p, err := m.resolveTarget(t)
	if err != nil {
		return
	}
	m.setTarget(t, p, "pass")
	if c.light > 0 {
		cur := &m.plan.cursors[0]
		cur.Index = max(cur.Min, min(cur.Max, c.index))
		cur.Light = lightOf(m.view.Layout, cur.Run, cur.Index)
		cur.Dead = deadAt(m.view.Layout, cur.Controller, cur.Index)
		cur.Moved = cur.Index != cur.Estimate
	}
}

// passAllows refuses a target outside the open pass.
func (m *Manager) passAllows(t Target) error {
	if m.pass == nil || t.Kind == KindAnchor && t.Run == m.pass.run {
		return nil
	}
	return refused("pass_pending", "%s is being measured again; finish or stop that first", m.stripName(m.pass.run))
}

// passAt is the index of the corner the session is on, or -1.
func (m *Manager) passAt() int {
	if m.pass == nil || m.target == nil || m.target.Kind != KindAnchor || m.target.Run != m.pass.run {
		return -1
	}
	return slices.IndexFunc(m.pass.corners, func(c passCorner) bool { return c.node == m.target.Node })
}

// passConfirm holds the corner the session is on at its cursor and moves
// to the next corner still to do; after the last, it saves the pass.
func (m *Manager) passConfirm(o Op) error {
	i := m.passAt()
	if i < 0 {
		return refused("no_target", "no corner of the pass to confirm")
	}
	c := m.plan.cursors[0]
	if err := o.check(); err != nil {
		return err
	}
	pc := &m.pass.corners[i]
	pc.light, pc.index, pc.skipped = c.Light, c.Index, false
	m.pass.order = append(slices.DeleteFunc(m.pass.order, func(j int) bool { return j == i }), i)
	text := fmt.Sprintf("Corner %d held at light %s; it is saved with the rest at the end of the pass", pc.number, lightText(pc.light))
	if o.c.Practice {
		text = fmt.Sprintf("Corner %d held at light %s (practice: nothing is saved)", pc.number, lightText(pc.light))
	}
	m.setDone(o, text, false)
	m.flash = nil
	return m.passNext(o, i)
}

// passSkip skips the corner the session is on, inside the pass.
func (m *Manager) passSkip(o Op) error {
	i := m.passAt()
	if i < 0 {
		return refused("no_target", "no corner of the pass to skip")
	}
	if err := o.check(); err != nil {
		return err
	}
	pc := &m.pass.corners[i]
	pc.light, pc.skipped = 0, true
	m.pass.order = slices.DeleteFunc(m.pass.order, func(j int) bool { return j == i })
	m.setDone(o, fmt.Sprintf("Corner %d skipped; it keeps light %s if that still fits", pc.number, lightText(pc.old)), false)
	return m.passNext(o, i)
}

// passNext moves to the next corner after i still to do, else the first
// still to do from the start, else ends the pass.
func (m *Manager) passNext(o Op, i int) error {
	todo := func(c passCorner) bool { return c.light == 0 && !c.skipped }
	n := len(m.pass.corners)
	for k := 1; k <= n; k++ {
		j := (i + k) % n
		if todo(m.pass.corners[j]) {
			m.aimPass(j)
			return nil
		}
	}
	return m.passFinish(o)
}

// unresolved lists the skipped corners whose old light no longer lies
// strictly between the lights of their nearest neighbors that are held or
// kept.
func (p *pass) unresolved() []int {
	var out []int
	light := func(c passCorner) int {
		if c.light > 0 {
			return c.light
		}
		return c.old
	}
	for i, c := range p.corners {
		if !c.skipped || c.light > 0 {
			continue
		}
		ok := true
		for j := i - 1; j >= 0; j-- {
			if !p.corners[j].skipped || p.corners[j].light > 0 {
				ok = light(p.corners[j]) < c.old
				break
			}
		}
		for j := i + 1; ok && j < len(p.corners); j++ {
			if !p.corners[j].skipped || p.corners[j].light > 0 {
				ok = c.old < light(p.corners[j])
				break
			}
		}
		if !ok {
			out = append(out, i)
		}
	}
	return out
}

// passFinish saves the pass when every corner is held or keeps its old
// light, as one step; otherwise it goes to the first unresolved corner.
func (m *Manager) passFinish(o Op) error {
	p := m.pass
	if bad := p.unresolved(); len(bad) > 0 {
		m.aimPass(bad[0])
		var what []string
		for _, i := range bad {
			what = append(what, fmt.Sprintf("corner %d", p.corners[i].number))
		}
		m.setDone(o, "Nothing is saved yet: "+strings.Join(what, ", ")+" no longer fits between its new neighbors and has to be measured", false)
		return nil
	}
	held := 0
	for _, c := range p.corners {
		if c.light > 0 {
			held++
		}
	}
	if held == 0 {
		m.endPass()
		m.setDone(o, "Every corner of "+m.stripName(p.run)+" was skipped, so nothing changed", false)
		return nil
	}
	run := p.run
	if o.c.Practice {
		// Practice walks the pass and saves nothing.
		m.endPass()
		m.setDone(o, fmt.Sprintf("%d corners of %s measured again (practice, not saved)", held, m.stripName(run)), false)
		return nil
	}
	text := fmt.Sprintf("All %d corners of %s measured again", held, m.stripName(run))
	if held < len(p.corners) {
		text = fmt.Sprintf("%d of %d corners of %s measured again", held, len(p.corners), m.stripName(run))
	}
	// The step keeps where the session was before the pass began: Undo
	// after it puts every old measurement back and leaves no pass open.
	// The pass stays open while the file is written (change lets go of the
	// session's lock for the disk, and a reader meanwhile sees the session
	// as it was); the step is made to keep no pass below.
	save := m.pass
	err := m.saveStep(o, text, func(ms *measurements) error {
		for _, c := range save.corners {
			if c.light > 0 {
				ms.setAnchor(run, c.node, c.index)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if st := m.lastStep(); st != nil {
		st.target, st.origin, st.back, st.pass = save.before, save.origin, nil, nil
	}
	last := save.corners[save.order[len(save.order)-1]]
	m.startFlash(Target{Kind: KindAnchor, Run: run, Node: last.node}, nil)
	m.message = text
	m.pass = nil
	if save.before != nil {
		m.target = nil
		if p, err := m.resolveTarget(Target{Kind: KindAnchor, Run: run, Node: last.node}); err == nil {
			m.setTarget(Target{Kind: KindAnchor, Run: run, Node: last.node}, p, "progress")
		}
	} else {
		m.reselect()
	}
	return nil
}

// endPass drops the open pass, keeping every old measurement, and aims
// the session where it was before the pass began.
func (m *Manager) endPass() {
	p := m.pass
	if p == nil {
		return
	}
	m.pass = nil
	m.target, m.plan = nil, nil
	if p.before != nil {
		if pl, err := m.resolveTarget(*p.before); err == nil {
			m.setTarget(*p.before, pl, p.origin)
		}
	}
}

// Back takes back the newest confirmation held in the pass: the session
// goes back to that corner, with the mark where it was held.
func (o Op) Back() (State, error) {
	m := o.m
	return o.do(func() error {
		if m.pass == nil || len(m.pass.order) == 0 {
			return refused("nothing_held", "there is no confirmation held in a pass to take back")
		}
		if err := o.check(); err != nil {
			return err
		}
		i := m.pass.order[len(m.pass.order)-1]
		m.pass.order = m.pass.order[:len(m.pass.order)-1]
		pc := &m.pass.corners[i]
		at := pc.index
		pc.light = 0
		m.aimPass(i)
		cur := &m.plan.cursors[0]
		cur.Index = max(cur.Min, min(cur.Max, at))
		cur.Light = lightOf(m.view.Layout, cur.Run, cur.Index)
		cur.Dead = deadAt(m.view.Layout, cur.Controller, cur.Index)
		cur.Moved = cur.Index != cur.Estimate
		m.setDone(o, fmt.Sprintf("Took back corner %d; it is not held any more", pc.number), false)
		return nil
	})
}

func (m *Manager) passState() *PassState {
	p := m.pass
	if p == nil {
		return nil
	}
	s := &PassState{Run: p.run, Name: m.stripName(p.run), Unresolved: []string{}}
	bad := p.unresolved()
	for i, c := range p.corners {
		pc := PassCorner{Node: c.node, Number: c.number, Old: c.old, Source: "estimated", State: "to_do", Light: c.light}
		if c.measured {
			pc.Source = "measured"
		}
		switch {
		case c.light > 0:
			pc.State = "held"
		case slices.Contains(bad, i):
			pc.State = "unresolved"
			s.Unresolved = append(s.Unresolved, fmt.Sprintf("Corner %d was skipped, and its light %s no longer lies between its new neighbors", c.number, lightText(c.old)))
		case c.skipped:
			pc.State = "keeps"
		}
		s.Corners = append(s.Corners, pc)
	}
	if i := m.passAt(); i >= 0 {
		s.At = p.corners[i].number
	}
	if len(p.order) > 0 {
		c := p.corners[p.order[len(p.order)-1]]
		s.Back = fmt.Sprintf("Take back corner %d, held at light %s", c.number, lightText(c.light))
	}
	return s
}
