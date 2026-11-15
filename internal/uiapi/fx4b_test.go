// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// FX4b, TB14: what a show put on a place would go over: a look under the
// place, not one beside it, and nothing on a house with none; the whole
// house (nil) is under every look that lights anything; top first.
func TestUnderPlace(t *testing.T) {
	t.Parallel()
	place := []int32{10, 11, 12, 13}
	under := coverLook{id: "u", name: "Warm white", lights: []int32{2, 12, 40}}
	beside := coverLook{id: "b", name: "Sparks", lights: []int32{20, 21}}
	dark := coverLook{id: "d", name: "Nowhere", lights: nil}
	top := coverLook{id: "t", name: "Frost", lights: []int32{13}}
	for _, c := range []struct {
		name  string
		place []int32
		looks []coverLook
		want  []string
	}{
		{"a look under the place", place, []coverLook{under}, []string{"u"}},
		{"a look beside it: not under", place, []coverLook{beside}, []string{}},
		{"under and beside: only the one under", place, []coverLook{under, beside}, []string{"u"}},
		{"none on the house", place, nil, []string{}},
		{"top first, as the stack has them", place, []coverLook{top, beside, under}, []string{"t", "u"}},
		{"the whole house: every look that lights anything", nil, []coverLook{top, beside, dark, under}, []string{"t", "b", "u"}},
	} {
		got := []string{}
		for _, l := range underPlace(c.place, c.looks) {
			got = append(got, l.ID)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

// FX4b, TB14: the house publishes it. A show put on goes on top of the house,
// so a second show put on finds the first under it, top first.
func TestTheHouseSaysWhatAShowPutOnWouldCover(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), data: data})
	sc := r.screen("")
	ids := func() []string {
		out := []string{}
		for _, l := range r.uiOf().house().UnderPutOn {
			out = append(out, l.ID)
		}
		return out
	}
	looksOn := func() []string {
		out := []string{}
		for _, l := range r.uiOf().house().Looks {
			out = append(out, l.ID)
		}
		return out
	}
	if got, want := ids(), looksOn(); !slices.Equal(got, want) {
		t.Fatalf("before: under a show put on %v, want every look on the house, top first, %v", got, want)
	}
	put := func(name, place string) string {
		sc.newShowCalled(name)
		sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": place, "settings": map[string]any{"color": "#0000ff"}})).must(t)
		id := sc.do("show.save", "", sc.saving(newShow, name)).must(t).Look
		return sc.do("show.put_on", "", map[string]any{"show": id, "expect": sc.libraryShow(id).Version}).must(t).IDs[0]
	}
	first := put("Owls rail", "porch")
	if got := ids(); len(got) == 0 || got[0] != first {
		t.Fatalf("one show on: %v, want %s first (top)", got, first)
	}
	second := put("Lamp walk", "porch")
	got := ids()
	if len(got) < 2 || got[0] != second || got[1] != first {
		t.Fatalf("two shows on: %v, want %s then %s, top first", got, second, first)
	}
	if want := looksOn(); !slices.Equal(got, want) {
		t.Errorf("under a show put on %v, want every look on the house, top first, %v", got, want)
	}
}
