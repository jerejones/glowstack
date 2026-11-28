// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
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
// is the record; GLOWSTACK_UPDATE=1 writes it. Each command is read by its
// screen and seq, and the made group's listing is delivered once more before
// the next command, as the hub may (review 2, R2-M1). (Plants: a group's
// change of places listed as its bare existence; and the read by screen and
// a count of deliveries, which takes the second listing for the next
// command: each fails on the record.)
func TestAGroupsWritesAreListedAsThePlacesTreeReadsThem(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("Desk A"), r.screen("Desk B")
	by := b.session.Screen
	// listed waits until A's socket has listed B's command seq (the command just made: its screen and its seq,
	// never "B's next delivery") and gives that command's things alone, the ids written as names. A command may be
	// listed twice, early and again with its value (the hub's contract): both listings are its, and a late second
	// listing of an earlier command is never taken for this one (review 2, R2-M1).
	listed := func(seq uint64, names map[string]string) []string {
		t.Helper()
		var out []string
		a.c.until(fmt.Sprintf("B's command %d listed", seq), func() bool {
			out = out[:0]
			for _, s := range a.c.states {
				for _, w := range s.msg.Touched {
					if w.By.Screen != by || w.Seq != seq {
						continue
					}
					for _, th := range w.Things {
						for id, n := range names {
							th = strings.ReplaceAll(th, id, n)
						}
						if !slices.Contains(out, th) {
							out = append(out, th)
						}
					}
				}
			}
			return len(out) > 0
		})
		slices.Sort(out)
		return out
	}
	// again delivers a command's listing once more, as the hub may (early, then with its value), through the real
	// hub and socket, and waits until A has had it twice: what the next read must neither take nor be satisfied by.
	again := func(seq uint64) {
		t.Helper()
		var w Touch
		a.c.mu.Lock()
		for _, s := range a.c.states {
			for _, x := range s.msg.Touched {
				if x.By.Screen == by && x.Seq == seq {
					w = x
				}
			}
		}
		a.c.mu.Unlock()
		u := r.uiOf()
		u.hub.Touch(w)
		u.hub.Update()
		a.c.until(fmt.Sprintf("B's command %d listed again", seq), func() bool {
			n := 0
			for _, s := range a.c.states {
				for _, x := range s.msg.Touched {
					if x.By.Screen == by && x.Seq == seq {
						n++
					}
				}
			}
			return n >= 2
		})
	}
	got := map[string][]string{}
	names := map[string]string{}
	g := b.do("place.group", "", map[string]any{"name": "Entrance", "places": []string{"shed", "yard"}}).must(t).IDs[0]
	names[g] = "G"
	got["make"] = listed(b.seq, names)
	h := b.do("place.group", "", map[string]any{"name": "Side", "places": []string{"yard", "porch"}}).must(t).IDs[0]
	names[h] = "H"
	listed(b.seq, names) // H made: G's own writes are what is kept
	// H's listing delivered once more before G's change (R2-M1's schedule, made here every run): G's change is read
	// by its own seq, so H's second listing neither stands in for it nor adds H's things to it.
	again(b.seq)
	b.do("place.group", "", map[string]any{"place": g, "name": "Entrance", "places": []string{"shed", "porch"}, "expect": map[string]any{"name": "Entrance", "places": []string{"shed", "yard"}}}).must(t)
	got["places"] = listed(b.seq, names)
	b.do("place.rename", "", map[string]any{"place": g, "name": "Doorway", "expect": "Entrance"}).must(t)
	got["rename"] = listed(b.seq, names)
	order, bad := siblingIDs(r.site(), g)
	if bad != nil {
		t.Fatal(bad)
	}
	b.do("place.move", "", map[string]any{"place": h, "before": g, "expect": order}).must(t)
	got["order"] = listed(b.seq, names)
	b.do("place.ungroup", "", map[string]any{"place": g, "expect": map[string]any{"name": "Doorway", "places": []string{"shed", "porch"}}}).must(t)
	got["delete"] = listed(b.seq, names)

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
