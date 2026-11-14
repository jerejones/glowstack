// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

func TestReviewerSaveAsUndoIdentity(t *testing.T) {
	_, _, s := d32(t)
	s.do("show.set", "", s.of("evening", map[string]any{"speed": 2.0})).must(t)
	id := s.do("show.save", "", s.saving("evening", "Copy")).must(t).Look
	s.do("show.undo", "", map[string]any{"expect": s.undoShown()}).must(t)
	s.do("show.set", "", s.of(id, map[string]any{"name": "Copy edited"})).must(t)
	if s.draft("evening") != nil || s.draft(id).spec.Name != "Copy edited" {
		t.Fatalf("edit after save-as/undo went to old identity: old=%+v copy=%+v", s.draft("evening"), s.draft(id))
	}
}

func TestReviewerEmptySaveMark(t *testing.T) {
	r, _, s := d32(t)
	fields := s.of("evening", map[string]any{"speed": 2.0})
	before := s.req("")
	s.do("show.save", "", s.saving("evening", "")).must(t)
	ans := r.send("show.set", before, fields).must(t)
	if !ans.Skipped || s.draft("evening") != nil {
		t.Fatalf("empty save allowed older change: %+v", ans)
	}
}

func TestReviewerCrossVersionFirstChanges(t *testing.T) {
	r, _, a := d32(t)
	b := r.screen("B")
	stale := a.of("evening", map[string]any{"cue": a.cueOf("evening", 0), "at": 9.0})
	first := a.req("")
	b.do("show.cue.move", "", b.of("evening", map[string]any{"cue": b.cueOf("evening", 0)})).must(t)
	b.do("show.save", "", b.saving("evening", "")).must(t)
	a.do("show.set", "", a.of("evening", map[string]any{"name": "Fresh view"})).must(t)
	before := a.draft("evening")
	ans := r.send("show.cue.change", first, stale)
	if ans.status == 200 && a.draft("evening") != before {
		t.Fatalf("old cue-1 retargeted to %q: %+v", a.draft("evening").spec.Cues[0].Name, ans)
	}
}

func TestReviewerPublishedOuterOverlay(t *testing.T) {
	r, _, a := d32(t)
	b := r.screen("B")
	inner, outer := innerOuter(t, b)
	a.do("show.set", "", a.of(inner, map[string]any{"speed": 4.0})).must(t)
	u := r.uiOf()
	cp, bad := u.asHad(r.a.Current(), a.sess().editingOf(), outer)
	if bad != nil {
		t.Fatal(bad)
	}
	var published ShowView
	for _, v := range u.showsTopic().Shows {
		if v.Show == outer {
			published = v
		}
	}
	for _, v := range u.editingTopic(a.sess()).Shows {
		if v.Show == outer {
			published = v
		}
	}
	if published.Drawn != cp.Version {
		t.Fatalf("wire outer says drawn=%s saved=%s, actual rehearsal=%s", published.Drawn, published.Saved.Version, cp.Version)
	}
}

func TestReviewerSaveCannotEraseUnseenActs(t *testing.T) {
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("show.set", "", a.of("evening", map[string]any{"speed": 2.0})).must(t)
	save := a.saving("evening", "")
	b.do("show.act.add", "", b.of("evening", map[string]any{"name": "Other work", "at": 1.0})).must(t)
	b.do("show.save", "", b.saving("evening", "")).must(t)
	a.do("show.save", "", save).refused(t, "changed")
}

func TestReviewerActEditMovesRehearsalStep(t *testing.T) {
	_, _, a := d32(t)
	a.do("show.act.add", "", a.of("evening", map[string]any{"name": "First", "at": 10.0})).must(t)
	a.do("rehearse", "", map[string]any{"show": "evening", "at": 0.0}).must(t)
	a.do("show.act.change", "", a.of("evening", map[string]any{"act": a.draft("evening").acts[0], "at": 20.0})).must(t)
	a.do("rehearse", "", map[string]any{"show": "evening", "step": 1}).must(t)
	pos := a.r.uiOf().rehearsalAt(a.sess(), a.slot())
	if pos.at != 20 {
		t.Fatalf("step after act moved: %v, want 20", pos.at)
	}
}

func TestReviewerRehearsalSlotWholeOrder(t *testing.T) {
	r, _, a := d32(t)
	a.do("rehearse", "", map[string]any{"show": "evening"}).must(t)
	older, newer := a.req(""), a.req("")
	r.send("rehearse", newer, map[string]any{"show": "evening", "at": 5.0}).must(t)
	ans := r.send("rehearse", older, map[string]any{"show": newShow, "play": true}).must(t)
	if !ans.Skipped || a.slot().show != "evening" {
		t.Fatalf("older reaim won: reply=%+v slot=%s", ans, a.slot().show)
	}
}

func TestReviewerCrossedCueMoves(t *testing.T) {
	r, _, a := d32(t)
	older, newer := a.req(""), a.req("")
	one, two := a.cueOf("evening", 0), a.cueOf("evening", 1)
	oldFields := a.of("evening", map[string]any{"cue": one, "before": two})
	newFields := a.of("evening", map[string]any{"cue": one})
	r.send("show.cue.move", newer, newFields).must(t)
	r.send("show.cue.move", older, oldFields).must(t)
	keys := a.draft("evening").cues
	if keys[len(keys)-1] != one {
		t.Fatalf("old move wins: %v", keys)
	}
}

func TestReviewerSavedIDCannotBeNewSlot(t *testing.T) {
	_, _, a := d32(t)
	a.do("show.cue.add", "", a.of(newShow, map[string]any{"pattern": "solid"})).must(t)
	id := a.do("show.save", "", a.saving(newShow, "New")).must(t).Look
	if id == newShow {
		t.Fatalf("saved id %q collides with unsaved slot", id)
	}
}
