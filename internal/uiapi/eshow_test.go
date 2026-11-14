// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"fmt"
	"maps"
	"os"
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// Decision 35 (package E-show): the show editor's Undo offers the newest
// step of the show it was opened for (its root) or of a show inside it;
// other shows' steps wait; show.redo is decision 33 on the same lists. One
// test per path, on the manual clock (d32), with each command's seq given
// when it is made. Every undo and redo here is pressed as the screen would
// press it, from the offer the mine topic publishes for the root
// (sc.undoIn, sc.redoIn), and each press checks that what the command did
// is what was published: the show the offer named and no other changed,
// a refusal answered with the published reason and nothing changed, and
// neither the library's file nor the house touched.

// eshow is a manual rig with a library of invented shows, made by another
// screen: kestrel and quarry, one cue each; marigold and orchard, a cue
// each and then quarry inside. The screen under test has empty lists.
func eshow(t *testing.T) (*rig, *screen) {
	t.Helper()
	r, _, sc := d32(t)
	lib := r.screen("library")
	made := func(name string, inner ...string) {
		lib.do("show.cue.add", "", lib.of(newShow, map[string]any{"pattern": "solid"})).must(t)
		for _, in := range inner {
			lib.do("show.cue.add", "", lib.of(newShow, map[string]any{"pattern": in})).must(t)
		}
		if id := lib.do("show.save", "", lib.saving(newShow, name)).must(t).Look; id != showBase(name) {
			t.Fatalf("%s saved as %s", name, id)
		}
	}
	made("Kestrel")
	made("Quarry")
	made("Marigold", "quarry")
	made("Orchard", "quarry")
	return r, sc
}

// offers is what an editor of this screen's opened for root is offered, as
// the mine topic publishes it.
func (sc *screen) offers(root string) ShowEditOffers {
	ed := sc.r.uiOf().editingTopic(sc.sess())
	if ed == nil {
		return ShowEditOffers{}
	}
	return ed.Offers[root]
}

// libraryState is what a private command must never change: the library's
// file, the library as published (its config) and the house.
type libraryState struct {
	file  []byte
	cfg   *config.Config
	house uint64
}

func (r *rig) libraryState() libraryState {
	b, _ := os.ReadFile(r.dataFile(config.SavedShowsFileName))
	return libraryState{file: b, cfg: r.a.Current().Config, house: r.a.Stack.Version()}
}

// untouched fails unless the library's file, the library and the house are
// as they were before.
func (r *rig) untouched(t *testing.T, was libraryState, what string) {
	t.Helper()
	now := r.libraryState()
	if !bytes.Equal(now.file, was.file) || now.cfg != was.cfg || now.house != was.house {
		t.Fatalf("%s touched the library or the house", what)
	}
}

// undoIn presses Undo in an editor opened for root, as offered.
func (sc *screen) undoIn(t *testing.T, root string) CommandReply {
	t.Helper()
	return sc.pressOffer(t, root, undoList)
}

// redoIn presses Redo in an editor opened for root, as offered.
func (sc *screen) redoIn(t *testing.T, root string) CommandReply {
	t.Helper()
	return sc.pressOffer(t, root, redoList)
}

// pressOffer sends show.undo or show.redo for the offer published for
// root, and checks that the command did what the offer said.
func (sc *screen) pressOffer(t *testing.T, root string, list editList) CommandReply {
	t.Helper()
	name, pub := "show.undo", sc.offers(root).Undo
	if list == redoList {
		name, pub = "show.redo", sc.offers(root).Redo
	}
	if pub == nil {
		t.Fatalf("%s: nothing offered in %s", name, root)
	}
	before, lib := sc.sess().editingOf(), sc.r.libraryState()
	a := sc.do(name, "", map[string]any{"within": root, "step": pub.Step})
	sc.r.untouched(t, lib, name)
	after := sc.sess().editingOf()
	if pub.Refused != nil {
		a.refused(t, pub.Refused.Code)
		if a.err.Text != pub.Refused.Text || a.err.Fix != pub.Refused.Fix {
			t.Fatalf("%s refused %+v, the offer said %+v", name, a.err, pub.Refused)
		}
		if after != before {
			t.Fatalf("a refused %s changed the editing", name)
		}
		return CommandReply{}
	}
	rep := a.must(t)
	if rep.Item != pub.Show {
		t.Fatalf("%s changed %s, the offer said %s", name, rep.Item, pub.Show)
	}
	for k, st := range before.drafts {
		if k != pub.Show && after.drafts[k] != st {
			t.Fatalf("%s of %s changed %s's draft", name, pub.Show, k)
		}
	}
	for k := range after.drafts {
		if k != pub.Show && before.drafts[k] == nil {
			t.Fatalf("%s of %s made a draft of %s", name, pub.Show, k)
		}
	}
	gone := func(es []editStep) bool {
		return !slices.ContainsFunc(es, func(s editStep) bool { return stepRef(s.id) == pub.Step })
	}
	if !gone(after.steps) || slices.ContainsFunc(after.redos, func(r editRedo) bool { return stepRef(r.id) == pub.Step }) {
		t.Fatalf("%s left its entry %s on a list", name, pub.Step)
	}
	return rep
}

