// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import "fmt"

// The answers to what goes wrong (the design's "Can't see it" table),
// each one step of the session.

// Skip is "Something is in the way" (and Skip on the walk): nothing is
// recorded and the point keeps what it had. On the walk it comes round
// once more after the rest; a corner being measured again from progress
// goes back to progress; inside a pass the pass goes on.
func (o Op) Skip() (State, error) {
	m := o.m
	return o.do(func() error {
		if m.target == nil {
			return refused("no_target", "no calibration target to skip")
		}
		if m.passAt() >= 0 {
			return m.passSkip(o)
		}
		t := *m.target
		if t.Kind != KindAnchor && t.Kind != KindGap && !(t.Kind == KindEnd && !o.c.legacy) {
			return refused("cannot_skip", "%s isn't a step of the walk", m.targetName(t))
		}
		if err := o.check(); err != nil {
			return err
		}
		var text string
		switch t.Kind {
		case KindAnchor:
			text = fmt.Sprintf("%s of %s skipped", m.cornerName(t.Run, t.Node), m.stripName(t.Run))
		case KindEnd:
			// "No change" (or "Keep 1,061") on a strip's end (WP17): nothing
			// is saved, and the session goes back where the end was opened
			// from (the corner, or progress).
			text = m.stripName(t.Run) + "'s end is as it was"
			if si := m.stripInfo(); si != nil {
				text = fmt.Sprintf("%s still ends at light %s", si.Name, lightText(si.Lights))
			}
		default:
			text = m.gapName(t) + " skipped; it keeps its length"
		}
		m.sessionStep(o, text)
		if m.origin == "strip" && t.Kind == KindAnchor {
			// Along a strip from progress by strip (FX3b, WS5): its next corner not measured, after this one.
			m.advance(t, false)
			return nil
		}
		if m.origin == "progress" || t.Kind == KindEnd && m.origin != "corner" {
			m.target, m.plan = nil, nil
			return nil
		}
		if t.Kind == KindEnd {
			m.advance(t, false)
			return nil
		}
		m.walk.skip(t)
		m.advance(t, false)
		return nil
	})
}

// Dark is "The whole strip is dark": nothing is recorded, every corner of
// the strip keeps what it had, and the walk leaves the strip for now. A
// pass on it is dropped. From progress or a pass, the session goes back to
// progress (no target).
func (o Op) Dark() (State, error) {
	m := o.m
	return o.do(func() error {
		si := m.stripInfo()
		if si == nil {
			return refused("no_target", "no strip is being measured")
		}
		if err := o.check(); err != nil {
			return err
		}
		run := si.Run
		m.sessionStep(o, m.stripName(run)+" is left for now")
		m.walk.leave(run)
		inPass := m.pass != nil && m.pass.run == run
		if inPass {
			m.pass = nil
		}
		if inPass || m.origin == "progress" {
			m.target, m.plan = nil, nil
			return nil
		}
		if next, ok := m.firstWalk(); ok {
			if p, err := m.resolveTarget(next); err == nil {
				m.setTarget(next, p, "walk")
				return nil
			}
		}
		m.target, m.plan = nil, nil
		return nil
	})
}

// Out is "That light is out" (works false): the mark's light is recorded
// as out, saved at once, and the session stays on the same point with the
// dark spot as the mark. With works true it is "That light works after
// all", which takes the record back.
func (o Op) Out(works bool) (State, error) {
	m := o.m
	return o.do(func() error {
		if m.target == nil || m.plan == nil || len(m.plan.cursors) == 0 {
			return refused("no_target", "no light is being looked at")
		}
		c := m.plan.cursors[m.side]
		if c.Controller == "" || c.Index < 0 {
			return refused("no_light", "%s has no light to record", c.Label)
		}
		dead := deadAt(m.view.Layout, c.Controller, c.Index)
		if works {
			if !dead {
				return refused("not_out", "light %s isn't recorded as out", lightText(c.Light))
			}
			return m.saveStep(o, fmt.Sprintf("Light %s works after all", lightText(c.Light)), func(ms *measurements) error {
				if !ms.forgetDead(c.Controller, c.Index, c.Index) {
					return refused("config_dead", "light %s is recorded as out in the config files, not by calibration; change it there", lightText(c.Light))
				}
				return nil
			})
		}
		if dead {
			return refused("already_out", "light %s is already recorded as out", lightText(c.Light))
		}
		return m.saveStep(o, fmt.Sprintf("Light %s recorded as out", lightText(c.Light)), func(ms *measurements) error {
			ms.addDead(c.Controller, c.Index, c.Index)
			return nil
		})
	})
}
