// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// WP19 review 2's findings, each as the rule it broke.

// M2: a show write's inverse is what the write itself replaced, read
// under its lock, whatever happened before the write took it. Here the
// saved show's entry is changed by hand and reloaded at the moment the
// save is admitted, before it takes the data gate (the last moment
// another source can come in: after it, a reload waits for the gate). The
// hand edit is to the hash kept of the config show's original, which is
// part of the entry the write replaces but not of the show's document,
// so the save, which names the document's revision the screen showed
// (decision 32; WP19b review 1, M1), is still made over it; its undo puts
// back the entry the write replaced, with the reloaded hash, not the one
// from before the reload. (The reload came before the save, so it marks
// only the earlier save's item, and this undo doesn't ask.)
func TestM2ASavesInverseIsWhatItsWriteReplaced(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(t)
	sc.do("show.save", "", sc.saving("evening", "")).must(t)
	sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 3.0})).must(t)
	external := strings.Repeat("ab", 32)
	hook := func(name string) {
		if name != "show.save" {
			return
		}
		handEditShows(t, r, func(f *config.ShowsFile) { f.Originals["evening"] = external })
	}
	r.uiOf().hooks.admitted.Store(&hook)
	sc.do("show.save", "", sc.saving("evening", "")).must(t)
	r.uiOf().hooks.admitted.Store(nil)
	// The reload came before this save: the save's own item is unmarked.
	sc.do("undo", "", nil).must(t)
	if got := r.a.Current().Config.SavedShows.Originals["evening"]; got != external {
		t.Fatalf("undo put back the original's hash %q, not what the save replaced (the reloaded one)", got)
	}
}
