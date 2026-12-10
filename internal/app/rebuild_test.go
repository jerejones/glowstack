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
// same, and builds it again when not. Each case puts a look on two apps:
// kept, whose engine keeps geometry as production does, and built, whose
// engine builds every layer's geometry afresh at every change
// (Engine.RebuildGeometry). Each edit is made at an age at which what it
// changes is drawn (a show's cue edited while the cue plays). Kept and
// built agree bit for bit on the frame before each edit and the two
// after, and the frame after differs from the one kept drew for that
// moment just before the edit, so the edit is seen. Each
// kind of edit a drag makes is here (a value, a speed through zero, a
// palette, a direction, an offset, a travel, the place), on a chase, a
// gradient, a firework, a show's cue and a show of acts' cues. Then the
// look is taken off with a fade: drawn fading out (unlike the look left
// on, and unlike no look), and once the fade is over, gone (as drawn
// before the look was put on; the look beneath is still).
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
	// edits are made at age 1.234 s unless a case says when.
	soon := func(fns ...func(*stack.Layer)) []edit {
		out := make([]edit, len(fns))
		for i, fn := range fns {
			out[i] = edit{1234 * time.Millisecond, fn}
		}
		return out
	}
	cases := []struct {
		name  string
		large bool
		layer stack.Layer
		edits []edit
		under *stack.Layer // a look beneath it, unchanged
	}{
		{"a chase's speed through zero", false, look("everything", "chase", map[string]any{"tail": "1 m", "overlay": true}),
			soon(set("speed", "0.4 m/s"), set("speed", "0 m/s"), set("speed", "-0.3 m/s")), nil},
		{"a chase's place", false, look("everything", "chase", nil),
			soon(func(l *stack.Layer) { l.TakeOffArea("yard") }, func(l *stack.Layer) { l.AddArea("yard") }), nil},
		{"a gradient's values", false, look("everything", "gradient", map[string]any{"speed": "0.3 m/s"}),
			soon(set("brightness", 0.4), set("palette", "Ocean"), set("speed", "-0.2 m/s")), nil},
		{"a gradient's direction, offset and travel", false, look("everything", "gradient", nil),
			soon(set("reverse", true), set("offset", "1 m"), set("mapping", "east-west")), nil},
		{"a firework's speed", false, look("everything", "burst", map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "-4 m", "z": "0 m"}}}),
			soon(set("speed", "3 m/s"), set("speed", "8 m/s")), nil},
		// The comets play from 3 s to 23 s.
		{"a show's opacity and a cue's speed", false, look("everything", "evening", map[string]any{"opacity": 0.7}),
			[]edit{{time.Second, set("opacity", 0.4)}, {9 * time.Second, set("comets.speed", "-1 m/s")}, {9 * time.Second, set("comets.speed", "2 m/s")}}, nil},
		// Act 1's dusk plays from 0 s to 40 s, act 3's bells from 80 s to
		// 110 s. (An act's cues with a place of their own, the lanterns and
		// the sweep, are not drawn at all: the act is given no geometry to
		// find its places in.)
		{"a show of acts on the large site", true, look("everything", "night-market", map[string]any{"opacity": 0.6}),
			[]edit{{20 * time.Second, set("act-1.dusk.color", "#402000")}, {85 * time.Second, set("act-3.bells.speed", "8 m/s")}}, nil},
		{"a gradient through every travel and some places of the large site", true,
			look("everything", "gradient", map[string]any{"speed": "0.3 m/s"}), soon(largeTravels(set)...), nil},
		{"the same, replacing a look beneath", true,
			look("everything", "gradient", map[string]any{"blend": "replace", "opacity": 0.8, "speed": "0.3 m/s"}), soon(largeTravels(set)...),
			&stack.Layer{Target: "everything", Effect: "solid", Params: map[string]any{"fade_in": "0s", "color": "#203040"}}},
		{"a preset's speed on the large site", true, stack.Layer{Target: "tower", Preset: "lighthouse-sweep", Seed: 2, Params: map[string]any{"fade_in": "0s"}},
			soon(set("speed", "-2 m/s"), set("tail", "1.5 m")), nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			clk := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
			app := func(rebuild bool) *framer {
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
			kept, built := app(false), app(true)
			var ids [2]string
			var bare []color.Color // what is drawn with only the look beneath
			for i, f := range []*framer{kept, built} {
				if c.under != nil {
					if _, err := f.Stack.Push(journal.API, *c.under); err != nil {
						t.Fatal(err)
					}
				}
				bare = f.frame(t, clk.Now())
				l, err := f.Stack.Push(journal.API, c.layer)
				if err != nil {
					t.Fatal(err)
				}
				ids[i] = l.ID
			}
			start := clk.Now()
			editBoth := func(fn func(*stack.Layer)) {
				t.Helper()
				for i, f := range []*framer{kept, built} {
					if _, err := f.Stack.Edit(journal.API, ids[i], fn); err != nil {
						t.Fatal(err)
					}
				}
			}
			// draw draws the frame 25 ms from now, on which kept and built
			// must agree.
			draw := func(what string) []color.Color {
				t.Helper()
				clk.Advance(25 * time.Millisecond)
				a, b := kept.frame(t, clk.Now()), built.frame(t, clk.Now())
				if i := firstDifferent(a, b); i >= 0 {
					t.Fatalf("%s: light %d is %v, built again %v", what, i, a[i], b[i])
				}
				return a
			}
			// unchanged is the frame kept draws 25 ms from now as things
			// are, drawn before the clock gets there. (Built draws that
			// frame only once, so kept drawing it twice can't go unseen.)
			unchanged := func() []color.Color { return slices.Clone(kept.frame(t, clk.Now().Add(25*time.Millisecond))) }
			for k, e := range c.edits {
				if age := clk.Now().Sub(start); e.at > age {
					clk.Advance(e.at - age)
				}
				what := "edit " + string(rune('1'+k))
				draw("before " + what)
				without := unchanged()
				editBoth(e.fn)
				if firstDifferent(draw("after "+what), without) < 0 {
					t.Fatalf("after %s: drawn as without it", what)
				}
				draw("then " + what)
			}
			// Taken off with a fade: drawn fading out, then gone.
			editBoth(set("fade_out", "1 s"))
			without := unchanged()
			for i, f := range []*framer{kept, built} {
				if err := f.Stack.Remove(journal.API, ids[i]); err != nil {
					t.Fatal(err)
				}
			}
			if px := draw("fading out"); firstDifferent(px, without) < 0 || firstDifferent(px, bare) < 0 {
				t.Fatal("fading out: drawn as with it on, or gone")
			}
			clk.Advance(time.Second)
			if i := firstDifferent(draw("gone"), bare); i >= 0 {
				t.Fatalf("gone: light %d is not what is drawn without it", i)
			}
		})
	}
}

// edit is an edit of a look made at an age of it.
type edit struct {
	at time.Duration
	fn func(*stack.Layer)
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
	for _, tr := range []string{"fence-run", "tower-climb", "each-strip", "wiring-order", "west-to-east",
		"rising", "from-the-tower", "fence-walk", "flat-plan", "around-the-tower", "yard-sweep"} {
		out = append(out, set("mapping", tr))
	}
	for _, place := range []string{"shed", "tower-rings", "porch-rail", "all-gates", "under-the-porch-roof", "everything"} {
		out = append(out, func(l *stack.Layer) { l.SetTarget(place) })
	}
	return out
}
