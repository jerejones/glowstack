// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// groupTouches is where the writes the real group commands list are kept for
// the Places tree's own test (ui/src/workshop/places.test.ts reads it): what
// the tree watches is checked against what the server says, not against
// strings written beside it.
var groupTouches = filepath.Join("..", "..", "ui", "src", "workshop", "testdata", "group-touches.json")

// WP18c review 1, M2: each group command, made by another screen, is listed
// as these things, the group made here written G and the other H. The file
// is the record; GLOWSTACK_UPDATE=1 writes it. (Plant: a group's change of
// places listed as its bare existence; this fails, and so does the Places
// test that reads it.)
func TestAGroupsWritesAreListedAsThePlacesTreeReadsThem(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("Desk A"), r.screen("Desk B")
	by := b.session.Screen
	seen := 0
	// listed waits for B's next write on A's socket and gives its things, the ids written as names.
	listed := func(names map[string]string) []string {
		t.Helper()
		var out []string
		a.c.until("B's next write", func() bool {
			var ws []Touch
			for _, s := range a.c.states {
				for _, w := range s.msg.Touched {
					if w.By.Screen == by {
						ws = append(ws, w)
					}
				}
			}
			if len(ws) <= seen {
				return false
			}
			out = out[:0]
			for _, w := range ws[seen:] {
				for _, th := range w.Things {
					for id, n := range names {
						th = strings.ReplaceAll(th, id, n)
					}
					if !slices.Contains(out, th) {
						out = append(out, th)
					}
				}
			}
			seen = len(ws)
			return true
		})
		slices.Sort(out)
		return out
	}
	got := map[string][]string{}
	names := map[string]string{}
	g := b.do("place.group", "", map[string]any{"name": "Entrance", "places": []string{"shed", "yard"}}).must(t).IDs[0]
	names[g] = "G"
	got["make"] = listed(names)
	h := b.do("place.group", "", map[string]any{"name": "Side", "places": []string{"yard", "porch"}}).must(t).IDs[0]
	names[h] = "H"
	listed(names) // H made: G's own writes are what is kept
	b.do("place.group", "", map[string]any{"place": g, "name": "Entrance", "places": []string{"shed", "porch"}, "expect": map[string]any{"name": "Entrance", "places": []string{"shed", "yard"}}}).must(t)
	got["places"] = listed(names)
	b.do("place.rename", "", map[string]any{"place": g, "name": "Doorway", "expect": "Entrance"}).must(t)
	got["rename"] = listed(names)
	order, bad := siblingIDs(r.site(), g)
	if bad != nil {
		t.Fatal(bad)
	}
	b.do("place.move", "", map[string]any{"place": h, "before": g, "expect": order}).must(t)
	got["order"] = listed(names)
	b.do("place.ungroup", "", map[string]any{"place": g, "expect": map[string]any{"name": "Doorway", "places": []string{"shed", "porch"}}}).must(t)
	got["delete"] = listed(names)

	data, err := json.MarshalIndent(got, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	data = append(data, '\n')
	if os.Getenv("GLOWSTACK_UPDATE") == "1" {
		if err := os.MkdirAll(filepath.Dir(groupTouches), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(groupTouches, data, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(groupTouches)
	if err != nil {
		t.Fatalf("%v (GLOWSTACK_UPDATE=1 writes it)", err)
	}
	if string(want) != string(data) {
		t.Fatalf("the group commands' writes are not %s's:\n%s\nwant:\n%s", groupTouches, data, want)
	}
}
