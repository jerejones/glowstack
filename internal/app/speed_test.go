// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"os"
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
// 60 and 120 changes a second for seven seconds, slowly through zero
// both ways and back, on a chase with a long tail, a burst with a long
// life, and the same as cues of a show: the frame just after every change
// is the frame just before it. Then a few hundred changes hovering about
// zero. However many changes a drag makes, nothing jumps (with
// GLOWSTACK_DRAG_SMOKE: twelve seconds, and 25 s hovering).
func TestDragAboutZero(t *testing.T) {
	long(t)
	t.Parallel()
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
	// Seven seconds is a swing of six and the start of the next: through
	// zero down at 3 s and up at 6 s.
	total := pick(7*time.Second, 12*time.Second)
	drags := []drag{
		{20, total, nil},
		{60, total, nil},
		{120, total, nil},
	}
	for _, tc := range cases {
		for _, dr := range append(drags, drag{120, pick(4*time.Second, 25*time.Second), func(func(float64) float64) func(float64) float64 {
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

// finger is a person's thumb on the speed for a drag of length seconds,
// in m/s at second x of it. Over three minutes (its length with
// GLOWSTACK_DRAG_SMOKE): 40 s swings through zero both ways, held at zero
// (still, then trembling), reversing in 20 s swings, the sign flipping on
// every change, and faster swings through zero again. A shorter drag is
// the same drag, faster: each part and each swing in proportion.
func finger(i int, x, length float64) float64 {
	x *= 180 / length // where in the three-minute drag
	switch {
	case x < 40:
		return 0.1 * math.Sin(x*2*math.Pi/40)
	case x < 55:
		return 0
	case x < 70:
		return 0.003 * math.Sin(float64(i)*1.7)
	case x < 110:
		return 0.5 * math.Sin(x*2*math.Pi/20)
	case x < 140:
		return math.Copysign(0.005+0.005*math.Abs(math.Sin(float64(i))), float64(i%2)-0.5)
	default:
		return 0.3 * math.Sin(x*2*math.Pi/40)
	}
}

// sudden counts the lights that changed by more than 0.6 between two
// frames: more than motion at these speeds moves a light in one frame
// (an edge crossing it), as much as a tail flipping side does.
func sudden(a, b []color.Color) int { return suddenBy(a, b, 0.6) }

// suddenBy counts the lights that changed by more than by.
func suddenBy(a, b []color.Color, by float64) int {
	n := 0
	for i := range a {
		d := max(math.Abs(float64(a[i].R-b[i].R)), math.Abs(float64(a[i].G-b[i].G)), math.Abs(float64(a[i].B-b[i].B)), math.Abs(float64(a[i].A-b[i].A)))
		if d > by {
			n++
		}
	}
	return n
}

// TestFingerForMinutes: twenty seconds of a thumb on the speed (finger)
// at frame rate, a few thousand changes in all, on a chase with a long
// tail, a firework with a long life, and a chase cue and a firework cue of
// a looping show across three laps. Every change leaves the frame as it
// was; every frame is compared with the one before, and changes no more
// lights suddenly than the same look never changed does (a pulse's edge
// passing a light, a shell going off, a cue coming in); and what the
// layer keeps doesn't grow. Since E2b.6 nothing depends on how long a drag
// lasts, so twenty seconds show what three minutes did; with
// GLOWSTACK_DRAG_SMOKE it is the three minutes, tens of thousands of
// changes, as first written.
func TestFingerForMinutes(t *testing.T) {
	long(t)
	t.Parallel()
	length := pick(20.0, 180.0) // seconds
	lap := fmt.Sprintf("%g s", length/3)
	look := func(effect string, params map[string]any) stack.Layer {
		p := map[string]any{"fade_in": "0s"}
		maps.Copy(p, params)
		return stack.Layer{Target: "everything", Effect: effect, Seed: 12, Params: p}
	}
	burst := map[string]any{"centers": []any{map[string]any{"x": "11 m", "y": "10 m", "z": "0 m"}},
		"rate": "1 /s", "life": "8 s", "width": "1 m"}
	// The evening show, looping, with only the cue under test showing, for
	// the whole of each lap, so the twin's sudden lights are the cue's own.
	only := func(cue string) map[string]any {
		p := map[string]any{"loop": true, "smooth": true, "length": lap, cue + ".at": "0 s", cue + ".for": lap,
			"fireworks.life": "8 s", "fireworks.rate": "1 /s"}
		for _, c := range []string{"dusk", "comets", "sweep", "fireworks", "home"} {
			if c != cue {
				p[c+".opacity"] = 0.0
			}
		}
		return p
	}
	for _, tc := range []struct {
		name  string
		layer stack.Layer
		path  string
		scale float64 // of finger
		rate  int     // changes a second
	}{
		{"chase, tail 4 m", look("chase", map[string]any{"tail": "4 m", "spacing": "3 m", "smooth": true, "speed": "0 m/s"}), "speed", 1, 120},
		{"firework, life 8 s", look("burst", burst), "speed", 10, 60},
		{"looping show, chase cue", look("evening", only("comets")), "comets.speed", 1, 60},
		{"looping show, firework cue", look("evening", only("fireworks")), "fireworks.speed", 10, 60},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
			a, twin := newFramer(t, c), newFramer(t, c)
			l, err := a.Stack.Push(journal.API, tc.layer)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := twin.Stack.Push(journal.API, tc.layer); err != nil {
				t.Fatal(err)
			}
			c.Advance(1234567 * time.Microsecond)
			step := time.Second / time.Duration(tc.rate)
			n := int(length) * tc.rate
			var last, lastTwin []color.Color
			worst, extra, size, lit := 0.0, 0, 0, false
			for i := range n {
				c.Advance(step)
				now := c.Now()
				before := a.frame(t, now)
				v := fmt.Sprintf("%.9f m/s", tc.scale*finger(i, float64(i)/float64(tc.rate), length))
				if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, tc.path, v) }); err != nil {
					t.Fatal(err)
				}
				after := a.frame(t, now)
				d, px := farthest(before, after)
				if d > tolerance {
					t.Fatalf("change %d (%s at %.2f s) moved light %d by %g:\nbefore %+v\nafter  %+v", i, v, float64(i)/float64(tc.rate), px, d, before[px], after[px])
				}
				worst = max(worst, d)
				after = slices.Clone(after)
				tw := slices.Clone(twin.frame(t, now))
				if last != nil {
					if k := sudden(last, before) - sudden(lastTwin, tw); k > 12 {
						t.Fatalf("at %.3f s, %d more lights changed suddenly than the unchanged look's", float64(i)/float64(tc.rate), k)
					}
					extra = max(extra, sudden(last, before)-sudden(lastTwin, tw))
				}
				last, lastTwin = after, tw
				lit = lit || slices.ContainsFunc(after, func(c color.Color) bool { return c.R > 0.1 || c.G > 0.1 || c.B > 0.1 })
				if i == n/3 {
					size = phaseSize(t, a)
				}
			}
			if !lit {
				t.Fatal("nothing lit, so the test shows nothing")
			}
			if end := phaseSize(t, a); end > size+32 {
				t.Errorf("what the layer keeps grew from %d bytes a third of the way to %d", size, end)
			}
			got, _ := a.Stack.Get(l.ID)
			if tr := len(got.Phase[tc.path].Track); tr > 2*900+4 {
				t.Errorf("%d track points", tr)
			}
			t.Logf("%d changes; worst at a change %g; at most %d more sudden lights than unchanged; %d bytes kept", n, worst, extra, phaseSize(t, a))
		})
	}
}

