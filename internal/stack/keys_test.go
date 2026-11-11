// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// A layer's place in the order is a key it keeps (decision 18, addendum):
// layers taken off and put back with their keys, in any order, come back
// in their original order; a layer pushed meanwhile goes above every key
// given before; a Reinstate that moves layers gives the moved ones new
// keys and says so, one that doesn't move any doesn't.
func TestTheOrderIsAKeyALayerKeeps(t *testing.T) {
	for _, backFirst := range [][2]int{{0, 1}, {1, 0}} {
		s, _ := newStack()
		s.SetFades(Fades{})
		var ls []Layer
		for range 3 {
			l, _ := s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
			ls = append(ls, l)
		}
		var off []Was
		for _, i := range []int{0, 1} {
			l, _ := s.Get(ls[i].ID)
			p, _ := s.PlaceOf(l.ID)
			_ = s.Remove(journal.API, l.ID)
			off = append(off, Was{Layer: l, Place: p})
		}
		q, _ := s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
		for _, i := range backFirst {
			if _, err := s.PutBack(journal.API, off[i].Layer, off[i].Place); err != nil {
				t.Fatal(err)
			}
		}
		if got, want := liveIDs(s), q.ID+",3,2,1"; got != want {
			t.Errorf("put back %v: %s, want %s", backFirst, got, want)
		}
		keys := []float64{}
		for _, l := range slices.Backward(s.List()) {
			keys = append(keys, l.Key)
		}
		if !slices.IsSorted(keys) {
			t.Errorf("keys %v, not increasing bottom first", keys)
		}
	}

	s, _ := newStack()
	var events []Event
	s.OnEvent(func(ev Event) { events = append(events, ev) })
	for range 3 {
		_, _ = s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
	}
	snap := s.Snapshot()
	s.Reinstate(journal.API, snap)
	if events[len(events)-1].Reordered {
		t.Error("a Reinstate in the same order said it moved a layer")
	}
	slices.Reverse(snap)
	s.Reinstate(journal.API, snap)
	if !events[len(events)-1].Reordered || liveIDs(s) != "1,2,3" {
		t.Errorf("reversed: reordered %v, order %s", events[len(events)-1].Reordered, liveIDs(s))
	}
	var keys []float64
	for _, l := range slices.Backward(s.List()) {
		keys = append(keys, l.Key)
	}
	if !slices.IsSorted(keys) || keys[0] <= 0 {
		t.Errorf("keys after a reorder %v", keys)
	}
}