// offered fails unless root's Undo offers a step of show with text (and
// nothing when show is "").
func (sc *screen) offered(t *testing.T, root, show, text string) *ShowEditOffer {
	t.Helper()
	o := sc.offers(root).Undo
	switch {
	case show == "" && o != nil:
		t.Fatalf("%s offers %+v, want nothing", root, *o)
	case show == "":
		return nil
	case o == nil:
		t.Fatalf("%s offers nothing, want %s: %s", root, show, text)
	case o.Show != show || o.Text != text:
		t.Fatalf("%s offers %s: %q, want %s: %q", root, o.Show, o.Text, show, text)
	}
	return o
}

// moveCue changes show's i'th cue's start, as the screen shows it.
func (sc *screen) moveCue(t *testing.T, show string, i int, at float64) {
	t.Helper()
	sc.do("show.cue.change", "", sc.of(show, map[string]any{"cue": sc.cueOf(show, i), "at": at})).must(t)
}

// Two unrelated shows: each root is offered its own step and the other's
// waits; then nothing. A draft of the screen's that can't be drawn yet (a
// new show with no cues) vetoes nothing. Read once from the socket.
func TestEShowTwoUnrelatedShows(t *testing.T) {
	t.Parallel()
	r, sc := eshow(t)
	sc.newShowCalled("Untitled") // no cues: can't be drawn yet
	sc.moveCue(t, "kestrel", 0, 2)
	rep := sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	m := sc.mineAt(rep.V, "the offers", func(m *Mine) bool { return m.Editing != nil && m.Editing.Offers["evening"].Undo != nil })
	if o := m.Editing.Offers["kestrel"].Undo; o == nil || o.Show != "kestrel" || o.Text != "solid changed" || o.Name != "Kestrel" || o.Saved {
		t.Fatalf("kestrel's offer, as sent: %+v", o)
	}
	if o := m.Editing.Offers["evening"].Undo; o.Text != "Speed changed" {
		t.Fatalf("evening's offer, as sent: %+v", o)
	}
	sc.undoIn(t, "kestrel")
	sc.offered(t, "kestrel", "", "")
	sc.offered(t, "evening", "evening", "Speed changed")
	if sc.draft("kestrel") != nil || sc.draft("evening") == nil {
		t.Fatal("the undo in kestrel was not kestrel's")
	}
	sc.undoIn(t, "evening")
	sc.offered(t, "evening", "", "")
	// The new show's own step (its name) is still on the list, for its own editor.
	sc.offered(t, newShow, newShow, "New show renamed Untitled")
	_ = r
}

// A show inside a show, the root fixed: steps of the outer and the inner
// show are offered in time order from the root, inside or out, the inner
// one in the inner show's name; the inner show opened alone offers only
// its own.
func TestEShowAShowInsideAShow(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.do("show.set", "", sc.of("marigold", map[string]any{"length": 30.0})).must(t) // M1
	sc.moveCue(t, "quarry", 0, 1)                                                    // Q1, from inside
	sc.do("show.set", "", sc.of("marigold", map[string]any{"speed": 2.0})).must(t)   // M2
	sc.offered(t, "quarry", "quarry", "solid changed")
	sc.offered(t, "marigold", "marigold", "Speed changed")
	sc.undoIn(t, "marigold")
	if o := sc.offered(t, "marigold", "quarry", "solid changed"); o.Name != "Quarry" {
		t.Fatalf("the inner show's step names it: %+v", o)
	}
	sc.undoIn(t, "marigold")
	sc.offered(t, "marigold", "marigold", "Length changed")
	sc.offered(t, "quarry", "", "")
}

