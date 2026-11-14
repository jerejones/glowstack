// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// M1 (review 3): saving as a new show never replaces a show. Its id is
// chosen by the write, under its lock, from the name: here a reload, at
// the moment the save is admitted, before it takes the data gate, brings in a
// show under the id the name makes ("new-copy"). That show survives as it
// is, and the new one is kept under the next free id, which the reply
// names.
func TestM1SavingAsNewNeverReplacesAShow(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	sc.do("show.save", "", sc.saving("evening", "")).must(t) // the saved-shows file exists
	hook := func(name string) {
		if name != "show.save" {
			return
		}
		external := cloneShow(sc.draft("evening").spec)
		external.ID, external.Name = "new-copy", "External work"
		handEditShows(t, r, func(f *config.ShowsFile) { f.Shows = append(f.Shows, external) })
	}
	r.uiOf().hooks.admitted.Store(&hook)
	reply := sc.do("show.save", "", sc.saving("evening", "New copy")).must(t)
	r.uiOf().hooks.admitted.Store(nil)
	cfg := r.a.Current().Config
	if got, ok := cfg.SavedShow("new-copy"); !ok || got.Name != "External work" {
		t.Fatalf("saving as new replaced the show a reload brought in under its id: now named %q", got.Name)
	}
	if reply.Look == "new-copy" || reply.Look == "" {
		t.Fatalf("the new show was kept as %q", reply.Look)
	}
	if got, ok := cfg.SavedShow(reply.Look); !ok || got.Name != "New copy" {
		t.Fatalf("the new show isn't kept under %q: named %q", reply.Look, got.Name)
	}
	if st := sc.draft(reply.Look); st == nil || sc.draft("evening") != nil {
		t.Errorf("the draft didn't go with the save to the new show %q", reply.Look)
	}
}
