// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// WP19 review 2's findings, each as the rule it broke.

// M1: a command made on one draft never changes, rehearses or closes the
// draft that replaced it (decision 19). Each is pressed on First, held,
// and arrives after Second has been opened and given a cue it hasn't
// kept: the shared guard refuses it as "changed", and Second, its unsaved
// cue with it, is as it was. One case goes through the guard every draft
// command shares (show.set); show.close is the case that would discard
// work; and show.open, replacing a draft with changes not kept, must name
// it too. Edits in a row on one draft name the same draft, so they never
// refuse each other: every other show test makes them.
func TestM1ACommandForAReplacedDraftChangesNothing(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "First"})).must(t)
	first := sc.draftNow().life
	// Each press, made now on First, sent later.
	set, close, open := sc.req("set"), sc.req("close"), sc.req("open")
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Second"})).must(t)
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "solid"})).must(t)
	second := sc.expect()
	for _, late := range []struct {
		name   string
		req    CommandRequest
		fields map[string]any
	}{
		{"show.set", set, map[string]any{"draft": first, "name": "First renamed"}},
		{"show.close", close, map[string]any{"draft": first}},
		// The screen showed First open, and First had no changes: a new
		// show replacing it. Second, unsaved, is open now.
		{"show.open", open, map[string]any{"replace": first, "name": "Third"}},
	} {
		r.send(late.name, late.req, late.fields).refused(t, "changed")
		if now := sc.expect(); now != second {
			t.Fatalf("a late %s for First changed or closed Second (%s → %s)", late.name, second, now)
		}
	}
	if st := sc.draftNow(); st.spec.Name != "Second" || len(st.spec.Cues) != 1 {
		t.Fatalf("Second is not as it was: %q with %d cues", st.spec.Name, len(st.spec.Cues))
	}
	// Named as the screen shows it, each is done.
	sc.do("show.close", "", sc.on(nil)).must(t)
	if sc.draftNow() != nil {
		t.Fatal("show.close naming the open draft didn't close it")
	}
}

// M2: a show write's inverse is what the write itself replaced, read
// under its lock, whatever happened before the write took it. Here the
// saved show is changed by hand and reloaded at the moment the save is
// admitted, before it takes the data gate (the last moment another
// source can come in: after it, a reload waits for the gate); the save then
// replaces the reloaded show, so its undo puts back the reloaded show,
// not the one from before the reload. (The reload came before the save,
// so it marks only the earlier save's item, and this undo doesn't ask.)
func TestM2ASavesInverseIsWhatItsWriteReplaced(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", sc.replacing(map[string]any{"show": "evening"})).must(t)
	sc.do("show.set", "", sc.on(map[string]any{"speed": 2.0})).must(t)
	sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
	sc.do("show.set", "", sc.on(map[string]any{"speed": 3.0})).must(t)
	hook := func(name string) {
		if name != "show.save" {
			return
		}
		handEditShows(t, r, func(f *config.ShowsFile) { f.Shows[0].Name = "External change" })
	}
	r.uiOf().hooks.admitted.Store(&hook)
	sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
	r.uiOf().hooks.admitted.Store(nil)
	// The reload came before this save: the save's own item is unmarked.
	sc.do("undo", "", nil).must(t)
	if got, _ := r.a.Current().Config.SavedShow("evening"); got.Name != "External change" {
		t.Fatalf("undo put back %q, not what the save replaced (the reloaded one)", got.Name)
	}
}
