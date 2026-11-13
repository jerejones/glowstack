// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"bytes"
	"fmt"
	"math"
	"runtime"
	"runtime/debug"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// heldDrag is a look on the stack and a parameter dragged on it.
type heldDrag struct {
	layer stack.Layer
	path  string
	v     func(x float64) any
}

// dragger changes the parameters of the drags on an App in turn, and
// draws frames, on a manual clock.
type dragger struct {
	t      *testing.T
	a      *App
	c      *clock.Manual
	drags  []heldDrag
	ids    []string
	k      int // changes made
	frames int
}

// newDragger puts the drags' looks on a.
func newDragger(t *testing.T, a *App, c *clock.Manual, drags []heldDrag) *dragger {
	t.Helper()
	d := &dragger{t: t, a: a, c: c, drags: drags}
	for _, dr := range drags {
		got, err := a.Stack.Push(journal.API, dr.layer)
		if err != nil {
			t.Fatal(err)
		}
		d.ids = append(d.ids, got.ID)
	}
	return d
}

// run draws fps frames a second for span, with per changes before each,
// spread evenly between the frames.
func (d *dragger) run(fps int, span time.Duration, per int) {
	d.t.Helper()
	for range int(span.Seconds() * float64(fps)) {
		for range per {
			dr := d.drags[d.k%len(d.drags)]
			v := dr.v(float64(d.k))
			if _, err := d.a.Stack.Edit(journal.API, d.ids[d.k%len(d.drags)], func(l *stack.Layer) { setParam(l, dr.path, v) }); err != nil {
				d.t.Fatal(err)
			}
			d.k++
			d.c.Advance(time.Second / time.Duration(fps*per))
		}
		if err := d.a.RenderFrame(clock.Frame{Seq: uint64(d.k), Time: d.c.Now(), T: clock.Seconds(d.c.Now()), Dt: 1 / float64(fps)}); err != nil {
			d.t.Fatal(err)
		}
		d.frames++
	}
}

// Bounds on what a drag's span may add to what the App holds (dragHeld),
// each well below the smallest leak it must see over
// TestLongDragHoldsItsMemory's span (240 changes, 80 frames). Every
// reading is of a deterministic run (a manual clock, fixed seeds, a short
// history filled under the profile, the savers flushed): over the span
// the App reaches 2 bytes and 0 entries more, Glowstack starts no
// goroutine, and its live heap moves by 0 objects and 0 bytes, the same
// in each run so far with and without the race detector. So the bounds
// are set by the leaks, not by noise. That rests on the profile's
// attribution and the runtime's frame names (ownHeap), not on a proof.
const (
	// One entry kept per change is 240, per frame 80.
	maxHeldEntries = 8
	// One pointer's array slot kept per change is 1.9 kB, per frame 640 B.
	maxHeldBytes = 256
	// One object kept per change is 240, per frame 80: a timer armed, a
	// goroutine started, what a closure keeps.
	maxHeldObjects = 16
	// A value of 8 B kept per change, in an array only a closure
	// reaches (no object of its own), is 1.9 kB.
	maxHeldHeap = 1 << 10
	// The history's length in TestLongDragHoldsItsMemory: fewer than the
	// 30 changes made under the profile's rate 1 before the first reading.
	heldHistory = 24
)