// phaseSize is how much the stack's first layer's anchors take saved.
func phaseSize(t *testing.T, a *framer) int {
	t.Helper()
	b, err := json.Marshal(a.Stack.List()[0].Phase)
	if err != nil {
		t.Fatal(err)
	}
	return len(b)
}

// TestLaterLapsDrawTheLookAsItIs: a change made in one lap of a looping
// show (a chase cue turned round, a firework cue slowed) is a change to the
// look, not an event on the show's timeline: every later lap is drawn
// with no sudden change the same show with the new speed from the start
// doesn't also have. Every frame of three laps of 10 s (20 s with
// GLOWSTACK_DRAG_SMOKE) is compared with the one before.
func TestLaterLapsDrawTheLookAsItIs(t *testing.T) {
	long(t)
	t.Parallel()
	lapLen := pick(10*time.Second, 20*time.Second)
	lapStr := fmt.Sprintf("%g s", lapLen.Seconds())
	only := func(cue, speed string) map[string]any {
		p := map[string]any{"fade_in": "0s", "loop": true, "smooth": true, "length": lapStr,
			cue + ".at": "0 s", cue + ".for": lapStr, cue + ".fade_in": "0 s", cue + ".fade_out": "0 s",
			"fireworks.life": "8 s", "fireworks.rate": "1 /s"}
		if speed != "" {
			p[cue+".speed"] = speed
		}
		for _, c := range []string{"dusk", "comets", "sweep", "fireworks", "home"} {
			if c != cue {
				p[c+".opacity"] = 0.0
			}
		}
		return p
	}
	for _, tc := range []struct {
		name, cue, from, to string
		by                  float64 // what a sudden change is, for this cue
	}{
		{"chase cue turned round", "comets", "3 m/s", "-3 m/s", 0.6},
		{"chase cue dragged through zero", "comets", "3 m/s", "-2 m/s", 0.6},
		// A shell's wall is soft: its whole size changing moves a light
		// by a tenth or so; growing for a frame, by far less.
		{"firework cue slowed", "fireworks", "5 m/s", "1 m/s", 0.05},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
			a, twin := newFramer(t, c), newFramer(t, c)
			l, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "evening", Seed: 4, Params: only(tc.cue, tc.from)})
			if err != nil {
				t.Fatal(err)
			}
			c.Advance(lapLen/2 + 123*time.Millisecond)
			// In the first lap: the change, or a drag ending at it.
			steps := []string{tc.to}
			if tc.name == "chase cue dragged through zero" {
				steps = []string{"2 m/s", "1 m/s", "0 m/s", "-1 m/s", "-2 m/s"}
			}
			for _, v := range steps {
				if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, tc.cue+".speed", v) }); err != nil {
					t.Fatal(err)
				}
				c.Advance(50 * time.Millisecond)
			}
			// The twin: the same show with the new speed from the start.
			if _, err := twin.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "evening", Seed: 4, Params: only(tc.cue, tc.to)}); err != nil {
				t.Fatal(err)
			}
			c.Advance(2 * time.Second) // past the turn round
			from := c.Now()
			var last, lastTwin []color.Color
			worst := 0
			lap := func() int64 { return int64(c.Now().Sub(l.Created) / lapLen) }
			for range 3 * int(lapLen.Seconds()) * 60 { // three laps, at 60 frames a second
				was := lap()
				c.Advance(time.Second / 60)
				f, tw := slices.Clone(a.frame(t, c.Now())), slices.Clone(twin.frame(t, c.Now()))
				if lap() != was {
					// A lap starts its cues again: a jump on main too.
					last = nil
				}
				if last != nil {
					k := suddenBy(last, f, tc.by) - suddenBy(lastTwin, tw, tc.by)
					if k > 12 {
						t.Fatalf("%s into the laps after the change, %d more lights changed suddenly than the show changed from the start", c.Now().Sub(from), k)
					}
					worst = max(worst, k)
				}
				last, lastTwin = f, tw
			}
			t.Logf("at most %d more sudden lights than the twin", worst)
		})
	}
}

