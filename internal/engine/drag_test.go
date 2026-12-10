// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package engine

import (
	"fmt"
	"math"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// engineHeld is the size of what an engine keeps from frame to frame:
// a render layer per look, the looks seen in the last frame, the places
// and inline mappings resolved, and the anchors of the looks' values.
type engineHeld struct {
	cache, seen, places, inline, anchors int
}

func heldByEngine(e *Engine) engineHeld {
	h := engineHeld{cache: len(e.cache), seen: len(e.seen)}
	e.placeMu.Lock()
	h.places = len(e.places)
	e.placeMu.Unlock()
	e.inlineMu.Lock()
	h.inline = len(e.inline)
	e.inlineMu.Unlock()
	for _, c := range e.cache {
		if c.layer != nil {
			h.anchors += len(c.layer.Params.Anchors())
		}
	}
	return h
}

// TestALongDragKeepsTheEngineItsSize: a chase, a firework, a gradient on
// a set of places and a show, on the fictional site, their speeds changed
// 120 times a second and the gradient's place moved between three sets,
// a frame drawn every three changes, as a drag and the frame loop do.
// After the first 1,200 changes, the next 1,200 leave what the engine
// keeps (engineHeld) as it was: one render layer per look, whatever
// each change rebuilt, and three places for the three sets.
func TestALongDragKeepsTheEngineItsSize(t *testing.T) {
	t.Parallel()
	e, s, c := setup(t)
	s.Reanchor = e.Reanchor
	type drag struct {
		id string
		fn func(l *stack.Layer, x float64)
	}
	speed := func(path string, f func(x float64) float64) func(*stack.Layer, float64) {
		return func(l *stack.Layer, x float64) { l.Params[path] = fmt.Sprintf("%.4f m/s", f(x)) }
	}
	var drags []drag
	for _, d := range []struct {
		l  stack.Layer
		fn func(*stack.Layer, float64)
	}{
		{stack.Layer{Target: "shed", Effect: "chase", Params: map[string]any{"tail": "1 m"}},
			speed("speed", func(x float64) float64 { return 1.2 * math.Cos(x/60) })},
		{stack.Layer{Target: "everything", Effect: "burst", Params: map[string]any{"life": "2.5 s", "rate": "3 /s",
			"centers": []any{map[string]any{"x": "6 m", "y": "-4 m", "z": "0 m"}}}},
			speed("speed", func(x float64) float64 { return 5 + 4*math.Sin(x/90) })},
		{stack.Layer{Target: "yard", Effect: "gradient", Params: map[string]any{"speed": "0.3 m/s"}},
			func(l *stack.Layer, x float64) {
				sets := [][]string{{"yard", "porch"}, {"shed", "porch"}, {"yard", "shed"}}
				l.SetPlace(sets[int(x)%len(sets)], nil)
				speed("speed", func(x float64) float64 { return 0.3 * math.Sin(x/70) })(l, x)
			}},
		{stack.Layer{Target: "everything", Effect: "evening"},
			speed("comets.speed", func(x float64) float64 { return 2 * math.Sin(x/150) })},
	} {
		l, err := s.Push(journal.API, d.l)
		if err != nil {
			t.Fatal(err)
		}
		drags = append(drags, drag{l.ID, d.fn})
	}
	k := 0
	var layers []*render.Layer
	run := func(n int) {
		t.Helper()
		for range n / 3 {
			for range 3 {
				d := drags[k%len(drags)]
				x := float64(k)
				if _, err := s.Edit(journal.API, d.id, func(l *stack.Layer) { d.fn(l, x) }); err != nil {
					t.Fatal(err)
				}
				k++
				c.Advance(time.Second / 120)
			}
			layers = e.Resolve(s.Frame(c.Now(), nil), layers[:0])
		}
	}
	run(1200)
	before := heldByEngine(e)
	run(1200)
	after := heldByEngine(e)
	if after != before {
		t.Errorf("1,200 more changes: the engine keeps %+v, before them %+v", after, before)
	}
	if after.cache != len(drags) || after.places != 3 {
		t.Errorf("%d render layers for %d looks, %d places for 3 sets", after.cache, len(drags), after.places)
	}
}
