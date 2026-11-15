// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// FX4, T1: the house says which saved version of a show a look plays, so
// the show editor can say the show it was opened for is on the house as
// saved, or as it was before its last save; a look that plays no show says
// none.
func TestTheHouseSaysWhichVersionOfAShowIsOn(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Dusk rail")
	cue := sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t).Item
	id := sc.do("show.save", "", sc.saving(newShow, "Dusk rail")).must(t).Look
	first := sc.libraryShow(id).Version
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": first}).must(t)
	on := func() (versions []string) {
		for _, l := range r.uiOf().house().Looks {
			if l.Pattern == id {
				versions = append(versions, l.ShowVersion)
			}
		}
		return versions
	}
	if v := on(); len(v) != 1 || v[0] != first {
		t.Fatalf("on the house: %v, want [%s]", v, first)
	}
	// Saved again: the house still has the version it was put on as.
	sc.do("show.cue.change", "", sc.of(id, map[string]any{"cue": cue, "settings": map[string]any{"color": "#ff0000"}})).must(t)
	sc.do("show.save", "", sc.saving(id, "")).must(t)
	second := sc.libraryShowWhere(id, func(l LibraryShow) bool { return l.Version != first }).Version
	if v := on(); len(v) != 1 || v[0] != first {
		t.Errorf("after saving again: %v, want the earlier %s (not %s)", v, first, second)
	}
	for _, l := range r.uiOf().house().Looks {
		if l.Pattern != id && l.ShowVersion != "" {
			t.Errorf("a look that plays no show says a version: %+v", l.ShowVersion)
		}
	}
}

// FX4, T2's reproduction (Opus's case, on the fictional site): save a new
// show, open another, and press the editor's Undo until the first show's
// steps run. Read from the engine, not the screen: the library's copy of the
// first show must stay whole (decision 32: an undo after a save makes the
// show changed again, never silently undoing the library's write).
func TestUndoPastASaveLeavesTheLibrarysCopyWhole(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Lamp walk")
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "at": 5.0, "settings": map[string]any{"color": "#00ff00"}})).must(t)
	id := sc.do("show.save", "", sc.saving(newShow, "Lamp walk")).must(t).Look
	libCues := func() int {
		for _, s := range r.a.Current().Config.ShowsInEffect() {
			if s.ID == id {
				return len(s.Cues)
			}
		}
		return -1
	}
	if n := libCues(); n != 2 {
		t.Fatalf("saved with %d cues, want 2", n)
	}
	// "Open" another show: looking sends nothing. Then Undo, as the header offers it, until nothing is left.
	for i := 0; i < 10; i++ {
		out := sc.do("show.undo", "", map[string]any{"expect": sc.undoShown()})
		if out.err.Code != "" {
			t.Logf("undo %d: %s (%s)", i+1, out.err.Code, out.err.Text)
			break
		}
		st := sc.draft(id)
		cues := -1
		if st != nil {
			cues = len(st.spec.Cues)
		}
		t.Logf("undo %d: %q; the session's copy of %s has %d cues (unsaved %v); the library's has %d", i+1, out.reply.Text, id, cues, st != nil && unsaved(showsByID(r.a.Current().Config.ShowsInEffect()), st), libCues())
		if n := libCues(); n != 2 {
			t.Fatalf("undo %d changed the library's copy: %d cues", i+1, n)
		}
	}
}

// FX4, T27: the studio's header Undo offers to take back the save of a show
// just built (one step of the library's list, decision 32). Taking it back
// loses none of the show's cues: they remain as this session's changes, or
// Redo brings the save back whole.
func TestUndoingAShowsSaveFromTheStudioLosesNoCue(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Lamp walk")
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "at": 5.0, "settings": map[string]any{"color": "#00ff00"}})).must(t)
	saved := sc.do("show.save", "", sc.saving(newShow, "Lamp walk")).must(t)
	id := saved.Look
	libCues := func() int {
		for _, s := range r.a.Current().Config.ShowsInEffect() {
			if s.ID == id {
				return len(s.Cues)
			}
		}
		return -1
	}
	draftCues := func() int {
		for _, key := range []string{id, newShow} {
			if st := sc.draft(key); st != nil {
				return len(st.spec.Cues)
			}
		}
		return -1
	}
	if saved.UndoStep == nil {
		t.Fatal("the save left no step on the studio's list")
	}
	undone := sc.do("undo", "", map[string]any{"step": *saved.UndoStep}).must(t)
	t.Logf("the studio's Undo: %q; the library's copy has %d cues, this session's %d", undone.Text, libCues(), draftCues())
	if libCues() != -1 || draftCues() != 2 {
		t.Fatalf("after the studio's Undo of the save: the library's copy %d cues (want it gone), this session's %d (want 2)", libCues(), draftCues())
	}
}

