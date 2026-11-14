// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/frames"
)

// Decision 32: a draft show is this session's changes to one show, made
// by the first change; a rehearsal is one slot, set whole; a feed is named
// by what a screen watches. One test per path, on the manual clock where
// frames are read, with seqs fixed when each request is made (sc.req)
// and sent in the order the test chooses: the orders a browser cannot
// make without holding a command the server has not seen.

// d32 is a manual rig and one screen.
func d32(t *testing.T) (*rig, *clock.Manual, *screen) {
	t.Helper()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	return r, clk, r.screen("")
}

// recorded reports whether the session holds an ordering record for
// anything of show key (a value's seq or the show's mark).
func recorded(sc *screen, key string) bool {
	sc.sess().cmd.Lock() // what the session's commands hold (E-private)
	defer sc.sess().cmd.Unlock()
	for o := range sc.sess().applied {
		if o == showMark(key) || strings.HasPrefix(o, "show/"+key+"/") {
			return true
		}
	}
	return false
}

// markOf is the seq of show key's mark in the session, 0 for none.
func markOf(sc *screen, key string) uint64 {
	sc.sess().cmd.Lock() // what the session's commands hold (E-private)
	defer sc.sess().cmd.Unlock()
	return sc.sess().applied[showMark(key)]
}

// The first change makes the draft: a copy of the library's show, with
// the keys the shows topic publishes it with, and the change applied, as
// one step of the editor's undo. A first change that names no version,
// or that is refused, makes nothing and records no ordering state.
// Looking at a show (the shows topic) needs no command.
func TestD32TheFirstChangeMakesTheDraft(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	read, write := rawSocket(t, r, sc.session.Session)
	read() // the first message
	write(WatchMessage{Type: "watch", Topics: []string{topicLooks, topicShows}})
	var shown ShowView
	for shown.Show == "" {
		if raw, ok := read()[topicShows]; ok {
			var top ShowsTopic
			if err := json.Unmarshal(raw, &top); err != nil {
				t.Fatal(err)
			}
			for _, v := range top.Shows {
				if v.Show == "evening" {
					shown = v
				}
			}
		}
	}
	if shown.Draft || len(shown.Cues) != 5 || !strings.HasPrefix(shown.Cues[1].Key, "cue-2.") || shown.Cues[1].Name != "comets" || shown.Drawn != shown.Saved.Version {
		t.Fatalf("evening as published: %+v", shown)
	}
	if sc.draft("evening") != nil {
		t.Fatal("looking made a draft")
	}
	// Refused: no version named; a cue not in the show. Nothing made,
	// nothing recorded.
	sc.do("show.cue.change", "", map[string]any{"show": "evening", "cue": shown.Cues[1].Key, "at": 4.0}).refused(t, "bad_request")
	sc.do("show.cue.change", "", sc.of("evening", map[string]any{"cue": "cue-9", "at": 4.0})).refused(t, "not_found")
	if sc.draft("evening") != nil || recorded(sc, "evening") {
		t.Fatal("a refused first change made a draft or recorded an order")
	}
	reply := sc.do("show.cue.change", "", map[string]any{"show": "evening", "base": shown.Version, "cue": shown.Cues[1].Key, "at": 4.0}).must(t)
	st := sc.draft("evening")
	cues, _ := libraryKeys(showsByID(r.a.Current().Config.ShowsInEffect()), "evening")
	if st == nil || reply.Item != shown.Cues[1].Key || !slices.Equal(st.cues, cues) || secs(st.spec.Cues[1].At) != 4 || st.base != shown.Version {
		t.Fatalf("the draft made: %+v (reply %+v)", st, reply)
	}
	if ed := sc.sess().editingOf(); len(ed.steps) != 1 || !ed.steps[0].made {
		t.Fatalf("the editor's undo: %+v", ed.steps)
	}
	// The next change changes it, base or none.
	sc.do("show.cue.change", "", map[string]any{"show": "evening", "cue": shown.Cues[1].Key, "at": 5.0}).must(t)
	if secs(sc.draft("evening").spec.Cues[1].At) != 5 {
		t.Fatal("the second change didn't change the draft")
	}
}

// Two first changes of one show, crossed: the later-pressed one makes the
// draft, and the earlier one, arriving second, changes the draft there is
// (its own value; a value the later one set stays).
func TestD32TwoCreatingChangesCrossed(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	base := sc.shownOf("evening")
	r1, r2, r3 := sc.req(""), sc.req(""), sc.req("")
	r.send("show.cue.change", r3, map[string]any{"show": "evening", "base": base, "cue": sc.cueOf("evening", 0), "at": 7.0}).must(t)
	r.send("show.cue.change", r1, map[string]any{"show": "evening", "base": base, "cue": sc.cueOf("evening", 0), "at": 2.0}).must(t)
	r.send("show.set", r2, map[string]any{"show": "evening", "base": base, "name": "Later"}).must(t)
	st := sc.draft("evening")
	if secs(st.spec.Cues[0].At) != 7 || st.spec.Name != "Later" {
		t.Fatalf("crossed: at %v, name %q", secs(st.spec.Cues[0].At), st.spec.Name)
	}
}