// TestLongDragHoldsItsMemory: a gradient, a chase, a firework and a show
// on the fictional site, their parameters changed 120 times a second,
// hold nothing more after two seconds more with a frame every three
// changes (240 changes, 80 frames) than once warm: the 60-second show has
// played once and half again, the history (kept to heldHistory) is full, and
// four seconds at the span's 120 changes a second have filled the
// firework's track. The warm-up draws two frames a second, which draws
// every act. What the App reaches (reachOf), the goroutines Glowstack
// started and the live objects Glowstack's code allocated (ownHeap) are
// held to the bounds above. None of them is the process's heap as a
// whole, whose total the runtime's own caches move (see heldBy). The
// structures a drag passes through are held one by one too, by the
// stack's, the engine's, the history's, the anchors' and the ui's tests.
//
// Not parallel: it sets runtime.MemProfileRate, and its readings of the
// heap must see no other test's allocations.
func TestLongDragHoldsItsMemory(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	// The history is kept short, so that the changes made under the
	// profile's rate 1 (below) replace all of it before the first reading:
	// then each entry a change records is matched by the free of one the
	// profile has. Its full length is held by the history's own tests.
	a.Journal.SetMaxEntries(heldHistory)
	d := newDragger(t, a.App, c, []heldDrag{
		{stack.Layer{Target: "everything", Effect: "gradient", Seed: 1, Params: map[string]any{"speed": "0.3 m/s"}},
			"brightness", func(x float64) any { return 0.3 + 0.7*math.Abs(math.Sin(x/120)) }},
		{stack.Layer{Target: "shed", Effect: "chase", Seed: 2, Params: map[string]any{"tail": "1 m", "overlay": true}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x/60)) }},
		{stack.Layer{Target: "everything", Effect: "burst", Seed: 3, Params: map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "4 m", "z": "0 m"}}}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x/90)) }},
		{stack.Layer{Target: "everything", Effect: "evening", Seed: 4, Params: map[string]any{"opacity": 0.7}},
			"comets.speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 2*math.Sin(x/150)) }},
	})
	// The show played once and half again, then four seconds at the
	// span's rate, which fill the firework's track (its last 3.5 s).
	d.run(2, 90*time.Second, 3)
	d.run(4, 4*time.Second, 30)
	// From here every allocation is in the profile (ownHeap). What the
	// span replaces is made again under it first, by a few frames'
	// changes: the looks' values, anchors and render layers, and every
	// entry of the history (more changes than heldHistory).
	rate := runtime.MemProfileRate
	runtime.MemProfileRate = 1
	t.Cleanup(func() { runtime.MemProfileRate = rate })
	d.run(40, time.Second/4, 3)
	before := heldBy(t, a.App)
	k, frames := d.k, d.frames
	d.run(40, 2*time.Second, 3)
	after := heldBy(t, a.App)
	t.Logf("over %d changes and %d frames: reached %+d B and %+d entries (of %d B), %+d goroutines, Glowstack's heap %+d objects and %+d B (of %d)",
		d.k-k, d.frames-frames, after.bytes-before.bytes, after.entries-before.entries, after.reached.bytes,
		after.goroutines-before.goroutines, after.objects-before.objects, after.heap-before.heap, after.heap)
	if n := after.entries - before.entries; n > maxHeldEntries {
		t.Errorf("the App reaches %d more entries (slices' and maps'), more than %d", n, maxHeldEntries)
	}
	if n := after.reached.bytes - before.reached.bytes; n > maxHeldBytes {
		t.Errorf("the App reaches %d more bytes, more than %d", n, maxHeldBytes)
	}
	if n := after.goroutines - before.goroutines; n > 0 {
		t.Errorf("%d more goroutines running or started by Glowstack's code", n)
	}
	if n := after.objects - before.objects; n > maxHeldObjects {
		t.Errorf("%d more live objects allocated by Glowstack, more than %d", n, maxHeldObjects)
	}
	if n := after.heap - before.heap; n > maxHeldHeap {
		t.Errorf("%d more live bytes allocated by Glowstack, more than %d", n, maxHeldHeap)
	}
}

// TestDragWhileRendering: changes arrive from another goroutine while the
// frame loop renders, as a phone's drag does, a value changed on one look
// and the place of another. That this is safe is by construction: the
// stack is changed only under its lock, the frame loop takes the active
// looks from it under that lock (Stack.Frame), and the engine is used only
// on the frame loop's goroutine. The test gives the race detector the two
// at once, and makes them meet: each change is held in its transaction
// until a frame finds the stack's lock held (Stack.Contended), so a frame
// is under way during every change and draws it next, while the next
// change is made.
func TestDragWhileRendering(t *testing.T) {
	t.Parallel()
	a := newFramer(t, nil)
	chase, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "chase", Params: map[string]any{"tail": "1 m"}})
	if err != nil {
		t.Fatal(err)
	}
	show, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "evening", Params: map[string]any{"opacity": 0.6}})
	if err != nil {
		t.Fatal(err)
	}
	// waits is told when a frame finds a stack's lock held: met for the
	// stack's, read for the preview's, which a frame takes just after the
	// stack's. Only frames are told of: the stack's saver takes its lock
	// too.
	waits := func(c chan struct{}) *func() {
		fn := func() {
			if bytes.Contains(debug.Stack(), []byte("app.(*App).RenderFrame")) {
				select {
				case c <- struct{}{}:
				default:
				}
			}
		}
		return &fn
	}
	met, read := make(chan struct{}, 1), make(chan struct{}, 1)
	a.Stack.Contended.Store(waits(met))
	a.Preview.Contended.Store(waits(read))
	// edit makes a change held in its transaction until a frame waits for
	// it, and lets that frame go on to draw it only once it has read the
	// stack (it waits for the preview's lock, held meanwhile). So no
	// frame already waiting is passed by the next change, and the frame
	// draws while the next change is made.
	edit := func(id string, change func(*stack.Layer)) error {
		var preview *stack.Tx
		_, err := a.Stack.Edit(journal.API, id, func(l *stack.Layer) {
			change(l)
			<-met
			// The frame waits for the stack's lock: the preview's is free.
			preview = a.Preview.Begin()
		})
		if preview != nil {
			<-read
			preview.Abort()
		}
		return err
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		for k := range 30 {
			v := fmt.Sprintf("%.3f m/s", math.Cos(float64(k)/10))
			// In place: the stack gives a change a copy of the values.
			if err := edit(chase.ID, func(l *stack.Layer) { l.Params["speed"] = v }); err != nil {
				t.Error(err)
				return
			}
			place := []string{"shed", "yard", "porch"}[k%3]
			if err := edit(show.ID, func(l *stack.Layer) { l.SetTarget(place) }); err != nil {
				t.Error(err)
				return
			}
		}
	}()
	for {
		if err := a.RenderFrame(a.Ticker.Next()); err != nil {
			t.Fatal(err)
		}
		select {
		case <-done:
			return
		default:
		}
	}
}
