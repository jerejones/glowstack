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

// heldOver is what a drag left on the heap between two settled readings
// (settledHeap): bytes and live objects, and the changes and frames made
// between them.
type heldOver struct {
	bytes0, bytes1 uint64
	objs0, objs1   uint64
	changes        int
	frames         int
	alloc          uint64 // bytes allocated between the readings
}

// heapOverDrag puts drags on a and changes their parameters in turn. It
// warms up for warm, drawing warmFPS frames a second (enough that every
// act of a show is drawn) with as many changes as fill the history,
// takes the heap with nothing in flight, goes on for span drawing fps
// frames a second with changes 120 times a second, and takes it again.
func heapOverDrag(t *testing.T, a *App, c *clock.Manual, drags []heldDrag, warmFPS, fps int, warm, span time.Duration) heldOver {
	t.Helper()
	ids := make([]string, len(drags))
	for i, d := range drags {
		got, err := a.Stack.Push(journal.API, d.layer)
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = got.ID
	}
	k, frames := 0, 0
	run := func(fps int, d time.Duration, per int) { // per: changes between frames
		for range int(d.Seconds()) * fps {
			for range per {
				dr := drags[k%len(drags)]
				v := dr.v(float64(k))
				if _, err := a.Stack.Edit(journal.API, ids[k%len(drags)], func(l *stack.Layer) { setParam(l, dr.path, v) }); err != nil {
					t.Fatal(err)
				}
				k++
				c.Advance(time.Second / time.Duration(fps*per)) // per changes a frame, fps frames a second
			}
			if err := a.RenderFrame(clock.Frame{Seq: uint64(k), Time: c.Now(), T: clock.Seconds(c.Now()), Dt: 1 / float64(fps)}); err != nil {
				t.Fatal(err)
			}
			frames++
		}
	}
	// The warm-up makes just enough changes to fill the history (beyond
	// it, entries are let go of as they come) over its frames.
	warmFrames := int(warm.Seconds()) * warmFPS
	run(warmFPS, warm, (journal.MaxEntries+warmFrames)/warmFrames+1)
	var h heldOver
	m0 := settledHeap(t, a)
	h.bytes0, h.objs0 = m0.HeapAlloc, m0.HeapObjects
	k0, f0 := k, frames
	run(fps, span, 120/fps)
	m1 := settledHeap(t, a)
	h.bytes1, h.objs1 = m1.HeapAlloc, m1.HeapObjects
	h.changes, h.frames = k-k0, frames-f0
	h.alloc = m1.TotalAlloc - m0.TotalAlloc
	return h
}

// maxHeldObjects is how many more live objects a drag's span may leave
// than it found, in all, however long the span: what moves the count from
// one settled reading to the next whatever the drag does (from -59 to +66
// in ten clean runs of each test). One object kept per change is 600 over
// TestLongDragHoldsItsMemory's span, and one per frame 200, however small
// the object.
const maxHeldObjects = 160

// checkHeld fails if the drag kept memory: more live objects than
// maxHeldObjects, or more bytes than bound, which is the bound the drag
// had over four minutes (at the same changes and frames a second) in
// proportion to span, so a constant leak a change or a frame is allowed no
// more here than it was over the four minutes.
func checkHeld(t *testing.T, h heldOver, bound float64, span time.Duration) {
	t.Helper()
	grew := float64(h.bytes1) - float64(h.bytes0)
	objs := int64(h.objs1) - int64(h.objs0)
	allowed := bound * span.Seconds() / (4 * time.Minute).Seconds()
	t.Logf("over %d changes and %d frames: heap %d kB to %d kB (%+.1f B a change, at most %.1f), %+d live objects (at most %d); %.0f B allocated a change",
		h.changes, h.frames, h.bytes0/1024, h.bytes1/1024, grew/float64(h.changes), allowed/float64(h.changes), objs, maxHeldObjects,
		float64(h.alloc)/float64(h.changes))
	if objs > maxHeldObjects {
		t.Errorf("the drag left %d more live objects than it found (%.2f a change, %.2f a frame), more than %d",
			objs, float64(objs)/float64(h.changes), float64(objs)/float64(h.frames), maxHeldObjects)
	}
	if grew > allowed {
		t.Errorf("the heap grew from %d kB to %d kB, more than the %.0f kB four minutes allowed for %s",
			h.bytes0/1024, h.bytes1/1024, allowed/1024, span)
	}
}

// TestLongDragHoldsItsMemory: a gradient, a chase, a firework and a show
// on the fictional site, their parameters changed 120 times a second, hold
// no more memory after five seconds more with a frame every three changes
// than once warm: the 60-second show has played once and half again, and
// the history (5,000 changes) is full. The warm-up draws two frames a
// second, which draws every act. The five seconds (200 frames, 600
// changes) are held to the live objects maxHeldObjects allows, which one
// object kept per change or per frame exceeds, and to the bytes four
// minutes allowed (512 kB) in proportion.
//
// Not parallel: it reads the process's heap, which other tests would move.
func TestLongDragHoldsItsMemory(t *testing.T) {

	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	span := 5 * time.Second
	h := heapOverDrag(t, a.App, c, []heldDrag{
		{stack.Layer{Target: "everything", Effect: "gradient", Params: map[string]any{"speed": "0.3 m/s"}},
			"brightness", func(x float64) any { return 0.3 + 0.7*math.Abs(math.Sin(x/120)) }},
		{stack.Layer{Target: "shed", Effect: "chase", Params: map[string]any{"tail": "1 m", "overlay": true}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x/60)) }},
		{stack.Layer{Target: "everything", Effect: "burst", Params: map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "4 m", "z": "0 m"}}}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x/90)) }},
		{stack.Layer{Target: "everything", Effect: "evening", Params: map[string]any{"opacity": 0.7}},
			"comets.speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 2*math.Sin(x/150)) }},
	}, 2, 40, 90*time.Second, span)
	checkHeld(t, h, 512*1024, span)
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

// settledHeap is the heap in use with nothing in flight: the stack's and
// the history's saves run on timers of their own, and one caught in the
// middle holds the history's whole encoding (about 1 MB at 5,000
// entries), so both are flushed first, which waits for a save under way.
// Then two collections, so sync.Pool's second-chance cache is empty too.
func settledHeap(t *testing.T, a *App) runtime.MemStats {
	t.Helper()
	if err := a.saver.Flush(); err != nil {
		t.Fatal(err)
	}
	if err := a.Journal.Flush(); err != nil {
		t.Fatal(err)
	}
	runtime.GC()
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m
}