// Steps A1, B1, A2: two undos within A leave A as before A1 and B's draft
// exactly as it was after B1.
func TestEShowStepsOfTwoShowsCommute(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.moveCue(t, "evening", 0, 1)
	b1 := sc.draft("evening")
	sc.moveCue(t, "kestrel", 0, 2)
	sc.undoIn(t, "kestrel")
	sc.undoIn(t, "kestrel")
	if sc.draft("kestrel") != nil {
		t.Fatal("kestrel is not as before its first step")
	}
	if got := sc.draft("evening"); got != b1 || showHash(got.spec) != showHash(b1.spec) {
		t.Fatal("evening's draft is not what it was after its step")
	}
	sc.offered(t, "evening", "evening", "dusk changed")
}

// A cue removed so a show leaves the root's scope: the removal is offered
// first, the inner show's steps wait (its own editor reaches them), and
// once the removal is undone they are offered again.
func TestEShowAShowLeavesTheScopeAndComesBack(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "quarry", 0, 1)
	sc.do("show.cue.remove", "", sc.of("marigold", map[string]any{"cue": sc.cueOf("marigold", 1)})).must(t)
	sc.offered(t, "marigold", "marigold", "quarry taken out")
	sc.offered(t, "quarry", "quarry", "solid changed")
	sc.undoIn(t, "marigold")
	sc.offered(t, "marigold", "quarry", "solid changed")
}

// A show placed inside another after its steps were made: the placing is
// offered, and undone, the older steps are out of scope again; the show's
// own editor offers them.
func TestEShowAShowPlacedAfterItsSteps(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.do("show.cue.add", "", sc.of("marigold", map[string]any{"pattern": "kestrel"})).must(t)
	sc.offered(t, "marigold", "marigold", "kestrel added")
	sc.undoIn(t, "marigold")
	sc.offered(t, "marigold", "", "")
	sc.offered(t, "kestrel", "kestrel", "solid changed")
}

// A show used inside two others: its step is offered, as the same step,
// from either and from itself, and undone from one it is gone from all.
func TestEShowAShowInsideTwoOthers(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "quarry", 0, 1)
	m, o, q := sc.offered(t, "marigold", "quarry", "solid changed"), sc.offered(t, "orchard", "quarry", "solid changed"), sc.offered(t, "quarry", "quarry", "solid changed")
	if m.Step != o.Step || o.Step != q.Step {
		t.Fatal("one step, three ids")
	}
	sc.undoIn(t, "orchard")
	for _, root := range []string{"marigold", "orchard", "quarry"} {
		sc.offered(t, root, "", "")
	}
}

// The step that made a draft, undone before a save, leaves no draft; after
// a save, it is offered past the save, leaves the show changed against
// what was saved, and the library is not touched (pressOffer).
func TestEShowAMadeStepBeforeAndAfterASave(t *testing.T) {
	t.Parallel()
	r, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.undoIn(t, "kestrel")
	if sc.draft("kestrel") != nil {
		t.Fatal("undone before a save, the made step left a draft")
	}
	sc.moveCue(t, "kestrel", 0, 3)
	if sc.offered(t, "kestrel", "kestrel", "solid changed").Saved {
		t.Fatal("past the save before a save")
	}
	sc.do("show.save", "", sc.saving("kestrel", "")).must(t)
	if !sc.offered(t, "kestrel", "kestrel", "solid changed").Saved {
		t.Fatal("not past the save after a save")
	}
	sc.undoIn(t, "kestrel")
	lib := showsByID(r.a.Current().Config.ShowsInEffect())
	st := sc.draft("kestrel")
	if st == nil || !unsaved(lib, st) || secs(st.spec.Cues[0].At) != 0 || secs(lib["kestrel"].Cues[0].At) != 3 {
		t.Fatalf("past the save: %+v", st)
	}
}

// A discard is a step of its show; undone, the changes come back; redone,
// they are thrown away again.
func TestEShowADiscardAndItsReturn(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	had := sc.draft("kestrel")
	sc.do("show.discard", "", map[string]any{"show": "kestrel", "expect": draftVersion(had)}).must(t)
	sc.offered(t, "kestrel", "kestrel", "Changes thrown away")
	sc.undoIn(t, "kestrel")
	if st := sc.draft("kestrel"); st == nil || showHash(st.spec) != showHash(had.spec) || slices.Compare(st.cues, had.cues) != 0 {
		t.Fatal("the changes didn't come back")
	}
	if o := sc.offers("kestrel").Redo; o == nil || o.Text != "Changes thrown away" {
		t.Fatalf("the redo: %+v", o)
	}
	sc.redoIn(t, "kestrel")
	if sc.draft("kestrel") != nil {
		t.Fatal("redone, the discard left a draft")
	}
	sc.offered(t, "kestrel", "kestrel", "Changes thrown away")
}

