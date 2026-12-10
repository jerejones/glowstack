// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
)

// Only instrumentation: pause built between its input snapshot and its state load.
func TestReview2OldSnapshotCannotReplaceCommand(t *testing.T) {
	r, _, sc := d32(t)
	sc.do("rehearse", "", map[string]any{"show": "evening", "at": 1.0}).must(t)
	u, s := r.uiOf(), sc.sess()
	inside, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	hook := func() { close(inside); <-release }
	u.hooks.reviewSnapshot.Store(&hook)
	go func() { u.built(s, sc.slot()); close(done) }()
	<-inside
	u.hooks.reviewSnapshot.Store(nil)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 3.0})).must(t)
	want := sc.slot().state.Load()
	close(release)
	<-done
	got := sc.slot().state.Load()
	if got.ed != want.ed || got.version != want.version {
		t.Fatalf("old reader replaced command: speed got=%v want=%v, ed matches=%v, version got=%s want=%s", got.spec.Speed, want.spec.Speed, got.ed == want.ed, got.version, want.version)
	}
}

func BenchmarkReview2MeasuredSlotHold(b *testing.B) {
	a := largeHouse(b)
	u := &ui{app: a, log: slog.New(slog.DiscardHandler), sessions: newSessions(time.Now)}
	s := u.sessions.create("desk", "")
	r := u.newRehearsal(s, "almanac")
	s.rehearsal.Store(r)
	u.built(s, r)
	lib := showsByID(a.Current().Config.ShowsInEffect())
	orig := fromLibrary(a.Current().Config, lib, "almanac")
	n := 0
	var held time.Duration
	b.ReportAllocs()
	for b.Loop() {
		st := *orig
		st.spec = cloneShow(orig.spec)
		speed := 1.0 + float64(n%2)
		st.spec.Speed = &speed
		ed := noEditing.with("almanac", &st, nil)
		notify, err := a.Change(nil, func(h *app.House) error {
			x := &run{u: u, s: s, h: h}
			start := time.Now()
			x.stageEditing(ed)
			held += time.Since(start)
			return nil
		})
		if err != nil {
			b.Fatal(err)
		}
		notify()
		n++
	}
	b.ReportMetric(float64(held.Nanoseconds())/float64(n), "slot-held-ns/op")
}

func TestReview2OuterSaveWithConcurrentInner(t *testing.T) {
	for _, dirty := range []bool{false, true} {
		t.Run(map[bool]string{false: "inner_not_written", true: "inner_written"}[dirty], func(t *testing.T) {
			r, _, a := d32(t)
			b := r.screen("B")
			inner, outer := innerOuter(t, b)
			a.do("show.set", "", a.of(outer, map[string]any{"speed": 2.0})).must(t)
			if dirty {
				a.do("show.set", "", a.of(inner, map[string]any{"speed": 3.0})).must(t)
			}
			save := a.saving(outer, "")
			b.do("show.act.add", "", b.of(inner, map[string]any{"name": "Other screen", "at": 1.0})).must(t)
			b.do("show.save", "", b.saving(inner, "")).must(t)
			ans := a.do("show.save", "", save)
			if dirty {
				ans.refused(t, "changed")
			} else {
				ans.must(t)
			}
			lib := showsByID(r.a.Current().Config.ShowsInEffect())
			if len(lib[inner].Acts) != 1 {
				t.Fatal("inner lost")
			}
		})
	}
}

func TestReview2UndoThenFirstChangeKeys(t *testing.T) {
	r, _, a := d32(t)
	key := a.cueOf("evening", 0)
	a.do("show.set", "", a.of("evening", map[string]any{"speed": 2.0})).must(t)
	a.do("show.undo", "", map[string]any{"expect": a.undoShown()}).must(t)
	if a.draft("evening") != nil {
		t.Fatal("draft remains")
	}
	a.do("show.cue.change", "", a.of("evening", map[string]any{"cue": key, "at": 2.0})).must(t)
	a.do("show.undo", "", map[string]any{"expect": a.undoShown()}).must(t)
	b := r.screen("B")
	b.do("show.cue.move", "", b.of("evening", map[string]any{"cue": b.cueOf("evening", 0)})).must(t)
	b.do("show.save", "", b.saving("evening", "")).must(t)
	a.do("show.cue.change", "", a.of("evening", map[string]any{"cue": key, "at": 3.0})).refused(t, "not_found")
}

