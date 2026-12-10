// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package engine

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// pixelsOf returns the sorted union of areas less except, worked out
// independently of the engine.
func pixelsOf(t *testing.T, l *layout.Layout, areas, except []string) []int32 {
	t.Helper()
	set := map[int32]bool{}
	for _, id := range areas {
		a, ok := l.Area(id)
		if !ok {
			t.Fatalf("no area %s", id)
		}
		for _, p := range a.Pixels {
			set[p] = true
		}
	}
	for _, id := range except {
		a, _ := l.Area(id)
		for _, p := range a.Pixels {
			delete(set, p)
		}
	}
	var out []int32
	for p := range set {
		out = append(out, p)
	}
	slices.Sort(out)
	return out
}

// frame renders layers (top first) into a fresh buffer at time at.
func frame(e *Engine, layers []*render.Layer, at time.Time) []color.Color {
	buf := render.NewBuffer(len(e.layout.Pixels))
	render.NewCompositor(len(e.layout.Pixels)).Render(clock.Frame{Time: at, T: clock.Seconds(at)}, layers, buf)
	return buf.Pix
}

func TestASetIsOnePatternAcrossItsPlaces(t *testing.T) {
	e, s, c := setup(t)
	look := func(l stack.Layer) stack.Layer {
		l.Effect, l.Seed = "gradient", 7
		l.Params = map[string]any{"mapping": "wled-order", "span": "3 m", "speed": "0.5 m/s", "fade_in": "0s"}
		return l
	}
	// shed, yard and porch together are exactly the area everything.
	whole, err := s.Push(journal.API, look(stack.Layer{Target: "everything"}))
	if err != nil {
		t.Fatal(err)
	}
	var set stack.Layer
	set.SetPlace([]string{"shed", "yard", "porch"}, nil)
	three, err := s.Push(journal.API, look(set))
	if err != nil {
		t.Fatal(err)
	}
	c.Advance(1500 * time.Millisecond)
	ls := e.Resolve(s.Frame(c.Now(), nil), nil)
	a, b := ls[1], ls[0]
	if a.ID != whole.ID || b.ID != three.ID {
		t.Fatalf("resolved %s, %s", a.ID, b.ID)
	}
	if !slices.Equal(a.Geometry.Pixels, b.Geometry.Pixels) || !slices.Equal(a.Geometry.U, b.Geometry.U) || a.Pitch != b.Pitch {
		t.Errorf("a look on shed, yard and porch isn't the look on everything: %d vs %d pixels, pitch %v vs %v",
			len(b.Geometry.Pixels), len(a.Geometry.Pixels), b.Pitch, a.Pitch)
	}
	got, want := frame(e, []*render.Layer{b}, c.Now()), frame(e, []*render.Layer{a}, c.Now())
	if !slices.Equal(got, want) {
		t.Error("the frames differ")
	}
	if distinct := len(slices.Compact(slices.SortedFunc(slices.Values(want), cmpColor))); distinct < 50 {
		t.Errorf("only %d colors: the comparison shows nothing", distinct)
	}

	// Two places that are not one area: the pattern runs once across both
	// (wled-order is an index: 0 at the first pixel, 1 at the last of the
	// whole set), not once per place.
	two := look(stack.Layer{})
	two.SetPlace([]string{"porch", "shed-north"}, nil)
	two, err = s.Push(journal.API, two)
	if err != nil {
		t.Fatal(err)
	}
	L := e.Resolve(s.Frame(c.Now(), nil), nil)[0]
	g := L.Geometry
	if want := pixelsOf(t, e.layout, []string{"porch", "shed-north"}, nil); len(g.Pixels) != len(want) || !slices.Equal(sorted(g.Pixels), want) {
		t.Errorf("pixels: %d, want %d", len(g.Pixels), len(want))
	}
	if g.U[0] != 0 || g.U[len(g.U)-1] != 1 || !slices.IsSorted(g.U) {
		t.Errorf("u runs from %v to %v", g.U[0], g.U[len(g.U)-1])
	}
	porch, _ := e.layout.Area("porch")
	var onPorch []float32
	for i, p := range g.Pixels {
		if slices.Contains(porch.Pixels, p) {
			onPorch = append(onPorch, g.U[i])
		}
	}
	if len(onPorch) != len(porch.Pixels) || onPorch[len(onPorch)-1] >= 1 && onPorch[0] <= 0 {
		t.Errorf("the porch's pixels span u %v to %v, as if the pattern restarted there", onPorch[0], onPorch[len(onPorch)-1])
	}
}

