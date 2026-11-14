// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// E-show review 1: the reviewer's three reproductions (TestAstra…, as
// written, with gofmt), and the cases each fix adds beside them.

// M1: another session's library save crossing the gap between an undo's
// graph check and its commit. The undo is held just before its commit,
// the save completes, and the undo is released: refused, nothing changed,
// the step kept, and no loop in the overlay.
func TestAstraForeignSaveDuringUndo(t *testing.T) {
	r, sc := eshow(t)
	sc.do("show.cue.remove", "", sc.of("marigold", map[string]any{"cue": sc.cueOf("marigold", 1)})).must(t)
	sc.do("show.save", "", sc.saving("marigold", "")).must(t)
	foreign := r.screen("foreign")
	foreign.do("show.cue.add", "", foreign.of("quarry", map[string]any{"pattern": "marigold"})).must(t)
	o := sc.offers("marigold").Undo
	before, mark := sc.sess().editingOf(), markOf(sc, "marigold")
	release, done := heldAtCommit(t, sc, "show.undo", map[string]any{"within": "marigold", "step": o.Step})
	foreign.do("show.save", "", foreign.saving("quarry", "")).must(t)
	lib := r.libraryState()
	release()
	result := <-done
	r.untouched(t, lib, "private undo after foreign save")
	all := overlay(r.a.Current().Config, sc.sess().editingOf())
	cycle := containsShow(all, "quarry", "marigold") && containsShow(all, "marigold", "quarry")
	t.Logf("undo status=%d reply=%+v cycle=%v editing unchanged=%v", result.status, result.reply, cycle, sc.sess().editingOf() == before)
	if cycle || result.status == 200 || sc.sess().editingOf() != before {
		t.Fatal("foreign save between offer check and commit bypassed loop refusal")
	}
	// Refused "changed", recording nothing; the offer, read again, is the
	// same step, now refused for the loop.
	if result.err.Code != "changed" || markOf(sc, "marigold") != mark {
		t.Fatalf("the crossed undo: %+v, mark %d (was %d)", result.err, markOf(sc, "marigold"), mark)
	}
	if again := sc.offers("marigold").Undo; again.Step != o.Step || again.Refused == nil || again.Refused.Code != "contains" {
		t.Fatalf("after the crossed undo: %+v", again)
	}
}

// M1 for a redo: the same crossing, held at a redo's commit.
func TestEShowAForeignSaveDuringARedo(t *testing.T) {
	r, sc := eshow(t)
	sc.do("show.cue.add", "", sc.of("marigold", map[string]any{"pattern": "kestrel"})).must(t)
	sc.undoIn(t, "marigold")
	foreign := r.screen("foreign")
	foreign.do("show.cue.add", "", foreign.of("kestrel", map[string]any{"pattern": "marigold"})).must(t)
	o := sc.offers("marigold").Redo
	if o == nil || o.Refused != nil {
		t.Fatalf("the redo before the save: %+v", o)
	}
	before := sc.sess().editingOf()
	release, done := heldAtCommit(t, sc, "show.redo", map[string]any{"within": "marigold", "step": o.Step})
	foreign.do("show.save", "", foreign.saving("kestrel", "")).must(t)
	release()
	result := <-done
	if result.status == 200 || result.err.Code != "changed" || sc.sess().editingOf() != before {
		t.Fatalf("the crossed redo: %d %+v", result.status, result.err)
	}
	if again := sc.offers("marigold").Redo; again.Step != o.Step || again.Refused == nil || again.Refused.Code != "contains" {
		t.Fatalf("after the crossed redo: %+v", again)
	}
}

// M2: a redo of a discard is an end, as the discard was: a change pressed
// before the redo and arriving after it is skipped and makes nothing.
func TestAstraRedoDiscardNewMark(t *testing.T) {
	r, _, sc := d32(t)
	sc.newShowCalled("Sample")
	sc.do("show.discard", "", map[string]any{"show": newShow, "expect": draftVersion(sc.draft(newShow))}).must(t)
	sc.undoIn(t, newShow)
	delayed := sc.req("")
	fields := sc.of(newShow, map[string]any{"speed": 2.0})
	sc.redoIn(t, newShow)
	mark := markOf(sc, newShow)
	rep := r.send("show.set", delayed, fields).must(t)
	t.Logf("discard mark=%d delayed seq=%d redo seq=%d skipped=%v draft resurrected=%v", mark, delayed.Seq, sc.seq, rep.Skipped, sc.draft(newShow) != nil)
	if !rep.Skipped || sc.draft(newShow) != nil {
		t.Fatal("redo discard let a pre-redo change recreate the discarded new show")
	}
	if mark != sc.seq {
		t.Fatalf("the redo's mark is %d, its seq %d", mark, sc.seq)
	}
}

