// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"sync"
	"time"
)

// Settable is a clock that runs at the system's rate from an instant it is
// given, and that a test can move to another instant (Set): a test
// server's one clock (cmd/glowstack --clock-at, only with --loopback),
// whatever reads the app's clock. Its timers (Timers) are on its own time:
// an AfterFunc fires once the clock reaches the instant it was due at, so
// a Set past it fires it at once, and a Set back holds it longer. Every
// ticks at the system's rate, as a period of time, not an instant.
type Settable struct {
	mu     sync.Mutex
	base   time.Time // the clock's time at anchor
	anchor time.Time // the system's monotonic time at base
	timers map[*settableTimer]struct{}
	onSet  []func()
}

// NewSettable returns a Settable reading t now.
func NewSettable(t time.Time) *Settable {
	return &Settable{base: t, anchor: time.Now(), timers: map[*settableTimer]struct{}{}}
}

// Now implements Source.
func (s *Settable) Now() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.nowLocked()
}

func (s *Settable) nowLocked() time.Time { return s.base.Add(time.Since(s.anchor)) }

// Set moves the clock to t: every pending AfterFunc is armed again for
// what is left to its instant (at once, if t is past it), then each OnSet
// function is called.
func (s *Settable) Set(t time.Time) {
	s.mu.Lock()
	s.base, s.anchor = t, time.Now()
	for st := range s.timers {
		st.armLocked(s)
	}
	fns := append([]func(){}, s.onSet...)
	s.mu.Unlock()
	for _, fn := range fns {
		fn()
	}
}

// OnSet calls fn after each Set (a topic whose words depend on the time
// is published again).
func (s *Settable) OnSet(fn func()) {
	s.mu.Lock()
	s.onSet = append(s.onSet, fn)
	s.mu.Unlock()
}

// AfterFunc implements Timers: f runs once the clock reaches now+d.
func (s *Settable) AfterFunc(d time.Duration, f func()) Timer {
	s.mu.Lock()
	defer s.mu.Unlock()
	// Its clock is set here, once, before the timer is published; nothing writes it again, so Stop reads it without
	// the clock's lock (FX5c review 2, B1).
	st := &settableTimer{clock: s, due: s.nowLocked().Add(d), f: f}
	s.timers[st] = struct{}{}
	st.armLocked(s)
	return st
}

// Every implements Timers: a period of the system's time.
func (s *Settable) Every(d time.Duration) Every { return realEvery{time.NewTicker(d)} }

// settableTimer is an AfterFunc on a Settable: its instant, and the system
// timer armed for what is left to it.
type settableTimer struct {
	clock *Settable // set when made, never written again
	due   time.Time
	f     func()
	real  *time.Timer
	done  bool
}

// armLocked arms the system timer for what is left to due (s.mu held).
func (st *settableTimer) armLocked(s *Settable) {
	if st.done {
		return
	}
	if st.real != nil {
		st.real.Stop()
	}
	left := st.due.Sub(s.nowLocked())
	var real *time.Timer
	real = time.AfterFunc(max(left, 0), func() {
		s.mu.Lock()
		// A Set that armed it again since leaves this one to the new timer.
		if st.done || st.real != real {
			s.mu.Unlock()
			return
		}
		st.done = true
		delete(s.timers, st)
		s.mu.Unlock()
		st.f()
	})
	st.real = real
}

// Stop implements Timer.
func (st *settableTimer) Stop() bool {
	s := st.clock
	s.mu.Lock()
	defer s.mu.Unlock()
	if st.done {
		return false
	}
	st.done = true
	st.real.Stop()
	delete(s.timers, st)
	return true
}
