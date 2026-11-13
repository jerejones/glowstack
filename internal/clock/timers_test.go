// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"testing"
	"time"
)

// A Manual clock's timers fire as it is moved, and only then: an AfterFunc
// once, when the clock reaches it; an Every once each time it is moved
// past a period, a tick not taken never doubled; a stopped one never.
func TestManualTimersFireAsTheClockMoves(t *testing.T) {
	t.Parallel()
	m := NewManual(time.Unix(1_790_000_000, 0))
	fired := make(chan string, 4)
	m.AfterFunc(time.Second, func() { fired <- "a" })
	stopped := m.AfterFunc(time.Second, func() { fired <- "stopped" })
	e := m.Every(500 * time.Millisecond)
	if !stopped.Stop() || stopped.Stop() {
		t.Error("Stop reports wrongly whether the timer was pending")
	}
	if m.Waiting() != 2 {
		t.Fatalf("%d timers waiting, want 2", m.Waiting())
	}
	m.Advance(400 * time.Millisecond)
	select {
	case <-e.C():
		t.Fatal("a tick before its period")
	case f := <-fired:
		t.Fatalf("%s fired early", f)
	default:
	}
	m.Set(m.Now().Add(700 * time.Millisecond)) // past 1 s: the AfterFunc, and two periods of the Every
	if f := <-fired; f != "a" {
		t.Fatalf("%s fired", f)
	}
	<-e.C()
	select {
	case <-e.C():
		t.Error("two periods passed in one move gave two ticks")
	default:
	}
	if m.Waiting() != 1 {
		t.Errorf("%d timers waiting, want the Every alone", m.Waiting())
	}
	m.Advance(500 * time.Millisecond)
	<-e.C()
	e.Stop()
	m.Advance(time.Hour)
	select {
	case <-e.C():
		t.Error("a stopped Every ticked")
	case f := <-fired:
		t.Errorf("%s fired", f)
	default:
	}
	// A timer due at once fires as it is armed.
	m.AfterFunc(0, func() { fired <- "now" })
	if f := <-fired; f != "now" {
		t.Errorf("%s fired", f)
	}
}

// A move of the clock past many periods of an Every gives one tick and
// keeps its phase: the next is at the next period after it, found at
// once, not period by period.
func TestEveryCatchesUpInOneStep(t *testing.T) {
	t.Parallel()
	m := NewManual(time.Unix(1_790_000_000, 0))
	e := m.Every(time.Nanosecond * 3)
	m.Advance(time.Hour + time.Nanosecond) // 1.2e12 periods
	<-e.C()
	m.Advance(time.Nanosecond)
	select {
	case <-e.C():
		t.Fatal("a tick before the next period")
	default:
	}
	m.Advance(time.Nanosecond) // an hour and three nanoseconds: 1.2e12+1 periods
	<-e.C()
}

// Catching up over periods whose count times the period would overflow a
// time.Duration still sets the next tick after now: no second tick
// without the clock moving.
func TestEveryCatchesUpWithoutOverflow(t *testing.T) {
	t.Parallel()
	start := time.Unix(0, 0)
	m := NewManual(start)
	d := time.Duration(1 << 62)
	e := m.Every(d)
	m.Set(start.Add(d).Add(d)) // two periods: the product of three overflows
	<-e.C()
	m.Advance(0)
	select {
	case <-e.C():
		t.Fatal("a second tick without the clock moving")
	default:
	}
	m.Set(start.Add(d).Add(d).Add(d))
	<-e.C()
}

// An Every with no period is a mistake, not a busy loop.
func TestEveryNeedsAPeriod(t *testing.T) {
	t.Parallel()
	defer func() {
		if recover() == nil {
			t.Error("an Every of 0 did not panic")
		}
	}()
	NewManual(time.Unix(0, 0)).Every(0)
}

// BlockUntil returns once the code under test has armed its timers.
func TestBlockUntilWaitsForTimersToBeArmed(t *testing.T) {
	t.Parallel()
	m := NewManual(time.Unix(1_790_000_000, 0))
	done := make(chan struct{})
	go func() {
		m.AfterFunc(time.Minute, func() { close(done) })
	}()
	m.BlockUntil(1)
	m.Advance(time.Minute)
	<-done
}

// A real clock's timers are the system's; a source without timers of its
// own gets them too.
func TestTimersOf(t *testing.T) {
	t.Parallel()
	if _, ok := TimersOf(Real{}).(Real); !ok {
		t.Error("Real's timers are not the system's")
	}
	m := NewManual(time.Unix(0, 0))
	if TimersOf(m) != Timers(m) {
		t.Error("a Manual clock's timers are not its own")
	}
	if _, ok := TimersOf(NewPreview(Real{})).(Real); !ok {
		t.Error("a source without timers does not get the system's")
	}
	r := Real{}.AfterFunc(time.Hour, func() {})
	if !r.Stop() {
		t.Error("a real timer did not stop")
	}
	e := Real{}.Every(time.Hour)
	if e.C() == nil {
		t.Error("a real Every has no channel")
	}
	e.Stop()
}