// M2's other cases: a redo of a discard refused at its commit (the
// library moved under it) records no mark; an undo that leaves no draft
// is not an end (decision 32, item 3 names a save and a discard), so a
// change pressed before it and arriving after it is done, as a change of
// its own, and is a step of its own.
func TestEShowWhatEndsAShowsWork(t *testing.T) {
	r, sc := eshow(t)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.do("show.discard", "", map[string]any{"show": "kestrel", "expect": draftVersion(sc.draft("kestrel"))}).must(t)
	sc.undoIn(t, "kestrel")
	was := markOf(sc, "kestrel")
	foreign := r.screen("foreign")
	foreign.do("show.set", "", foreign.of("evening", map[string]any{"speed": 2.0})).must(t)
	release, done := heldAtCommit(t, sc, "show.redo", map[string]any{"within": "kestrel", "step": sc.offers("kestrel").Redo.Step})
	foreign.do("show.save", "", foreign.saving("evening", "")).must(t)
	release()
	if a := <-done; a.status == 200 || a.err.Code != "changed" || markOf(sc, "kestrel") != was || sc.draft("kestrel") == nil {
		t.Fatalf("the crossed redo of a discard: %d %+v, mark %d (was %d)", a.status, a.err, markOf(sc, "kestrel"), was)
	}

	_, sc2 := eshow(t)
	pressed := sc2.req("")
	fields := sc2.of("quarry", map[string]any{"speed": 3.0}) // as the screen showed it: no draft
	sc2.moveCue(t, "quarry", 0, 1)
	sc2.undoIn(t, "quarry") // the made step: no draft
	rep := r2send(sc2, pressed, fields)
	if rep.Skipped || sc2.draft("quarry") == nil || secs(sc2.draft("quarry").spec.Cues[0].At) != 0 {
		t.Fatalf("the change pressed before the undo: %+v", rep)
	}
	sc2.offered(t, "quarry", "quarry", "Speed changed")
}

// r2send sends a request made earlier from sc, as it would arrive late.
func r2send(sc *screen, req CommandRequest, fields map[string]any) CommandReply {
	sc.r.t.Helper()
	return sc.r.send("show.set", req, fields).must(sc.r.t)
}

// M3: a redo's words say what it will apply. A new show called Pilot,
// renamed Revised, saved as new as Published: the rename undone, the redo
// puts back Published, and says so; the step it puts back says what the
// redo did, through a second round.
func TestAstraRedoWordsAfterSaveAsNew(t *testing.T) {
	_, sc := eshow(t)
	sc.newShowCalled("Pilot")
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
	sc.do("show.set", "", sc.of(newShow, map[string]any{"name": "Revised"})).must(t)
	id := sc.do("show.save", "", sc.saving(newShow, "Published")).must(t).Look
	sc.offered(t, id, id, "Pilot renamed Published")
	sc.undoIn(t, id)
	offer := sc.offers(id).Redo
	rep := sc.redoIn(t, id)
	t.Logf("offered=%q applied name=%q reply=%q", offer.Text, sc.draft(id).spec.Name, rep.Text)
	if offer.Text != "Pilot renamed Published" {
		t.Fatal("redo words do not describe the snapshot it applies")
	}
	if rep.Text != "Redone: Pilot renamed Published" || sc.draft(id).spec.Name != "Published" {
		t.Fatalf("the redo did %q, leaving %q", rep.Text, sc.draft(id).spec.Name)
	}
	for round := 0; round < 2; round++ {
		sc.offered(t, id, id, "Pilot renamed Published")
		sc.undoIn(t, id)
		if sc.draft(id).spec.Name != "Pilot" {
			t.Fatalf("round %d: the undo left %q", round, sc.draft(id).spec.Name)
		}
		if o := sc.offers(id).Redo; o == nil || o.Text != "Pilot renamed Published" {
			t.Fatalf("round %d: the redo says %+v", round, o)
		}
		sc.redoIn(t, id)
	}
}

// S1: the reviewer's benchmark of the offers' publication: 16 drafts with
// 50 steps each, in a library of n one-cue shows.
func BenchmarkAstraOffers(b *testing.B) {
	for _, n := range []int{32, 128, 512} {
		b.Run(fmt.Sprint(n), func(b *testing.B) {
			cfg := &config.Config{}
			ed := &editing{drafts: map[string]*draftState{}}
			for i := 0; i < n; i++ {
				id := fmt.Sprintf("sample-%d", i)
				s := config.Show{ID: id, Name: id, Cues: []config.ShowCue{{Effect: "solid"}}}
				cfg.Shows = append(cfg.Shows, s)
				if i < 16 {
					st := &draftState{key: id, spec: s}
					ed.drafts[id] = st
					for j := 0; j < 50; j++ {
						ed.steps = append(ed.steps, editStep{id: uint64(i*50 + j + 1), show: id, before: st, op: editOp{kind: wSettings, fields: []string{"length"}}})
					}
				}
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				editOffers(cfg, ed)
			}
		})
	}
}

