// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// An edit of a look draws exactly what a look built again would (E2c.1):
// an edit of a value keeps the layer's geometry when its shape is the
// same, and builds it again when not. Each case puts a look on two apps,
// one whose engine builds every layer's geometry afresh at every change
// (Engine.RebuildGeometry), makes the same edit on both, and holds every
// frame around it to the other's, bit for bit: each kind of edit a drag
// makes (a value, a speed through zero, a palette, a direction, an
// offset, a travel, the place), on a chase, a gradient, a firework and a
// show's cue, and a look taken off while it fades.
func TestAnEditDrawsWhatABuildAgainWould(t *testing.T) {
	t.Parallel()
	look := func(target, effect string, params map[string]any) stack.Layer {
		p := map[string]any{"fade_in": "0s"}
		for k, v := range params {
			p[k] = v
		}
		return stack.Layer{Target: target, Effect: effect, Seed: 7, Params: p}
	}
	set := func(path string, v any) func(*stack.Layer) { return func(l *stack.Layer) { setParam(l, path, v) } }
	cases := []struct {
		name  string
		large bool
		layer stack.Layer
		edits []func(*stack.Layer)
		under *stack.Layer // a look beneath it, unchanged
	}{
		{"a chase's speed through zero", false, look("everything", "chase", map[string]any{"tail": "1 m", "overlay": true}),
			[]func(*stack.Layer){set("speed", "0.4 m/s"), set("speed", "0 m/s"), set("speed", "-0.3 m/s")}, nil},
		{"a chase's place", false, look("everything", "chase", nil),
			[]func(*stack.Layer){func(l *stack.Layer) { l.TakeOffArea("yard") }, func(l *stack.Layer) { l.AddArea("yard") }}, nil},
		{"a gradient's values", false, look("everything", "gradient", map[string]any{"speed": "0.3 m/s"}),
			[]func(*stack.Layer){set("brightness", 0.4), set("palette", "Ocean"), set("speed", "-0.2 m/s")}, nil},
		{"a gradient's direction, offset and travel", false, look("everything", "gradient", nil),
			[]func(*stack.Layer){set("reverse", true), set("offset", "1 m"), set("mapping", "east-west")}, nil},
		{"a firework's speed", false, look("everything", "burst", map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "4 m", "z": "0 m"}}}),
			[]func(*stack.Layer){set("speed", "3 m/s"), set("speed", "8 m/s")}, nil},
		{"a show's opacity and a cue's speed", false, look("everything", "evening", map[string]any{"opacity": 0.7}),
			[]func(*stack.Layer){set("opacity", 0.4), set("comets.speed", "-1 m/s"), set("comets.speed", "2 m/s")}, nil},
		{"a show of acts on the large site", true, look("everything", "night-market", map[string]any{"opacity": 0.6}),
			[]func(*stack.Layer){set("act-2.sweep.speed", "-2 m/s"), set("act-1.lanterns.speed", "0.4 m/s")}, nil},
		{"a gradient through every travel and some places of the large site", true,
			look("everything", "gradient", map[string]any{"speed": "0.3 m/s"}), largeTravels(set), nil},
		{"the same, replacing a look beneath", true,
			look("everything", "gradient", map[string]any{"blend": "replace", "opacity": 0.8, "speed": "0.3 m/s"}), largeTravels(set),
			&stack.Layer{Target: "everything", Effect: "solid", Params: map[string]any{"fade_in": "0s", "color": "#203040"}}},
		{"a preset's speed on the large site", true, stack.Layer{Target: "tower", Preset: "lighthouse-sweep", Seed: 2, Params: map[string]any{"fade_in": "0s"}},
			[]func(*stack.Layer){set("speed", "-2 m/s"), set("tail", "1.5 m")}, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			clk := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
			twin := func(rebuild bool) *framer {
				var f *framer
				if c.large {
					f = &framer{App: largeApp(t, clk)}
					f.OnFrame(func(_ clock.Frame, buf *render.Buffer) { f.last = slices.Clone(buf.Pix) })
				} else {
					f = newFramer(t, clk)
				}
				f.Current().Engine.RebuildGeometry = rebuild
				return f
			}
			kept, built := twin(false), twin(true)
			var ids [2]string
			for i, f := range []*framer{kept, built} {
				if c.under != nil {
					if _, err := f.Stack.Push(journal.API, *c.under); err != nil {
						t.Fatal(err)
					}
				}
				l, err := f.Stack.Push(journal.API, c.layer)
				if err != nil {
					t.Fatal(err)
				}
				ids[i] = l.ID
			}
			same := func(what string) {
				t.Helper()
				for range 3 {
					clk.Advance(25 * time.Millisecond)
					now := clk.Now()
					a, b := kept.frame(t, now), built.frame(t, now)
					if i := firstDifferent(a, b); i >= 0 {
						t.Fatalf("%s: light %d is %v, built again %v", what, i, a[i], b[i])
					}
				}
			}
			clk.Advance(1234 * time.Millisecond)
			same("before any edit")
			for k, edit := range c.edits {
				for i, f := range []*framer{kept, built} {
					if _, err := f.Stack.Edit(journal.API, ids[i], edit); err != nil {
						t.Fatal(err)
					}
				}
				same("after edit " + string(rune('1'+k)))
			}
			// Taken off with a fade: drawn fading out, then gone.
			for i, f := range []*framer{kept, built} {
				if _, err := f.Stack.Edit(journal.API, ids[i], set("fade_out", "1 s")); err != nil {
					t.Fatal(err)
				}
				if err := f.Stack.Remove(journal.API, ids[i]); err != nil {
					t.Fatal(err)
				}
			}
			same("fading out")
		})
	}
}

// firstDifferent is the index of the first color that differs in any bit, or -1.
func firstDifferent(a, b []color.Color) int {
	if len(a) != len(b) {
		return 0
	}
	for i := range a {
		if a[i] != b[i] {
			return i
		}
	}
	return -1
}

// largeTravels are edits of a look on the large site through each of its
// travels (some leave lights unmapped, some fade along their length) and
// then through some of its places, as a drag of the travel and the place
// does.
func largeTravels(set func(string, any) func(*stack.Layer)) []func(*stack.Layer) {
	var out []func(*stack.Layer)
	for _, tr := range []string{"yard-sweep", "fence-run", "tower-climb", "each-strip", "wiring-order", "west-to-east",
		"rising", "from-the-tower", "fence-walk", "flat-plan", "around-the-tower"} {
		out = append(out, set("mapping", tr))
	}
	for _, place := range []string{"shed", "tower-rings", "porch-rail", "all-gates", "under-the-porch-roof", "everything"} {
		out = append(out, func(l *stack.Layer) { l.SetTarget(place) })
	}
	return out
}
