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

// A guard that refuses leaves the stack as it was: no change, no event, no
// new version, for every kind of change.
func TestAGuardThatRefusesChangesNothing(t *testing.T) {
	s, _ := newStack()
	evs := record(s)
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	b, _ := s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	_ = s.Remove(journal.API, b.ID)
	before, v, n := s.Snapshot(), s.Version(), len(*evs)
	no := s.Guarded(func() error { return errLate })

	if _, err := no.Push(journal.API, Layer{Target: "porch", Effect: "solid"}); !errors.Is(err, errLate) {
		t.Errorf("push: %v", err)
	}
	if _, err := no.PutBack(journal.API, b, Place{Over: a.ID, Index: 1}); !errors.Is(err, errLate) {
		t.Errorf("put back: %v", err)
	}
	if _, _, err := no.Edit(journal.API, a.ID, func(l *Layer) { l.Params = map[string]any{"color": "#00ff00"} }); !errors.Is(err, errLate) {
		t.Errorf("edit: %v", err)
	}
	if _, _, err := no.Edit(journal.API, a.ID, func(l *Layer) { l.SetPlace(nil, nil) }); !errors.Is(err, errLate) {
		t.Errorf("an edit that would take it off: %v", err)
	}
	if _, _, err := no.EditOwner(journal.API, a.ID, "screen", func(*Layer) {}); !errors.Is(err, errLate) {
		t.Errorf("edit owner: %v", err)
	}
	if _, err := no.Remove(journal.API, a.ID); !errors.Is(err, errLate) {
		t.Errorf("remove: %v", err)
	}
	if s.Version() != v || len(*evs) != n {
		t.Errorf("version %d → %d, events %d → %d", v, s.Version(), n, len(*evs))
	}
	if after := s.Snapshot(); len(after) != len(before) || !sameLayer(after[0], before[0]) || after[0].Params != nil {
		t.Errorf("stack %+v, was %+v", after, before)
	}

	// A guard that passes is the same as no guard; EditOwner changes the owner.
	yes := s.Guarded(func() error { return nil })
	l, was, err := yes.EditOwner(journal.API, a.ID, "screen", func(l *Layer) { l.Params = map[string]any{"color": "#00ff00"} })
	if err != nil || l.Owner != "screen" || l.Params["color"] != "#00ff00" || was.Layer.Params != nil || was.Place != (Place{}) {
		t.Errorf("edit owner: %+v, was %+v, %v", l, was, err)
	}
	if l, _ := s.Get(a.ID); l.Owner != "screen" {
		t.Errorf("owner on the stack %q", l.Owner)
	}
	if was, err := yes.Remove(journal.API, a.ID); err != nil || was.Layer.Owner != "screen" || was.Place != (Place{}) {
		t.Errorf("remove: was %+v, %v", was, err)
	}
}

// The guard runs with the stack's lock held, at the moment of the change:
// a change that waited for the lock is judged when it gets it, not when it
// asked. Here the lock is held, the change waits, the deadline passes, and
// the lock is let go: the change is refused.
func TestTheGuardRunsAfterTheWaitForTheLock(t *testing.T) {
	s, _ := newStack()
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	v := s.Version()
	var late bool // set and read with s.mu held
	guard := func() error {
		if late {
			return errLate
		}
		return nil
	}
	s.mu.Lock()
	done := make(chan error)
	go func() {
		_, _, err := s.Guarded(guard).Edit(journal.API, a.ID, func(l *Layer) { l.Params = map[string]any{"color": "#0000ff"} })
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