// Saved as new: the new show's steps go to the new id, each keeping its
// id, and the next new show is offered nothing.
func TestEShowASaveAsNewKeepsTheStepsIDs(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "name": "lamp"})).must(t)
	sc.moveCue(t, newShow, 0, 2)
	was := sc.offered(t, newShow, newShow, "lamp changed")
	id := sc.do("show.save", "", sc.saving(newShow, "Lantern walk")).must(t).Look
	now := sc.offered(t, id, id, "lamp changed")
	if now.Step != was.Step || now.Name != "Lantern walk" || !now.Saved {
		t.Fatalf("after the save as new: %+v, was %+v", now, was)
	}
	sc.offered(t, newShow, "", "")
	sc.undoIn(t, id)
	sc.offered(t, id, id, "lamp added")
}

// The loop, the schedule each answer asks a reviewer to force first: take
// quarry out of marigold, then put marigold inside quarry. Undo in
// marigold would put marigold inside itself: refused with the reason,
// naming the show to go to, changing nothing and keeping the step, never
// skipping to an older one. Undone in quarry first, marigold's undo goes
// through, and the step made inside before it is offered next. An
// unrelated show's draft stays as it was throughout.
func TestEShowTheLoopIsRefused(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "quarry", 0, 1) // inside marigold
	sc.moveCue(t, "evening", 0, 1)
	other := sc.draft("evening")
	sc.do("show.cue.remove", "", sc.of("marigold", map[string]any{"cue": sc.cueOf("marigold", 1)})).must(t)
	sc.do("show.cue.add", "", sc.of("quarry", map[string]any{"pattern": "marigold"})).must(t)
	o := sc.offered(t, "marigold", "marigold", "quarry taken out")
	want := ShowEditRefusal{Code: "contains", Text: "Quarry now has Marigold inside it, so this can't be undone: it would put Marigold inside itself.",
		Fix: "Open Quarry and take Marigold out of it first.", Show: "quarry"}
	if o.Refused == nil || *o.Refused != want {
		t.Fatalf("the loop's offer: %+v", o.Refused)
	}
	sc.undoIn(t, "marigold") // refused: nothing changed (pressOffer)
	if again := sc.offered(t, "marigold", "marigold", "quarry taken out"); again.Step != o.Step {
		t.Fatal("the refused step was not kept")
	}
	sc.offered(t, "quarry", "quarry", "marigold added")
	sc.undoIn(t, "quarry")
	if o := sc.offered(t, "marigold", "marigold", "quarry taken out"); o.Refused != nil {
		t.Fatalf("still refused: %+v", o.Refused)
	}
	sc.undoIn(t, "marigold")
	sc.offered(t, "marigold", "quarry", "solid changed")
	sc.undoIn(t, "marigold")
	sc.offered(t, "marigold", "", "")
	if sc.draft("evening") != other {
		t.Fatal("the unrelated show's draft changed")
	}
	sc.offered(t, "evening", "evening", "dusk changed")
}

// fillDrafts gives the session drafts of shows not in the library until it
// holds n, as many screens' work would (made directly: the cap's case
// needs a full map, not the way to it).
func (sc *screen) fillDrafts(n int) {
	s := sc.sess()
	s.cmd.Lock()
	defer s.cmd.Unlock()
	ed := s.editingOf()
	next := &editing{serial: editSerials.Add(1), drafts: maps.Clone(ed.drafts), steps: ed.steps, redos: ed.redos}
	if next.drafts == nil {
		next.drafts = map[string]*draftState{}
	}
	for i := 0; len(next.drafts) < n; i++ {
		key := fmt.Sprintf("filler-%d", i)
		next.drafts[key] = &draftState{key: key, version: draftSerials.Add(1), source: "saved", cues: []string{newPartKey("c")},
			spec: config.Show{ID: key, Name: "Filler", Cues: []config.ShowCue{{Name: "a", Effect: "solid"}}}}
	}
	s.edit.Store(next)
}

