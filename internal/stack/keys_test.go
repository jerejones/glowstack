// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"math/rand/v2"
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// liveKeys is the live layers' keys, bottom first.
func liveKeys(s *Stack) []Key {
	var keys []Key
	for _, l := range slices.Backward(s.List()) {
		keys = append(keys, l.Key)
	}
	return keys
}

// inOrder reports whether keys are strictly increasing.
func inOrder(keys []Key) bool {
	for i := 1; i < len(keys); i++ {
		if !keys[i-1].Less(keys[i]) {
			return false
		}
	}
	return true
}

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
		if !inOrder(liveKeys(s)) {
			t.Errorf("keys %v, not increasing bottom first", liveKeys(s))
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
	if !events[len(events)-1].Reordered || liveIDs(s) != "1,2,3" || !inOrder(liveKeys(s)) {
		t.Errorf("reversed: reordered %v, order %s, keys %v", events[len(events)-1].Reordered, liveIDs(s), liveKeys(s))
	}
}

// R16 (review 11). No two keys are ever equal, on or off: a layer is taken
// off (its key held, as an undo's inverse holds it), and the others are
// reordered around it again and again, each time one moved to a random
// place; at every step every key, the absent one's included, is distinct.
// Put back, it goes in its place among the layers that never moved (whose
// keys never changed). Only two of the five others are moved, each time by
// two places or more: a layer swapped with its neighbor is ambiguous
// (either may be the one given a new key), one moved further is not. The
// test counts what it judged, so it cannot pass by judging nothing.
func TestNoTwoKeysAreEverEqual(t *testing.T) {
	r := rand.New(rand.NewPCG(11, 16))
	judged := 0
	for round := range 40 {
		s, _ := newStack()
		s.SetFades(Fades{})
		for range 6 {
			_, _ = s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
		}
		ids := func() []string {
			var out []string
			for _, l := range slices.Backward(s.List()) {
				out = append(out, l.ID)
			}
			return out
		}
		before := ids()
		absent := before[1+r.IntN(4)]
		x, _ := s.Get(absent)
		p, _ := s.PlaceOf(absent)
		_ = s.Remove(journal.API, absent)
		movers := slices.DeleteFunc(slices.Clone(before), func(id string) bool { return id == absent })
		r.Shuffle(len(movers), func(i, j int) { movers[i], movers[j] = movers[j], movers[i] })
		movers = movers[:2]
		keyOf := map[string]Key{}
		for _, l := range s.List() {
			keyOf[l.ID] = l.Key
		}
		moved := map[string]bool{}
		for step := range 200 {
			snap := s.Snapshot()
			id := movers[r.IntN(len(movers))]
			from := slices.IndexFunc(snap, func(l Layer) bool { return l.ID == id })
			to := r.IntN(len(snap))
			for to-from < 2 && from-to < 2 {
				to = r.IntN(len(snap))
			}
			l := snap[from]
			snap = slices.Insert(slices.Delete(snap, from, from+1), to, l)
			s.Reinstate(journal.API, snap)
			for _, l := range s.List() {
				if keyOf[l.ID] != l.Key {
					moved[l.ID] = true
				}
			}
			keys := append(liveKeys(s), x.Key)
			for i := range keys {
				for j := range i {
					if !keys[i].Less(keys[j]) && !keys[j].Less(keys[i]) {
						t.Fatalf("round %d step %d: two keys equal: %v", round, step, keys)
					}
				}
			}
			if !inOrder(liveKeys(s)) {
				t.Fatalf("round %d step %d: keys out of order %v", round, step, liveKeys(s))
			}
		}
		if _, err := s.PutBack(journal.API, x, p); err != nil {
			t.Fatal(err)
		}
		after := ids()
		at := slices.Index(after, absent)
		for _, id := range before {
			if id == absent || moved[id] {
				continue
			}
			judged++
			wasBelow := slices.Index(before, id) < slices.Index(before, absent)
			if isBelow := slices.Index(after, id) < at; isBelow != wasBelow {
				t.Errorf("round %d: %s was below %s %v, now %v (%v → %v)", round, id, absent, wasBelow, isBelow, before, after)
			}
		}
		if !inOrder(liveKeys(s)) {
			t.Errorf("round %d: keys out of order after the put-back", round)
		}
	}
	if judged < 40 {
		t.Errorf("only %d layers kept their keys to judge by", judged)
	}
	t.Logf("%d rounds of 200 reorders; %d unmoved layers judged", 40, judged)
}
