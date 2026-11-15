// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
	"time"
)

// FX5c review 3: the answer to each command a draft sends says what it
// wrote, as the screens read it back: a place's name, its other names and a
// group as written (the server's own normal form: trimmed, a place given
// twice once), with the site generation that holds them; a timed look's
// revision; where the house is. A draft takes that as the version it is on.
// (Plant: Wrote left out of placeGroup's answer fails at "group".)
func TestTheAnswerSaysWhatItWrote(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	rep := sc.do("place.rename", "r1", map[string]any{"place": "shed", "name": "  Barn  ", "expect": "Shed"}).must(t)
	if w := rep.Wrote; w == nil || w.Name != "Barn" || w.Gen == 0 || w.Gen != r.site().Gen {
		t.Fatalf("rename: wrote %+v, site gen %d", rep.Wrote, r.site().Gen)
	}
	rep = sc.do("place.also", "a1", map[string]any{"place": "porch", "also": []string{" Stoop ", "Front step"}, "expect": []string{}}).must(t)
	if w := rep.Wrote; w == nil || !slices.Equal(w.Also, []string{"Stoop", "Front step"}) || w.Gen != r.site().Gen {
		t.Fatalf("also: wrote %+v", rep.Wrote)
	}
	rep = sc.do("place.group", "g1", map[string]any{"name": "Entrance", "places": []string{"shed", "porch", "shed"}}).must(t)
	if w := rep.Wrote; w == nil || w.Group == nil || w.Group.Name != "Entrance" || !slices.Equal(w.Group.Places, []string{"shed", "porch"}) || w.Gen != r.site().Gen {
		t.Fatalf("group: wrote %+v", rep.Wrote)
	}
	// A no-op still says what is there: the draft is on it.
	rep = sc.do("place.rename", "r2", map[string]any{"place": "shed", "name": "Barn", "expect": "Barn"}).must(t)
	if w := rep.Wrote; w == nil || w.Name != "Barn" {
		t.Fatalf("rename to the same: wrote %+v", rep.Wrote)
	}

	z := siteZone(t)
	s := newSchedRig(t, time.Date(2026, 11, 11, 17, 0, 0, 0, z), docOf(&fictionalSite), rigOptions{})
	raw, err := os.ReadFile("testdata/schedule-page-save.json")
	if err != nil {
		t.Fatal(err)
	}
	var args map[string]any
	if err := json.Unmarshal(raw, &args); err != nil {
		t.Fatal(err)
	}
	desk := s.screen("Desk")
	rep = desk.do("schedule.save", "", args).must(t)
	if w := rep.Wrote; w == nil || w.Rev == "" || w.Rev != s.timedLook(rep.IDs[0]).Rev {
		t.Fatalf("schedule.save: wrote %+v, the look's rev %q", rep.Wrote, s.timedLook(rep.IDs[0]).Rev)
	}
	loc := map[string]any{"latitude": 40.5, "longitude": -3.25, "time_zone": "Europe/Madrid"}
	rep = desk.do("schedule.locate", "", map[string]any{"location": loc, "expect": map[string]any{"location": map[string]any{"latitude": fictionalSite.Latitude, "longitude": fictionalSite.Longitude, "time_zone": fictionalSite.TimeZone}}}).must(t)
	if w := rep.Wrote; w == nil || w.Location == nil || w.Location.Latitude != 40.5 || w.Location.Longitude != -3.25 || w.Location.TimeZone != "Europe/Madrid" {
		t.Fatalf("schedule.locate: wrote %+v", rep.Wrote)
	}

	// Review 4, S1: the location as the topic shows it, not as the override is stored: cleared on a site whose config
	// has one, the answer says the config's; and so does the same clear again, a no-op. (Plant: the stored override
	// answered fails at "cleared".)
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	large := newSchedRig(t, time.Date(2026, 11, 11, 17, 0, 0, 0, z), docOf(&fictionalSite), rigOptions{site: "fictional-large", data: data})
	for _, when := range []string{"cleared", "cleared again"} {
		rep = large.screen("Desk").do("schedule.locate", "", map[string]any{"location": nil}).must(t)
		shown := large.u.scheduleTopic().Location
		if rep.Wrote == nil || rep.Wrote.Location == nil || shown == nil || *rep.Wrote.Location != *shown {
			t.Fatalf("%s: wrote %+v, the topic shows %+v", when, rep.Wrote, shown)
		}
	}
}