// TestSlowSwings: the drags of E2b review 2's M1, each a swing through
// zero both ways and back past zero: swings of 3, 6 and 12 s at 30, 60 and
// 120 changes a second, on chases with tails of 2, 4 and 8 m and on
// comet-chase. Every change leaves the frame as it was, and what the layer
// keeps doesn't grow past its first turn. M1's tail jumped only once a
// drag outran a list of changes that no longer exists (E2b.6); with
// GLOWSTACK_DRAG_SMOKE the swings are M1's own, two each of 12, 20 and
// 40 s.
func TestSlowSwings(t *testing.T) {
	long(t)
	t.Parallel()
	swings, count := pick([]float64{3, 6, 12}, []float64{12, 20, 40}), pick(1.1, 2.0)
	chase := func(tail string) stack.Layer {
		return stack.Layer{Target: "everything", Effect: "chase", Seed: 5,
			Params: map[string]any{"fade_in": "0s", "tail": tail, "spacing": "6 m", "smooth": true, "speed": "0 m/s"}}
	}
	looks := []struct {
		name  string
		layer stack.Layer
	}{
		{"tail 2 m", chase("2 m")}, {"tail 4 m", chase("4 m")}, {"tail 8 m", chase("8 m")},
		{"comet-chase", stack.Layer{Target: "everything", Preset: "comet-chase", Seed: 5, Params: map[string]any{"fade_in": "0s", "smooth": true}}},
	}
	for _, lk := range looks {
		for _, swing := range swings {
			for _, rate := range []int{30, 60, 120} {
				t.Run(fmt.Sprintf("%s, %g s swings, %d a second", lk.name, swing, rate), func(t *testing.T) {
					t.Parallel()
					c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
					a := newFramer(t, c)
					l, err := a.Stack.Push(journal.API, lk.layer)
					if err != nil {
						t.Fatal(err)
					}
					c.Advance(1234567 * time.Microsecond)
					step := time.Second / time.Duration(rate)
					n := int(count * swing * float64(rate))
					size := 0
					for i := range n {
						c.Advance(step)
						now := c.Now()
						before := a.frame(t, now)
						v := fmt.Sprintf("%.9f m/s", 0.1*math.Sin(float64(i)/float64(rate)*2*math.Pi/swing))
						if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, "speed", v) }); err != nil {
							t.Fatal(err)
						}
						if d, px := farthest(before, a.frame(t, now)); d > tolerance {
							t.Fatalf("change %d of %d (to %s) moved light %d by %g", i+1, n, v, px, d)
						}
						if i == int(0.6*swing*float64(rate)) { // past the first turn
							size = phaseSize(t, a)
						}
					}
					if end := phaseSize(t, a); end > size+16 {
						t.Errorf("what the layer keeps grew from %d to %d bytes", size, end)
					}
				})
			}
		}
	}
}

