// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
)

// A moved path on the Travel paths page (W6b; travel_draft.go): the first
// change makes this screen's draft, kept on the server and private to the
// screen; nothing else makes or ends one but travel.discard and a save
// that names it; a press below the travel's mark or its last accepted
// move makes nothing. Requests carry seqs fixed when they are made
// (sc.req), sent in the order each case chooses, on the manual clock.

func drafts(r *rig, sc *screen) map[string]PathDraft {
	out := map[string]PathDraft{}
	for _, d := range r.uiOf().sessions.get(sc.session.Session).paths.Load().list() {
		out[d.Travel] = d
	}
	return out
}

func centerAt(node string) map[string]any {
	return map[string]any{"travel": "", "def": map[string]any{"kind": "radial", "center": node}}
}

func TestATravelsDraft(t *testing.T) {
	t.Parallel()
	var made CommandReply
	setup := func(t *testing.T) (*rig, *screen, string, string) {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		r := newRig(t, rigOptions{manual: true, clock: clk})
		sc := r.screen("Desk")
		made = sc.do("travel.save", "m", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t)
		id := made.IDs[0]
		return r, sc, id, siteTravel(r.site(), t, id).Version
	}
	// A move as the screen makes it: the travel, its new definition, and the saved version it shows.
	move := func(id, node, shown string) map[string]any {
		a := centerAt(node)
		a["travel"], a["version"] = id, shown
		return a
	}
	t.Run("the first change makes it, the next changes it; no file, no look, no undo", func(t *testing.T) {
		r, sc, id, v := setup(t)
		file := r.a.Current().Config.Travels
		reply := r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
		// Not on Undo: the newest step is still the save that made the travel.
		if reply.UndoStep == nil || made.UndoStep == nil || *reply.UndoStep != *made.UndoStep || reply.Skipped {
			t.Fatalf("the first move: %+v", reply)
		}
		d := drafts(r, sc)[id]
		if d.Base != v || d.Def["center"] != "gate-w" {
			t.Fatalf("the draft: %+v, want centered on gate-w, moved from %s", d, v)
		}
		r.send("travel.draft", sc.req(""), move(id, "shed-sw", v)).must(t)
		if d := drafts(r, sc)[id]; d.Def["center"] != "shed-sw" || d.Base != v {
			t.Fatalf("the second move: %+v", d)
		}
		if got := siteTravel(r.site(), t, id).Version; got != v || r.a.Current().Config.Travels.Find(id) != file.Find(id) {
			t.Error("a move changed the saved travel")
		}
		// Another screen sees none of it.
		if other := r.screen("Phone"); len(drafts(r, other)) != 0 {
			t.Error("another screen has the draft")
		}
	})
	t.Run("an older move arriving after a newer one makes nothing", func(t *testing.T) {
		r, sc, id, v := setup(t)
		older, newer := sc.req(""), sc.req("")
		r.send("travel.draft", newer, move(id, "shed-sw", v)).must(t)
		if late := r.send("travel.draft", older, move(id, "gate-w", v)).must(t); !late.Skipped {
			t.Fatalf("the older move was applied: %+v", late)
		}
		if d := drafts(r, sc)[id]; d.Def["center"] != "shed-sw" {
			t.Fatalf("the draft: %+v, want the newer move", d)
		}
	})
	t.Run("a move pressed before a Discard and arriving after it makes nothing", func(t *testing.T) {
		r, sc, id, v := setup(t)
		r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
		late, discard := sc.req(""), sc.req("")
		r.send("travel.discard", discard, map[string]any{"travel": id}).must(t)
		if len(drafts(r, sc)) != 0 {
			t.Fatal("Discard left the draft")
		}
		if got := r.send("travel.draft", late, move(id, "shed-sw", v)).must(t); !got.Skipped || len(drafts(r, sc)) != 0 {
			t.Fatalf("the move pressed before Discard: %+v, drafts %v", got, drafts(r, sc))
		}
		// A Discard with nothing to throw away still records its mark.
		late2, again := sc.req(""), sc.req("")
		r.send("travel.discard", again, map[string]any{"travel": id}).must(t)
		if got := r.send("travel.draft", late2, move(id, "gate-w", v)).must(t); !got.Skipped {
			t.Fatalf("a move pressed before an empty Discard: %+v", got)
		}
		// A move pressed after it makes the draft again.
		r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
		if len(drafts(r, sc)) != 1 {
			t.Fatal("a move after Discard made nothing")
		}
	})
	t.Run("a save that names it ends it, and a move pressed before the save makes nothing", func(t *testing.T) {
		r, sc, id, v := setup(t)
		r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
		late, save := sc.req(""), sc.req("")
		r.send("travel.save", save, map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "gate-w"}, "version": v, "ends": id}).must(t)
		if len(drafts(r, sc)) != 0 {
			t.Fatal("the save left the draft")
		}
		if got := siteTravel(r.site(), t, id); got.Def["center"] != "gate-w" {
			t.Fatalf("saved: %+v", got.Def)
		}
		if got := r.send("travel.draft", late, move(id, "shed-sw", v)).must(t); !got.Skipped || len(drafts(r, sc)) != 0 {
			t.Fatalf("a move pressed before the save: %+v", got)
		}
	})
	t.Run("Save as a new path ends the draft of the one it was moved from", func(t *testing.T) {
		r, sc, id, v := setup(t)
		r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
		got := r.send("travel.save", sc.req(""), map[string]any{"name": "Drift 2", "def": map[string]any{"kind": "radial", "center": "gate-w"}, "ends": id}).must(t)
		if len(drafts(r, sc)) != 0 || got.IDs[0] == id {
			t.Fatalf("saved as new: %+v, drafts %v", got, drafts(r, sc))
		}
		if siteTravel(r.site(), t, id).Version != v {
			t.Error("the path moved from changed")
		}
	})
	t.Run("a save elsewhere leaves the draft with the version it moved from", func(t *testing.T) {
		r, sc, id, v := setup(t)
		r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
		other := r.screen("Phone")
		other.do("travel.save", "o", map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "shed-sw"}, "version": v}).must(t)
		if d := drafts(r, sc)[id]; d.Base != v || siteTravel(r.site(), t, id).Version == v {
			t.Fatalf("the draft %+v after another screen's save: its base should still be %s, not the site's", d, v)
		}
	})
	t.Run("the first move names the version its screen showed: made from an older one, it is refused (review 1, M1)", func(t *testing.T) {
		r, sc, id, v := setup(t)
		// The reviewer's schedule: A's first move is pressed while it shows v; B saves first; A's move then arrives.
		late := sc.req("")
		other := r.screen("Phone")
		other.do("travel.save", "o", map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "shed-sw"}, "version": v}).must(t)
		r.send("travel.draft", late, move(id, "gate-w", v)).refused(t, "changed")
		if len(drafts(r, sc)) != 0 {
			t.Fatalf("a draft was made from a version this screen never saw: %v", drafts(r, sc))
		}
		// Shown the new version, the move is kept, made from it.
		now := siteTravel(r.site(), t, id).Version
		r.send("travel.draft", sc.req(""), move(id, "gate-w", now)).must(t)
		if d := drafts(r, sc)[id]; d.Base != now {
			t.Fatalf("the draft's base %s, want the version shown %s", d.Base, now)
		}
		// A move with no version is not a screen's.
		r.send("travel.draft", sc.req(""), map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "gate-w"}}).must(t)
		r2, sc2, id2, _ := setup(t)
		r2.send("travel.draft", sc2.req(""), map[string]any{"travel": id2, "def": map[string]any{"kind": "radial", "center": "gate-w"}}).refused(t, "bad_request")
	})
	t.Run("a path deleted on another screen keeps this screen's move, named, until it is saved as new or discarded (review 1, M4)", func(t *testing.T) {
		for _, end := range []string{"save as new", "discard"} {
			r, sc, id, v := setup(t)
			// The schedule: A moves the path; B deletes it; A's draft must still be there, under the path's name.
			r.send("travel.draft", sc.req(""), move(id, "gate-w", v)).must(t)
			r.screen("Phone").do("travel.delete", "o", map[string]any{"travel": id, "version": v}).must(t)
			d, ok := drafts(r, sc)[id]
			if !ok || d.Name != "Drift" || d.Def["center"] != "gate-w" {
				t.Fatalf("after another screen's delete, the draft %+v (kept %v)", d, ok)
			}
			// A move pressed before the end, arriving after it, makes nothing; nor can a deleted path be moved.
			late := sc.req("")
			if end == "discard" {
				r.send("travel.discard", sc.req(""), map[string]any{"travel": id}).must(t)
			} else {
				got := r.send("travel.save", sc.req(""), map[string]any{"name": "Drift 2", "def": d.Def, "ends": id}).must(t)
				if nt := siteTravel(r.site(), t, got.IDs[0]); nt.Def["center"] != "gate-w" {
					t.Fatalf("saved as new: %+v", nt.Def)
				}
			}
			if len(drafts(r, sc)) != 0 {
				t.Fatalf("%s left the draft: %v", end, drafts(r, sc))
			}
			r.send("travel.draft", late, move(id, "shed-sw", v)).refused(t, "not_found")
			if len(drafts(r, sc)) != 0 {
				t.Fatalf("a move after %s made a draft", end)
			}
		}
	})
	t.Run("a screen holds at most maxPathDrafts moved paths: a new one past it is refused, none is dropped (review 2, R2-N1)", func(t *testing.T) {
		r, sc, _, _ := setup(t)
		ids := make([]string, 0, maxPathDrafts+1)
		for i := range maxPathDrafts + 1 {
			id := sc.do("travel.save", "", map[string]any{"name": fmt.Sprintf("Path %d", i), "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
			ids = append(ids, id)
		}
		for _, id := range ids[:maxPathDrafts] {
			r.send("travel.draft", sc.req(""), move(id, "gate-w", siteTravel(r.site(), t, id).Version)).must(t)
		}
		last := ids[maxPathDrafts]
		r.send("travel.draft", sc.req(""), move(last, "gate-w", siteTravel(r.site(), t, last).Version)).refused(t, "too_many")
		if got := drafts(r, sc); len(got) != maxPathDrafts {
			t.Fatalf("drafts after the refusal: %d, want %d, none dropped", len(got), maxPathDrafts)
		}
		// One already moved moves again; one ended makes room.
		r.send("travel.draft", sc.req(""), move(ids[0], "shed-sw", "")).must(t)
		r.send("travel.discard", sc.req(""), map[string]any{"travel": ids[1]}).must(t)
		r.send("travel.draft", sc.req(""), move(last, "gate-w", siteTravel(r.site(), t, last).Version)).must(t)
	})
	t.Run("refusals change nothing", func(t *testing.T) {
		r, sc, id, _ := setup(t)
		r.send("travel.draft", sc.req(""), map[string]any{"travel": "front-sweep", "def": map[string]any{"kind": "radial", "center": "gate-w"}}).refused(t, "bad_request")
		r.send("travel.draft", sc.req(""), map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "no-such-node"}}).refused(t, "doesnt_fit")
		r.send("travel.draft", sc.req(""), map[string]any{"travel": "each-strip", "def": map[string]any{"kind": "local"}}).refused(t, "not_found")
		if len(drafts(r, sc)) != 0 {
			t.Fatalf("a refusal made a draft: %v", drafts(r, sc))
		}
		_ = config.KindRadial
	})
}
