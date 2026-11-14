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

// FX4, T2's reproduction (Opus's case, on the fictional site): save a new
// show, open another, and press the editor's Undo until the first show's
// steps run. Read from the engine, not the screen: the library's copy of the
// first show must stay whole (decision 32: an undo after a save makes the
// show changed again, never silently undoing the library's write).
func TestUndoPastASaveLeavesTheLibrarysCopyWhole(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	sc.newShowCalled("Lamp walk")
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "at": 5.0, "settings": map[string]any{"color": "#00ff00"}})).must(t)
	id := sc.do("show.save", "", sc.saving(newShow, "Lamp walk")).must(t).Look
	libCues := func() int {
		for _, s := range r.a.Current().Config.ShowsInEffect() {
			if s.ID == id {
				return len(s.Cues)
			}
		}
		return -1
	}
	if n := libCues(); n != 2 {
		t.Fatalf("saved with %d cues, want 2", n)
	}
	// "Open" another show: looking sends nothing. Then Undo, as the header offers it, until nothing is left.
	for i := 0; i < 10; i++ {
		out := sc.do("show.undo", "", map[string]any{"expect": sc.undoShown()})
		if out.err.Code != "" {
			t.Logf("undo %d: %s (%s)", i+1, out.err.Code, out.err.Text)
			break
		}
		st := sc.draft(id)
		cues := -1
		if st != nil {
			cues = len(st.spec.Cues)
		}
		t.Logf("undo %d: %q; the session's copy of %s has %d cues (unsaved %v); the library's has %d", i+1, out.reply.Text, id, cues, st != nil && unsaved(showsByID(r.a.Current().Config.ShowsInEffect()), st), libCues())
		if n := libCues(); n != 2 {
			t.Fatalf("undo %d changed the library's copy: %d cues", i+1, n)
		}
	}
}