func TestReview2EditorContract(t *testing.T) {
	r, _, a := d32(t)
	b := r.screen("B")
	inner, outer := innerOuter(t, b)
	a.do("show.act.add", "", a.of(inner, map[string]any{"name": "Private act", "at": 1.0})).must(t)
	u := r.uiOf()
	var view ShowView
	for _, v := range u.editingTopic(a.sess()).Shows {
		if v.Show == outer {
			view = v
		}
	}
	gate := !view.Changed && view.Drawn == view.Saved.Version
	t.Logf("report's outer Put on gate with dirty inner act: %v", gate)
	if !gate {
		t.Fatal("probe no longer reproduces contract mismatch")
	}
	a.do("show.put_on", "", map[string]any{"show": outer, "expect": view.Saved.Version}).refused(t, "unsaved")
	ans := a.do("show.save", "", a.saving(outer, "")).must(t)
	t.Logf("save named %s, returns ids=%v look=%s", outer, ans.IDs, ans.Look)
	for _, v := range u.showsTopic().Shows {
		if v.Show == newShow {
			t.Fatal("new slot now published")
		}
	}
	t.Log("no :new view in the shows topic")
}

// WP19b review 2, M2, the swap's other schedules. Two readers that loaded
// one state: the first to finish puts its build in place, the other's
// compare-and-swap fails and it uses the first's. And a reader held after
// its load while a command changes a cue's speed on a playing rehearsal:
// the command's state, anchored at its moment, stays in place, and the
// same moment draws the same before and after the change.
func TestReview2TheSwapsOtherSchedules(t *testing.T) {
	t.Run("two readers from one state", func(t *testing.T) {
		r, _, sc := d32(t)
		sc.do("rehearse", "", map[string]any{"show": "evening", "at": 1.0}).must(t)
		u, s := r.uiOf(), sc.sess()
		s.edit.Store(s.editingOf().with("", nil, nil)) // every reader now builds again
		inside, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
		hook := func() { close(inside); <-release }
		u.hooks.reviewSnapshot.Store(&hook)
		go func() { u.built(s, sc.slot()); close(done) }()
		<-inside
		u.hooks.reviewSnapshot.Store(nil)
		u.built(s, sc.slot())
		first := sc.slot().state.Load()
		close(release)
		<-done
		if sc.slot().state.Load() != first {
			t.Fatal("the second reader's build replaced the first's")
		}
	})
	t.Run("a playing speed change, a reader held", func(t *testing.T) {
		r, clk, sc := d32(t)
		sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "chase", "place": "porch",
			"settings": map[string]any{"speed": "2 m/s", "spacing": "3 m", "tail": "1 m"}})).must(t)
		cue := sc.cueOf(newShow, 0)
		sc.do("rehearse", "", map[string]any{"show": newShow, "at": 4.0, "play": true}).must(t)
		clk.Advance(1500 * time.Millisecond) // playing: the rehearsal is at 5.5 s
		u, s := r.uiOf(), sc.sess()
		before := sc.ownFrame(newShow).RGB
		inside, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
		hook := func() { close(inside); <-release }
		u.hooks.reviewSnapshot.Store(&hook)
		s.edit.Store(s.editingOf().with("", nil, nil))
		go func() { u.built(s, sc.slot()); close(done) }()
		<-inside
		u.hooks.reviewSnapshot.Store(nil)
		sc.do("show.cue.change", "", sc.of(newShow, map[string]any{"cue": cue, "settings": map[string]any{"speed": "-3 m/s"}})).must(t)
		want := sc.slot().state.Load()
		close(release)
		<-done
		if got := sc.slot().state.Load(); got.version != want.version || got.ed != s.editingOf() {
			t.Fatalf("the held reader's build replaced the command's: version %s, want %s", got.version, want.version)
		}
		if after := sc.ownFrame(newShow).RGB; !bytes.Equal(after, before) {
			t.Fatal("the speed change wasn't anchored at its moment: the same moment draws differently")
		}
		clk.Advance(time.Second)
		if moved := sc.ownFrame(newShow).RGB; bytes.Equal(moved, before) {
			t.Fatal("the rehearsal didn't play: the test draws nothing")
		}
	})
}