func cmpColor(a, b color.Color) int {
	for _, d := range []float32{a.R - b.R, a.G - b.G, a.B - b.B, a.W - b.W} {
		if d != 0 {
			if d < 0 {
				return -1
			}
			return 1
		}
	}
	return 0
}

func sorted(p []int32) []int32 {
	out := slices.Clone(p)
	slices.Sort(out)
	return out
}

func TestAPlaceLessSomeAreas(t *testing.T) {
	e, s, c := setup(t)
	l := stack.Layer{Effect: "solid", Params: map[string]any{"color": "#ff0000"}}
	l.SetPlace([]string{"shed", "porch"}, []string{"shed-north", "porch"})
	l, err := s.Push(journal.API, l)
	if err != nil {
		t.Fatal(err)
	}
	got := e.Resolve(s.Frame(c.Now(), nil), nil)[0].Geometry
	want := pixelsOf(t, e.layout, []string{"shed"}, []string{"shed-north"})
	if !slices.Equal(sorted(append(got.Pixels, got.Dark...)), want) {
		t.Errorf("%d pixels, want %d (shed less its north face)", len(got.Pixels)+len(got.Dark), len(want))
	}
	if px, _ := e.Pixels(&l); !slices.Equal(px, want) {
		t.Errorf("Pixels: %d, want %d", len(px), len(want))
	}

	// Every place taken off: nothing is left.
	empty := l
	empty.TakeOffArea("shed")
	if err := e.Check(&empty); !errors.Is(err, stack.ErrEmptyPlace) {
		t.Errorf("empty set: %v", err)
	}
	// So the edit takes the look off.
	if _, err := s.Edit(journal.API, l.ID, func(l *stack.Layer) { l.TakeOffArea("shed") }); !errors.Is(err, stack.ErrTakenOff) || s.Len() != 0 {
		t.Errorf("edit to an empty set: %v, %d layers", err, s.Len())
	}

	// Unknown areas, in either list, are refused.
	for _, bad := range []stack.Layer{
		{Target: "shed", Targets: []string{"shed", "barn"}, Effect: "solid"},
		{Target: "shed", Targets: []string{"shed"}, Except: []string{"barn"}, Effect: "solid"},
	} {
		if err := e.Check(&bad); err == nil || !strings.Contains(err.Error(), `"barn"`) {
			t.Errorf("%q less %q: %v", bad.Targets, bad.Except, err)
		}
	}
}

func TestASetsPitchAndTravel(t *testing.T) {
	// Make the porch's rail twice as dense, so places differ in pitch.
	e, s, _ := setupWith(t, func(l *layout.Layout) {
		for i := range l.Strips {
			if l.Strips[i].ID == "porch" {
				l.Strips[i].Pitch /= 2
			}
		}
	})
	porch, _ := e.layout.Area("porch")
	north, _ := e.layout.Area("shed-north")
	if len(north.Pixels) <= len(porch.Pixels) {
		t.Fatalf("the test needs shed-north (%d) larger than the porch (%d)", len(north.Pixels), len(porch.Pixels))
	}
	var set stack.Layer
	set.SetPlace([]string{"porch", "shed-north"}, nil)
	set.Effect = "solid"
	L, err := e.Inspect(&set)
	if err != nil {
		t.Fatal(err)
	}
	// The set's own pitch: the most common among its pixels, the eave's.
	if want := e.pitch["shed-north"]; L.Pitch != want || L.Pitch == e.pitch["porch"] {
		t.Errorf("pitch %v, want the eave's %v (the porch's is %v)", L.Pitch, want, e.pitch["porch"])
	}
	// Its travel, when it names none, is its first place's default.
	if got := e.Mapping(&set); got != "porch-local" {
		t.Errorf("travel %s, want the porch's", got)
	}
	set.SetPlace([]string{"shed-north", "porch"}, nil)
	if got := e.Mapping(&set); got != "east-west" {
		t.Errorf("travel %s, want shed-north's", got)
	}
	// Each set is resolved once and shared by every layer on it.
	a, _ := s.Push(journal.API, set)
	b, _ := s.Push(journal.API, set)
	pa, _ := e.Pixels(&a)
	pb, _ := e.Pixels(&b)
	if &pa[0] != &pb[0] || len(e.places) != 2 {
		t.Errorf("the set was resolved again: %d cached", len(e.places))
	}
}

