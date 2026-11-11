// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"hash"
	"math"
	"runtime"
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

// TestLongDragHoldsItsMemory: a chase, a firework, a gradient and a show
// on the fictional site, their parameters changed 120 times a second for
// five minutes of frames (36,000 changes), hold no more memory at the end
// than after the first minute, once the history (5,000 changes) is full.
func TestLongDragHoldsItsMemory(t *testing.T) {
	long(t)
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	type drag struct {
		id   string
		path string
		v    func(x float64) any
	}
	var drags []drag
	for _, l := range []struct {
		layer stack.Layer
		path  string
		v     func(x float64) any
	}{
		{stack.Layer{Target: "everything", Effect: "gradient", Params: map[string]any{"speed": "0.3 m/s"}},
			"brightness", func(x float64) any { return 0.3 + 0.7*math.Abs(math.Sin(x/120)) }},
		{stack.Layer{Target: "shed", Effect: "chase", Params: map[string]any{"tail": "1 m", "overlay": true}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x/60)) }},
		{stack.Layer{Target: "everything", Effect: "burst", Params: map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "4 m", "z": "0 m"}}}},
			"speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x/90)) }},
		{stack.Layer{Target: "everything", Effect: "evening", Params: map[string]any{"opacity": 0.7}},
			"comets.speed", func(x float64) any { return fmt.Sprintf("%.4f m/s", 2*math.Sin(x/150)) }},
	} {
		got, err := a.Stack.Push(journal.API, l.layer)
		if err != nil {
			t.Fatal(err)
		}
		drags = append(drags, drag{got.ID, l.path, l.v})
	}
	heap := func() uint64 { return settledHeap(t, a.App) }
	k := 0
	run := func(frames int) {
		for range frames {
			for range 3 {
				d := drags[k%len(drags)]
				v := d.v(float64(k))
				if _, err := a.Stack.Edit(journal.API, d.id, func(l *stack.Layer) { setParam(l, d.path, v) }); err != nil {
					t.Fatal(err)
				}
				k++
				c.Advance(time.Second / 120)
			}
			if err := a.RenderFrame(clock.Frame{Seq: uint64(k), Time: c.Now(), T: clock.Seconds(c.Now()), Dt: 1.0 / 40}); err != nil {
				t.Fatal(err)
			}
		}
	}
	run(60 * 40)
	first := heap()
	run(4 * 60 * 40)
	last := heap()
	t.Logf("heap after %d changes: %d kB; after %d: %d kB", 60*120, first/1024, k, last/1024)
	if last > first+512*1024 {
		t.Errorf("the heap grew from %d kB to %d kB over the drag", first/1024, last/1024)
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
