// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// A place reads the same in the site document, a look's place in the
// house topic and the history's sentence: the app's one rule.
func TestPlaceWordsAreTheSites(t *testing.T) {
	t.Parallel()
	for _, site := range []string{"fictional", "fictional-large"} {
		a := newSiteApp(t, site)
		s := siteOf(t, a)
		for _, p := range s.Places {
			if got := a.PlaceWord(p.ID); got != p.Name {
				t.Errorf("%s: place %s is %q in the site, %q in a sentence", site, p.ID, p.Name, got)
			}
		}
		for _, st := range s.Strips {
			if got := a.PlaceWord(st.Place); got != st.Name {
				t.Errorf("%s: strip %s is %q in the site, %q in a sentence", site, st.Place, st.Name, got)
			}
			for _, r := range st.Ladder {
				if got := a.PlaceWord(r.Place); got != r.Name {
					t.Errorf("%s: rung %s is %q in the site, %q in a sentence", site, r.Place, r.Name, got)
				}
			}
		}
		if got := a.PlaceWord("all"); got != "Everything" {
			t.Errorf("%s: all is %q", site, got)
		}
	}
}

// The history's sentence uses the site's names: never "Run:…" or "All".
func TestSentencesSayTheSitesNames(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional")
	for _, c := range []struct {
		targets, except []string
		want            string
	}{
		{[]string{"run:tower"}, nil, "API put Solid on Tower"},
		{[]string{"all"}, nil, "API put Solid on Everything"},
		{[]string{"shed"}, []string{"run:tower"}, "API put Solid on Shed, except Tower"},
		{[]string{"porch", "run:fence-east"}, nil, "API put Solid on Porch and Fence east"},
	} {
		l := stack.Layer{Effect: "solid", Params: map[string]any{"color": "#ffffff"}}
		l.SetPlace(c.targets, c.except)
		if _, err := a.Stack.Push(journal.API, l); err != nil {
			t.Fatal(err)
		}
		e, _ := a.Journal.Last()
		if e.Text != c.want {
			t.Errorf("%v less %v: %q, want %q", c.targets, c.except, e.Text, c.want)
		}
	}
}
