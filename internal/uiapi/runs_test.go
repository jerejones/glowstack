// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"
)

// Decision 36: one adjustment is one step, and the screen says which by
// its group; the server joins by group only. Schedules on the manual
// clock, real commands, each group sent as a screen would send it.

// stepsOf is how many steps a screen's undo list holds.
func (sc *screen) stepsOf() int {
	s := sc.sess()
	s.cmd.Lock()
	defer s.cmd.Unlock()
	return len(s.steps)
}

// in sends a command in group (a screen's adjustment or drag).
func (sc *screen) in(group, name string, fields map[string]any) answer {
	sc.r.t.Helper()
	req := sc.req("")
	req.Group = group
	return sc.r.send(name, req, fields)
}

// dim sets zone to v in group ("" for none).
func (sc *screen) dim(group, zone string, v float64) {
	sc.r.t.Helper()
	sc.in(group, "dimmer.set", map[string]any{"zone": zone, "level": v}).must(sc.r.t)
}

// Eight keys of one adjustment (one group) are one step: Undo offers it
// as one and puts back the level before the first key.
func TestEightKeysOfOneAdjustmentAreOneStep(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	for i := 1; i <= 8; i++ {
		a.dim("adj-1", "", 1-float64(i)/100)
	}
	if n := a.stepsOf(); n != 1 {
		t.Fatalf("%d steps, want one", n)
	}
	if l, _, _, _ := a.labels(); l != "The whole house set to 92%" {
		t.Fatalf("Undo: %q", l)
	}
	a.do("undo", "", nil).must(t)
	if r.level("") != 1 {
		t.Fatalf("the undo left %v, want the 1 before the first key", r.level(""))
	}
}

// Two visits to one control, an hour apart (the reviewer's
// TestAstraReviewNoBoundary schedule, as two groups): two steps, and Undo
// puts back the level the second visit began from. The hour is the manual
// clock's: nothing waits, and no clock is read by the rule.
func TestTwoVisitsAreTwoSteps(t *testing.T) {
	t.Parallel()
	r, clk, a := d32(t)
	a.dim("visit-1", "porch", 0.7)
	clk.Advance(time.Hour)
	a.dim("visit-2", "porch", 0.3)
	if n := a.stepsOf(); n != 2 {
		t.Fatalf("%d steps, want two", n)
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 0.7 {
		t.Fatalf("the undo left %v, want the 0.7 the second visit began from", r.level("porch"))
	}
}

// With no group, the same control twice is two steps, as before E-words.
func TestNoGroupTheSameControlTwiceIsTwoSteps(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	a.dim("", "porch", 0.9)
	a.dim("", "porch", 0.8)
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.9}}).must(t)
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.8}}).must(t)
	if n := a.stepsOf(); n != 4 {
		t.Fatalf("%d steps, want four", n)
	}
}

// Another screen's write between two keys of one adjustment (the
// councils' schedule to force first). The key sent before the news
// arrives joins the marked step, and the mark is kept (decision 18, as a
// drag crossed by another hand); the keys after the news are a new
// adjustment, whose undo gives back the raced key's value; undoing the
// marked step then asks.
func TestAnotherHandBetweenKeysOfOneAdjustment(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.dim("adj-1", "porch", 0.9)
	b.dim("", "porch", 0.5)
	a.dim("adj-1", "porch", 0.4) // sent before the news of B's write
	if n := a.stepsOf(); n != 1 {
		t.Fatalf("%d steps, want the raced key in the marked step", n)
	}
	a.dim("adj-2", "porch", 0.3) // after the news: a new adjustment
	a.dim("adj-2", "porch", 0.2)
	if n := a.stepsOf(); n != 2 {
		t.Fatalf("%d steps, want two", n)
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 0.4 {
		t.Fatalf("undoing the second adjustment left %v, want the raced key's 0.4", r.level("porch"))
	}
	a.do("undo", "", nil).refused(t, "needs_confirm") // the mark was kept
}

// Undo, then a key with the undone adjustment's group: a new step.
func TestAKeyWithAnUndoneGroupIsANewStep(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.dim("adj-1", "porch", 0.9)
	a.dim("adj-1", "porch", 0.8)
	a.do("undo", "", nil).must(t)
	a.dim("adj-1", "porch", 0.7)
	if n := a.stepsOf(); n != 1 {
		t.Fatalf("%d steps, want one", n)
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 1 {
		t.Fatalf("the undo left %v, want 1", r.level("porch"))
	}
}

// Redo, then a key with the redone adjustment's group (the Opus answer's
// schedule): the step a redo puts back has no group, so the key is a new
// step and the redone step stays whole: one undo gives back the redone
// level, the next the level before the adjustment.
func TestAKeyWithARedoneGroupIsANewStep(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.dim("adj-1", "porch", 0.9)
	a.dim("adj-1", "porch", 0.8)
	a.do("undo", "", nil).must(t)
	a.redo(nil).must(t)
	a.dim("adj-1", "porch", 0.7)
	if n := a.stepsOf(); n != 2 {
		t.Fatalf("%d steps, want the redone step and the key's", n)
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 0.8 {
		t.Fatalf("the first undo left %v, want the redone 0.8", r.level("porch"))
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 1 {
		t.Fatalf("the second undo left %v, want the 1 before the adjustment", r.level("porch"))
	}
}

// Two visits down to zero, 100 to 40 and later 40 to 0: Raise's level is
// the second visit's start, 40 (decision 36, item 7). (Plant: the step's
// level not kept, so the raise goes to the level one key before zero.)
func TestTwoVisitsToZeroRaiseToTheSecondVisitsStart(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.dim("visit-1", "porch", 0.7)
	a.dim("visit-1", "porch", 0.4)
	a.dim("visit-2", "porch", 0.2)
	a.dim("visit-2", "porch", 0)
	if v, ok := r.a.LastLit("porch"); !ok || v != 0.4 {
		t.Fatalf("last lit %v (%v), want the second visit's 0.4", v, ok)
	}
}

// A marked step that ends at zero keeps the level tracked before: the
// one before the write that reached zero. (Plant: the mark not read.)
func TestAMarkedStepEndingAtZeroKeepsTheTrackedLevel(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.dim("adj-1", "porch", 0.6)
	b.dim("", "porch", 0.5)
	a.dim("adj-1", "porch", 0.2)
	a.dim("adj-1", "porch", 0)
	if v, _ := r.a.LastLit("porch"); v != 0.2 {
		t.Fatalf("last lit %v, want the 0.2 before the write that reached zero", v)
	}
}

// A pointer drag from full to zero (a group, as the screens send one) now
// keeps the level before the drag for the raise; before decision 36 it
// kept the level of the drag's last value above zero. A write to zero with
// no group keeps the level before it, as always.
func TestADragToZeroAndAnUngroupedWrite(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	for _, v := range []float64{0.6, 0.3, 0.05, 0} {
		a.dim("drag", "porch", v)
	}
	if v, _ := r.a.LastLit("porch"); v != 1 {
		t.Fatalf("a drag to zero: last lit %v, want the 1 before it", v)
	}
	a.dim("", "front", 0.4)
	a.dim("", "front", 0)
	if v, _ := r.a.LastLit("front"); v != 0.4 {
		t.Fatalf("an ungrouped write: last lit %v, want 0.4", v)
	}
}
