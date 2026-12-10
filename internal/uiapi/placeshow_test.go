// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// TestPlaceShowsWhatIsTrueOfTheWholePlace holds FX1's D2 on the large
// fictional site: a place's row names one look only when that look shows
// on all of it. A look on a porch rail is the whole of the rail, part of
// the porch and part of Everything; an opaque look over all of the porch
// hides it there, and a see-through one shows with what is under it.
func TestPlaceShowsWhatIsTrueOfTheWholePlace(t *testing.T) {
	st := siteOf(t, newSiteApp(t, "fictional-large"))
	lightsOf := func(id string) []int32 {
		for _, p := range st.Places {
			if p.ID == id {
				var out []int32
				for _, r := range p.Spans {
					for k := r[0]; k <= r[1]; k++ {
						out = append(out, k)
					}
				}
				return out
			}
		}
		t.Fatalf("no place %s", id)
		return nil
	}
	look := func(id, place string, covers bool) site.ShownLook {
		return site.ShownLook{ID: id, Lights: lightsOf(place), Covers: covers}
	}
	type want struct {
		looks []string
		whole bool
	}
	for _, c := range []struct {
		name  string
		looks []site.ShownLook // top first
		want  map[string]*want
	}{
		{"nothing on", nil, map[string]*want{"everything": nil, "porch": nil}},
		{"one look on a small place", []site.ShownLook{look("white", "porch-rail", true)}, map[string]*want{
			"porch-rail": {[]string{"white"}, true},
			"porch":      {[]string{"white"}, false},
			"everything": {[]string{"white"}, false},
			"shed":       nil,
		}},
		{"one look on all of it, a smaller one under", []site.ShownLook{look("dusk", "porch", true), look("white", "porch-rail", true)}, map[string]*want{
			"porch-rail": {[]string{"dusk"}, true},
			"porch":      {[]string{"dusk"}, true},
			"everything": {[]string{"dusk"}, false},
		}},
		{"a small look on top of a whole one", []site.ShownLook{look("white", "porch-rail", true), look("dusk", "everything", true)}, map[string]*want{
			"porch-rail": {[]string{"white"}, true},
			"porch":      {[]string{"white", "dusk"}, false},
			"everything": {[]string{"white", "dusk"}, false},
			"shed":       {[]string{"dusk"}, true},
		}},
		{"a see-through look shows with what is under it", []site.ShownLook{look("glitter", "everything", false), look("dusk", "everything", true)}, map[string]*want{
			"everything": {[]string{"glitter", "dusk"}, true},
			"porch":      {[]string{"glitter", "dusk"}, true},
		}},
	} {
		got := map[string]HousePlace{}
		for _, hp := range site.PlaceShows(st, st.Lights, c.looks) {
			got[hp.ID] = hp
		}
		for place, w := range c.want {
			hp, ok := got[place]
			switch {
			case w == nil && ok:
				t.Errorf("%s: %s lists %v", c.name, place, hp.Looks)
			case w != nil && (!ok || !slices.Equal(hp.Looks, w.looks) || hp.Whole != w.whole):
				t.Errorf("%s: %s is %v whole=%v, want %v whole=%v", c.name, place, hp.Looks, hp.Whole, w.looks, w.whole)
			}
		}
	}
}
