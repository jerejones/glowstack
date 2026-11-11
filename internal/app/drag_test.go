// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"hash"
	"math"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// dragFrames are the hashes of the frames dragSequence draws, a hundred
// frames each, computed on the commit before an edit of a parameter's
// value stopped rebuilding the layer. A drag must draw exactly these: it
// changes what a frame costs, never what it shows.
var dragFrames = []string{
	"bafe9d8f5df34e8784a744c8",
	"39ea3e04a6e2c59bf010694a",
	"b1696f0590b8b9d4ad6e5df1",
	"2348032f5c274dfd261a1272",
	"b4942338028b8fe541737b9a",
	"774a20fe3c50d06a0e0bea36",
	"054199d1015ed28f57f9f76c",
	"f93fa7a3dd42ed04412d67ab",
	"f7355f6c7d211f63f3f43263",
	"a18e3ec102dd460ac9e3868b",
}

// hashFrame adds a frame's channels to h, bit for bit.
func hashFrame(h hash.Hash, px []color.Color) {
	var b [4]byte
	for _, p := range px {
		for _, ch := range []float32{p.R, p.G, p.B, p.W, p.A} {
			binary.LittleEndian.PutUint32(b[:], math.Float32bits(ch))
			h.Write(b[:])
		}
	}
}

// dragSequence draws 1,000 frames at 40 a second of four looks on the
// fictional site while their parameters are dragged, three changes before
// every frame (120 a second): a chase's speed through zero and back (E2b's
// turn), a firework's speed, a gradient's brightness and palette, a show's
// opacity and one cue's speed. The chase is on a place with a part taken
// off (E0) and fades in over the first two seconds. Along the way the
// chase's place changes twice, the gradient's direction, offset and
// travel change, the program saves and restarts, the firework is taken
// off and fades out, and a new look fades in. It returns one hash per
// hundred frames.
func dragSequence(t *testing.T) []string {
	t.Helper()
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	data := dataDir(t)
	a := newFramerOn(t, c, data)
	push := func(l stack.Layer) string {
		t.Helper()
		got, err := a.Stack.Push(journal.API, l)
		if err != nil {
			t.Fatal(err)
		}
		return got.ID
	}
	edit := func(id string, fn func(*stack.Layer)) {
		t.Helper()
		if _, err := a.Stack.Edit(journal.API, id, fn); err != nil {
			t.Fatalf("editing %s: %v", id, err)
		}
	}
	gradient := push(stack.Layer{Target: "everything", Effect: "gradient", Seed: 2,
		Params: map[string]any{"fade_in": "0s", "speed": "0.3 m/s", "span": "1.5 m"}})
	chaseLook := stack.Layer{Effect: "chase", Seed: 4,
		Params: map[string]any{"fade_in": "2s", "speed": "1 m/s", "tail": "1.5 m", "colors": []any{"#ff4000", "#00a0ff"}, "overlay": true}}
	chaseLook.SetPlace([]string{"shed", "yard", "porch"}, []string{"shed-north"})
	chase := push(chaseLook)
	firework := push(stack.Layer{Target: "everything", Effect: "burst", Seed: 6, Params: map[string]any{"fade_in": "0s", "fade_out": "1s",
		"centers": []any{map[string]any{"x": "6 m", "y": "4 m", "z": "0 m"}}, "rate": "3 /s", "life": "2.5 s", "speed": "5 m/s", "width": "1 m"}})
	show := push(stack.Layer{Target: "everything", Effect: "evening", Seed: 8, Params: map[string]any{"fade_in": "0s", "opacity": 0.7}})
	c.Advance(9 * time.Second) // the show's comets are on

	fireworkOn := true
	var hashes []string
	h := sha256.New()
	k := 0
	for n := range 1000 {
		switch n {
		case 200:
			edit(chase, func(l *stack.Layer) { l.TakeOffArea("yard") })
		case 300:
			edit(gradient, func(l *stack.Layer) { setParam(l, "reverse", true) })
		case 350:
			edit(gradient, func(l *stack.Layer) { setParam(l, "offset", "1 m") })
		case 400:
			edit(chase, func(l *stack.Layer) { l.AddArea("yard") })
		case 450:
			edit(gradient, func(l *stack.Layer) { setParam(l, "mapping", "east-west") })
		case 600:
			if err := a.Close(); err != nil { // saves state.json
				t.Fatal(err)
			}
			c.Advance(3 * time.Second)
			a = newFramerOn(t, c, data)
		case 700:
			if err := a.Stack.Remove(journal.API, firework); err != nil {
				t.Fatal(err)
			}
			fireworkOn = false
		case 900:
			push(stack.Layer{Target: "porch", Effect: "chase", Seed: 10,
				Params: map[string]any{"fade_in": "1s", "speed": "-0.7 m/s", "tail": "0.5 m", "blend": "add"}})
		}
		for range 3 {
			x := float64(k)
			switch k % 6 {
			case 0: // slowly through zero both ways
				edit(chase, func(l *stack.Layer) { setParam(l, "speed", fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x/60))) })
			case 1:
				if fireworkOn {
					edit(firework, func(l *stack.Layer) { setParam(l, "speed", fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x/90))) })
				}
			case 2:
				edit(gradient, func(l *stack.Layer) { setParam(l, "brightness", 0.3+0.7*math.Abs(math.Sin(x/120))) })
			case 3:
				edit(show, func(l *stack.Layer) { setParam(l, "comets.speed", fmt.Sprintf("%.4f m/s", 2*math.Sin(x/150))) })
			case 4:
				edit(show, func(l *stack.Layer) { setParam(l, "opacity", 0.4+0.6*math.Abs(math.Cos(x/100))) })
			case 5:
				if k%60 == 5 {
					edit(gradient, func(l *stack.Layer) { setParam(l, "palette", []string{"Rainbow", "Party", "Ocean"}[k/60%3]) })
				}
			}
			k++
			c.Advance(time.Second / 120)
		}
		hashFrame(h, a.frame(t, c.Now()))
		if n%100 == 99 {
			hashes = append(hashes, hex.EncodeToString(h.Sum(nil)[:12]))
			h.Reset()
		}
	}
	return hashes
}