// TestLongLivedFireworks: a firework whose shells live longer than any
// fixed window (12, 20 and 30 s) keeps every shell's size at each change
// of a drag that outlasts a shell (E2b review 2, S1): the anchor's track
// reaches as far back as the burst's own life. The drag lasts the life
// and two seconds, at 2 and 20 changes a second, so the drag outlasts a
// shell: before it ends, shells in flight went off a whole life ago with
// changes all through their flight, and a track shorter than the life
// misses some of them. With
// GLOWSTACK_DRAG_SMOKE it is S1's own, 40 s at 20 and 60 a second.
func TestLongLivedFireworks(t *testing.T) {
	long(t)
	t.Parallel()
	for _, life := range []time.Duration{12 * time.Second, 20 * time.Second, 30 * time.Second} {
		for _, rate := range pick([]int{2, 20}, []int{20, 60}) {
			t.Run(fmt.Sprintf("life %g s, %d a second", life.Seconds(), rate), func(t *testing.T) {
				t.Parallel()
				c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
				a := newFramer(t, c)
				l, err := a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "burst", Seed: 3, Params: map[string]any{
					"fade_in": "0s", "life": fmt.Sprintf("%g s", life.Seconds()), "rate": "0.5 /s", "width": "1 m", "speed": "0.5 m/s",
					"centers": []any{map[string]any{"x": "11 m", "y": "10 m", "z": "0 m"}}}})
				if err != nil {
					t.Fatal(err)
				}
				c.Advance(31 * time.Second) // shells of every age in flight
				step := time.Second / time.Duration(rate)
				worst := 0.0
				for i := range int(pick(life+2*time.Second, 40*time.Second).Seconds()) * rate {
					c.Advance(step)
					now := c.Now()
					before := a.frame(t, now)
					v := fmt.Sprintf("%.9f m/s", 0.5+0.4*math.Sin(float64(i)/float64(rate)*2*math.Pi/8))
					if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, "speed", v) }); err != nil {
						t.Fatal(err)
					}
					d, px := farthest(before, a.frame(t, now))
					if d > tolerance {
						t.Fatalf("change %d moved light %d by %g", i+1, px, d)
					}
					worst = max(worst, d)
				}
				t.Logf("worst %g", worst)
			})
		}
	}
}

// long skips a test of a drag held for many seconds or minutes under
// -short and under -race: the race detector would make it take many
// minutes and has nothing to find in it (one goroutine renders and
// changes). scripts/check.sh runs these without it, in its step "speed
// drags", which names each of them.
func long(t *testing.T) {
	t.Helper()
	if testing.Short() {
		t.Skip("-short")
	}
	if raceOn {
		t.Skip("a long drag: run without -race (scripts/check.sh's step \"speed drags\")")
	}
}