// An undo that would bring a draft back past the cap is refused with the
// cap's words, changing nothing and keeping the step; so is a redo.
func TestEShowTheCapIsRefused(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.do("show.discard", "", map[string]any{"show": "kestrel", "expect": draftVersion(sc.draft("kestrel"))}).must(t)
	sc.moveCue(t, "quarry", 0, 1)
	sc.undoIn(t, "quarry") // a redo that would make a draft again
	sc.fillDrafts(maxDrafts)
	cap := tooManyDrafts()
	for _, o := range []*ShowEditOffer{sc.offers("kestrel").Undo, sc.offers("quarry").Redo} {
		if o == nil || o.Refused == nil || o.Refused.Code != "too_many" || o.Refused.Text != cap.Text || o.Refused.Fix != cap.Fix {
			t.Fatalf("the cap's offer: %+v", o)
		}
	}
	step := sc.offers("kestrel").Undo.Step
	sc.undoIn(t, "kestrel")
	sc.redoIn(t, "quarry")
	if sc.offers("kestrel").Undo.Step != step {
		t.Fatal("the refused step was not kept")
	}
}

// A step that is no longer the offer is refused "changed", changing
// nothing: one offered before a newer step of its scope, one already
// undone, one of another root's. A press that names no root or no step is
// a bad request.
func TestEShowAStaleStepIsRefused(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	old := sc.offers("kestrel").Undo.Step
	sc.moveCue(t, "kestrel", 0, 2)
	sc.moveCue(t, "evening", 0, 2)
	before := sc.sess().editingOf()
	for _, f := range []map[string]any{
		{"within": "kestrel", "step": old},
		{"within": "evening", "step": sc.offers("kestrel").Undo.Step},
		{"within": "kestrel", "step": "step-0"},
	} {
		sc.do("show.undo", "", f).refused(t, "changed")
		sc.do("show.redo", "", f).refused(t, "changed")
	}
	for _, f := range []map[string]any{{"within": "kestrel"}, {"step": old}, {}} {
		sc.do("show.undo", "", f).refused(t, "bad_request")
		sc.do("show.redo", "", f).refused(t, "bad_request")
	}
	if sc.sess().editingOf() != before {
		t.Fatal("a refused undo changed something")
	}
	done := sc.undoIn(t, "kestrel").Text
	sc.do("show.undo", "", map[string]any{"within": "kestrel", "step": sc.offers("kestrel").Redo.Step}).refused(t, "changed")
	if done != "Undone: solid changed" {
		t.Fatalf("the undo's answer: %q", done)
	}
}

// Redo, decision 33 on the editor's lists: several undos give several
// redos, newest first, each offered in its root's scope; a redo goes back
// on the undo list with a new id; an undo or a redo keeps the redo list,
// and any other change of the screen's (an edit of any show, a save that
// writes) clears it. A save keeps the undo list. A rehearse is no change.
func TestEShowRedo(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.moveCue(t, "quarry", 0, 1) // inside marigold
	sc.moveCue(t, "kestrel", 0, 2)
	k2 := sc.offers("kestrel").Undo.Step
	sc.undoIn(t, "kestrel")
	sc.undoIn(t, "marigold")
	if o := sc.offers("marigold").Redo; o == nil || o.Show != "quarry" || o.Text != "solid changed" {
		t.Fatalf("marigold's redo: %+v", o)
	}
	if o := sc.offers("kestrel").Redo; o == nil || o.Show != "kestrel" {
		t.Fatalf("kestrel's redo: %+v", o)
	}
	sc.redoIn(t, "kestrel")
	if secs(sc.draft("kestrel").spec.Cues[0].At) != 2 {
		t.Fatal("the redo didn't put back what the undo took")
	}
	if o := sc.offered(t, "kestrel", "kestrel", "solid changed"); o.Step == k2 {
		t.Fatal("a redone step kept its old id")
	}
	sc.do("rehearse", "", map[string]any{"show": "kestrel", "play": true}).must(t)
	if sc.offers("marigold").Redo == nil {
		t.Fatal("a redo or a rehearse cleared another show's redo")
	}
	sc.moveCue(t, "evening", 0, 1) // a change of any show clears every redo
	if sc.offers("marigold").Redo != nil {
		t.Fatal("a change kept the redo list")
	}
	// A redo of a made step makes the draft again; a save that writes
	// clears the redo list and keeps the undo list.
	sc.undoIn(t, "kestrel")
	sc.undoIn(t, "kestrel")
	if sc.draft("kestrel") != nil {
		t.Fatal("the made step left a draft")
	}
	sc.redoIn(t, "kestrel")
	if st := sc.draft("kestrel"); st == nil || secs(st.spec.Cues[0].At) != 1 {
		t.Fatal("the redo of the made step didn't make the draft")
	}
	sc.do("show.save", "", sc.saving("evening", "")).must(t)
	if sc.offers("kestrel").Redo != nil || sc.offers("kestrel").Undo == nil {
		t.Fatal("a save kept the redo list or lost the undo list")
	}
}

