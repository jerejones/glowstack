// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// farthest reports how far apart two frames are: the largest difference of
// any channel of any pixel, and where.
func farthest(a, b []color.Color) (float64, int) {
	worst, at := 0.0, -1
	for i := range a {
		for _, d := range []float32{a[i].R - b[i].R, a[i].G - b[i].G, a[i].B - b[i].B, a[i].W - b[i].W, a[i].A - b[i].A} {
			if d := math.Abs(float64(d)); d > worst {
				worst, at = d, i
			}
		}
	}
	return worst, at
}

// tolerance is how far a frame may move across a change of speed: float
// rounding at Unix-epoch times, far below one step of an 8-bit channel.
const tolerance = 1e-4

func setParam(l *stack.Layer, path string, v any) {
	l.Params = maps.Clone(l.Params)
	l.Params[path] = v
}

// TestSpeedChangeKeepsThePatternInPlace: for every look with a speed, the
// frame just after a change of speed is the frame just before, through
// zero and to a negative speed, and the pattern carries on from there at
// the new speed (standing still at zero).
func TestSpeedChangeKeepsThePatternInPlace(t *testing.T) {
	for _, tc := range speedCases() {
		t.Run(tc.name, func(t *testing.T) {
			c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
			a := newFramer(t, c)
			l, err := a.Stack.Push(journal.API, tc.layer)
			if err != nil {
				t.Fatal(err)
			}
			c.Advance(tc.after + 1234*time.Millisecond)
			moved := false
			for _, v := range tc.to {
				now := c.Now()
				before := a.frame(t, now)
				if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, tc.path, v) }); err != nil {
					t.Fatal(err)
				}
				after := a.frame(t, now)
				if d, i := farthest(before, after); d > tolerance {
					t.Fatalf("%s → %v moved pixel %d by %g:\nbefore %+v\nafter  %+v", tc.path, v, i, d, before[i], after[i])
				}
				later := a.frame(t, now.Add(400*time.Millisecond))
				d, _ := farthest(after, later)
				if still := v == "0 m/s" || v == "0 /s" || v == 0.0; still && tc.stills && d > tolerance {
					t.Errorf("%s → %v: the pattern moved by %g while stopped", tc.path, v, d)
				}
				moved = moved || d > 0.01
				c.Advance(700 * time.Millisecond)
			}
			if !moved {
				t.Errorf("the look never moved: the test shows nothing")
			}
			if got, _ := a.Stack.Get(l.ID); got.Phase[tc.path].Change == 0 && got.Phase[tc.path].Offset == 0 {
				t.Errorf("no anchor for %s: %+v", tc.path, got.Phase)
			}
		})
	}
}

// TestUnchangedSpeedHasNoAnchor: a look whose speed is never changed has
// no anchor, however else it is changed, and draws exactly what the same
// look never changed at all draws.
func TestUnchangedSpeedHasNoAnchor(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a, b := newFramer(t, c), newFramer(t, c)
	look := stack.Layer{ID: "1", Target: "everything", Effect: "chase", Seed: 3,
		Params: map[string]any{"speed": "0.8 m/s", "colors": []any{"#ff0000"}, "fade_in": "0s"}}
	for _, f := range []*framer{a, b} {
		if _, err := f.Stack.Push(journal.API, look); err != nil {
			t.Fatal(err)
		}
	}
	c.Advance(3 * time.Second)
	for _, v := range []any{"#00ff00", "#ff0000"} {
		if _, err := a.Stack.Edit(journal.API, "1", func(x *stack.Layer) { setParam(x, "colors", []any{v}) }); err != nil {
			t.Fatal(err)
		}
	}
	// The same speed written another way is no change of speed.
	if _, err := a.Stack.Edit(journal.API, "1", func(x *stack.Layer) { setParam(x, "speed", "80 cm/s") }); err != nil {
		t.Fatal(err)
	}
	if got, _ := a.Stack.Get("1"); got.Phase != nil {
		t.Fatalf("anchors without a change of speed: %+v", got.Phase)
	}
	for _, d := range []time.Duration{0, 333 * time.Millisecond, time.Hour} {
		at := c.Now().Add(d)
		fa, fb := a.frame(t, at), b.frame(t, at)
		for i := range fa {
			if fa[i] != fb[i] {
				t.Fatalf("at +%s pixel %d: %+v, never changed %+v", d, i, fa[i], fb[i])
			}
		}
	}
}

