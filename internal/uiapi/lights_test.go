// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/jerejones/glowstack/internal/layout"
)

// TestLightAtEveryEnd asks for the first and last light of every strip of
// the large site: each is named on its strip, numbered along it from 1, on
// its controller, in the smallest place that holds it.
func TestLightAtEveryEnd(t *testing.T) {
	r := newRig(t, rigOptions{site: "fictional-large"})
	var site Site
	if code := r.do("GET", r.url+APIPath+"site", nil, &site); code != http.StatusOK {
		t.Fatalf("site: %d", code)
	}
	for i, s := range site.Strips {
		if s.Unassigned {
			continue
		}
		for _, p := range []int32{s.First, s.Last} {
			var l Light
			if code := r.do("GET", r.url+APIPath+"lights/"+strconv.Itoa(int(p)), nil, &l); code != http.StatusOK {
				t.Fatalf("light %d: %d", p, code)
			}
			if l.Strip != i || l.StripID != s.ID || l.Of != s.Lights || l.Number < 1 || l.Number > s.Lights || l.Zone != s.Zone {
				t.Errorf("light %d: %+v, strip %d %s of %d in %s", p, l, i, s.ID, s.Lights, s.Zone)
			}
			want := 1
			if (p == s.First) == s.Reversed {
				want = s.Lights
			}
			if l.Number != want {
				t.Errorf("light %d of %s (reversed %v) is number %d, want %d", p, s.ID, s.Reversed, l.Number, want)
			}
			if c := site.Controllers[s.Controller]; l.Controller != c.ID || l.Index != int(p-c.First) {
				t.Errorf("light %d: controller %s index %d, want %s %d", p, l.Controller, l.Index, c.ID, p-c.First)
			}
			if l.Output < 1 {
				t.Errorf("light %d: output %d", p, l.Output)
			}
			if l.Position == "none" && s.Drawn {
				t.Errorf("light %d of a drawn strip has no position", p)
			}
			// The place is the smallest that holds it, and not Everything.
			var held Place
			for _, pl := range site.Places {
				if !pl.Everything && inSpans(pl.Spans, p) && (held.ID == "" || pl.Lights < held.Lights) {
					held = pl
				}
			}
			if l.Place != held.ID {
				t.Errorf("light %d: place %q, want %q", p, l.Place, held.ID)
			}
		}
	}
	for _, bad := range []string{"-1", strconv.Itoa(site.Lights), "x"} {
		if code := r.do("GET", r.url+APIPath+"lights/"+bad, nil, nil); code != http.StatusNotFound {
			t.Errorf("light %s: %d, want 404", bad, code)
		}
	}
}

func TestPositionKnown(t *testing.T) {
	a := func(i int, src string) layout.Anchor { return layout.Anchor{Index: i, Source: src} }
	ends := []layout.Anchor{a(0, "end"), a(10, "measured"), a(20, "measured"), a(30, "end")}
	for _, c := range []struct {
		at, step int
		want     string
	}{
		{10, 1, "measured"}, {15, 1, "measured"}, {5, 1, "estimated"}, {25, 1, "estimated"},
		{15, -1, "measured"}, {25, -1, "estimated"},
	} {
		if got := positionKnown(ends, c.at, c.step); got != c.want {
			t.Errorf("light at %d (step %d): %s, want %s", c.at, c.step, got, c.want)
		}
	}
}
