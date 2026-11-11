// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/config"
)

// The twin of TestUndoNeverSilentlyDiscardsAnotherScreensChange for the
// places overlay (review 1, M3 and M4): every sequence of up to three
// commands from two screens, A and B, that rename places, order the zones,
// order a zone's places and make a group, with A's in one undo group or
// each its own step, then A's undo without confirmation. Either it asks
// first and nothing changes (the file on disk neither), or every value B
// set is as it was before the undo or back to B's. And every value nobody
// but B touched is B's after A's undo, whatever order the kinds came in.
var placeSteps = []step{
	{"rename porch", true}, {"order zones", true}, {"order places", true}, {"group", true},
	{"rename porch", false}, {"order zones", false}, {"order places", false}, {"rename yard", false},
}

func TestUndoOfPlacesNeverDiscardsAnotherScreensChange(t *testing.T) {
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	a := &direct{t: t, u: u, sc: r.screen("A")}
	b := &direct{t: t, u: u, sc: r.screen("B")}
	sa := u.sessions.get(a.sc.session.Session)
	for _, d := range []*direct{a, b} {
		if err := d.sc.c.send(WatchMessage{Type: "watch", Topics: []string{}}); err != nil {
			t.Fatal(err)
		}
	}
	var seqs [][]step
	var grow func(prefix []step)
	grow = func(prefix []step) {
		if len(prefix) > 0 && slices.ContainsFunc(prefix, func(s step) bool { return s.a }) {
			seqs = append(seqs, slices.Clone(prefix))
		}
		if len(prefix) == 3-raceShorter {
			return
		}
		for _, s := range placeSteps {
			grow(append(prefix, s))
		}
	}
	grow(nil)
	start := time.Now()
	tried, asked := 0, 0
	for _, seq := range seqs {
		for _, grouped := range []bool{true, false} {
			if !grouped && countA(seq) < 2 {
				continue
			}
			tried++
			if failure, ok := runPlacesSequence(t, r, a, b, sa, seq, grouped); !ok {
				t.Fatalf("%s (A grouped: %v): %s", describe(seq), grouped, failure)
			} else if failure == "asked" {
				asked++
			}
		}
	}
	t.Logf("%d sequences, %d asked first, in %v", tried, asked, time.Since(start).Round(time.Millisecond))
}

// placesNow is every value the sequences can set, read from the overlay.
func placesNow(p config.Places) map[string]any {
	group := []string(nil)
	if g := p.Group("group:entrance"); g != nil {
		group = slices.Clone(g.Places)
	}
	front := []string{}
	for _, id := range p.Order.Places {
		if id == "shed" || id == "yard" {
			front = append(front, id)
		}
	}
	return map[string]any{
		"name porch":   p.Names["porch"],
		"name yard":    p.Names["yard"],
		"order zones":  append([]string{}, p.Order.Zones...),
		"order places": front,
		"group":        group,
	}
}

func runPlacesSequence(t *testing.T, r *rig, a, b *direct, sa *session, seq []step, grouped bool) (string, bool) {
	t.Helper()
	// A fresh overlay: none, and no undo.
	unlock := r.a.LockData()
	if _, _, err := r.a.WritePlaces(config.Places{}); err != nil {
		unlock()
		t.Fatal(err)
	}
	unlock()
	a.u.commands.Lock()
	sa.steps = nil
	a.u.commands.Unlock()
	bSet := map[string]any{}
	for i, s := range seq {
		d, group := b, ""
		if s.a {
			d = a
			if grouped {
				group = "G"
			} else {
				group = fmt.Sprintf("solo-%d", i)
			}
		}
		who := "B"
		if s.a {
			who = "A"
		}
		var refused *ErrorDetail
		switch s.name {
		case "rename porch":
			_, refused = d.send("place.rename", map[string]any{"place": "porch", "name": "Porch " + who}, group, false)
			if refused == nil && !s.a {
				bSet["name porch"] = "Porch B"
			}
		case "rename yard":
			_, refused = d.send("place.rename", map[string]any{"place": "yard", "name": "Yard B"}, group, false)
			if refused == nil {
				bSet["name yard"] = "Yard B"
			}
		case "order zones":
			first, before := "porch", "everything" // A: the porch zone first
			if !s.a {
				first, before = "everything", "porch" // B: the front zone first
			}
			_, refused = d.send("place.move", map[string]any{"place": first, "before": before}, group, false)
			if refused == nil && !s.a {
				bSet["order zones"] = placesNow(r.a.Current().Config.Places)["order zones"]
			}
		case "order places":
			first, before := "yard", "shed"
			if !s.a {
				first, before = "shed", "yard"
			}
			_, refused = d.send("place.move", map[string]any{"place": first, "before": before}, group, false)
			if refused == nil && !s.a {
				bSet["order places"] = placesNow(r.a.Current().Config.Places)["order places"]
			}
		case "group":
			if r.a.Current().Config.Places.Group("group:entrance") == nil {
				_, refused = d.send("place.group", map[string]any{"name": "Entrance", "places": []string{"shed", "porch"}}, group, false)
			} else {
				_, refused = d.send("place.group", map[string]any{"place": "group:entrance", "places": []string{"shed", "yard"}}, group, false)
			}
		}
		if refused != nil && refused.Code != "name_taken" {
			return fmt.Sprintf("%s %s refused: %+v", who, s.name, *refused), false
		}
	}
	before := placesNow(r.a.Current().Config.Places)
	disk, _ := os.ReadFile(r.dataFile(config.PlacesFileName))
	_, refused := a.send("undo", nil, "", false)
	after := placesNow(r.a.Current().Config.Places)
	if refused != nil {
		now, _ := os.ReadFile(r.dataFile(config.PlacesFileName))
		if !reflect.DeepEqual(before, after) || string(now) != string(disk) {
			return fmt.Sprintf("undo refused (%s) but changed the places: %v → %v", refused.Code, before, after), false
		}
		if refused.Code == "needs_confirm" {
			return "asked", true
		}
		return "", true
	}
	for k, bv := range bSet {
		if reflect.DeepEqual(after[k], before[k]) || reflect.DeepEqual(after[k], bv) {
			continue
		}
		return fmt.Sprintf("undo did not ask and changed %s, which B set to %v: %v → %v", k, bv, before[k], after[k]), false
	}
	// The file holds what the app has: nothing was left half written.
	now, _ := os.ReadFile(r.dataFile(config.PlacesFileName))
	if string(now) != string(r.a.Current().Config.PlacesRead) {
		return "the file is not the overlay the app has", false
	}
	return "", true
}