// TestAnchorSurvivesARestart: a look whose speed changed is where it was
// after a restart, some time later, as if it had stayed on.
func TestAnchorSurvivesARestart(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	data := dataDir(t)
	a := newFramerOn(t, c, data)
	l, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Preset: "comet-chase", Seed: 9,
		Params: map[string]any{"fade_in": "0s"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"3 m/s", "-0.5 m/s"} {
		c.Advance(2 * time.Second)
		if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, "speed", v) }); err != nil {
			t.Fatal(err)
		}
	}
	c.Advance(time.Second)
	// What it draws had it stayed on, the program down for 37 s.
	const down = 37 * time.Second
	want := map[time.Duration][]color.Color{}
	for _, d := range []time.Duration{0, 1500 * time.Millisecond} {
		want[d] = a.frame(t, c.Now().Add(down+d))
	}
	if err := a.Close(); err != nil { // saves state.json
		t.Fatal(err)
	}
	c.Advance(down)

	b := newFramerOn(t, c, data)
	got, ok := b.Stack.Get(l.ID)
	if !ok || got.Phase["speed"].Change == 0 {
		t.Fatalf("the anchor wasn't restored: %+v", got)
	}
	for d, w := range want {
		f := b.frame(t, c.Now().Add(d))
		if dist, i := farthest(w, f); dist > tolerance {
			t.Errorf("+%s after the restart, pixel %d moved by %g", d, i, dist)
		}
	}
}

// TestUndoOfASpeedChangeKeepsThePlace: putting a snapshot back over a look
// whose speed changed (undo) changes the speed back without a jump.
func TestUndoOfASpeedChangeKeepsThePlace(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	l, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "gradient", Seed: 2,
		Params: map[string]any{"speed": "0.4 m/s", "fade_in": "0s"}})
	if err != nil {
		t.Fatal(err)
	}
	c.Advance(5 * time.Second)
	snap := a.Stack.Snapshot()
	for _, v := range []string{"1 m/s", "2 m/s", "-1 m/s"} { // a drag
		c.Advance(50 * time.Millisecond)
		if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, "speed", v) }); err != nil {
			t.Fatal(err)
		}
	}
	c.Advance(2 * time.Second)
	before := a.frame(t, c.Now())
	if w := a.Stack.Reinstate(journal.API, snap); len(w) > 0 {
		t.Fatal(w)
	}
	after := a.frame(t, c.Now())
	if d, i := farthest(before, after); d > tolerance {
		t.Fatalf("undo moved pixel %d by %g", i, d)
	}
	if got, _ := a.Stack.Get(l.ID); got.Params["speed"] != "0.4 m/s" {
		t.Errorf("undo left the speed at %v", got.Params["speed"])
	}
}

// TestLibraryChangeOfSpeedKeepsThePlace: saving a look's new speed in the
// library while it is on moves it at the new speed from where it was.
func TestLibraryChangeOfSpeedKeepsThePlace(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	p, ok := a.Config.Preset("comet-chase")
	if !ok {
		t.Fatal("no comet-chase")
	}
	mine := config.Preset{ID: "my-comets", Name: "My comets", Effect: p.Effect, Params: maps.Clone(p.Params)}
	if _, _, err := a.SavePreset(journal.API, mine); err != nil {
		t.Fatal(err)
	}
	l, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Preset: mine.ID, Seed: 4, Params: map[string]any{"fade_in": "0s"}})
	if err != nil {
		t.Fatal(err)
	}
	c.Advance(4 * time.Second)
	before := a.frame(t, c.Now())
	mine.Params = maps.Clone(mine.Params)
	mine.Params["speed"] = "-4 m/s"
	if _, _, err := a.SavePreset(journal.API, mine); err != nil {
		t.Fatal(err)
	}
	after := a.frame(t, c.Now())
	if d, i := farthest(before, after); d > tolerance {
		t.Fatalf("saving the new speed moved pixel %d by %g", i, d)
	}
	if got, _ := a.Stack.Get(l.ID); got.Phase["speed"].Change == 0 {
		t.Errorf("no anchor after the library change: %+v", got.Phase)
	}
	if d, _ := farthest(after, a.frame(t, c.Now().Add(time.Second))); d < 0.01 {
		t.Errorf("the look stopped moving")
	}
}

