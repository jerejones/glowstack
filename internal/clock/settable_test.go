// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"testing"
	"time"
)

// A Settable reads the instant it was given and runs from there; Set moves
// it, and an OnSet function hears of it.
func TestSettableRunsFromItsInstantAndMoves(t *testing.T) {
	at := time.Date(2026, 3, 29, 1, 30, 0, 0, time.UTC)
	s := NewSettable(at)
	if d := s.Now().Sub(at); d < 0 || d > time.Second {
		t.Fatalf("now %v from %v", s.Now(), at)
	}
	told := 0
	s.OnSet(func() { told++ })
	to := at.Add(48 * time.Hour)
	s.Set(to)
	if d := s.Now().Sub(to); d < 0 || d > time.Second {
		t.Fatalf("after Set: %v, want about %v", s.Now(), to)
	}
	if told != 1 {
		t.Fatalf("OnSet called %d times", told)
	}
}

// An AfterFunc is due at an instant of the clock: a Set past it fires it at
// once; a Set back holds it; one stopped never fires. (Plant: Set not
// arming the timers again leaves the first an hour away, failing "fired".)
func TestSettableTimersAreOnItsTime(t *testing.T) {
	at := time.Date(2026, 10, 25, 0, 0, 0, 0, time.UTC)
	s := NewSettable(at)
	fired := make(chan string, 3)
	s.AfterFunc(time.Hour, func() { fired <- "an hour" })
	held := s.AfterFunc(2*time.Hour, func() { fired <- "two hours" })
	stopped := s.AfterFunc(90*time.Minute, func() { fired <- "stopped" })
	if !stopped.Stop() {
		t.Fatal("Stop before it fired said false")
	}
	s.Set(at.Add(61 * time.Minute))
	select {
	case got := <-fired:
		if got != "an hour" {
			t.Fatalf("fired %q first", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the timer due an hour on was not fired by a Set past it")
	}
	// Back to the start: the two-hour timer is two hours away again.
	s.Set(at)
	select {
	case got := <-fired:
		t.Fatalf("fired %q after a Set back", got)
	case <-time.After(50 * time.Millisecond):
	}
	if !held.Stop() {
		t.Fatal("the two-hour timer had fired")
	}
	if stopped.Stop() {
		t.Fatal("a stopped timer stopped again")
	}
}
