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
	// A light's number on its output counts from that output's start,
	// not from the controller's (WP4 review 1, S1): the lowest light of
	// every output after the first is number 1 on it.
	checked := 0
	for _, c := range r.a.Current().Config.Controllers {
		var base int32 = -1
		for _, lc := range site.Controllers {
			if lc.ID == c.ID {
				base = lc.First
			}
		}
		for k, o := range c.Outputs {
			if k == 0 || base < 0 || o.Count == 0 {
				continue
			}
			var l Light
			if code := r.do("GET", r.url+APIPath+"lights/"+strconv.Itoa(int(base)+o.Start), nil, &l); code != http.StatusOK {
				t.Fatalf("light at %s output %d: %d", c.ID, o.Number, code)
			}
			if l.Output != o.Number || l.OutputLight != 1 {
				t.Errorf("%s output %d's lowest light: output %d, light %d on it", c.ID, o.Number, l.Output, l.OutputLight)
			}
			checked++
		}
	}
	if checked == 0 {
		t.Fatal("no controller with a second output to check")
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