// TestSpeedChangeAcrossFades: a change of speed while a look fades in
// keeps it in place; taking it off fades it out from where it is; putting
// it back (undo of a take-off) brings it back where a twin that never went
// off is.
func TestSpeedChangeAcrossFades(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a, twin := newFramer(t, c), newFramer(t, c)
	look := stack.Layer{ID: "1", Target: "everything", Effect: "chase", Seed: 6,
		Params: map[string]any{"speed": "1 m/s", "tail": "2 m", "fade_in": "3s", "fade_out": "3s"}}
	for _, f := range []*framer{a, twin} {
		if _, err := f.Stack.Push(journal.API, look); err != nil {
			t.Fatal(err)
		}
	}
	c.Advance(1500 * time.Millisecond) // halfway in
	before := a.frame(t, c.Now())
	for _, f := range []*framer{a, twin} {
		if _, err := f.Stack.Edit(journal.API, "1", func(x *stack.Layer) { setParam(x, "speed", "-3 m/s") }); err != nil {
			t.Fatal(err)
		}
	}
	if d, i := farthest(before, a.frame(t, c.Now())); d > tolerance {
		t.Fatalf("the change during the fade in moved pixel %d by %g", i, d)
	}
	c.Advance(5 * time.Second)
	was, _ := a.Stack.Get("1")
	place, _ := a.Stack.PlaceOf("1")
	before = a.frame(t, c.Now())
	if err := a.Stack.Remove(journal.API, "1"); err != nil {
		t.Fatal(err)
	}
	if d, i := farthest(before, a.frame(t, c.Now())); d > tolerance {
		t.Fatalf("taking it off moved pixel %d by %g", i, d)
	}
	c.Advance(time.Second) // fading out, at the new speed from where it was
	if d, _ := farthest(a.frame(t, c.Now()), twin.frame(t, c.Now())); d < 0.01 {
		t.Fatal("the look fading out is still at full strength: the test shows nothing")
	}
	was.Params = maps.Clone(was.Params)
	was.Params["fade_in"] = "0s"
	if _, err := a.Stack.PutBack(journal.API, was, place); err != nil {
		t.Fatal(err)
	}
	if _, err := twin.Stack.Edit(journal.API, "1", func(x *stack.Layer) { setParam(x, "fade_in", "0s") }); err != nil {
		t.Fatal(err)
	}
	if d, i := farthest(a.frame(t, c.Now()), twin.frame(t, c.Now())); d > tolerance {
		t.Fatalf("put back, pixel %d is %g from where it would have been", i, d)
	}
}