// A redo that would put a show inside itself is refused as an undo is.
func TestEShowARedoLoopIsRefused(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.do("show.cue.remove", "", sc.of("marigold", map[string]any{"cue": sc.cueOf("marigold", 1)})).must(t)
	sc.do("show.cue.add", "", sc.of("quarry", map[string]any{"pattern": "marigold"})).must(t)
	sc.undoIn(t, "quarry")
	sc.undoIn(t, "marigold") // quarry inside marigold again
	o := sc.offers("quarry").Redo
	if o == nil || o.Refused == nil || o.Refused.Code != "contains" || o.Refused.Show != "marigold" ||
		o.Refused.Text != "Marigold now has Quarry inside it, so this can't be redone: it would put Quarry inside itself." {
		t.Fatalf("the redo's offer: %+v", o)
	}
	sc.redoIn(t, "quarry")
}

// The cap is per show: steps of a show nobody has open are not pushed out
// by work on another; past it, a show's own oldest step goes.
func TestEShowTheCapOnTheListIsPerShow(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	k := sc.offers("kestrel").Undo.Step
	for i := 0; i <= maxEditUndo; i++ {
		sc.moveCue(t, "evening", 0, float64(i%2+1))
	}
	if o := sc.offers("kestrel").Undo; o == nil || o.Step != k {
		t.Fatal("work on another show pushed out kestrel's step")
	}
	n := 0
	for _, st := range sc.sess().editingOf().steps {
		if st.show == "evening" {
			n++
		}
	}
	if n != maxEditUndo {
		t.Fatalf("evening keeps %d steps", n)
	}
}

// The old shape of show.undo (expect alone), going: the newest step of the
// list, whichever show, as mine.editing.undo and undo_show say; the new
// offers say the same step for its own root.
func TestEShowTheOldShapeUndoesTheNewest(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.moveCue(t, "evening", 0, 1)
	ed := sc.r.uiOf().editingTopic(sc.sess())
	if ed.Undo == nil || *ed.Undo != "dusk changed" || *ed.UndoShow != "evening" || ed.Offers["evening"].Undo.Text != *ed.Undo {
		t.Fatalf("the old fields: %v %v", ed.Undo, ed.UndoShow)
	}
	lib := sc.r.libraryState()
	if rep := sc.do("show.undo", "", map[string]any{"expect": sc.undoShown()}).must(t); rep.Item != "evening" || rep.Text != "Undone: dusk changed" {
		t.Fatalf("the old shape undid %+v", rep)
	}
	sc.r.untouched(t, lib, "the old shape")
	if sc.draft("evening") != nil || sc.draft("kestrel") == nil {
		t.Fatal("the old shape didn't undo the newest step")
	}
	sc.do("show.undo", "", map[string]any{"expect": "e0"}).refused(t, "changed")
}

