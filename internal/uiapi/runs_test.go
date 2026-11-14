// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
)

// E-words, rule 2: one continuous adjustment of one control by one screen
// is one undo step. Schedules on the manual clock, real commands.

// stepsOf is how many steps a screen's undo list holds.
func (sc *screen) stepsOf() int {
	s := sc.sess()
	s.cmd.Lock()
	defer s.cmd.Unlock()
	return len(s.steps)
}

// Eight key steps down on the whole house's dimmer are one step: Undo
// offers it as one, and puts back 100% (P17).
func TestEightKeyStepsOnADimmerAreOneStep(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	for i := 1; i <= 8; i++ {
		a.do("dimmer.set", "", map[string]any{"zone": "", "level": 1 - float64(i)/100}).must(t)
	}
	if n := a.stepsOf(); n != 1 {
		t.Fatalf("%d steps, want one", n)
	}
	if l, _, _, _ := a.labels(); l != "The whole house set to 92%" {
		t.Fatalf("Undo: %q", l)
	}
	a.do("undo", "", nil).must(t)
	if r.level("") != 1 {
		t.Fatalf("the undo left the whole house at %v, want the 100%% before the run", r.level(""))
	}
	if a.stepsOf() != 0 {
		t.Fatal("a step was left")
	}
}

// The same on a look's brightness, stepped by keys.
func TestKeyStepsOnALooksBrightnessAreOneStep(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	for _, v := range []float64{0.9, 0.8, 0.7} {
		a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": v}}).must(t)
	}
	if n := a.stepsOf(); n != 1 {
		t.Fatalf("%d steps, want one", n)
	}
	if l, _, _, _ := a.labels(); l != "Solid changed: Brightness 70%" {
		t.Fatalf("Undo: %q", l)
	}
	a.do("undo", "", nil).must(t)
	if l, _ := r.a.Stack.Get(id); l.Params["brightness"] != nil {
		t.Fatalf("the undo left brightness %v, want the look's own again", l.Params["brightness"])
	}
}

// Two controls in turn: each change ends the other's run. (Plant: a run
// joined across controls.)
func TestAnotherControlEndsARun(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.9}).must(t)
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.9}}).must(t)
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.8}).must(t)
	a.do("dimmer.set", "", map[string]any{"zone": "front", "level": 0.8}).must(t)
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	if n := a.stepsOf(); n != 5 {
		t.Fatalf("%d steps, want five", n)
	}
}

// Another screen's change to the control between two keys: the first step
// is marked and keeps its mark; the next key is a step of its own, and
// undoing the first asks first. (Plant: a marked step joined.)
func TestAnotherHandsChangeEndsARunAndKeepsItsMark(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.9}).must(t)
	b.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.5}).must(t)
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.4}).must(t)
	if n := a.stepsOf(); n != 2 {
		t.Fatalf("%d steps, want two", n)
	}
	a.do("undo", "", nil).must(t) // A's own last key: B's 50% back
	if r.level("porch") != 0.5 {
		t.Fatalf("after the newest undo: %v, want B's 0.5", r.level("porch"))
	}
	a.do("undo", "", nil).refused(t, "needs_confirm") // the first step kept B's mark
}

// An undo or a redo ends a run: a key after a redo is a step of its own,
// never joined to the step the redo put back. (Plant: the run's identity
// not checked, and not ended at an undo or a redo.)
func TestAnUndoOrARedoEndsARun(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.9}).must(t)
	a.do("undo", "", nil).must(t)
	a.redo(nil).must(t)
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.8}).must(t)
	if n := a.stepsOf(); n != 2 {
		t.Fatalf("%d steps, want the redo's and the new key's", n)
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 0.9 {
		t.Fatalf("undoing the new key left %v, want the redo's 0.9", r.level("porch"))
	}
}

// What does not end a run: a refused command, a command that changes
// nothing, and a private one (a try-on started).
func TestWhatDoesNotEndARun(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.9}).must(t)
	a.do("dimmer.set", "", map[string]any{"zone": "nowhere", "level": 0.5}).refused(t, "not_found")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.9}).must(t) // changes nothing
	a.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"yard"}, "except": []string{}}}).must(t)
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.8}).must(t)
	if n := a.stepsOf(); n != 1 {
		t.Fatalf("%d steps, want one", n)
	}
	a.do("undo", "", nil).must(t)
	if r.level("porch") != 1 {
		t.Fatalf("the undo left %v, want 1", r.level("porch"))
	}
}

// A command of its own that changes a dimmer (dimmer.raise) is a step of
// its own, not a key of the run before it; and a drag's group is its own.
func TestARaiseAndADragAreStepsOfTheirOwn(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0}).must(t)
	a.do("dimmer.raise", "", map[string]any{"look": id}).must(t)
	// A drag of the dimmer (a group of its own), then a key: the key is not
	// part of the drag's step, nor the drag of the key's run.
	for _, v := range []float64{0.7, 0.6} {
		req := a.req("")
		req.Group = "drag"
		r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": v}).must(t)
	}
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.5}).must(t)
	if n := a.stepsOf(); n != 4 {
		t.Fatalf("%d steps, want the key's, the raise's, the drag's and the key's", n)
	}
}

// A run that takes a dimmer to 0 leaves, for the light path's raise, the
// level before the run: what the person turned it down from, never the
// level one key before 0. (Plant: the run's level not kept.)
func TestARunToZeroIsRaisedToWhereItStarted(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	for _, v := range []float64{0.75, 0.5, 0.25, 0} {
		a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": v}).must(t)
	}
	if v, ok := r.a.LastLit("porch"); !ok || v != 1 {
		t.Fatalf("last lit %v (%v), want the 1 before the run", v, ok)
	}
	// One key on its own still leaves the level before it.
	a.do("dimmer.set", "", map[string]any{"zone": "front", "level": 0.4}).must(t)
	r.screen("B").do("dimmer.set", "", map[string]any{"zone": "front", "level": 0}).must(t)
	if v, _ := r.a.LastLit("front"); v != 0.4 {
		t.Fatalf("front's last lit %v, want 0.4", v)
	}
}