// A change pressed before a discard or a save of its show and arriving
// after it is skipped, making nothing: a discard with no draft (its mark
// is recorded all the same), a discard of a draft, and a save.
func TestD32AChangeBelowADiscardOrASaveIsSkipped(t *testing.T) {
	t.Parallel()
	for _, end := range []string{"a discard of nothing", "a discard", "a save"} {
		t.Run(end, func(t *testing.T) {
			t.Parallel()
			r, _, sc := d32(t)
			if end != "a discard of nothing" {
				sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
			}
			base := effects.ShowVersion(showsByID(r.a.Current().Config.ShowsInEffect()), "evening")
			change, ending := sc.req(""), sc.req("")
			if end == "a save" {
				r.send("show.save", ending, sc.saving("evening", "")).must(t)
			} else {
				r.send("show.discard", ending, map[string]any{"show": "evening", "expect": sc.shownOf("evening")}).must(t)
			}
			was := sc.draft("evening")
			a := r.send("show.cue.change", change, map[string]any{"show": "evening", "base": base, "cue": sc.cueOf("evening", 0), "at": 9.0}).must(t)
			if !a.Skipped || sc.draft("evening") != was {
				t.Fatalf("after %s, the older change: %+v, draft %v → %v", end, a, was, sc.draft("evening"))
			}
		})
	}
}

// A discard and a save naming a version not shown are refused, changing
// nothing.
func TestD32ADiscardOrASaveWithAStaleVersionIsRefused(t *testing.T) {
	t.Parallel()
	_, _, sc := d32(t)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	stale := sc.shownOf("evening")
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 3.0})).must(t)
	was := sc.draft("evening")
	sc.do("show.discard", "", map[string]any{"show": "evening", "expect": stale}).refused(t, "changed")
	save := sc.saving("evening", "")
	save["expect"].([]map[string]any)[0]["version"] = stale
	sc.do("show.save", "", save).refused(t, "changed")
	if sc.draft("evening") != was || markOf(sc, "evening") != 0 {
		t.Fatal("a stale end changed the draft or recorded its mark")
	}
	if _, ok := sc.r.a.Current().Config.SavedShow("evening"); ok {
		t.Fatal("a stale save wrote")
	}
}

// The library moved under a first change: refused "changed", nothing made.
func TestD32TheLibraryMovedUnderAFirstChange(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	shown := a.shownOf("evening")
	b.do("show.set", "", b.of("evening", map[string]any{"speed": 2.0})).must(t)
	b.do("show.save", "", b.saving("evening", "")).must(t)
	a.do("show.set", "", map[string]any{"show": "evening", "base": shown, "speed": 4.0}).refused(t, "changed")
	if a.draft("evening") != nil {
		t.Fatal("a first change on a moved show made a draft")
	}
}

// WP20 review 1, M1: two screens change the same saved show; B saves;
// A's save names the library's version it showed, which has moved, and
// is refused as a whole, writing nothing and leaving A's draft. A, now
// shown the library's new version (moved), can save over it on purpose.
func TestReviewerConcurrentShowSave(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	a.do("show.set", "", a.of("evening", map[string]any{"name": "A draft"})).must(t)
	b.do("show.set", "", b.of("evening", map[string]any{"name": "B kept"})).must(t)
	stale := a.saving("evening", "") // as A's screen showed it before B saved
	b.do("show.save", "", b.saving("evening", "")).must(t)
	was := a.draft("evening")
	a.do("show.save", "", stale).refused(t, "changed")
	if got := showsByID(r.a.Current().Config.ShowsInEffect())["evening"].Name; got != "B kept" {
		t.Fatalf("A silently overwrote B: saved name = %q", got)
	}
	if a.draft("evening") != was {
		t.Fatal("the refused save changed A's draft")
	}
	v := r.uiOf().showView(r.a.Current(), showsByID(r.a.Current().Config.ShowsInEffect()), a.sess().editingOf(), "evening", was)
	if !v.Moved || !v.Changed {
		t.Fatalf("A's draft as shown after B's save: moved %v changed %v", v.Moved, v.Changed)
	}
	a.do("show.save", "", a.saving("evening", "")).must(t)
	if got := showsByID(r.a.Current().Config.ShowsInEffect())["evening"].Name; got != "A draft" {
		t.Fatalf("A's informed save: %q", got)
	}
}

// innerOuter saves two shows made here, outer containing inner, and
// returns their ids.
func innerOuter(t *testing.T, sc *screen) (inner, outer string) {
	t.Helper()
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	inner = sc.do("show.save", "", sc.saving(newShow, "Inner")).must(t).Look
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": inner, "for": 30.0})).must(t)
	outer = sc.do("show.save", "", sc.saving(newShow, "Outer")).must(t).Look
	return inner, outer
}