// BenchmarkShowEditHoldsTheHouse is how long a show edit holds the
// house's locks on the largest fictional show (the 30-act one), with a
// rehearsal of it: the whole handler's work inside App.Change, the
// change's validation (asHad) and the rehearsal's build (stageEditing)
// together, as house-held-ns/op. (BenchmarkReview2MeasuredSlotHold, the
// reviewer's, times the rehearsal's build alone.) The ruling on WP19b
// review 2's M1 records this; taking it out of the house's transaction is
// package E-private's.
func BenchmarkShowEditHoldsTheHouse(b *testing.B) {
	a := largeHouse(b)
	u := &ui{app: a, log: slog.New(slog.DiscardHandler), sessions: newSessions(time.Now)}
	s := u.sessions.create("desk", "")
	r := u.newRehearsal(s, "almanac")
	s.rehearsal.Store(r)
	u.built(s, r)
	lib := showsByID(a.Current().Config.ShowsInEffect())
	orig := fromLibrary(a.Current().Config, lib, "almanac")
	n := 0
	var held time.Duration
	b.ReportAllocs()
	for b.Loop() {
		speed := 1.0 + float64(n%2)
		notify, err := a.Change(nil, func(h *app.House) error {
			start := time.Now()
			x := &run{u: u, s: s, h: h}
			spec := cloneShow(orig.spec)
			spec.Speed = &speed
			d := &drafting{ed: s.editingOf(), st: orig, obj: "show/almanac/"}
			if bad := x.changeDraft(d, spec, orig.cues, orig.acts, editOp{kind: wSettings, fields: []string{"speed"}}); bad != nil {
				b.Fatal(bad.Text)
			}
			held += time.Since(start)
			return nil
		})
		if err != nil {
			b.Fatal(err)
		}
		notify()
		n++
	}
	b.ReportMetric(float64(held.Nanoseconds())/float64(n), "house-held-ns/op")
}

// WP19b review 2, S1: what the editor reads. An outer show this screen has
// not changed, whose inner show has an act-only change here, is published
// Unsaved (its Drawn still equals its saved version: acts draw nothing),
// and Put on of it is refused; the save of it writes the inner show and
// names the outer as the show saved (Look), not the first id written.
func TestReview2TheEditorsReads(t *testing.T) {
	r, _, a := d32(t)
	b := r.screen("B")
	inner, outer := innerOuter(t, b)
	a.do("show.act.add", "", a.of(inner, map[string]any{"name": "Private act", "at": 1.0})).must(t)
	m := a.mineAt(0, "the outer show", func(m *Mine) bool {
		return m.Editing != nil && slices.ContainsFunc(m.Editing.Shows, func(v ShowView) bool { return v.Show == outer })
	})
	for _, v := range m.Editing.Shows {
		if v.Show == outer && (!v.Unsaved || v.Changed || v.Drawn != v.Saved.Version) {
			t.Fatalf("the outer show: unsaved %v, changed %v, drawn %s, saved %s", v.Unsaved, v.Changed, v.Drawn, v.Saved.Version)
		}
		if v.Show == inner && !v.Unsaved {
			t.Fatal("the inner show isn't unsaved")
		}
	}
	a.do("show.put_on", "", map[string]any{"show": outer, "expect": r.a.ShowCopy(r.a.Current().Config, outer).Version}).refused(t, "unsaved")
	saved := a.do("show.save", "", a.saving(outer, "")).must(t)
	if saved.Look != outer || !slices.Equal(saved.IDs, []string{inner}) {
		t.Fatalf("the save: look %q, ids %v", saved.Look, saved.IDs)
	}
	for _, v := range r.uiOf().showsTopic().Shows {
		if v.Unsaved {
			t.Fatalf("the shared shows topic says %s is unsaved", v.Show)
		}
	}
}
