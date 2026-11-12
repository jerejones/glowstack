// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"slices"
	"sync"
	"time"
)

// Timers starts timers that run on a clock's time: the system's timers
// on Real, and on Manual timers that fire only as a test moves the clock,
// so code that waits can be tested without waiting.
type Timers interface {
	// AfterFunc calls f in its own goroutine once d has passed, unless
	// the timer is stopped first.
	AfterFunc(d time.Duration, f func()) Timer
	// Every sends the time on its channel each time d passes, until it is
	// stopped. A tick its reader has not taken yet is not doubled: one
	// waits at most, as with time.Ticker.
	Every(d time.Duration) Every
}

// Timer is a pending AfterFunc.
type Timer interface {
	// Stop stops the timer; it reports whether it stopped it before it
	// fired.
	Stop() bool
}

// Every is a ticker.
type Every interface {
	C() <-chan time.Time
	Stop()
}

// TimersOf is the timers of a source: its own, or the system's.
func TimersOf(s Source) Timers {
	if t, ok := s.(Timers); ok {
		return t
	}
	return Real{}
}

// AfterFunc implements Timers with time.AfterFunc.
func (Real) AfterFunc(d time.Duration, f func()) Timer { return time.AfterFunc(d, f) }

// Every implements Timers with a time.Ticker.
func (Real) Every(d time.Duration) Every { return realEvery{time.NewTicker(d)} }

type realEvery struct{ t *time.Ticker }

func (r realEvery) C() <-chan time.Time { return r.t.C }
func (r realEvery) Stop()               { r.t.Stop() }

// manualTimer is a timer on a Manual clock: an AfterFunc (f) or an Every
// (ch, period).
type manualTimer struct {
	m      *Manual
	at     time.Time
	f      func()
	ch     chan time.Time
	period time.Duration
}

// AfterFunc implements Timers: f runs, in its own goroutine, when the
// clock is moved to or past now+d.
func (m *Manual) AfterFunc(d time.Duration, f func()) Timer {
	return m.add(&manualTimer{m: m, at: m.Now().Add(d), f: f})
}

// Every implements Timers: a tick each time the clock is moved past
// another d.
func (m *Manual) Every(d time.Duration) Every {
	if d <= 0 {
		panic("clock: Every with a period of zero")
	}
	return manualEvery{m.add(&manualTimer{m: m, at: m.Now().Add(d), ch: make(chan time.Time, 1), period: d})}
}

// manualEvery is a manualTimer as an Every.
type manualEvery struct{ t *manualTimer }

func (e manualEvery) C() <-chan time.Time { return e.t.ch }
func (e manualEvery) Stop()               { e.t.Stop() }

func (m *Manual) add(t *manualTimer) *manualTimer {
	m.mu.Lock()
	m.timers = append(m.timers, t)
	m.armed()
	m.mu.Unlock()
	m.fire()
	return t
}

// Stop implements Timer and Every.
func (t *manualTimer) Stop() bool {
	m := t.m
	m.mu.Lock()
	defer m.mu.Unlock()
	i := slices.Index(m.timers, t)
	if i < 0 {
		return false
	}
	m.timers = slices.Delete(m.timers, i, i+1)
	m.armed()
	return true
}

// fire runs every timer the clock has reached, earliest first: an
// AfterFunc once, in its own goroutine, and an Every once however many of
// its periods passed (a reader that is behind gets one tick).
func (m *Manual) fire() {
	m.mu.Lock()
	var due []*manualTimer
	m.timers = slices.DeleteFunc(m.timers, func(t *manualTimer) bool {
		if t.at.After(m.t) {
			return false
		}
		due = append(due, t)
		return t.f != nil
	})
	slices.SortStableFunc(due, func(a, b *manualTimer) int { return a.at.Compare(b.at) })
	now := m.t
	for _, t := range due {
		if t.ch != nil {
			// Its next period after now, however many passed: now less
			// how far into the current period now is, plus a period, so
			// no product of periods can overflow. A gap past
			// time.Duration's range (Sub saturates) loses the phase, but
			// the next tick is still after now, at most a period on.
			t.at = now.Add(t.period - now.Sub(t.at)%t.period)
		}
	}
	m.armed()
	m.mu.Unlock()
	for _, t := range due {
		if t.f != nil {
			go t.f()
			continue
		}
		select {
		case t.ch <- now:
		default:
		}
	}
}

// Waiting is how many timers wait on the clock.
func (m *Manual) Waiting() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.timers)
}

// BlockUntil waits until n timers wait on the clock: a test's handshake
// with code that arms a timer, so that the clock is moved only once it
// waits. It is woken by each timer armed or stopped, never by a clock.
func (m *Manual) BlockUntil(n int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for len(m.timers) < n {
		m.wait().Wait()
	}
}

// armed wakes BlockUntil; called with mu held.
func (m *Manual) armed() {
	if m.cond != nil {
		m.cond.Broadcast()
	}
}

// wait is the condition BlockUntil waits on; called with mu held.
func (m *Manual) wait() *sync.Cond {
	if m.cond == nil {
		m.cond = sync.NewCond(&m.mu)
	}
	return m.cond
}
