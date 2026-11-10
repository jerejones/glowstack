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
type dragLook struct {
	name   string
	layer  stack.Layer
	path   string
	after  time.Duration // how long the look is on before the drag
	values func(i int) any
}

func dragLooks() []dragLook {
	speed := func(lo, hi float64) func(int) any {
		return func(i int) any { return fmt.Sprintf("%.4f m/s", lo+(hi-lo)*float64(i%240)/240) }
	}
	return []dragLook{
		{name: "chase", layer: stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "speed", values: speed(0.5, 3)},
		{name: "firework", layer: stack.Layer{Target: "everything", Preset: "harbor-fireworks", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "speed", values: speed(2, 9)},
		{name: "gradient", layer: stack.Layer{Target: "everything", Effect: "gradient", Seed: 3,
			Params: map[string]any{"fade_in": "0s", "span": "3 m", "speed": "0.3 m/s"}}, path: "speed", values: speed(0.1, 1)},
		{name: "show cue", layer: stack.Layer{Target: "everything", Effect: "night-market", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "act-2.sweep.speed", after: 50 * time.Second, values: speed(1, 5)},
		// A change that does rebuild: the direction, which reorders every light.
		{name: "chase reverse", layer: stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "reverse", values: func(i int) any { return i%2 == 1 }},
		{name: "chase opacity", layer: stack.Layer{Target: "everything", Preset: "lighthouse-sweep", Seed: 3,
			Params: map[string]any{"fade_in": "0s"}}, path: "opacity", values: func(i int) any { return 0.5 + 0.5*float64(i%100)/100 }},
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

// BenchmarkDrag renders frames at 40 a second on the large site, with each
// look left alone and with its parameter changed 120 times a second (three
// changes before each frame). It reports the frame's time.
func BenchmarkDrag(b *testing.B) {
	for _, dl := range dragLooks() {
		for _, drag := range []bool{false, true} {
			name := dl.name + "/still"
			if drag {
				name = dl.name + "/drag"
			}
			b.Run(name, func(b *testing.B) {
				start := time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)
				c := clock.NewManual(start)
				a := largeApp(b, c)
				l, err := a.Stack.Push(journal.API, dl.layer)
				if err != nil {
					b.Fatal(err)
				}
				c.Advance(10*time.Second + dl.after)
				n := 0
				b.ResetTimer()
				var frameTime time.Duration
				for i := 0; i < b.N; i++ {
					if drag {
						b.StopTimer()
						for range 3 {
							v := dl.values(n)
							n++
							if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, dl.path, v) }); err != nil {
								b.Fatal(err)
							}
							c.Advance(time.Second / 120)
						}
						b.StartTimer()
					} else {
						c.Advance(time.Second / 40)
					}
					now := c.Now()
					t0 := time.Now()
					if err := a.RenderFrame(clock.Frame{Seq: uint64(i), Time: now, T: clock.Seconds(now), Dt: 1.0 / 40}); err != nil {
						b.Fatal(err)
					}
					frameTime += time.Since(t0)
				}
				b.ReportMetric(float64(frameTime.Microseconds())/1000/float64(b.N), "ms/frame")
			})
		}
	}
}

// BenchmarkDragLive runs the frame loop in real time on the large site at
// its 40 frames a second for 10 s per iteration, with each look left alone
// and with its parameter changed 120 times a second from another
// goroutine, as a phone's drag arrives. It reports the mean and longest
// frame and the frames that were late. Run it with -benchtime 1x.
func BenchmarkDragLive(b *testing.B) {
	const span = 10 * time.Second
	for _, dl := range dragLooks() {
		for _, drag := range []bool{false, true} {
			name := dl.name + "/still"
			if drag {
				name = dl.name + "/drag"
			}
			b.Run(name, func(b *testing.B) {
				a := largeApp(b, nil)
				l := dl.layer
				l.Created = time.Now().Add(-dl.after)
				l, err := a.Stack.Push(journal.API, l)
				if err != nil {
					b.Fatal(err)
				}
				// The first frame builds the look; it is not the drag's.
				if err := a.RenderFrame(a.Ticker.Next()); err != nil {
					b.Fatal(err)
				}
				var frames int
				var total, longest time.Duration
				for range b.N {
					ctx, cancel := context.WithTimeout(context.Background(), span)
					var wg sync.WaitGroup
					if drag {
						wg.Go(func() {
							t := time.NewTicker(time.Second / 120)
							defer t.Stop()
							for n := 0; ; n++ {
								select {
								case <-ctx.Done():
									return
								case <-t.C:
								}
								v := dl.values(n)
								if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, dl.path, v) }); err != nil {
									b.Error(err)
									return
								}
							}
						})
					}
					late := a.Ticker.Late()
					_ = a.Ticker.Run(ctx, func(f clock.Frame) {
						t0 := time.Now()
						if err := a.RenderFrame(f); err != nil {
							b.Error(err)
						}
						d := time.Since(t0)
						frames++
						total += d
						longest = max(longest, d)
					})
					cancel()
					wg.Wait()
					b.ReportMetric(float64(a.Ticker.Late()-late), "late")
				}
				b.ReportMetric(float64(total.Microseconds())/1000/float64(frames), "ms/frame")
				b.ReportMetric(float64(longest.Microseconds())/1000, "max-ms")
			})
		}
	}
}