// A save of the opened show keeps every show in its closure this screen
// has changed, in one write and one step of Undo; refused because one of
// them moved, it keeps nothing and leaves both drafts.
func TestD32ASaveOfTwoShowsIsOneWriteAndItsRefusalLeavesBoth(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	inner, outer := innerOuter(t, b)
	a.do("show.set", "", a.of(outer, map[string]any{"speed": 2.0})).must(t)
	a.do("show.cue.change", "", a.of(inner, map[string]any{"cue": a.cueOf(inner, 0), "settings": map[string]any{"color": "#00ff00"}})).must(t)
	save := a.saving(outer, "")
	if n := len(save["expect"].([]map[string]any)); n != 2 {
		t.Fatalf("the save names %d shows, want both", n)
	}
	// Refused: B saved Inner since.
	b.do("show.set", "", b.of(inner, map[string]any{"speed": 3.0})).must(t)
	b.do("show.save", "", b.saving(inner, "")).must(t)
	path := filepath.Join(r.data, config.SavedShowsFileName)
	file, wasIn, wasOut := readOr(path), a.draft(inner), a.draft(outer)
	a.do("show.save", "", save).refused(t, "changed")
	if !bytes.Equal(readOr(path), file) || a.draft(inner) != wasIn || a.draft(outer) != wasOut {
		t.Fatal("a refused save wrote, or changed a draft")
	}
	// Shown again: one write of both, one step.
	steps := len(a.sess().steps)
	reply := a.do("show.save", "", a.saving(outer, "")).must(t)
	lib := showsByID(r.a.Current().Config.ShowsInEffect())
	if *lib[outer].Speed != 2 || lib[inner].Cues[0].Params["color"] != "#00ff00" || !slices.Contains(reply.IDs, inner) {
		t.Fatalf("saved: %+v %+v", lib[outer], lib[inner])
	}
	if s := a.sess().steps; len(s) != steps+1 || len(s[len(s)-1].items) != 2 {
		t.Fatalf("the save is not one step of two shows: %d steps", len(s))
	}
	// A checkpoint: both drafts stay, not changed.
	for _, k := range []string{inner, outer} {
		if st := a.draft(k); st == nil || unsaved(lib, st) {
			t.Errorf("%s after the save: %+v", k, st)
		}
	}
	// Undone, both go back in one write.
	a.do("undo", "", nil).must(t)
	if lib := showsByID(r.a.Current().Config.ShowsInEffect()); lib[inner].Cues[0].Params["color"] == "#00ff00" || lib[outer].Speed != nil && *lib[outer].Speed == 2 {
		t.Fatal("the save's undo didn't put both back")
	}
}

// Save as a new show: the draft goes to the new id with its keys; the
// show it was copied from is left as the library has it, with no draft,
// and a change of it pressed before the save is skipped.
func TestD32SaveAsANewShow(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	keys := sc.draft("evening").cues
	base := sc.shownOf("evening")
	before := sc.req("")
	id := sc.do("show.save", "", sc.saving("evening", "Evening, quick")).must(t).Look
	st := sc.draft(id)
	if id == "evening" || st == nil || sc.draft("evening") != nil || !slices.Equal(st.cues, keys) || st.spec.Name != "Evening, quick" {
		t.Fatalf("saved as %q: draft %+v, evening's %v", id, st, sc.draft("evening"))
	}
	if _, ok := r.a.Current().Config.SavedShow("evening"); ok {
		t.Fatal("saving as new changed evening")
	}
	if a := r.send("show.set", before, map[string]any{"show": "evening", "base": base, "speed": 5.0}).must(t); !a.Skipped || sc.draft("evening") != nil {
		t.Fatalf("a change of evening pressed before the save: %+v", a)
	}
}

// The editor's one undo list, across two shows: each undo takes back the
// newest step, whichever show; undoing the change that made a draft
// leaves no draft; after a save, an undo makes the show changed again and
// leaves the library alone; a discard is a step, and undoing it brings
// the changes back.
func TestD32TheEditorsUndo(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	inner, outer := innerOuter(t, sc)
	undo := func() { t.Helper(); sc.do("show.undo", "", map[string]any{"expect": sc.undoShown()}).must(t) }
	// Across two shows, back to no draft.
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	sc.do("show.set", "", sc.of(inner, map[string]any{"speed": 3.0})).must(t)
	undo()
	if st := sc.draft(inner); st == nil || unsaved(showsByID(r.a.Current().Config.ShowsInEffect()), st) {
		t.Fatalf("the inner show after the undo: %+v", st) // Inner's draft is the one saved (from new), unchanged
	}
	undo()
	if sc.draft("evening") != nil {
		t.Fatal("undoing the change that made evening's draft left a draft")
	}
	// After a save: changed again, the library untouched.
	sc.do("show.set", "", sc.of(outer, map[string]any{"speed": 2.0})).must(t)
	sc.do("show.save", "", sc.saving(outer, "")).must(t)
	file := readOr(filepath.Join(r.data, config.SavedShowsFileName))
	undo()
	lib := showsByID(r.a.Current().Config.ShowsInEffect())
	if st := sc.draft(outer); st == nil || !unsaved(lib, st) || *lib[outer].Speed != 2 {
		t.Fatalf("an undo after a save: draft %+v, library speed %v", st, lib[outer].Speed)
	}
	if !bytes.Equal(readOr(filepath.Join(r.data, config.SavedShowsFileName)), file) {
		t.Fatal("the editor's undo wrote the library")
	}
	// A discard, and its undo.
	changed := sc.draft(outer)
	sc.do("show.discard", "", map[string]any{"show": outer, "expect": sc.shownOf(outer)}).must(t)
	if sc.draft(outer) != nil {
		t.Fatal("the discard left a draft")
	}
	undo()
	if st := sc.draft(outer); st == nil || !slices.Equal(st.cues, changed.cues) || st.spec.Speed != changed.spec.Speed {
		t.Fatalf("the discard undone: %+v", st)
	}
}

