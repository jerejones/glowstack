// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The twin of TestUndoNeverSilentlyDiscardsAnotherScreensChange for the
// places overlay (WP12 reviews 1 and 2): every sequence of commands from
// three screens up to a small length, over names, the zones' order, the
// groups' order, and groups made and deleted (so the set of groups grows
// and shrinks between a change and its undo), with A's commands in one
// undo group and each its own step. Then A's undo without confirmation,
// and a confirmed undo if it asked. After each:
//
//   - a refused undo changes nothing, the file on disk included;
//   - safety: an undo that is done leaves every value another screen set
//     as it was or back to theirs: a name, a group's places, and each
//     place another screen moved, made or deleted stays where they left
//     it (the place it comes just before, and whether it is there);
//   - completeness: an undo that is done takes back each of A's values in
//     the step, when no one else touched it or its kind's order since; a
//     confirmed one takes back all of them that still can be;
//   - the file is the overlay the app has, nothing half written.
//
// A value here is explicit: what the command set (a moved place's
// position, a group's places, a name), not every position that shifted
// around it.
var placesSets = []struct {
	name  string
	ops   []op
	depth int
}{
	{"groups", []op{{"A", "second first"}, {"A", "first last"}, {"B", "make third"}, {"B", "third first"}, {"B", "delete second"}, {"C", "first first"}}, 3},
	// A makes and deletes groups; B and C move, rename and change them
	// before A's undo (review 3, M3).
	{"made", []op{{"A", "make third"}, {"A", "delete second"}, {"A", "third first"}, {"B", "third first"}, {"B", "rename third"}, {"C", "third members"}, {"C", "make third"}, {"B", "delete third"}, {"B", "second first"}}, 3},
	{"kinds", []op{{"A", "rename porch"}, {"A", "porch zone first"}, {"A", "second first"}, {"B", "rename porch"}, {"B", "front zone first"}, {"C", "make third"}, {"C", "delete second"}}, 3},
}

// placesStart is the overlay every sequence starts from: two groups made
// in the app.
const placesStart = `schema: 1
names: {"group:first": First, "group:second": Second}
groups:
  - id: group:first
    places: [shed, porch]
  - id: group:second
    places: [yard, porch]
`

func TestUndoOfPlacesNeverDiscardsAnotherScreensChange(t *testing.T) {
	var total, asked atomic.Int64
	start := time.Now()
	for _, set := range placesSets {
		t.Run(set.name, func(t *testing.T) {
			t.Parallel()
			w := newUndoWorld(t)
			var seqs [][]op
			var grow func(prefix []op)
			grow = func(prefix []op) {
				if slices.ContainsFunc(prefix, func(o op) bool { return o.who == "A" }) {
					seqs = append(seqs, slices.Clone(prefix))
				}
				if len(prefix) == set.depth-raceShorter {
					return
				}
				for _, o := range set.ops {
					grow(append(prefix, o))
				}
			}
			grow(nil)
			for _, seq := range seqs {
				for _, grouped := range []bool{true, false} {
					if !grouped && countOf(seq, "A") < 2 {
						continue
					}
					total.Add(1)
					if failure, didAsk := runPlaces(w, seq, grouped); failure != "" {
						t.Fatalf("%s (A grouped: %v): %s", describeOps(seq), grouped, failure)
					} else if didAsk {
						asked.Add(1)
					}
				}
			}
		})
	}
	t.Cleanup(func() {
		t.Logf("%d sequences, %d asked first, in %v", total.Load(), asked.Load(), time.Since(start).Round(time.Millisecond))
	})
}

// placesRead is every value the sequences can set, as the site has it:
// each name, each group's places, and each group's and zone's position
// (the one after it, "" for last, "-" for not there).
func placesRead(r *rig) map[string]any {
	s := r.site()
	out := map[string]any{}
	p := r.a.Current().Config.Places
	out["name porch"] = p.Names["porch"]
	out["name group:third"] = p.Names["group:third"]
	pos := func(kind string, ids []string) {
		for i, id := range ids {
			next := ""
			if i+1 < len(ids) {
				next = ids[i+1]
			}
			out["pos "+kind+" "+id] = next
		}
	}
	var groups, zones []string
	for _, g := range s.Groups {
		groups = append(groups, g.ID)
	}
	for _, z := range s.Zones {
		zones = append(zones, z.Place)
	}
	pos("group", groups)
	pos("zone", zones)
	for _, g := range []string{"group:first", "group:second", "group:third"} {
		out["group "+g] = []string(nil)
		if _, ok := out["pos group "+g]; !ok {
			out["pos group "+g] = "-"
		}
		for _, x := range s.Groups {
			if x.ID == g {
				out["group "+g] = slices.Clone(x.Places)
			}
		}
	}
	return out
}