// soak reports whether GLOWSTACK_DRAG_SMOKE is set. Then the drags run at
// the lengths they were first written with (minutes, tens of thousands of
// changes), for a one-off soak before a milestone. By default each is
// sized to show the same cases in seconds: they were long because an early
// anchor kept a bounded list of changes that a long drag outran, and since
// E2b.6 nothing depends on how long a drag lasts or how many changes it
// makes.
func soak() bool { return os.Getenv("GLOWSTACK_DRAG_SMOKE") != "" }

// pick is short, or long under soak.
func pick[T any](short, long T) T {
	if soak() {
		return long
	}
	return short
}

// TestFrameStampedBeforeAChange: the frame loop stamps a frame's time and
// then reads the stack, so a change can land in a frame stamped a little
// before it (E2b review 3, S1). Such a frame, stamped 5 ms or 30 ms before
// a change it draws, differs from the same frame drawn before the change
// only by the change of speed times that time: for a chase half way
// through a turn and for a firework after a slowing.
func TestFrameStampedBeforeAChange(t *testing.T) {
	for _, tc := range []struct {
		name     string
		layer    stack.Layer
		turn, to string  // the change that sets the scene, and the one drawn early
		change   float64 // m/s, the second change
	}{
		{"chase mid-turn", stack.Layer{Target: "everything", Effect: "chase", Seed: 2,
			Params: map[string]any{"fade_in": "0s", "speed": "0.5 m/s", "tail": "2 m", "smooth": true}}, "-0.5 m/s", "-0.45 m/s", 0.05},
		{"chase turned round early, mid-turn", stack.Layer{Target: "everything", Effect: "chase", Seed: 2,
			Params: map[string]any{"fade_in": "0s", "speed": "0.5 m/s", "tail": "2 m", "smooth": true}}, "-0.5 m/s", "0.5 m/s", 1},
		{"firework", stack.Layer{Target: "everything", Effect: "burst", Seed: 2,
			Params: map[string]any{"fade_in": "0s", "speed": "5 m/s", "rate": "3 /s", "life": "8 s", "width": "1 m",
				"centers": []any{map[string]any{"x": "11 m", "y": "10 m", "z": "0 m"}}}}, "1 m/s", "0.9 m/s", 0.1},
	} {
		for _, early := range []time.Duration{5 * time.Millisecond, 30 * time.Millisecond} {
			t.Run(fmt.Sprintf("%s, %s early", tc.name, early), func(t *testing.T) {
				c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
				a := newFramer(t, c)
				l, err := a.Stack.Push(journal.API, tc.layer)
				if err != nil {
					t.Fatal(err)
				}
				c.Advance(9 * time.Second)
				if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, "speed", tc.turn) }); err != nil {
					t.Fatal(err)
				}
				c.Advance(200 * time.Millisecond) // into the turn
				stamped := c.Now().Add(-early)
				before := slices.Clone(a.frame(t, stamped))
				if _, err := a.Stack.Edit(journal.API, l.ID, func(x *stack.Layer) { setParam(x, "speed", tc.to) }); err != nil {
					t.Fatal(err)
				}
				after := a.frame(t, stamped)
				// The change of speed over the lead moves the pattern that
				// far, which moves a light at most that over its size, and a
				// turn's blend by the lead's share of its 0.5 s: not a tail
				// or a shell flipping (over 0.5 on most lights).
				pitch := math.Inf(1)
				for _, px := range a.Layout.Pixels {
					if px.Dl > 0 {
						pitch = min(pitch, float64(px.Dl))
					}
				}
				bound := tc.change*early.Seconds()/pitch + early.Seconds()/clock.TurnTime + 1e-3
				d, px := farthest(before, after)
				if d > bound {
					t.Fatalf("light %d moved by %g, more than %g: %+v, then %+v", px, d, bound, before[px], after[px])
				}
				// The lights that move that much are at the edges (two per
				// meter of the pulses' 1 m spacing, or a shell's wall), as
				// many as the shift crosses: not the whole of a tail or a
				// shell (hundreds).
				edges := 2 * float64(len(after)) * pitch / 1.0
				limit := int(math.Ceil(edges*(tc.change*early.Seconds()/pitch+1))) + 4
				if n := suddenBy(before, after, 0.2); n > limit {
					t.Fatalf("%d lights moved by over 0.2, more than %d", n, limit)
				}
				t.Logf("farthest %g, at most %g", d, bound)
			})
		}
	}
}