// writesListed is how many writes the marking point has listed for the
// hub (decision 34's touches), published or not.
func writesListed(u *ui) int {
	u.hub.mu.Lock()
	defer u.hub.mu.Unlock()
	return len(u.hub.pending) + len(u.hub.touched) + int(u.hub.dropped)
}

// Decision 34 (K2d): the editor's private changes (an edit, an undo, a
// redo, a discard) list no touch: they change only this session's own
// state, which no other screen is sent, and nothing but this session's
// commands changes it. A save is a library write and is listed.
func TestEShowPrivateChangesListNoTouch(t *testing.T) {
	_, sc := eshow(t)
	u := sc.r.uiOf()
	was := writesListed(u)
	sc.moveCue(t, "kestrel", 0, 1)
	sc.undoIn(t, "kestrel")
	sc.redoIn(t, "kestrel")
	sc.do("show.discard", "", map[string]any{"show": "kestrel", "expect": draftVersion(sc.draft("kestrel"))}).must(t)
	sc.undoIn(t, "kestrel")
	if n := writesListed(u); n != was {
		t.Fatalf("private changes listed %d writes", n-was)
	}
	sc.do("show.save", "", sc.saving("kestrel", "")).must(t)
	if writesListed(u) == was {
		t.Fatal("a save listed no write")
	}
}

// Review 2, M3: the reviewer's schedule, kept as written (with gofmt): a
// first change renaming saved quarry undone, another screen renaming it
// and saving, the redo: the undo step it returns says what the redo did.
func TestAstraSecondReturnedUndoMustDescribeRedo(t *testing.T) {
	r, sc := eshow(t)
	sc.do("show.set", "", sc.of("quarry", map[string]any{"name": "Revised"})).must(t)
	sc.undoIn(t, "quarry")
	foreign := r.screen("other")
	foreign.do("show.set", "", foreign.of("quarry", map[string]any{"name": "Elsewhere"})).must(t)
	foreign.do("show.save", "", foreign.saving("quarry", "")).must(t)
	o := sc.offers("quarry").Redo
	if o.Text != "Elsewhere renamed Revised" {
		t.Fatalf("redo %+v", o)
	}
	sc.redoIn(t, "quarry")
	t.Logf("redo=%q; returned undo=%q", o.Text, sc.offers("quarry").Undo.Text)
	if got := sc.offers("quarry").Undo.Text; got != o.Text {
		t.Fatalf("returned undo says %q; redo actually did %q", got, o.Text)
	}
	sc.undoIn(t, "quarry")
	t.Logf("second undo draft=%+v, redo=%+v", sc.draft("quarry"), sc.offers("quarry").Redo)
}

// Review 2, M3, through another round: each undo's answer says what it
// did and leaves what it said (no draft, so the library's Elsewhere, never
// the old snapshot's Quarry); each redo likewise.
func TestEShowTheReturnedStepThroughAnotherRound(t *testing.T) {
	r, sc := eshow(t)
	sc.do("show.set", "", sc.of("quarry", map[string]any{"name": "Revised"})).must(t)
	sc.offered(t, "quarry", "quarry", "Quarry renamed Revised")
	sc.undoIn(t, "quarry")
	foreign := r.screen("other")
	foreign.do("show.set", "", foreign.of("quarry", map[string]any{"name": "Elsewhere"})).must(t)
	foreign.do("show.save", "", foreign.saving("quarry", "")).must(t)
	shown := func() string {
		if st := sc.draft("quarry"); st != nil {
			return st.spec.Name
		}
		return showsByID(r.a.Current().Config.ShowsInEffect())["quarry"].Name
	}
	for round := 0; round < 2; round++ {
		if rep := sc.redoIn(t, "quarry"); rep.Text != "Redone: Elsewhere renamed Revised" || shown() != "Revised" {
			t.Fatalf("round %d: the redo did %q, showing %q", round, rep.Text, shown())
		}
		sc.offered(t, "quarry", "quarry", "Elsewhere renamed Revised")
		if rep := sc.undoIn(t, "quarry"); rep.Text != "Undone: Elsewhere renamed Revised" || shown() != "Elsewhere" || sc.draft("quarry") != nil {
			t.Fatalf("round %d: the undo did %q, showing %q", round, rep.Text, shown())
		}
		if o := sc.offers("quarry").Redo; o == nil || o.Text != "Elsewhere renamed Revised" {
			t.Fatalf("round %d: the redo offered %+v", round, o)
		}
	}
}