// placesWrite is a value a command set: as it was just before, and as
// the command left it.
type placesWrite struct {
	who    string
	at     int
	key    string
	before any
	value  any
}

func runPlaces(w *undoWorld, seq []op, grouped bool) (string, bool) {
	r, u := w.r, w.r.uiOf()
	// A fresh overlay and nobody's undo.
	unlock := r.a.LockData()
	if err := os.WriteFile(r.placesFile(), []byte(placesStart), 0o644); err != nil {
		unlock()
		w.t.Fatal(err)
	}
	unlock()
	if _, err := r.a.Reload(); err != nil {
		w.t.Fatal(err)
	}
	u.commands.Lock()
	for _, d := range w.screens {
		u.sessions.get(d.sc.session.Session).steps = nil
	}
	u.commands.Unlock()

	var writes []placesWrite
	var steps [][]int
	var orders []map[string][]string // each kind's order before each command
	for i, o := range seq {
		d := w.screens[o.who]
		group := ""
		if o.who == "A" {
			group = "G"
			if !grouped {
				group = fmt.Sprintf("A%d", i)
			}
		}
		state := placesRead(r)
		orders = append(orders, kindOrders(r))
		exists := func(id string) bool { return state["pos group "+id] != "-" }
		var refused *ErrorDetail
		var keys []string // what the command sets
		move := func(kind, id, before string) {
			if !exists(id) && kind == "group" || before != "" && kind == "group" && !exists(before) || before == id {
				return
			}
			_, refused = d.send("place.move", map[string]any{"place": id, "before": before}, group, false)
			keys = []string{"pos " + kind + " " + id}
		}
		firstGroup := func() string {
			for _, g := range r.site().Groups {
				return g.ID
			}
			return ""
		}
		switch o.what {
		case "second first":
			move("group", "group:second", firstGroup())
		case "third first":
			move("group", "group:third", firstGroup())
		case "first first":
			move("group", "group:first", firstGroup())
		case "first last":
			move("group", "group:first", "")
		case "porch zone first":
			move("zone", "porch", "everything")
		case "front zone first":
			move("zone", "everything", "porch")
		case "rename porch":
			_, refused = d.send("place.rename", map[string]any{"place": "porch", "name": "Porch " + o.who}, group, false)
			keys = []string{"name porch"}
		case "make third":
			if !exists("group:third") {
				_, refused = d.send("place.group", map[string]any{"name": "Third", "places": []string{"shed", "yard"}}, group, false)
				keys = []string{"group group:third", "pos group group:third"}
			}
		case "rename third":
			if exists("group:third") {
				_, refused = d.send("place.rename", map[string]any{"place": "group:third", "name": "Third by " + o.who}, group, false)
				keys = []string{"name group:third"}
			}
		case "third members":
			if exists("group:third") {
				_, refused = d.send("place.group", map[string]any{"place": "group:third", "places": []string{"shed-north", "porch"}}, group, false)
				keys = []string{"group group:third"}
			}
		case "delete third": // with C's "make third", a group deleted and made again (review 4, M2)
			if exists("group:third") {
				_, refused = d.send("place.ungroup", map[string]any{"place": "group:third"}, group, false)
				keys = []string{"group group:third", "pos group group:third"}
			}
		case "delete second":
			if exists("group:second") {
				_, refused = d.send("place.ungroup", map[string]any{"place": "group:second"}, group, false)
				keys = []string{"group group:second", "pos group group:second"}
			}
		}
		if refused != nil && refused.Code != "name_taken" && refused.Code != "already_a_place" {
			return fmt.Sprintf("%s %s refused: %+v", o.who, o.what, *refused), false
		}
		next := placesRead(r)
		changed := false
		for _, k := range keys {
			if refused == nil && (!reflect.DeepEqual(next[k], state[k]) || strings.HasPrefix(k, "pos ")) {
				writes = append(writes, placesWrite{who: o.who, at: i, key: k, before: state[k], value: next[k]})
				changed = changed || !reflect.DeepEqual(next[k], state[k])
			}
		}
		if o.who == "A" && refused == nil && changed {
			if grouped && len(steps) > 0 {
				steps[0] = append(steps[0], i)
			} else {
				steps = append(steps, []int{i})
			}
		}
	}
	if len(steps) == 0 {
		return "", false
	}
	undone := steps[len(steps)-1]
	inStep := func(at int) bool { return slices.Contains(undone, at) }

	a := w.screens["A"]
	undo := func(confirm bool) (map[string]any, map[string]any, *ErrorDetail, string) {
		before := placesRead(r)
		disk, _ := os.ReadFile(r.placesFile())
		_, refused := a.send("undo", nil, "", confirm)
		after := placesRead(r)
		now, _ := os.ReadFile(r.placesFile())
		if refused != nil && (!reflect.DeepEqual(before, after) || string(now) != string(disk)) {
			return before, after, refused, fmt.Sprintf("undo refused (%s) but changed the places: %v → %v", refused.Code, before, after)
		}
		if string(now) != string(r.a.Current().Config.PlacesRead) {
			return before, after, refused, "the file is not the overlay the app has"
		}
		return before, after, refused, ""
	}
	// The value before A's first write of each key in the step, and
	// whether another screen touched the key, or its kind's order, after.
	prior := map[string]any{}
	firstAt := map[string]int{}
	for _, wr := range writes {
		if wr.who == "A" && inStep(wr.at) {
			if _, ok := firstAt[wr.key]; !ok {
				firstAt[wr.key], prior[wr.key] = wr.at, wr.before
			}
		}
	}
	kindOf := func(k string) string {
		if strings.HasPrefix(k, "pos ") || strings.HasPrefix(k, "group ") {
			f := strings.Fields(k)
			if f[0] == "pos" {
				return "pos " + f[1]
			}
			return "pos group" // a group made or deleted changes the groups' order
		}
		return k
	}
	touched := func(k string, kind bool) bool {
		return slices.ContainsFunc(writes, func(wr placesWrite) bool {
			return wr.who != "A" && wr.at > firstAt[k] && (wr.key == k || kind && kindOf(wr.key) == kindOf(k))
		})
	}
	safe := func(before, after map[string]any) string {
		last := map[string]placesWrite{}
		for _, wr := range writes {
			last[wr.key] = wr
		}
		for k, wr := range last {
			if wr.who != "A" && !reflect.DeepEqual(after[k], before[k]) && !reflect.DeepEqual(after[k], wr.value) {
				return fmt.Sprintf("it did not ask and changed %s, which %s set last: %v → %v", k, wr.who, before[k], after[k])
			}
		}
		return ""
	}
	complete := func(after map[string]any, confirmed bool) string {
		// A kind A moved places in during the step, that nobody else touched
		// since, is in the order it had before the step.
		now := kindOrders(r)
		for k := range prior {
			kind := kindOf(k)
			if !strings.HasPrefix(k, "pos ") {
				continue
			}
			first := undone[0]
			for _, at := range undone {
				if slices.ContainsFunc(writes, func(wr placesWrite) bool { return wr.at == at && kindOf(wr.key) == kind }) {
					first = at
					break
				}
			}
			if slices.ContainsFunc(writes, func(wr placesWrite) bool { return wr.who != "A" && wr.at > first && kindOf(wr.key) == kind }) {
				continue // another screen changed the kind since: its order is theirs too
			}
			if want := orders[first][kind]; !slices.Equal(now[kind], want) {
				return fmt.Sprintf("A's moves in %s were not taken back: %v, wanted %v", kind, now[kind], want)
			}
		}
		for k, want := range prior {
			if strings.HasPrefix(k, "pos ") {
				continue // the order as a whole, above
			}
			if !confirmed && touched(k, true) || confirmed && touched(k, false) {
				continue
			}
			if strings.HasPrefix(k, "pos ") && want != "" && want != "-" && after["pos "+strings.Fields(k)[1]+" "+want.(string)] == "-" {
				continue // it came just before a group that is gone
			}
			if !reflect.DeepEqual(after[k], want) {
				return fmt.Sprintf("A's %s was not taken back: %v, wanted %v", k, after[k], want)
			}
		}
		return ""
	}
	before, after, refused, failure := undo(false)
	if failure != "" {
		return failure, false
	}
	if refused == nil {
		if f := safe(before, after); f != "" {
			return "the undo: " + f, false
		}
		if f := complete(after, false); f != "" {
			return "the undo: " + f, false
		}
		return "", false
	}
	if refused.Code != "needs_confirm" {
		return "", false
	}
	_, after2, refused2, failure := undo(true)
	if failure != "" {
		return "confirmed: " + failure, true
	}
	if refused2 != nil {
		return "a confirmed undo was refused: " + refused2.Text, true
	}
	if f := complete(after2, true); f != "" {
		return "the confirmed undo: " + f, true
	}
	return "", true
}

// kindOrders are the groups' and zones' orders, as the site has them.
func kindOrders(r *rig) map[string][]string {
	s := r.site()
	out := map[string][]string{}
	for _, g := range s.Groups {
		out["pos group"] = append(out["pos group"], g.ID)
	}
	for _, z := range s.Zones {
		out["pos zone"] = append(out["pos zone"], z.Place)
	}
	return out
}