// FX4 review 1, N1 (decision 36): one adjustment is one step of the
// editor's undo. A cue's brightness held down three steps in one group,
// released, and two more in another: one Undo takes back the second
// adjustment whole, a second the first; a change with no group is its own
// step, and a saved step is never joined.
func TestOneAdjustmentIsOneStepOfTheShowsUndo(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Moth lantern")
	cue := sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#3366ff"}})).must(t).Item
	bri := func() float64 {
		t.Helper()
		st := sc.draft(newShow)
		i := slices.Index(st.cues, cue)
		if i < 0 {
			t.Fatal("no cue")
		}
		if b := st.spec.Cues[i].Brightness; b != nil {
			return *b
		}
		return 1
	}
	step := func(group string, v float64) {
		t.Helper()
		req := sc.req("")
		req.Group = group
		r.send("show.cue.change", req, sc.of(newShow, map[string]any{"cue": cue, "brightness": v})).must(t)
	}
	undo := func() {
		t.Helper()
		sc.do("show.undo", "", map[string]any{"within": newShow, "step": sc.offers(newShow).Undo.Step}).must(t)
	}
	for _, v := range []float64{0.99, 0.98, 0.97} {
		step("adj-1", v)
	}
	for _, v := range []float64{0.96, 0.95} {
		step("adj-2", v)
	}
	undo()
	if got := bri(); got != 0.97 {
		t.Fatalf("one Undo after two held adjustments: %v, want 0.97 (the second adjustment whole)", got)
	}
	undo()
	if got := bri(); got != 1 {
		t.Fatalf("a second Undo: %v, want 1 (the first adjustment whole)", got)
	}
	// With no group, each change is its own step.
	step("", 0.9)
	step("", 0.8)
	undo()
	if got := bri(); got != 0.9 {
		t.Fatalf("ungrouped: %v, want 0.9", got)
	}
	// A save between two changes of one group: the step before it, marked saved, is not joined (review 2). Saved, the
	// show is its id; its changes are a draft of that id.
	id := sc.do("show.save", "", sc.saving(newShow, "Moth lantern")).must(t).Look
	at := func(group string, v float64) {
		t.Helper()
		req := sc.req("")
		req.Group = group
		r.send("show.cue.change", req, sc.of(id, map[string]any{"cue": cue, "brightness": v})).must(t)
	}
	briOf := func() float64 {
		t.Helper()
		st := sc.draft(id)
		i := slices.Index(st.cues, cue)
		if b := st.spec.Cues[i].Brightness; b != nil {
			return *b
		}
		return 1
	}
	at("across", 0.6)
	sc.do("show.save", "", sc.saving(id, "")).must(t)
	at("across", 0.5)
	sc.do("show.undo", "", map[string]any{"within": id, "step": sc.offers(id).Undo.Step}).must(t)
	if got := briOf(); got != 0.6 {
		t.Fatalf("a change of a group after a save joined the saved step: Undo got %v, want 0.6", got)
	}
}

// FX4 review 2, R2-M1 (decision 36, item 1): a step an Undo exposes or a
// Redo restores keeps no group, so a later command still carrying that
// group is a step of its own, through the command API.
func TestAnUndoOrARedoEndsTheAdjustment(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Moth lantern")
	cue := sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#3366ff"}})).must(t).Item
	bri := func() float64 {
		t.Helper()
		st := sc.draft(newShow)
		i := slices.Index(st.cues, cue)
		if i < 0 {
			t.Fatal("no cue")
		}
		if b := st.spec.Cues[i].Brightness; b != nil {
			return *b
		}
		return 1
	}
	step := func(group string, v float64) {
		t.Helper()
		req := sc.req("")
		req.Group = group
		r.send("show.cue.change", req, sc.of(newShow, map[string]any{"cue": cue, "brightness": v})).must(t)
	}
	undo := func() {
		t.Helper()
		sc.do("show.undo", "", map[string]any{"within": newShow, "step": sc.offers(newShow).Undo.Step}).must(t)
	}
	// Redo's restore: the reviewer's case.
	step("visit", 0.9)
	undo()
	sc.do("show.redo", "", map[string]any{"within": newShow, "step": sc.offers(newShow).Redo.Step}).must(t)
	step("visit", 0.8)
	undo()
	if got := bri(); got != 0.9 {
		t.Fatalf("a stale group after Redo joined its restored step: Undo got %v, want 0.9", got)
	}
	// Undo's exposure: a step of a group left at the end by an Undo is not joined by that group.
	step("held", 0.7)
	step("other", 0.6)
	undo() // takes 0.6 back; the 0.7 step of "held" is newest again
	step("held", 0.5)
	undo()
	if got := bri(); got != 0.7 {
		t.Fatalf("a stale group after Undo joined the step it exposed: Undo got %v, want 0.7", got)
	}
}