// TestParameterDragDrawsAsBefore: the frames of dragSequence are bit for
// bit the frames drawn when every change rebuilt the layer.
func TestParameterDragDrawsAsBefore(t *testing.T) {
	long(t)
	t.Parallel()
	if runtime.GOARCH != "amd64" {
		t.Skip("the hashes are amd64's: other architectures may fuse multiply-adds")
	}
	got := dragSequence(t)
	if len(dragFrames) == 0 {
		for _, h := range got {
			t.Logf("%q,", h)
		}
		t.Fatal("no frames to compare with")
	}
	for i := range got {
		if got[i] != dragFrames[i] {
			t.Errorf("frames %d to %d differ from before (%s, want %s)", i*100, i*100+99, got[i], dragFrames[i])
		}
	}
}

// heldDrag is a look on the stack and a parameter dragged on it.
type heldDrag struct {
	layer stack.Layer
	path  string
	v     func(x float64) any
}

// heapOverDrag puts drags on a and changes their parameters in turn 120
// times a second. It warms up for warm, drawing warmFPS frames a second
// (enough that every act of a show is drawn; the history fills with
// changes, not frames), takes the heap with nothing in flight
// (settledHeap), goes on for span drawing fps frames a second, and takes it
// again. It returns the two readings, the changes made over span, and the
// bytes allocated over span.
func heapOverDrag(t *testing.T, a *App, c *clock.Manual, drags []heldDrag, warmFPS, fps int, warm, span time.Duration) (first, last uint64, changes int, alloc uint64) {
	t.Helper()
	ids := make([]string, len(drags))
	for i, d := range drags {
		got, err := a.Stack.Push(journal.API, d.layer)
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = got.ID
	}
	heap := func() uint64 { return settledHeap(t, a) }
	k := 0
	run := func(fps int, d time.Duration) {
		per := 120 / fps // changes between frames
		for range int(d.Seconds()) * fps {
			for range per {
				dr := drags[k%len(drags)]
				v := dr.v(float64(k))
				if _, err := a.Stack.Edit(journal.API, ids[k%len(drags)], func(l *stack.Layer) { setParam(l, dr.path, v) }); err != nil {
					t.Fatal(err)
				}
				k++
				c.Advance(time.Second / 120)
			}
			if err := a.RenderFrame(clock.Frame{Seq: uint64(k), Time: c.Now(), T: clock.Seconds(c.Now()), Dt: 1 / float64(fps)}); err != nil {
				t.Fatal(err)
			}
		}
	}
	run(warmFPS, warm)
	first = heap()
	var m0, m1 runtime.MemStats
	runtime.ReadMemStats(&m0)
	k0 := k
	run(fps, span)
	runtime.ReadMemStats(&m1)
	return first, heap(), k - k0, m1.TotalAlloc - m0.TotalAlloc
}

// heldPerChange checks the heap the drag added between heapOverDrag's
// readings: at most perChange bytes a change on average, and at most
// slack in all for what moves the heap from one reading to the next
// whatever the drag does.
func heldPerChange(t *testing.T, first, last uint64, changes int, alloc uint64, perChange, slack float64) {
	t.Helper()
	grew := float64(last) - float64(first)
	t.Logf("heap once warm: %d kB; after %d more changes: %d kB (%+.1f B a change); %.0f B allocated a change",
		first/1024, changes, last/1024, grew/float64(changes), float64(alloc)/float64(changes))
	if grew > perChange*float64(changes)+slack {
		t.Errorf("the heap grew from %d kB to %d kB over %d changes, %.1f B a change: more than %g B a change and %g kB",
			first/1024, last/1024, changes, grew/float64(changes), perChange, slack/1024)
	}
}

