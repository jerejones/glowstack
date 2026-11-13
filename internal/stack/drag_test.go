// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"fmt"
	"math"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
)

// stackHeld is the size of what a stack holds: its entries (length and
// capacity), its listeners, the order keys' top, and what its live
// layers hold (parameters, places, anchors).
type stackHeld struct {
	entries, capacity, onChange, onEvent int
	keyBits, params, places, anchors     int
}

func heldByStack(s *Stack) stackHeld {
	s.lock()
	defer s.mu.Unlock()
	h := stackHeld{entries: len(s.entries), capacity: cap(s.entries), onChange: len(s.onChange), onEvent: len(s.onEvent)}
	if s.keys.top != nil {
		h.keyBits = s.keys.top.Num().BitLen() + s.keys.top.Denom().BitLen()
	}
	for _, e := range s.entries {
		h.params += len(e.Params)
		h.places += len(e.Targets) + len(e.Except)
		h.anchors += len(e.Phase)
	}
	return h
}

// TestALongDragKeepsTheStackItsSize: three looks on the stack, a fourth
// taken off before, and a value of each changed in turn 120 times a
// second, with a frame after every three changes, as a drag and the frame
// loop do. The change of place is part of it too (a place dragged). After
// the first 1,200 changes, the next 1,200 leave the stack what it was
// (stackHeld): every change replaces an entry, never adds one; a
// transaction's copies and events are let go of at its commit; the
// looks' anchors, values and places are one of each, not one per change.
func TestALongDragKeepsTheStackItsSize(t *testing.T) {
	t.Parallel()
	s, c := newStack()
	s.OnChange(func() {})
	s.OnEvent(func(Event) {})
	// The engine's Reanchor gives a look an anchor per rate changed.
	s.Reanchor = func(_ Layer, l *Layer, now time.Time) {
		l.Phase = clock.Anchors{"speed": {Last: now.Sub(l.Created).Seconds()}}
	}
	var ids []string
	for _, target := range []string{"fence", "porch", "shed", "yard"} {
		l, err := s.Push(journal.API, Layer{Target: target, Effect: "chase", Params: map[string]any{"speed": "1 m/s"}})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, l.ID)
	}
	if err := s.Remove(journal.API, ids[3]); err != nil {
		t.Fatal(err)
	}
	ids = ids[:3]
	k := 0
	var active []Active
	drag := func(n int) {
		t.Helper()
		for range n / 3 {
			for range 3 {
				id := ids[k%len(ids)]
				v := fmt.Sprintf("%.4f m/s", math.Sin(float64(k)/50))
				if _, err := s.Edit(journal.API, id, func(l *Layer) {
					l.Params["speed"] = v
					if k%2 == 0 {
						l.SetPlace([]string{"fence", "porch"}, nil)
					} else {
						l.SetTarget("fence")
					}
				}); err != nil {
					t.Fatal(err)
				}
				k++
				c.Advance(time.Second / 120)
			}
			active = s.Frame(c.Now(), active[:0])
		}
	}
	drag(1200)
	before := heldByStack(s)
	drag(1200)
	after := heldByStack(s)
	if after != before {
		t.Errorf("1,200 more changes: the stack holds %+v, before them %+v", after, before)
	}
	if after.entries != 3 {
		t.Errorf("%d entries for 3 looks on", after.entries)
	}
}
