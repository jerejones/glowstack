// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// largeConfig is the large fictional site, about 28,000 lights.
const largeConfig = "../../examples/fictional-large/config"

// dragLook is a look on the large site and a parameter a finger drags.
// values is the finger's sweep, which changes what is drawn (a firework's
// shells grow with its speed, so it lights more lights). hold changes the
// parameter on every call as a drag does, but only between the look's own
// value and one a hair away, so the frame drawn is the frame left alone
// and what it costs beyond that is the edit's.
type dragLook struct {
	name   string
	layer  stack.Layer
	path   string
	after  time.Duration // how long the look is on before the drag
	values func(i int) any
	hold   func(i int) any
}

func dragLooks() []dragLook {
	speed := func(lo, hi float64) func(int) any {
		return func(i int) any { return fmt.Sprintf("%.4f m/s", lo+(hi-lo)*float64(i%240)/240) }
	}
	hold := func(base float64) func(int) any {
		return func(i int) any { return fmt.Sprintf("%.4f m/s", base+0.0001*float64(i%2)) }
	}
	return []dragLook{
		{name: "chase", layer: stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "speed", values: speed(0.5, 3), hold: hold(1.5)},
		{name: "firework", layer: stack.Layer{Target: "everything", Preset: "harbor-fireworks", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "speed", values: speed(2, 9), hold: hold(5)},
		{name: "gradient", layer: stack.Layer{Target: "everything", Effect: "gradient", Seed: 3,
			Params: map[string]any{"fade_in": "0s", "span": "3 m", "speed": "0.3 m/s"}}, path: "speed", values: speed(0.1, 1), hold: hold(0.3)},
		{name: "show cue", layer: stack.Layer{Target: "everything", Effect: "night-market", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "act-2.sweep.speed", after: 50 * time.Second, values: speed(1, 5), hold: hold(3)},
		// A change that does rebuild: the direction, which reorders every light.
		{name: "chase reverse", layer: stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "reverse", values: func(i int) any { return i%2 == 1 }, hold: func(i int) any { return i%2 == 1 }},
		{name: "chase opacity", layer: stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "opacity", values: func(i int) any { return 0.5 + 0.5*float64(i%100)/100 },
			hold: func(i int) any { return 1 - 0.0001*float64(i%2) }},
	}
}

func largeApp(tb testing.TB, c clock.Source) *App {
	tb.Helper()
	dir := tb.TempDir()
	for _, f := range []string{"anchors.yaml", "presets.saved.yaml"} {
		b, err := os.ReadFile(filepath.Join("../../examples/fictional-large/data", f))
		if err != nil {
			tb.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, f), b, 0o644); err != nil {
			tb.Fatal(err)
		}
	}
	a, err := New(Options{ConfigDir: largeConfig, DataDir: dir, Clock: c, Sink: &recorder{}, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { _ = a.Close() })
	return a
}

// The drag criterion (decision 7 of the build's decisions, restating E2c's):
// on the large site, by the medians of
//
//	go test ./internal/app -run XXX -bench '^Benchmark(DragFrame|ParameterEdit)$' -count 5
//
// a frame drawn while a look's parameter is being dragged ("drag") costs
// no more than 1 ms and no more than 10% more than the same frame with the
// look left alone ("still"), for each of the four looks (chase, firework, gradient, a cue
// inside a show); the cost of one parameter edit is reported beside it.
// The numbers are CPU cost per operation, so they hardly depend on what
// else the machine is doing. The recorder the benchmark sends frames to
// copies them, which allocates the same in both conditions.

// benchWindow is how many frames a benchmark draws in one program before
// starting again: 10 s at 40 frames a second. Every condition draws the
// same moments of its look (a show from 50 s in, inside its second act),
// however many frames the benchmark asks for.
const benchWindow = 400

// benchLook starts a program on the large site with dl on, at the start of
// its window, and draws the first frame, which builds the look.
func benchLook(b *testing.B, dl dragLook) (*App, *clock.Manual, string) {
	b.Helper()
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := largeApp(b, c)
	l, err := a.Stack.Push(journal.API, dl.layer)
	if err != nil {
		b.Fatal(err)
	}
	c.Advance(10*time.Second + dl.after)
	if err := a.RenderFrame(clock.Frame{Time: c.Now(), T: clock.Seconds(c.Now())}); err != nil {
		b.Fatal(err)
	}
	return a, c, l.ID
}

// BenchmarkDragFrame is the CPU cost of one frame on the large site at 40
// frames a second, with each look left alone ("still"), with its parameter
// changed three times before every frame, 120 times a second, between its
// own value and one a hair away, so the frame is the same ("drag"), and
// with the finger's sweep, which also changes what is drawn ("sweep",
// for information: a faster firework lights more lights). Only the frame
// is timed; the changes are BenchmarkParameterEdit. The criterion above
// compares drag with still.
func BenchmarkDragFrame(b *testing.B) {
	for _, dl := range dragLooks() {
		for _, cond := range []string{"still", "drag", "sweep"} {
			values := map[string]func(int) any{"drag": dl.hold, "sweep": dl.values}[cond]
			drag := values != nil
			b.Run(dl.name+"/"+cond, func(b *testing.B) {
				b.ReportAllocs()
				b.StopTimer()
				var a *App
				var c *clock.Manual
				var id string
				n := 0
				for i := range b.N {
					if i%benchWindow == 0 {
						if a != nil {
							_ = a.Close()
						}
						a, c, id = benchLook(b, dl)
					}
					if drag {
						for range 3 {
							v := values(n)
							n++
							if _, err := a.Stack.Edit(journal.API, id, func(x *stack.Layer) { setParam(x, dl.path, v) }); err != nil {
								b.Fatal(err)
							}
							c.Advance(time.Second / 120)
						}
					} else {
						c.Advance(time.Second / 40)
					}
					now := c.Now()
					f := clock.Frame{Seq: uint64(i), Time: now, T: clock.Seconds(now), Dt: 1.0 / 40}
					b.StartTimer()
					err := a.RenderFrame(f)
					b.StopTimer()
					if err != nil {
						b.Fatal(err)
					}
				}
			})
		}
	}
}

// BenchmarkParameterEdit is the CPU cost of one change of a look's
// parameter on the large site, as a drag makes it: Stack.Edit, with its
// validation, re-anchoring and history entry, without a frame.
func BenchmarkParameterEdit(b *testing.B) {
	for _, dl := range dragLooks()[:4] {
		b.Run(dl.name, func(b *testing.B) {
			b.ReportAllocs()
			b.StopTimer()
			var a *App
			var c *clock.Manual
			var id string
			for i := range b.N {
				if i%(3*benchWindow) == 0 {
					if a != nil {
						_ = a.Close()
					}
					a, c, id = benchLook(b, dl)
				}
				v := dl.values(i)
				b.StartTimer() // the sweep: an edit costs the same whatever the value
				_, err := a.Stack.Edit(journal.API, id, func(x *stack.Layer) { setParam(x, dl.path, v) })
				b.StopTimer()
				if err != nil {
					b.Fatal(err)
				}
				c.Advance(time.Second / 120)
			}
		})
	}
}

// liveRun is one run of the frame loop: a look left alone or dragged.
type liveRun struct {
	frames, late, edits int
	mean, longest       time.Duration
	allocPerFrame       uint64 // bytes, the whole process
	load                string // /proc/loadavg's 1-minute figure at the end
}

func loadAvg() string {
	b, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return "n/a"
	}
	f := strings.Fields(string(b))
	if len(f) == 0 {
		return "n/a"
	}
	return f[0]
}

// runLive runs a's frame loop in real time for span, dragging l's
// parameter 120 times a second from another goroutine when drag is set.
func runLive(t *testing.T, a *App, dl dragLook, id string, drag bool, span time.Duration, n *int) liveRun {
	runtime.GC()
	var ms0, ms1 runtime.MemStats
	runtime.ReadMemStats(&ms0)
	ctx, cancel := context.WithTimeout(context.Background(), span)
	defer cancel()
	var wg sync.WaitGroup
	var r liveRun
	if drag {
		wg.Go(func() {
			tick := time.NewTicker(time.Second / 120)
			defer tick.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-tick.C:
				}
				v := dl.values(*n)
				*n++
				if _, err := a.Stack.Edit(journal.API, id, func(x *stack.Layer) { setParam(x, dl.path, v) }); err != nil {
					t.Error(err)
					return
				}
				r.edits++
			}
		})
	}
	late := a.Ticker.Late()
	var total time.Duration
	_ = a.Ticker.Run(ctx, func(f clock.Frame) {
		t0 := time.Now()
		if err := a.RenderFrame(f); err != nil {
			t.Error(err)
		}
		d := time.Since(t0)
		r.frames++
		total += d
		r.longest = max(r.longest, d)
	})
	wg.Wait()
	runtime.ReadMemStats(&ms1)
	r.late = int(a.Ticker.Late() - late)
	r.mean = total / time.Duration(max(r.frames, 1))
	r.allocPerFrame = (ms1.TotalAlloc - ms0.TotalAlloc) / uint64(max(r.frames, 1))
	r.load = loadAvg()
	return r
}

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }

// TestDragSmoke is a short real-time look at late frames, informational
// only: it runs when GLOWSTACK_DRAG_SMOKE is set, once per condition, 5 s
// each, the real frame loop at 40 frames a second on the large site with
// each of the four looks left alone and dragged 120 times a second from
// another goroutine, each run in a fresh program from the same moment of
// the look. It logs the mean and longest frame, late frames, changes made
// a second, bytes allocated a frame in the whole process and the load
// average. It judges nothing: wall-clock time on a shared machine follows
// the load. The criterion is BenchmarkDragFrame's.
//
//	GLOWSTACK_DRAG_SMOKE=1 go test ./internal/app -run '^TestDragSmoke$' -v
func TestDragSmoke(t *testing.T) {
	if os.Getenv("GLOWSTACK_DRAG_SMOKE") == "" {
		t.Skip("set GLOWSTACK_DRAG_SMOKE to run it (40 s of real time)")
	}
	const span = 5 * time.Second
	t.Logf("load %s at the start", loadAvg())
	for _, dl := range dragLooks()[:4] {
		for _, dragging := range []bool{false, true} {
			a := largeApp(t, nil)
			l := dl.layer
			l.Created = time.Now().Add(-dl.after)
			l, err := a.Stack.Push(journal.API, l)
			if err != nil {
				t.Fatal(err)
			}
			// The first frame builds the look; it is not the drag's.
			if err := a.RenderFrame(a.Ticker.Next()); err != nil {
				t.Fatal(err)
			}
			n := 0
			r := runLive(t, a, dl, l.ID, dragging, span, &n)
			if err := a.Close(); err != nil {
				t.Fatal(err)
			}
			cond := "still"
			if dragging {
				cond = "drag"
			}
			t.Logf("%-9s %-5s mean %6.2f ms  longest %6.2f ms  late %3d  changes %5.1f/s  alloc %7d B/frame  load %s",
				dl.name, cond, ms(r.mean), ms(r.longest), r.late, float64(r.edits)/span.Seconds(), r.allocPerFrame, r.load)
		}
	}
}