// The words: what each kind of step the editor makes did, as Undo offers
// it, and as Redo offers it once undone (what the redo will apply is what
// the step did); redone, the step says the same again.
func TestEShowEachKindOfStepIsSaid(t *testing.T) {
	t.Parallel()
	_, sc := eshow(t)
	ev := func(f map[string]any) map[string]any { return sc.of("evening", f) }
	act := func(i int) string { return sc.draft("evening").acts[i] }
	for _, c := range []struct {
		do   func()
		want string
	}{
		{func() { sc.do("show.set", "", ev(map[string]any{"name": "Evening glow"})).must(t) }, "Evening renamed Evening glow"},
		{func() { sc.do("show.set", "", ev(map[string]any{"length": 40.0, "speed": 2.0})).must(t) }, "Length and speed changed"},
		{func() { sc.do("show.set", "", ev(map[string]any{"loop": true})).must(t) }, "Ending changed"},
		{func() { sc.do("show.cue.add", "", ev(map[string]any{"pattern": "solid", "name": "lamp"})).must(t) }, "lamp added"},
		{func() {
			sc.do("show.cue.move", "", ev(map[string]any{"cue": sc.cueOf("evening", 5), "before": sc.cueOf("evening", 0)})).must(t)
		}, "lamp moved"},
		{func() { sc.moveCue(t, "evening", 0, 4) }, "lamp changed"},
		{func() {
			sc.do("show.cue.change", "", ev(map[string]any{"cue": sc.cueOf("evening", 0), "brightness": 0.5})).must(t)
		}, "lamp changed: Brightness 50%"},
		{func() {
			sc.do("show.cue.change", "", ev(map[string]any{"cue": sc.cueOf("evening", 0), "brightness": 1.0})).must(t)
		}, "lamp changed: Brightness 100%"},
		{func() {
			sc.do("show.cue.change", "", ev(map[string]any{"cue": sc.cueOf("evening", 0), "name": "lumen", "brightness": 0.7})).must(t)
		}, "lumen changed"},
		{func() {
			sc.do("show.cue.change", "", ev(map[string]any{"cue": sc.cueOf("evening", 0), "name": "lamp"})).must(t)
		}, "lumen renamed lamp"},
		{func() {
			sc.do("show.cue.change", "", ev(map[string]any{"cue": sc.cueOf("evening", 0), "name": "lantern"})).must(t)
		}, "lamp renamed lantern"},
		{func() { sc.do("show.cue.remove", "", ev(map[string]any{"cue": sc.cueOf("evening", 0)})).must(t) }, "lantern taken out"},
		{func() { sc.do("show.act.add", "", ev(map[string]any{"name": "Opening", "at": 0.0})).must(t) }, "Act Opening added"},
		{func() { sc.do("show.act.add", "", ev(map[string]any{"name": "Act 2", "at": 20.0})).must(t) }, "Act 2 added"},
		{func() { sc.do("show.act.change", "", ev(map[string]any{"act": act(0), "for": 10.0})).must(t) }, "Act Opening changed"},
		{func() { sc.do("show.act.change", "", ev(map[string]any{"act": act(0), "name": "Prelude"})).must(t) }, "Act Opening renamed Prelude"},
		{func() { sc.do("show.act.remove", "", ev(map[string]any{"act": act(0)})).must(t) }, "Act Prelude taken out"},
		{func() {
			sc.do("show.discard", "", map[string]any{"show": "evening", "expect": draftVersion(sc.draft("evening"))}).must(t)
		}, "Changes thrown away"},
	} {
		c.do()
		sc.offered(t, "evening", "evening", c.want)
		sc.undoIn(t, "evening")
		if o := sc.offers("evening").Redo; o == nil || o.Text != c.want {
			t.Fatalf("%q: the redo says %+v", c.want, o)
		}
		sc.redoIn(t, "evening")
		sc.offered(t, "evening", "evening", c.want)
	}
}

// editWords and actLabel, as a table: an act's label never says act twice.
func TestEShowTheWords(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		kind, name string
		more       []string
		want       string
	}{
		{wName, "Dusk walk", []string{"Night walk"}, "Dusk walk renamed Night walk"},
		{wSettings, "", []string{"length"}, "Length changed"},
		{wSettings, "", []string{"name", "length", "ending"}, "Name, length and ending changed"},
		{wCueAdd, "lamp", nil, "lamp added"},
		{wCueMove, "lamp", nil, "lamp moved"},
		{wCueSet, "lamp", nil, "lamp changed"},
		{wCueName, "lamp", []string{"lantern"}, "lamp renamed lantern"},
		{wCueLevel, "lamp", []string{"70%"}, "lamp changed: Brightness 70%"},
		{wCueOut, "lamp", nil, "lamp taken out"},
		{wActAdd, "Opening", nil, "Act Opening added"},
		{wActAdd, "Act 3", nil, "Act 3 added"},
		{wActSet, "Second act", nil, "Second act changed"},
		{wActName, "ACT-ONE", []string{"Prologue"}, "ACT-ONE renamed Prologue"},
		{wActOut, "Actors", nil, "Act Actors taken out"},
		{wDiscard, "Evening", nil, "Changes thrown away"},
	} {
		if got := editWords(c.kind, c.name, c.more...); got != c.want {
			t.Errorf("%s %q: %q, want %q", c.kind, c.name, got, c.want)
		}
	}
}