// A change inside a show inside a show shows in the outer show's
// rehearsal at once, in this session only.
func TestD32AnInnerDraftShowsInTheOuterRehearsal(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	inner, outer := innerOuter(t, a)
	porch := func(sc *screen, what string, want func([]byte) bool) {
		t.Helper()
		if fr := sc.ownFrame(outer); fr == nil || !want(fr.RGB[994*3:]) {
			t.Fatalf("%s: no frame, or the porch not as it should be", what)
		}
	}
	porch(a, "A's outer, before", blue)
	a.do("show.cue.change", "", a.of(inner, map[string]any{"cue": a.cueOf(inner, 0), "settings": map[string]any{"color": "#00ff00"}})).must(t)
	porch(a, "A's outer, its inner changed", green)
	porch(b, "B's outer", blue)
}

// A loop of shows is refused against the shows as this screen has them:
// P's draft takes Q, so Q's draft can't take P, though the library has no
// loop.
func TestD32ALoopOfShowsIsRefusedAsThisScreenHasThem(t *testing.T) {
	t.Parallel()
	_, _, sc := d32(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
	p := sc.do("show.save", "", sc.saving(newShow, "P")).must(t).Look
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
	q := sc.do("show.save", "", sc.saving(newShow, "Q")).must(t).Look
	sc.do("show.cue.add", "", sc.of(p, map[string]any{"pattern": q})).must(t)
	sc.do("show.cue.add", "", sc.of(q, map[string]any{"pattern": p})).refused(t, "contains")
}

// framesAfter are the frames the client was sent after its newest
// watching message.
func framesAfter(c *client) [][]byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out [][]byte
	for _, f := range c.frames[c.watchFrames[len(c.watchFrames)-1]:] {
		out = append(out, f.msg)
	}
	return out
}

// A draft and a playing rehearsal of A's change no frame of A's own
// "mine" feed (A has no try-on: the house's frames) nor of B's.
func TestD32ADraftChangesNoFrameOfTheHouseFeed(t *testing.T) {
	t.Parallel()
	r, clk, a := d32(t)
	b := r.screen("B")
	r.push("porch", "#ff0000")
	clk.Advance(10 * time.Second)
	r.frame()
	a.watchMine("mine")
	b.watchMine("mine")
	a.do("show.cue.add", "", a.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	a.do("rehearse", "", map[string]any{"show": newShow, "play": true}).must(t)
	for i := 0; i < 3; i++ {
		clk.Advance(time.Second)
		r.frame()
	}
	for _, sc := range []*screen{a, b} {
		sc.c.frameFrom(0, "a frame", func(byte, []byte) bool { return true })
		for _, f := range framesAfter(sc.c) {
			if f[1]&frames.FlagOwn != 0 || !red(f[frames.HeaderSize:]) {
				t.Fatalf("a frame of a draft or a rehearsal in a house feed: flags %x %v", f[1], f[frames.HeaderSize:frames.HeaderSize+3])
			}
		}
	}
}

// A rehearsal that can't be drawn (a new show with no cues) is sent no
// frames, never the house's.
func TestD32ARehearsalThatCantBeDrawnSendsNoHouseFrames(t *testing.T) {
	t.Parallel()
	r, clk, sc := d32(t)
	r.push("porch", "#ff0000")
	sc.watchRehearsal(newShow)
	for i := 0; i < 3; i++ {
		clk.Advance(time.Second)
		r.frame()
	}
	// A second screen watching the house is sent its frames meanwhile:
	// the frames were there to send.
	other := r.screen("other")
	other.watchMine("house")
	clk.Advance(time.Second)
	r.frame()
	other.c.frameFrom(0, "the house's frame", func(_ byte, rgb []byte) bool { return red(rgb) })
	if n := len(framesAfter(sc.c)); n != 0 {
		t.Fatalf("a rehearsal that can't be drawn was sent %d frames", n)
	}
}

// rehearse crossed between two shows: the one pressed first, arriving
// second, is skipped, and the slot stays the newer show's.
func TestD32RehearseCrossedBetweenTwoShows(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
	first, second := sc.req(""), sc.req("")
	r.send("rehearse", second, map[string]any{"show": "evening", "at": 5.0}).must(t)
	if a := r.send("rehearse", first, map[string]any{"show": newShow, "play": true}).must(t); !a.Skipped {
		t.Fatalf("the older rehearse: %+v", a)
	}
	if sl := sc.slot(); sl.show != "evening" || !sl.clock.Paused() {
		t.Fatalf("the slot: %s, paused %v", sl.show, sl.clock.Paused())
	}
	if sc.draft(newShow) == nil || len(sc.sess().editingOf().steps) != 1 {
		t.Fatal("rehearsing made a draft or an undo step")
	}
}

// The cap: a session holds maxDrafts shows' drafts; a change that would
// make one more is refused, staging and recording nothing; a draft it has
// still changes.
func TestD32TheCap(t *testing.T) {
	t.Parallel()
	_, _, sc := d32(t)
	// Each show made here and saved keeps its draft (a save is a
	// checkpoint): maxDrafts of them.
	for i := 0; len(sc.sess().editingOf().drafts) < maxDrafts; i++ {
		sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
		sc.do("show.save", "", sc.saving(newShow, "Cap "+string(rune('a'+i)))).must(t)
	}
	was := sc.sess().editingOf()
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).refused(t, "too_many")
	if sc.sess().editingOf() != was || recorded(sc, "evening") {
		t.Fatal("a refused change past the cap staged or recorded something")
	}
	// A draft it has still changes. Saving it makes no room (a save is a
	// checkpoint); throwing away its clean copy does, and loses nothing of
	// the library (WP19b review 2, N3).
	var some string
	for k := range was.drafts {
		some = k
	}
	sc.do("show.set", "", sc.of(some, map[string]any{"speed": 3.0})).must(t)
	sc.do("show.save", "", sc.saving(some, "")).must(t)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).refused(t, "too_many")
	kept := showsByID(sc.r.a.Current().Config.ShowsInEffect())[some]
	sc.do("show.discard", "", map[string]any{"show": some, "expect": sc.shownOf(some)}).must(t)
	if now := showsByID(sc.r.a.Current().Config.ShowsInEffect())[some]; showHash(now) != showHash(kept) || sc.draft(some) != nil {
		t.Fatal("throwing away a clean copy changed the library or left the copy")
	}
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
}

