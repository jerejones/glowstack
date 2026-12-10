// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"runtime"
	"strings"
	"testing"
	"time"
)

// A Settable reads the instant it was given and runs from there; Set moves
// it, and an OnSet function hears of it. What it reads is bracketed by the
// system's monotonic clock read before and after (FX5c review 2, B2): no
// allowance for how long the test takes. (Plant: Now not adding the time
// since its reference fails "ran from its instant", once a Sleep separates them.)
func TestSettableRunsFromItsInstantAndMoves(t *testing.T) {
	within := func(what string, got, from time.Time, before, after time.Time) {
		t.Helper()
		if d := got.Sub(from); d < 0 || d > after.Sub(before) {
			t.Fatalf("%s: %v is %v from %v, not within the %v the read took", what, got, d, from, after.Sub(before))
		}
	}
	at := time.Date(2026, 3, 29, 1, 30, 0, 0, time.UTC)
	before := time.Now()
	s := NewSettable(at)
	time.Sleep(time.Millisecond) // a clock that did not run would read at exactly
	got := s.Now()
	after := time.Now()
	within("ran from its instant", got, at, before, after)
	if !got.After(at) {
		t.Fatalf("ran from its instant: %v is not after %v", got, at)
	}
	told := 0
	s.OnSet(func() { told++ })
	to := at.Add(48 * time.Hour)
	before = time.Now()
	s.Set(to)
	got = s.Now()
	after = time.Now()
	within("after Set", got, to, before, after)
	if told != 1 {
		t.Fatalf("OnSet called %d times", told)
	}
}

// B1 (FX5c review 2): a Stop waiting for the clock's lock while Set arms the
// timer again under it. The timer's clock is never written by arming, so the
// race detector finds nothing (go test -race). The ordering is made, not
// hoped for: the clock's lock is held until the Stop is seen waiting on it.
// (Plant: arming writes the timer's clock, as before, and -race reports the
// write in armLocked against the read in Stop.)
func TestSettableStopWaitingWhileSetArmsAgain(t *testing.T) {
	s := NewSettable(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	tm := s.AfterFunc(time.Hour, func() {}).(*settableTimer)
	s.mu.Lock()
	done := make(chan struct{})
	go func() {
		tm.Stop()
		close(done)
	}()
	deadline := time.Now().Add(10 * time.Second)
	for !stopWaitsOnLock() {
		if time.Now().After(deadline) {
			s.mu.Unlock()
			t.Fatal("Stop was not seen waiting on the clock's lock")
		}
		runtime.Gosched()
	}
	tm.armLocked(s) // what Set does to each pending timer, under the lock
	s.mu.Unlock()
	<-done
	if tm.Stop() {
		t.Fatal("a stopped timer stopped again")
	}
}

// stopWaitsOnLock says whether a goroutine is in settableTimer.Stop, waiting
// for a mutex.
func stopWaitsOnLock() bool {
	buf := make([]byte, 1<<20)
	n := runtime.Stack(buf, true)
	for _, g := range strings.Split(string(buf[:n]), "\n\n") {
		if strings.Contains(g, "(*settableTimer).Stop") && strings.Contains(g, "sync.(*Mutex).Lock") {
			return true
		}
	}
	return false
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
