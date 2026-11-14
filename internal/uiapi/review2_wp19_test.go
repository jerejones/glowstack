// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// WP19 review 2's findings, each as the rule it broke.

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
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	sc.do("show.save", "", sc.saving("evening", "")).must(t)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 3.0})).must(t)
	hook := func(name string) {
		if name != "show.save" {
			return
		}
		// An act: it draws nothing, so the show's version, which the save
		// names, doesn't move, and the save goes on over it.
		handEditShows(t, r, func(f *config.ShowsFile) {
			f.Shows[0].Acts = append(f.Shows[0].Acts, config.ShowAct{Name: "External change"})
		})
	}
	r.uiOf().hooks.admitted.Store(&hook)
	sc.do("show.save", "", sc.saving("evening", "")).must(t)
	r.uiOf().hooks.admitted.Store(nil)
	// The reload came before this save: the save's own item is unmarked.
	sc.do("undo", "", nil).must(t)
	if got, _ := r.a.Current().Config.SavedShow("evening"); !slices.ContainsFunc(got.Acts, func(a config.ShowAct) bool { return a.Name == "External change" }) {
		t.Fatalf("undo put back %+v, not what the save replaced (the reloaded one)", got.Acts)
	}
}
