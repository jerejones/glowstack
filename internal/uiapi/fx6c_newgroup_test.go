// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
)

// FX6c, WT2: the site says where a group made now will be
// (Site.NewGroupAfter), and a group made then is there: on a site with
// only the config's groups, first; with groups made here, after them and
// before the config's; once the groups have been put in an order here,
// last. (Plant: newGroupAfter answering the last group always fails at
// "the first made here".)
func TestANewGroupGoesWhereTheSiteSays(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{site: "fictional-large"})
	sc := r.screen("Desk")
	s := r.site()
	if !slices.ContainsFunc(s.Groups, func(g Group) bool { return g.Config }) {
		t.Fatal("the site has no groups from the config files to read the order against")
	}
	zones := []string{}
	for _, z := range s.Zones {
		zones = append(zones, z.Place)
	}
	if len(zones) < 4 {
		t.Fatalf("too few zones: %v", zones)
	}
	at := func(gs []Group, id string) int { return slices.IndexFunc(gs, func(g Group) bool { return g.ID == id }) }
	made := func(what, name string, places []string) {
		t.Helper()
		after := r.site().NewGroupAfter
		rep := sc.do("place.group", what, map[string]any{"name": name, "places": places}).must(t)
		gs := r.site().Groups
		want := 0
		if after != "" {
			want = at(gs, after) + 1
		}
		if got := at(gs, rep.IDs[0]); got != want {
			t.Fatalf("%s: the site said after %q (index %d); the group is at %d of %v", what, after, want, got, gs)
		}
	}
	made("the first made here", "Review one", zones[0:2])
	if r.site().Groups[0].Config {
		t.Fatal("the first made here is not first")
	}
	made("the second made here", "Review two", zones[1:3])
	// Put in an order here: a config group moved to the head of the groups.
	last := r.site().Groups[len(r.site().Groups)-1].ID
	sc.do("place.move", "m1", map[string]any{"place": last, "before": r.site().Groups[0].ID}).must(t)
	made("after the groups are ordered here", "Review three", zones[2:4])
	if gs := r.site().Groups; gs[len(gs)-1].Name != "Review three" {
		t.Fatalf("after an order: not last: %v", gs)
	}
}
