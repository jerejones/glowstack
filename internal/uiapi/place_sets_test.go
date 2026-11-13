// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/stack"
)

// TestSitePlacesAreLookPlaces: the site document's place ids (named
// places, "run:<strip>" columns and rungs, "everything") are what a look's
// place set takes, and its lights are the engine's. A look on several of
// them, less others, covers exactly the union of their spans less the
// union of the others', whether a place is whole strips or part of one.
func TestSitePlacesAreLookPlaces(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	s := siteOf(t, a)
	eng := a.Current().Engine
	lights := func(ids ...string) []int32 {
		var out []int32
		for _, id := range ids {
			out = append(out, lightsOf(s, id)...)
		}
		slices.Sort(out)
		return slices.Compact(out)
	}
	minus := func(x, y []int32) []int32 {
		return slices.DeleteFunc(slices.Clone(x), func(p int32) bool { _, in := slices.BinarySearch(y, p); return in })
	}
	// Every id the document offers as a place resolves to its lights.
	ids := []string{s.Everything}
	for _, p := range s.Places {
		ids = append(ids, p.ID)
	}
	for _, c := range s.Columns {
		ids = append(ids, c.Place)
	}
	for _, st := range s.Strips {
		ids = append(ids, st.Place)
		for _, r := range st.Ladder {
			ids = append(ids, r.Place)
		}
	}
	slices.Sort(ids)
	for _, id := range slices.Compact(ids) {
		var l stack.Layer
		l.SetPlace([]string{id}, nil)
		got, err := eng.Pixels(&l)
		if err != nil || !slices.Equal(got, lights(id)) {
			t.Errorf("%s: the engine has %d lights (%v), the site %d", id, len(got), err, len(lights(id)))
		}
	}
	for _, c := range []struct{ targets, except []string }{
		// Two places in two zones, one of them part of a strip.
		{[]string{"west-side", "porch-rail"}, nil},
		// A zone less a column and less part of a strip.
		{[]string{"west-fence"}, []string{"all-gates", "west-side"}},
		// A place across zones, less one strip's column.
		{[]string{"north-fence", "run:fence-e4"}, []string{"run:fence-w7"}},
		// Everything less a place that holds whole strips and part of one.
		{[]string{s.Everything}, []string{"shed-south-face"}},
	} {
		var l stack.Layer
		l.SetPlace(c.targets, c.except)
		got, err := eng.Pixels(&l)
		want := minus(lights(c.targets...), lights(c.except...))
		if err != nil || len(want) == 0 || !slices.Equal(got, want) {
			t.Errorf("%v less %v: the engine has %d lights (%v), the site's spans give %d", c.targets, c.except, len(got), err, len(want))
		}
	}
}
