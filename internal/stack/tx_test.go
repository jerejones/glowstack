// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"errors"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
)

var errLate = errors.New("too late")

// A transaction's changes are made together or not at all: a guard that
// refuses, or an abort, leaves the stack as it was, with no event and no
// new version.
func TestATransactionIsAllOrNone(t *testing.T) {
	s, _ := newStack()
	evs := record(s)
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	b, _ := s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	_ = s.Remove(journal.API, b.ID)
	before, v, n := s.Snapshot(), s.Version(), len(*evs)
	stage := func(tx *Tx) {
		t.Helper()
		if _, err := tx.Push(journal.API, Layer{Target: "porch", Effect: "solid"}); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.PutBack(journal.API, b, Place{Over: a.ID, Index: 1}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := tx.EditOwner(journal.API, a.ID, "screen", func(l *Layer) { l.Params = map[string]any{"color": "#00ff00"} }); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Remove(journal.API, b.ID); err != nil {
			t.Fatal(err)
		}
		if l, ok := tx.Get(a.ID); !ok || l.Owner != "screen" || len(tx.List()) != 2 {
			t.Errorf("the transaction doesn't see its own changes: %+v", tx.List())
		}
	}
	tx := s.Begin()
	stage(tx)
	if _, err := tx.Commit(func() error { return errLate }); !errors.Is(err, errLate) {
		t.Fatalf("commit: %v", err)
	}
	tx = s.Begin()
	stage(tx)
	tx.Abort()
	if s.Version() != v || len(*evs) != n {
		t.Errorf("version %d → %d, events %d → %d", v, s.Version(), n, len(*evs))
	}
	if after := s.Snapshot(); len(after) != len(before) || !sameLayer(after[0], before[0]) || after[0].Params != nil || after[0].Owner != "" {
		t.Errorf("stack %+v, was %+v", after, before)
	}

	// Committed, all four are made, and told in order once notify runs.
	tx = s.Begin()
	stage(tx)
	notify, err := tx.Commit(func() error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(*evs) != n {
		t.Error("listeners were told before notify")
	}
	notify()
	if got := len(*evs) - n; got != 4 || s.Version() != v+4 {
		t.Errorf("%d events, version %d; want 4 and %d", got, s.Version(), v+4)
	}
	if l, _ := s.Get(a.ID); l.Owner != "screen" || l.Params["color"] != "#00ff00" || s.Len() != 2 {
		t.Errorf("after commit: %+v, %d live", l, s.Len())
	}
}

// The guard runs with the stack's lock held, at the moment of the commit:
// a transaction that waited for the lock is judged when it commits, not
// when it asked.
func TestTheGuardRunsAfterTheWaitForTheLock(t *testing.T) {
	s, _ := newStack()
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	v := s.Version()
	var late bool // set and read with s.mu held
	s.mu.Lock()
	done := make(chan error)
	go func() {
		tx := s.Begin()
		if _, _, err := tx.Edit(journal.API, a.ID, func(l *Layer) { l.Params = map[string]any{"color": "#0000ff"} }); err != nil {
			tx.Abort()
			done <- err
			return
		}
		_, err := tx.Commit(func() error {
			if late {
				return errLate
			}
			return nil
		})
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("the edit finished with the lock held: %v", err)
	case <-time.After(50 * time.Millisecond):
	}
	late = true
	s.mu.Unlock()
	if err := <-done; !errors.Is(err, errLate) {
		t.Fatalf("edit after the deadline: %v", err)
	}
	if s.Version() != v {
		t.Error("the late edit changed the stack")
	}
	if l, _ := s.Get(a.ID); l.Params != nil {
		t.Errorf("params %v", l.Params)
	}
}

// An edit in a transaction that leaves the place empty takes the layer
// off, says ErrTakenOff, and is committed like any other change.
func TestATransactionTakesOffAnEmptiedLayer(t *testing.T) {
	s, _ := newStack()
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	tx := s.Begin()
	was, _, err := tx.Edit(journal.API, a.ID, func(l *Layer) { l.SetPlace(nil, nil) })
	if !errors.Is(err, ErrTakenOff) || was.ID != a.ID {
		t.Fatalf("edit: %+v, %v", was, err)
	}
	notify, _ := tx.Commit(nil)
	notify()
	if s.Len() != 0 {
		t.Error("still on")
	}
}

// Every put-on and take-off of a look gives it a new presence revision,
// kept while it is off, so a take-off after a put-back is not the first
// take-off. A transaction says the revision its commit will give.
func TestPresenceRevisions(t *testing.T) {
	s, _ := newStack()
	s.KeepPresence = func(string, uint64) bool { return true } // as if a step referred to every look
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	on := s.Presence(a.ID)
	_ = s.Remove(journal.API, a.ID)
	off := s.Presence(a.ID)
	if _, err := s.PutBack(journal.API, a, Place{}); err != nil {
		t.Fatal(err)
	}
	back := s.Presence(a.ID)
	tx := s.Begin()
	if _, err := tx.Remove(journal.API, a.ID); err != nil {
		t.Fatal(err)
	}
	predicted := tx.Presence(a.ID)
	notify, _ := tx.Commit(nil)
	notify()
	again := s.Presence(a.ID)
	if on == 0 || len(map[uint64]bool{on: true, off: true, back: true, again: true}) != 4 || predicted != again {
		t.Errorf("revisions on %d, off %d, back %d, off again %d (predicted %d)", on, off, back, again, predicted)
	}
	b, _ := s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	if s.Presence(a.ID) != again || s.Presence(b.ID) == 0 || s.Presence("never") != 0 {
		t.Error("another look's change moved this one's revision")
	}
}

// An off look's revision is kept only while KeepPresence says something
// refers to it.
func TestPresenceOfAnOffLookIsKeptOnlyWhenReferredTo(t *testing.T) {
	s, _ := newStack()
	keep := map[string]bool{}
	s.KeepPresence = func(id string, _ uint64) bool { return keep[id] }
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	b, _ := s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	keep[a.ID] = true
	_ = s.Remove(journal.API, a.ID)
	_ = s.Remove(journal.API, b.ID)
	if s.Presence(a.ID) == 0 || s.Presence(b.ID) != 0 || s.PresenceBy(a.ID) != journal.API {
		t.Errorf("a %d by %+v (kept), b %d (not)", s.Presence(a.ID), s.PresenceBy(a.ID), s.Presence(b.ID))
	}
}