// TestDragAboutZero: a finger on the speed, one change at a time, at 20,
// 60 and 120 changes a second for twelve seconds, slowly through zero
// both ways and back, on a chase with a long tail, a burst with a long
// life, and the same as cues of a show: the frame just after every change
// is the frame just before it. Then a few thousand changes hovering about
// zero. However many changes a drag makes, nothing jumps.
func TestDragAboutZero(t *testing.T) {
	if testing.Short() {
		t.Skip("-short")
	}
	look := func(effect string, params map[string]any) stack.Layer {
		p := map[string]any{"fade_in": "0s"}
		maps.Copy(p, params)
		return stack.Layer{Target: "everything", Effect: effect, Seed: 8, Params: p}
	}
	cases := []struct {
		name  string
		layer stack.Layer
		path  string
		speed func(age float64) float64 // m/s at the drag's age
		after time.Duration
	}{
		{"chase, long tail", look("chase", map[string]any{"tail": "4 m", "spacing": "3 m", "smooth": true}), "speed",
			func(a float64) float64 { return 0.3 * math.Sin(a*math.Pi/3) }, time.Second},
		{"burst, long life", look("burst", map[string]any{"centers": []any{map[string]any{"x": "11 m", "y": "10 m", "z": "0 m"}},
			"rate": "2 /s", "life": "8 s", "width": "1 m"}), "speed",
			func(a float64) float64 { return 2 + 1.5*math.Sin(a*math.Pi/3) }, time.Second},
		{"show cue chase", look("evening", nil), "comets.speed",
			func(a float64) float64 { return 0.3 * math.Sin(a*math.Pi/3) }, 5 * time.Second},
		{"show cue burst", look("evening", map[string]any{"fireworks.life": "8 s", "fireworks.for": "20 s"}), "fireworks.speed",
			func(a float64) float64 { return 2 + 1.5*math.Sin(a*math.Pi/3) }, 40 * time.Second},
	}
	type drag struct {
		rate  int
		total time.Duration
		speed func(base func(float64) float64) func(float64) float64
	}
	drags := []drag{
		{20, 12 * time.Second, nil},
		{60, 12 * time.Second, nil},
		{120, 12 * time.Second, nil},
	}
	for _, tc := range cases {
		for _, dr := range append(drags, drag{120, 25 * time.Second, func(func(float64) float64) func(float64) float64 {
			// Hovering about zero: a finger that can't quite keep still.
			return func(a float64) float64 { return 0.02*math.Sin(a*7.3) + 0.015*math.Sin(a*19.1) }
		}}) {
			name := fmt.Sprintf("%s, %d a second for %s", tc.name, dr.rate, dr.total)
			if dr.speed != nil {
				if tc.path == "fireworks.speed" || tc.name == "burst, long life" {
					continue // a burst's speed has no zero to hover about
				}
				name = fmt.Sprintf("%s, hovering, %d a second for %s", tc.name, dr.rate, dr.total)
			}
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				speed := tc.speed
				if dr.speed != nil {
					speed = dr.speed(tc.speed)
				}
				c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
				a := newFramer(t, c)
				l, err := a.Stack.Push(journal.API, tc.layer)
				if err != nil {
					t.Fatal(err)
				}
				c.Advance(tc.after)
				step := time.Second / time.Duration(dr.rate)
				n := int(dr.total / step)
				worst, lit := 0.0, false
				for i := range n {
					c.Advance(step)
					now := c.Now()
					before := a.frame(t, now)
					v := fmt.Sprintf("%.6f m/s", speed(float64(i)*step.Seconds()))
					if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, tc.path, v) }); err != nil {
						t.Fatal(err)
					}
					after := a.frame(t, now)
					d, px := farthest(before, after)
					if d > tolerance {
						t.Fatalf("change %d of %d (to %s) moved pixel %d by %g:\nbefore %+v\nafter  %+v", i+1, n, v, px, d, before[px], after[px])
					}
					worst = max(worst, d)
					lit = lit || slices.ContainsFunc(after, func(c color.Color) bool { return c.R > 0.1 || c.G > 0.1 || c.B > 0.1 })
				}
				if !lit {
					t.Fatal("nothing lit, so the test shows nothing")
				}
				t.Logf("%d changes, worst %g", n, worst)
			})
		}
	}
}

// TestReloadKeepsAnchors: a reload that changes nothing leaves every look
// whose speed changed where it is, with its anchors.
func TestReloadKeepsAnchors(t *testing.T) {
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	for _, tc := range speedCases() {
		t.Run(tc.name, func(t *testing.T) {
			a := newFramer(t, c)
			l, err := a.Stack.Push(journal.API, tc.layer)
			if err != nil {
				t.Fatal(err)
			}
			c.Advance(tc.after + time.Second)
			for _, v := range tc.to[:2] {
				if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, tc.path, v) }); err != nil {
					t.Fatal(err)
				}
				c.Advance(300 * time.Millisecond)
			}
			was, _ := a.Stack.Get(l.ID)
			before := a.frame(t, c.Now())
			if _, err := a.Reload(); err != nil {
				t.Fatal(err)
			}
			got, _ := a.Stack.Get(l.ID)
			if len(got.Phase) == 0 || got.Phase[tc.path].Offset != was.Phase[tc.path].Offset {
				t.Fatalf("the reload changed the anchors: %+v, were %+v", got.Phase, was.Phase)
			}
			if d, i := farthest(before, a.frame(t, c.Now())); d > tolerance {
				t.Errorf("the reload moved pixel %d by %g", i, d)
			}
		})
	}
}