// TestLongDragHoldsItsMemory: a gradient, a chase, a firework and a show
// on the fictional site, their parameters changed 120 times a second, hold
// no more memory after half a minute more with a frame every three changes
// than once warm: the 60-second show has played once and half again, and
// the history (5,000 changes) is full. The warm-up draws two frames a
// second, which draws every act; what is measured is the heap a change
// leaves behind, on average, which a leak makes grow with every change
// however short the run. With GLOWSTACK_DRAG_SMOKE it is the four minutes
// at 40 frames a second first written.
func TestLongDragHoldsItsMemory(t *testing.T) {
	long(t)
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	first, last, k, alloc := heapOverDrag(t, a.App, c, []heldDrag{
		{stack.Layer{Target: "everything", Effect: "gradient", Params: map[string]any{"speed": "0.3 m/s"}},
			"brightness", func(x float64) any { return 0.3 + 0.7*math.Abs(math.Sin(x/120)) }},
		{stack.Layer{Target: "shed", Effect: "chase", Params: map[string]any{"tail": "1 m", "overlay": true}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x/60)) }},
		{stack.Layer{Target: "everything", Effect: "burst", Params: map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "4 m", "z": "0 m"}}}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x/90)) }},
		{stack.Layer{Target: "everything", Effect: "evening", Params: map[string]any{"opacity": 0.7}},
			"comets.speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 2*math.Sin(x/150)) }},
	}, pick(2, 40), 40, 90*time.Second, pick(30*time.Second, 4*time.Minute))
	// The bound four minutes had: 512 kB over 28,800 changes.
	heldPerChange(t, first, last, k, alloc, 512*1024/28800., 64*1024)
}

// TestLargeDragHoldsItsMemory is TestLongDragHoldsItsMemory on the large
// site, with its 120-second show of three acts: the warm-up is the whole
// show and half a minute more, so every act's cues have been gathered
// before the first reading (E2c review 1, N3), drawn a frame a second.
// Then a minute with two frames a second, the dragged cue's act among it;
// changes still come 120 a second, 7,200 of them. The bound per change is
// the one four minutes had (2 MB over 28,800 changes), with 256 kB for
// what moves the heap from one reading to the next whatever the drag does
// (two readings of a settled heap differ by a few kB). With
// GLOWSTACK_DRAG_SMOKE it is the four minutes, and four frames a second
// throughout, as first written.
func TestLargeDragHoldsItsMemory(t *testing.T) {
	long(t)
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := largeApp(t, c)
	first, last, k, alloc := heapOverDrag(t, a, c, []heldDrag{
		{stack.Layer{Target: "everything", Effect: "gradient", Params: map[string]any{"fade_in": "0s", "speed": "0.3 m/s", "span": "3 m"}},
			"brightness", func(x float64) any { return 0.3 + 0.7*math.Abs(math.Sin(x/120)) }},
		{stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Params: map[string]any{"fade_in": "0s"}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x/60)) }},
		{stack.Layer{Target: "everything", Preset: "harbor-fireworks", Params: map[string]any{"fade_in": "0s"}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x/90)) }},
		{stack.Layer{Target: "everything", Effect: "night-market", Params: map[string]any{"fade_in": "0s", "opacity": 0.7}},
			"act-2.sweep.speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 3*math.Sin(x/150)) }},
	}, pick(1, 4), pick(2, 4), 150*time.Second, pick(time.Minute, 4*time.Minute))
	heldPerChange(t, first, last, k, alloc, float64(2<<20)/28800, 256*1024)
}

// TestDragWhileRendering: changes arrive from another goroutine while the
// frame loop renders, as a phone's drag does, for a second, with a value
// changed on one look and the place of another. It is short so that it
// runs under -race, which the long drags skip (E2c review 1, N2).
func TestDragWhileRendering(t *testing.T) {
	a := newFramer(t, nil)
	chase, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "chase", Params: map[string]any{"tail": "1 m"}})
	if err != nil {
		t.Fatal(err)
	}
	show, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "evening", Params: map[string]any{"opacity": 0.6}})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	var wg sync.WaitGroup
	var edits int
	wg.Go(func() {
		for k := 0; ctx.Err() == nil; k++ {
			v := fmt.Sprintf("%.3f m/s", math.Cos(float64(k)/30))
			if _, err := a.Stack.Edit(journal.API, chase.ID, func(l *stack.Layer) { setParam(l, "speed", v) }); err != nil {
				t.Error(err)
				return
			}
			place := []string{"shed", "yard", "porch"}[k%3]
			if _, err := a.Stack.Edit(journal.API, show.ID, func(l *stack.Layer) { l.SetTarget(place) }); err != nil {
				t.Error(err)
				return
			}
			edits++
			time.Sleep(time.Second / 240)
		}
	})
	frames := 0
	for ctx.Err() == nil {
		if err := a.RenderFrame(a.Ticker.Next()); err != nil {
			t.Fatal(err)
		}
		frames++
	}
	wg.Wait()
	if edits < 10 || frames < 10 {
		t.Errorf("%d changes and %d frames: the test shows nothing", edits, frames)
	}
}

// settledHeap is the heap in use with nothing in flight: the stack's and
// the history's saves run on timers of their own, and one caught in the
// middle holds the history's whole encoding (about 1 MB at 5,000
// entries), so both are flushed first, which waits for a save under way.
// Then two collections, so sync.Pool's second-chance cache is empty too.
func settledHeap(t *testing.T, a *App) uint64 {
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
	return m.HeapAlloc
}
