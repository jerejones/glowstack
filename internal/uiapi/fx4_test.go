// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// FX4, T1: the house says which saved version of a show a look plays, so
// the show editor can say the show it was opened for is on the house as
// saved, or as it was before its last save; a look that plays no show says
// none.
func TestTheHouseSaysWhichVersionOfAShowIsOn(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Dusk rail")
	cue := sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t).Item
	id := sc.do("show.save", "", sc.saving(newShow, "Dusk rail")).must(t).Look
	first := sc.libraryShow(id).Version
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": first}).must(t)
	on := func() (versions []string) {
		for _, l := range r.uiOf().house().Looks {
			if l.Pattern == id {
				versions = append(versions, l.ShowVersion)
			}
		}
		return versions
	}
	if v := on(); len(v) != 1 || v[0] != first {
		t.Fatalf("on the house: %v, want [%s]", v, first)
	}
	// Saved again: the house still has the version it was put on as.
	sc.do("show.cue.change", "", sc.of(id, map[string]any{"cue": cue, "settings": map[string]any{"color": "#ff0000"}})).must(t)
	sc.do("show.save", "", sc.saving(id, "")).must(t)
	second := sc.libraryShowWhere(id, func(l LibraryShow) bool { return l.Version != first }).Version
	if v := on(); len(v) != 1 || v[0] != first {
		t.Errorf("after saving again: %v, want the earlier %s (not %s)", v, first, second)
	}
	for _, l := range r.uiOf().house().Looks {
		if l.Pattern != id && l.ShowVersion != "" {
			t.Errorf("a look that plays no show says a version: %+v", l.ShowVersion)
		}
	}
}
