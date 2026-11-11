// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// largeReplayFrames are the hashes of largeReplay's frames, a hundred
// frames each, drawn by the engine that rebuilt every layer on every edit
// (the commit before E2c). An engine that keeps geometry must draw exactly
// these.
var largeReplayFrames = []string{
	"13cc88d40bbdb0d2727d9eea",
	"f10c35addf84013f545f27be",
	"1992493f4a1c846228b599b4",
	"c7edd1419ce7a5c7643edfc8",
}

// replayLook is a look largeReplay keeps on the stack, and the parameters
// it may drag on it besides brightness and opacity.
type replayLook struct {
	layer  stack.Layer
	params map[string]func(r *rand.Rand) any
}

// largeReplay is E2c review 1's random replay, bounded: six looks on the
// large site, each partly see-through so they all show, and 1,200 changes
// drawn from a seeded generator, three before each of 400 frames at 40 a
// second. Most changes are values (speeds through zero, brightness,
// opacity, a span, a tail, a show cue's speed); about one in five changes
// what the geometry is built from (another place, a place added, one taken
// off, another travel, the direction, the offset). A look whose place is
// taken off entirely is put on again. At frame 200 the program saves and
// restarts; at frame 300 one look is taken off and fades out. It returns
// one hash per hundred frames.
func largeReplay(t *testing.T) []string {
	t.Helper()
	speed := func(lo, hi float64) func(r *rand.Rand) any {
		return func(r *rand.Rand) any { return fmt.Sprintf("%.3f m/s", lo+(hi-lo)*r.Float64()) }
	}
	looks := []replayLook{
		{stack.Layer{Target: "everything", Effect: "gradient", Seed: 1, Params: map[string]any{"fade_in": "0s", "speed": "0.3 m/s", "span": "3 m", "opacity": 0.8}},
			map[string]func(*rand.Rand) any{"speed": speed(-1, 1), "span": func(r *rand.Rand) any { return fmt.Sprintf("%d px", 20+r.IntN(200)) }}},
		{stack.Layer{Target: "tower", Preset: "lighthouse-sweep", Seed: 2, Params: map[string]any{"fade_in": "0s", "opacity": 0.9}},
			map[string]func(*rand.Rand) any{"speed": speed(-3, 3), "tail": func(r *rand.Rand) any { return fmt.Sprintf("%.2f m", 3*r.Float64()) }}},
		{stack.Layer{Target: "everything", Preset: "harbor-fireworks", Seed: 3, Params: map[string]any{"fade_in": "0s", "opacity": 0.7}},
			map[string]func(*rand.Rand) any{"speed": speed(-5, 9)}},
		{stack.Layer{Target: "everything", Effect: "night-market", Seed: 4, Params: map[string]any{"fade_in": "0s", "opacity": 0.6}},
			map[string]func(*rand.Rand) any{"act-2.sweep.speed": speed(-4, 4), "act-1.lanterns.speed": speed(-0.5, 0.5)}},
		{stack.Layer{Target: "porch", Preset: "northern-veil", Seed: 5, Params: map[string]any{"fade_in": "0s", "opacity": 0.8}},
			map[string]func(*rand.Rand) any{"speed": speed(-0.5, 0.5)}},
		{stack.Layer{Target: "shed", Preset: "firefly-glitter", Seed: 6, Params: map[string]any{"fade_in": "0s", "opacity": 0.7}}, nil},
	}
	places := []string{"everything", "shed", "shed-eave", "loft-and-ridge", "tower", "tower-rings", "upper-rings",
		"west-fence", "east-fence", "porch", "porch-rail", "awning", "north-fence", "all-gates", "under-the-porch-roof"}
	travels := []string{"yard-sweep", "fence-run", "tower-climb", "each-strip", "wiring-order", "west-to-east",
		"rising", "from-the-tower", "fence-walk", "flat-plan", "around-the-tower"}

	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	data := t.TempDir()
	for _, f := range []string{"anchors.yaml", "presets.saved.yaml"} {
		b, err := os.ReadFile(filepath.Join("../../examples/fictional-large/data", f))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(data, f), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	open := func() *framer {
		a, err := New(Options{ConfigDir: largeConfig, DataDir: data, Clock: c, Sink: &recorder{}, Log: slog.New(slog.DiscardHandler)})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = a.Close() })
		f := &framer{App: a}
		a.OnFrame(func(_ clock.Frame, buf *render.Buffer) { f.last = slices.Clone(buf.Pix) })
		return f
	}
	a := open()
	ids := make([]string, len(looks))
	put := func(i int) {
		got, err := a.Stack.Push(journal.API, looks[i].layer)
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = got.ID
	}
	for i := range looks {
		put(i)
	}
	c.Advance(45 * time.Second) // the show's second act is coming

	r := rand.New(rand.NewPCG(51, 731))
	gone := -1
	var hashes []string
	h := sha256.New()
	for n := range 400 {
		switch n {
		case 200:
			if err := a.Close(); err != nil {
				t.Fatal(err)
			}
			c.Advance(3 * time.Second)
			a = open()
		case 300:
			gone = 2
			if err := a.Stack.Remove(journal.API, ids[gone]); err != nil {
				t.Fatal(err)
			}
		}
		for range 3 {
			i := r.IntN(len(looks))
			if i == gone {
				i = (i + 1) % len(looks)
			}
			var fn func(*stack.Layer)
			switch k := r.IntN(10); {
			case k < 8: // a value
				names := []string{"brightness", "opacity"}
				for name := range looks[i].params {
					names = append(names, name)
				}
				slices.Sort(names)
				name := names[r.IntN(len(names))]
				var v any
				switch name {
				case "brightness":
					v = 0.2 + 0.8*r.Float64()
				case "opacity":
					v = 0.3 + 0.7*r.Float64()
				default:
					v = looks[i].params[name](r)
				}
				fn = func(l *stack.Layer) { setParam(l, name, v) }
			default: // what the geometry is built from
				switch r.IntN(6) {
				case 0:
					p := places[r.IntN(len(places))]
					fn = func(l *stack.Layer) { l.SetTarget(p) }
				case 1:
					p := places[r.IntN(len(places))]
					fn = func(l *stack.Layer) { l.AddArea(p) }
				case 2:
					p := places[r.IntN(len(places))]
					fn = func(l *stack.Layer) { l.TakeOffArea(p) }
				case 3:
					m := travels[r.IntN(len(travels))]
					fn = func(l *stack.Layer) { setParam(l, "mapping", m) }
				case 4:
					v := r.IntN(2) == 1
					fn = func(l *stack.Layer) { setParam(l, "reverse", v) }
				case 5:
					v := fmt.Sprintf("%.2f m", 4*r.Float64())
					fn = func(l *stack.Layer) { setParam(l, "offset", v) }
				}
			}
			if _, err := a.Stack.Edit(journal.API, ids[i], fn); errors.Is(err, stack.ErrTakenOff) {
				put(i) // its whole place was taken off: put it on again
			} else if err != nil {
				t.Fatalf("frame %d, look %d: %v", n, i, err)
			}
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

// TestLargeReplayDrawsAsBefore: largeReplay's frames are bit for bit the
// frames drawn when every edit rebuilt the layer.
func TestLargeReplayDrawsAsBefore(t *testing.T) {
	long(t)
	t.Parallel()
	if runtime.GOARCH != "amd64" {
		t.Skip("the hashes are amd64's: other architectures may fuse multiply-adds")
	}
	got := largeReplay(t)
	if len(largeReplayFrames) == 0 {
		for _, h := range got {
			t.Logf("%q,", h)
		}
		t.Fatal("no frames to compare with")
	}
	for i := range got {
		if got[i] != largeReplayFrames[i] {
			t.Errorf("frames %d to %d differ from before (%s, want %s)", i*100, i*100+99, got[i], largeReplayFrames[i])
		}
	}
}
