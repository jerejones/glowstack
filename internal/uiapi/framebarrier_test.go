// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// The frame barrier (K2b review 1, N1): frameFrom waits for an event, with
// no duration, so a frame must be produced however late its producer's
// goroutine runs against the test's moves of the manual clock. Two
// schedules, each forced: a drawer's goroutine that starts only after the
// clock was moved, and a socket's writer that arms its pacing timer only
// after the clock was moved. Both producers armed (or set) their timers so
// that the move is not lost. Each waits on events only; a regression
// shows as this test reaching go test's own timeout.

// once is a hook that holds its first call until released.
func once() (hook func(), inside <-chan struct{}, release func()) {
	in, free := make(chan struct{}), make(chan struct{})
	done := false
	return func() {
		if done {
			return
		}
		done = true
		close(in)
		<-free
	}, in, func() { close(free) }
}

// A rehearsal's drawer draws its first frame as it starts, and its next at
// a tick: the tick of a clock moved while its goroutine had not started
// yet still comes, since its ticker is armed before the watch is answered.
func TestAFramesDrawerTicksForAMoveBeforeItStarted(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	sc := r.screen("")
	sc.do("show.cue.add", "", sc.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	u := r.uiOf()
	hold, inside, release := once()
	u.hooks.drawerStarting.Store(&hold)
	drawn := make(chan struct{}, 8)
	count := func() { drawn <- struct{}{} }
	u.hooks.drawn.Store(&count)
	sc.watchRehearsal(newShow)
	<-inside
	u.hooks.drawerStarting.Store(nil)
	clk.Advance(time.Second) // the drawer's goroutine has not run
	release()
	<-drawn // its first frame, as it starts
	<-drawn // and the next, at the tick of the move it missed
	u.hooks.drawn.Store(nil)
}

// A socket's writer works out how long its next frame waits, then arms
// the timer for it (dueTimer): armed after the clock was moved past the
// frame's moment, it fires at once, never a whole wait later. Tested on
// the function itself: at the socket, any of the hub's updates also wakes
// the writer, so a socket-level schedule can't hold this alone.
func TestATimerArmedAfterItsMomentFiresAtOnce(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	due := clk.Now().Add(140 * time.Millisecond) // worked out now
	clk.Advance(150 * time.Millisecond)          // the clock moves before the timer is armed
	wake, timer := dueTimer(clk, clk, due)
	defer timer.Stop()
	<-wake
}