// A look taken off its first place travels as one put on the place it is
// still on would.
func TestDefaultTravelFollowsThePlaceItIsOn(t *testing.T) {
	e, _, _ := setup(t)
	var l stack.Layer
	l.SetPlace([]string{"porch", "yard"}, nil)
	if got := e.Mapping(&l); got != "porch-local" {
		t.Fatalf("on porch and yard: %s", got)
	}
	l.TakeOffArea("porch")
	yard := stack.Layer{Target: "yard"}
	if got, want := e.Mapping(&l), e.Mapping(&yard); got != want || got != "front-sweep" {
		t.Errorf("taken off the porch: %s, want the yard's %s", got, want)
	}
}

// Except wins: an area inside one still taken off stays dark when added,
// and Showing says so.
func TestShowingTellsWhatAddingAnAreaDid(t *testing.T) {
	e, _, _ := setup(t)
	var l stack.Layer
	l.SetPlace([]string{"everything"}, []string{"shed"})
	l.Effect = "solid"
	before, _ := e.Pixels(&l)
	l.AddArea("shed-north")
	after, _ := e.Pixels(&l)
	on, of, err := e.Showing(&l, "shed-north")
	if err != nil || on != 0 || of == 0 || len(before) != len(after) {
		t.Errorf("shed-north added inside the shed taken off: %d of %d showing, %d → %d pixels, %v", on, of, len(before), len(after), err)
	}
	// Taking the shed out of except shows it; part of it, partly.
	l.SetPlace([]string{"everything"}, []string{"shed-north"})
	if on, of, _ := e.Showing(&l, "shed"); on == 0 || on >= of {
		t.Errorf("shed less its north face: %d of %d", on, of)
	}
	if on, _, _ := e.Showing(&l, "porch"); on != 90 {
		t.Errorf("porch: %d", on)
	}
	if _, _, err := e.Showing(&l, "barn"); err == nil {
		t.Error("no error for an unknown area")
	}
	// An area the look isn't on shows nothing, before a take-off.
	l.SetTarget("yard")
	if on, _, _ := e.Showing(&l, "porch"); on != 0 {
		t.Errorf("porch, on a look on the yard: %d", on)
	}
}

// The stack moves a target behind the others only when that same area is
// taken off. A first place covered by a different area taken off stays
// first, dark (the limit E0.3 gives the commands to close); LitFirst gives
// the order that closes it.
func TestAFirstPlaceCoveredByAnotherAreaStaysFirst(t *testing.T) {
	e, s, _ := setup(t)
	for _, route := range []struct {
		name            string
		targets, except []string
		travel          string
	}{
		{"a bigger place around it", []string{"shed-north", "porch"}, []string{"shed"}, "east-west"},
		{"its strips one by one", []string{"shed", "porch"}, []string{"run:shed-eave", "run:tower"}, "front-sweep"},
	} {
		l := stack.Layer{Effect: "solid"}
		l.SetPlace(route.targets, nil)
		l, err := s.Push(journal.API, l)
		if err != nil {
			t.Fatal(err)
		}
		for _, area := range route.except {
			if l, err = s.Edit(journal.API, l.ID, func(l *stack.Layer) { l.TakeOffArea(area) }); err != nil {
				t.Fatal(err)
			}
		}
		// The limit, recorded: target is the dark first place, and so is
		// the default travel.
		on, _, _ := e.Showing(&l, l.Target)
		if l.Target != route.targets[0] || on != 0 || e.Mapping(&l) != route.travel {
			t.Errorf("%s: target %s (%d showing), travel %s", route.name, l.Target, on, e.Mapping(&l))
		}
		// What the commands do about it.
		order, err := e.LitFirst(&l)
		if err != nil {
			t.Fatal(err)
		}
		if l, err = s.Edit(journal.API, l.ID, func(l *stack.Layer) { l.SetPlace(order, l.Except) }); err != nil {
			t.Fatal(err)
		}
		porch := stack.Layer{Target: "porch"}
		if l.Target != "porch" || e.Mapping(&l) != e.Mapping(&porch) {
			t.Errorf("%s, lit first: target %s, travel %s", route.name, l.Target, e.Mapping(&l))
		}
		s.Remove(journal.API, l.ID)
	}
}