// rawSocket opens a socket for session and returns a reader of each next
// state message's topics, raw, by name, and a writer of messages.
func rawSocket(t *testing.T, r *rig, session string) (func() map[string]json.RawMessage, func(any)) {
	t.Helper()
	// Its reads and writes end with the test, never at a duration (E-redo
	// review 2, M2b).
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	ws, _, err := websocket.Dial(ctx, strings.Replace(r.url, "http", "ws", 1)+APIPath+"ws?session="+session, nil)
	if err != nil {
		t.Fatal(err)
	}
	ws.SetReadLimit(1 << 24)
	t.Cleanup(func() { ws.CloseNow() })
	read := func() map[string]json.RawMessage {
		t.Helper()
		for {
			typ, b, err := ws.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			var m struct {
				Type   string                     `json:"type"`
				Topics map[string]json.RawMessage `json:"topics"`
			}
			if typ == websocket.MessageText && json.Unmarshal(b, &m) == nil && m.Type == "state" {
				return m.Topics
			}
		}
	}
	write := func(m any) {
		t.Helper()
		b, _ := json.Marshal(m)
		if err := ws.Write(ctx, websocket.MessageText, b); err != nil {
			t.Fatal(err)
		}
	}
	return read, write
}

// The phone is unchanged: a new socket's first state has no shows topic,
// and a mine topic with no editing and no rehearsal has neither field.
func TestD32ThePhonesTopicsAreUnchanged(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	s := r.session(SessionRequest{Device: "phone"})
	read, _ := rawSocket(t, r, s.Session)
	top := read()
	if _, ok := top[topicShows]; ok || slices.Contains(watchable, topicShows) || top[topicHouse] == nil {
		t.Fatal("the phone is sent the shows topic")
	}
	if m := string(top[topicMine]); strings.Contains(m, `"editing"`) || strings.Contains(m, `"rehearsal"`) || strings.Contains(m, `"show"`) {
		t.Fatalf("the phone's mine: %s", m)
	}
}

