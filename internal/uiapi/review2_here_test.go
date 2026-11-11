// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"net/http"
	"slices"
	"strconv"
	"testing"
)

// hereOf asks the light path for some lights (place=, light=) as the
// house is now, without waiting for a measurement.
func (r *rig) hereOf(query string) Why {
	r.t.Helper()
	var w Why
	if code := r.do("GET", r.url+APIPath+"why?"+query, nil, &w); code != http.StatusOK {
		r.t.Fatalf("why?%s: %d", query, code)
	}
	return w
}

func lookOf(w Why, id string) (WhyLook, bool) {
	i := slices.IndexFunc(w.Looks, func(l WhyLook) bool { return l.ID == id })
	if i < 0 {
		return WhyLook{}, false
	}
	return w.Looks[i], true
}

// WP4 review 2, R1 and R2: what a place (or one light) says of each look
// on it is that look's claim over exactly those lights, at the house
// version the answer is for; a change makes it not known until a
// measurement of the house after the change, never the claim from before.
func TestHereIsEachLooksClaimOverExactlyThoseLights(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	g := r.uiOf().gens.get(r.a)

	// Mixed: a lit look and a black one on two faces of the shed's eave.
	red := r.pushLook("shed-south", "solid", map[string]any{"color": "#ff0000"})
	black := r.pushLook("shed-west", "solid", map[string]any{"color": "#000000"})
	r.measured(1)
	w := r.hereOf("place=shed")
	if w.Kind != "place" || w.Version != r.a.HouseVersion().String() {
		t.Fatalf("kind %q version %q, house %s", w.Kind, w.Version, r.a.HouseVersion())
	}
	if l, ok := lookOf(w, red); !ok || l.Shows != "all" || l.Text != "Shows here." {
		t.Errorf("the lit look: %+v", l)
	}
	if l, ok := lookOf(w, black); !ok || l.Shows != "none" || l.Text != "Dark here." {
		t.Errorf("the black look: %+v", l)
	}
	if w.Shows != "part" {
		t.Errorf("the shed shows %q: %s", w.Shows, w.Says)
	}

	// A setting changes (its color to black): the answer is for the new
	// version, and says nothing measured before it.
	sc.do("look.change", "", map[string]any{"look": red, "settings": map[string]any{"color": "#000000"}}).must(t)
	w = r.hereOf("place=shed")
	if l, _ := lookOf(w, red); l.Shows == "all" || l.Shows == "part" {
		t.Errorf("right after the change, a claim from before it: %+v", l)
	}
	if h := r.uiOf().house(); h.Version != r.a.HouseVersion().String() {
		t.Errorf("the house topic's version %q, the house's %s", h.Version, r.a.HouseVersion())
	}
	r.measured(1)
	w = r.hereOf("place=shed")
	if l, _ := lookOf(w, red); l.Shows != "none" || l.Text != "Dark here." {
		t.Errorf("measured after the change: %+v", l)
	}
	if w.Shows != "none" {
		t.Errorf("the shed, black where anything is on it: %q %s", w.Shows, w.Says)
	}
	if p := r.uiOf().powerTopic(); p.Measured == "" {
		t.Error("the power topic names no measurement")
	}

	// Part of a strip: its lights, not the strip's. A look on the rest of
	// the eave is not on the shed's north face.
	r.clear()
	south := r.pushLook("shed-south", "solid", map[string]any{"color": "#ff0000"})
	r.measured(1)
	w = r.hereOf("place=shed-north")
	if len(w.Looks) != 0 || w.Shows != "none" || w.Lit != 0 {
		t.Errorf("shed-north with a look on shed-south only: shows %q, %d lit, looks %+v", w.Shows, w.Lit, w.Looks)
	}

	// One light: on shed-south, the look shows there; on shed-north,
	// nothing is on it.
	at := func(place string) int32 {
		i := slices.IndexFunc(g.site.Places, func(p Place) bool { return p.ID == place })
		if i < 0 || len(g.site.Places[i].Spans) == 0 {
			t.Fatalf("no place %s", place)
		}
		return g.site.Places[i].Spans[0][0]
	}
	w = r.hereOf("light=" + strconv.Itoa(int(at("shed-south"))))
	if l, ok := lookOf(w, south); w.Kind != "light" || w.Lights != 1 || !ok || l.Shows != "all" {
		t.Errorf("one light of shed-south: %+v", w)
	}
	w = r.hereOf("light=" + strconv.Itoa(int(at("shed-north"))))
	if len(w.Looks) != 0 || w.Shows != "none" {
		t.Errorf("one light of shed-north: %+v", w)
	}
}