// No frame of an old subscription follows the watching answer that names
// a new one: the drawer of the old show's rehearsal is held between
// drawing its frame and publishing it while the screen moves to another
// show's; released, nothing of it reaches the screen.
func TestD32NoFrameOfAnOldSubscriptionFollowsTheNewOne(t *testing.T) {
	t.Parallel()
	r, clk, sc := d32(t)
	inner, outer := innerOuter(t, sc)
	sc.do("show.cue.change", "", sc.of(outer, map[string]any{"cue": sc.cueOf(outer, 0), "for": 0.0})).must(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#00ff00"}})).must(t)
	_ = inner
	sc.watchRehearsal(outer)
	clk.Advance(time.Second)
	sc.c.frameFrom(0, "the outer show, blue", func(flags byte, rgb []byte) bool { return flags&frames.FlagOwn != 0 && blue(rgb) })
	held, release := make(chan struct{}), make(chan struct{})
	once := false
	hook := func() {
		if once {
			return
		}
		once = true
		close(held)
		<-release
	}
	u := r.uiOf()
	u.hooks.drawn.Store(&hook)
	clk.Advance(time.Second)
	<-held
	sc.watchRehearsal(newShow)
	// Released, the old drawer tries to publish its frame, and is
	// refused: wait for that attempt to end, then for a boundary on the
	// socket, before reading what was sent.
	refused := make(chan struct{})
	tried := func(ok bool) {
		if !ok {
			select {
			case <-refused:
			default:
				close(refused)
			}
		}
	}
	u.hooks.published.Store(&tried)
	close(release)
	<-refused
	u.hooks.published.Store(nil)
	u.hooks.drawn.Store(nil)
	sc.stamp()
	clk.Advance(time.Second)
	sc.c.frameFrom(sc.c.watchFrames[len(sc.c.watchFrames)-1], "the new show, green", func(_ byte, rgb []byte) bool { return green(rgb) })
	for _, f := range framesAfter(sc.c) {
		if !green(f[frames.HeaderSize:]) {
			t.Fatalf("a frame of the old subscription after the new one's answer: %v", f[frames.HeaderSize:frames.HeaderSize+3])
		}
	}
}

// WP20 review 1, M2: B saves a show inside A's outer show, which A has not
// changed. What A is shown names it: the outer's saved version moved,
// and what A draws (Drawn, and its rehearsal's version) is that new
// version, so Put on of it puts on what A rehearses; Put on of the old
// one is refused. Where A draws something else (a draft of the inner
// show), Drawn says so and Put on is refused. A show that is gone is
// refused as not found, never another put on in its place.
func TestReviewerNestedSavedVersion(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	inner, outer := innerOuter(t, b)
	a.do("rehearse", "", map[string]any{"show": outer}).must(t)
	view := func() ShowView {
		v := r.a.Current()
		return r.uiOf().showView(v, showsByID(v.Config.ShowsInEffect()), a.sess().editingOf(), outer, a.draft(outer))
	}
	before := view()
	if before.Drawn != before.Saved.Version {
		t.Fatalf("before: drawn %s, saved %s", before.Drawn, before.Saved.Version)
	}
	b.do("show.set", "", b.of(inner, map[string]any{"speed": 2.0})).must(t)
	b.do("show.save", "", b.saving(inner, "")).must(t)
	after := view()
	r.uiOf().built(a.sess(), a.slot())
	rehearsed := r.uiOf().rehearsalTopic(a.sess()).Version
	if after.Saved.Version == before.Saved.Version || after.Drawn != after.Saved.Version || rehearsed != after.Saved.Version {
		t.Fatalf("after B's save: saved %s, drawn %s, rehearsed %s (before %s)", after.Saved.Version, after.Drawn, rehearsed, before.Saved.Version)
	}
	a.do("show.put_on", "", map[string]any{"show": outer, "expect": before.Saved.Version}).refused(t, "changed")
	// A changes the inner show: what A draws is no longer the saved one.
	a.do("show.set", "", a.of(inner, map[string]any{"speed": 4.0})).must(t)
	if v := view(); v.Drawn == v.Saved.Version {
		t.Fatal("Drawn doesn't say A draws its own inner show")
	}
	a.do("show.put_on", "", map[string]any{"show": outer, "expect": after.Saved.Version}).refused(t, "unsaved")
	a.do("show.discard", "", map[string]any{"show": inner, "expect": a.shownOf(inner)}).must(t)
	a.do("show.put_on", "", map[string]any{"show": outer, "expect": after.Saved.Version}).must(t)
	b.do("show.delete", "", map[string]any{"show": outer}).must(t)
	a.do("show.put_on", "", map[string]any{"show": outer, "expect": after.Saved.Version}).refused(t, "not_found")
}

// WP19b review 1, M1, the reload's case: an act added to a saved show by
// hand and reloaded moves the draft made from it (its document's revision
// changed), and a save naming the revision shown before is refused.
func TestD32AnActOnlyReloadMovesTheDraft(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a := r.screen("A")
	a.do("show.set", "", a.of("evening", map[string]any{"speed": 2.0})).must(t)
	a.do("show.save", "", a.saving("evening", "")).must(t)
	a.do("show.set", "", a.of("evening", map[string]any{"speed": 3.0})).must(t)
	save := a.saving("evening", "")
	handEditShows(t, r, func(f *config.ShowsFile) {
		f.Shows[0].Acts = append(f.Shows[0].Acts, config.ShowAct{Name: "By hand"})
	})
	v := r.a.Current()
	if view := r.uiOf().showView(v, showsByID(v.Config.ShowsInEffect()), a.sess().editingOf(), "evening", a.draft("evening")); !view.Moved {
		t.Fatal("an act added by hand doesn't move the draft")
	}
	a.do("show.save", "", save).refused(t, "changed")
}

// WP19b review 1, M3: a cue's key keeps its subject across the first
// change and a save's checkpoint (a change pressed on the published key
// before either still lands on that cue), and a key published under
// another revision of the show finds nothing in the draft.
func TestD32KeysStayAcrossTheFirstChangeAndACheckpoint(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	key, base := sc.cueOf("evening", 1), sc.shownOf("evening")
	first, second, third := sc.req(""), sc.req(""), sc.req("")
	r.send("show.set", first, map[string]any{"show": "evening", "base": base, "speed": 2.0}).must(t)
	r.send("show.save", second, sc.saving("evening", "")).must(t)
	if reply := r.send("show.cue.change", third, map[string]any{"show": "evening", "base": base, "cue": key, "at": 6.0}).must(t); reply.Item != key {
		t.Fatalf("the published key after a checkpoint: %+v", reply)
	}
	if st := sc.draft("evening"); st.spec.Cues[1].Name != "comets" || secs(st.spec.Cues[1].At) != 6 {
		t.Fatalf("the change landed on %q", st.spec.Cues[1].Name)
	}
	// Another screen, shown the library's new revision, has other keys.
	b := r.screen("B")
	if b.cueOf("evening", 1) == key {
		t.Fatal("a new revision published the same key")
	}
}

// WP19b review 1, M2: after a save as new and the editor's undo, changes
// and saves go to the new show, never the one it was copied from: from a
// saved show and from the new show, through several steps, and across a
// second save as new.
func TestD32AfterASaveAsNewTheUndoKeepsTheNewShow(t *testing.T) {
	t.Parallel()
	for _, from := range []string{"evening", newShow} {
		t.Run(from, func(t *testing.T) {
			t.Parallel()
			r, _, sc := d32(t)
			undo := func() { t.Helper(); sc.do("show.undo", "", map[string]any{"expect": sc.undoShown()}).must(t) }
			if from == newShow {
				sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
			}
			sc.do("show.set", "", sc.of(from, map[string]any{"speed": 2.0})).must(t)
			sc.do("show.set", "", sc.of(from, map[string]any{"loop": true})).must(t)
			copy := sc.do("show.save", "", sc.saving(from, "Copy")).must(t).Look
			undo()
			undo()
			sc.do("show.set", "", sc.of(copy, map[string]any{"name": "Copy edited"})).must(t)
			if sc.draft(from) != nil || sc.draft(copy) == nil || sc.draft(copy).spec.Name != "Copy edited" || sc.draft(copy).key != copy {
				t.Fatalf("after the undo the change went elsewhere: %s %+v, copy %+v", from, sc.draft(from), sc.draft(copy))
			}
			sc.do("show.save", "", sc.saving(copy, "")).must(t)
			lib := showsByID(r.a.Current().Config.ShowsInEffect())
			if lib[copy].Name != "Copy edited" {
				t.Fatalf("saved: %+v", lib[copy])
			}
			if s, ok := r.a.Current().Config.SavedShow("evening"); ok {
				t.Fatalf("evening was written: %+v", s)
			}
			again := sc.do("show.save", "", sc.saving(copy, "Second")).must(t).Look
			undo()
			sc.do("show.set", "", sc.of(again, map[string]any{"speed": 5.0})).must(t)
			if sc.draft(copy) != nil || sc.draft(again) == nil || sc.draft(again).key != again {
				t.Fatalf("after a second save as new: copy %+v, second %+v", sc.draft(copy), sc.draft(again))
			}
		})
	}
}

// WP19b review 1, M4, read from the socket: an outer show this screen has
// no draft of, whose inner show it has changed, is published to it as it
// draws it (Drawn not the saved version), and only to it.
func TestD32AParentOfADraftIsPublishedAsThisScreenDrawsIt(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	inner, outer := innerOuter(t, b)
	a.do("show.set", "", a.of(inner, map[string]any{"speed": 4.0})).must(t)
	cp, bad := r.uiOf().asHad(r.a.Current(), a.sess().editingOf(), outer)
	if bad != nil {
		t.Fatal(bad)
	}
	m := a.mineAt(0, "the outer show in A's editing", func(m *Mine) bool {
		return m.Editing != nil && slices.ContainsFunc(m.Editing.Shows, func(v ShowView) bool { return v.Show == outer })
	})
	for _, v := range m.Editing.Shows {
		if v.Show == outer && (v.Draft || v.Drawn != cp.Version || v.Drawn == v.Saved.Version) {
			t.Fatalf("the outer show as published: draft %v, drawn %s, saved %s, drawn here %s", v.Draft, v.Drawn, v.Saved.Version, cp.Version)
		}
	}
	if a.draft(outer) != nil {
		t.Fatal("publishing the outer show made a draft of it")
	}
	if bm, _ := latest(b.c, mine); bm != nil && bm.Editing != nil && slices.ContainsFunc(bm.Editing.Shows, func(v ShowView) bool { return v.Drawn == cp.Version }) {
		t.Fatal("B was sent A's view")
	}
}

// WP19b review 1, M5: a save records the named show's mark whatever it
// writes: with no draft, with a draft that has no changes (a clean
// checkpoint), and with the named show unchanged and a show inside it
// changed; a refused save records none.
func TestD32ASaveMarksTheNamedShowWhateverItWrites(t *testing.T) {
	t.Parallel()
	for _, c := range []string{"no draft", "a clean checkpoint", "an unchanged outer show"} {
		t.Run(c, func(t *testing.T) {
			t.Parallel()
			r, _, sc := d32(t)
			show := "evening"
			switch c {
			case "a clean checkpoint":
				sc.do("show.set", "", sc.of(show, map[string]any{"speed": 2.0})).must(t)
				sc.do("show.save", "", sc.saving(show, "")).must(t)
			case "an unchanged outer show":
				var inner string
				inner, show = innerOuter(t, sc)
				sc.do("show.discard", "", map[string]any{"show": show, "expect": sc.shownOf(show)}).must(t)
				sc.do("show.set", "", sc.of(inner, map[string]any{"speed": 3.0})).must(t)
			}
			fields := sc.of(show, map[string]any{"name": "Older"})
			before := sc.req("")
			// A refused save first: it records nothing.
			stale := sc.saving(show, "")
			stale["expect"] = []map[string]any{{"show": "nothing", "version": "x", "saved": ""}}
			mark := markOf(sc, show)
			sc.do("show.save", "", stale).refused(t, "changed")
			if markOf(sc, show) != mark {
				t.Fatal("a refused save recorded a mark")
			}
			sc.do("show.save", "", sc.saving(show, "")).must(t)
			was := sc.draft(show)
			if a := r.send("show.set", before, fields).must(t); !a.Skipped || sc.draft(show) != was {
				t.Fatalf("%s: a change pressed before the save: %+v", c, a)
			}
		})
	}
}

// WP19b review 1, M7, the library's case: an act-only save by another
// screen moves the steps of a rehearsal of the show with no draft here.
func TestD32AnActSavedElsewhereMovesTheRehearsalsSteps(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	a.do("rehearse", "", map[string]any{"show": "evening", "at": 0.0}).must(t)
	b.do("show.act.add", "", b.of("evening", map[string]any{"name": "Later", "at": 30.0})).must(t)
	b.do("show.save", "", b.saving("evening", "")).must(t)
	a.do("rehearse", "", map[string]any{"show": "evening", "step": 1}).must(t)
	if pos := r.uiOf().rehearsalAt(a.sess(), a.slot()); pos.at != 30 {
		t.Fatalf("a step after another screen saved an act: %v, want 30", pos.at)
	}
}

// WP19b review 1, M8: two moves of different cues, crossed: the one
// pressed first, arriving second, is skipped, so the order is the newer
// move's.
func TestD32CrossedMovesOfTwoCues(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	one, three := sc.cueOf("evening", 0), sc.cueOf("evening", 2)
	older, newer := sc.req(""), sc.req("")
	r.send("show.cue.move", newer, sc.of("evening", map[string]any{"cue": three, "before": one})).must(t)
	if a := r.send("show.cue.move", older, sc.of("evening", map[string]any{"cue": one})).must(t); !a.Skipped {
		t.Fatalf("the older move: %+v", a)
	}
	if keys := sc.draft("evening").cues; keys[0] != three || keys[1] != one {
		t.Fatalf("the order: %v", keys)
	}
}

// WP19b review 1, M9: a show called "New" saved here, and one with the
// id "new" in the config, are saved shows like any other, never the new
// show's slot: a first change of either makes its own draft, and it is
// saved over itself.
func TestD32AShowCalledNewIsASavedShow(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	appendFile(t, cfg+"/presets.yaml", "\n  - id: new\n    name: Config new\n    cues:\n      - { name: glow, effect: solid, params: { color: \"#00ff00\" } }\n", "\nshows:\n")
	r := newRig(t, rigOptions{config: cfg})
	sc := r.screen("")
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid"})).must(t)
	made := sc.do("show.save", "", sc.saving(newShow, "New")).must(t).Look
	if made == newShow || made == "new" {
		t.Fatalf("a show called New was kept as %q", made)
	}
	sc.do("show.set", "", sc.of("new", map[string]any{"speed": 2.0})).must(t)
	if st := sc.draft("new"); st == nil || st.source != "config" || sc.draft(newShow) != nil {
		t.Fatalf("the config show new's draft: %+v", st)
	}
	sc.do("show.save", "", sc.saving("new", "")).must(t)
	if s, ok := r.a.Current().Config.SavedShow("new"); !ok || s.Speed == nil || *s.Speed != 2 || s.Name != "Config new" {
		t.Fatalf("the config show new, saved: %+v", s)
	}
}

// WP19b review 1, S3, in K1's shape: a show change's commit never waits on
// the slot: a drawer is held in the
// middle of building the rehearsal's layer; a change of the show commits
// all the same, and the house's frame is drawn after. (A show command is
// private now, E-private; TestAPrivateCommandHoldsNothingOfTheHouse holds
// the command's own build.)
func TestD32ACommitNeverWaitsOnARehearsalsReader(t *testing.T) {
	t.Parallel()
	r, clk, sc := d32(t)
	sc.do("rehearse", "", map[string]any{"show": "evening", "at": 1.0}).must(t)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t) // the slot's layer is now built for it
	u, s := r.uiOf(), sc.sess()
	inside, release := make(chan struct{}), make(chan struct{})
	hook := func() { close(inside); <-release }
	u.hooks.building.Store(&hook)
	defer close(release)
	// A reader that finds the layer out of date (another state of the
	// drafts than the one it was built for) and builds it again.
	s.edit.Store(s.editingOf().with("", nil, nil))
	go u.built(s, sc.slot())
	<-inside
	u.hooks.building.Store(nil)
	done := make(chan answer, 1)
	go func() { done <- sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 3.0})) }()
	sc.c.until("the commit, with a reader building", func() bool {
		select {
		case a := <-done:
			done <- a
			return true
		default:
			return false
		}
	})
	(<-done).must(t)
	clk.Advance(time.Second)
	r.frame()
}
