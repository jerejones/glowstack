// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package engine

import (
	"fmt"
	"maps"
	"reflect"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

func set(path string, v any) func(*stack.Layer) {
	return func(l *stack.Layer) {
		l.Params = maps.Clone(l.Params)
		l.Params[path] = v
	}
}

// TestParameterEditKeepsTheGeometry: an edit that changes only parameter
// values resolves to a layer with the geometry it had, the same object.
// An edit that changes the place, the
// travel, the direction, the offset, the coordinates the effect reads or
// the effect builds the geometry again. Either way the geometry is the
// one a fresh engine builds for the layer as it now is.
func TestParameterEditKeepsTheGeometry(t *testing.T) {
	chase := stack.Layer{Effect: "chase", Params: map[string]any{"speed": "1 m/s", "tail": "1 m"}}
	chase.SetPlace([]string{"shed", "yard"}, []string{"shed-north"})
	noise := stack.Layer{Target: "everything", Effect: "noise", Params: map[string]any{"speed": "0.5 m/s"}}
	show := stack.Layer{Target: "everything", Effect: "evening"}
	inline := map[string]any{"kind": "axis", "angle": "90 deg"}
	tests := []struct {
		name  string
		layer stack.Layer
		edit  func(*stack.Layer)
		keeps bool
	}{
		{"speed", chase, set("speed", "-2 m/s"), true},
		{"brightness", chase, set("brightness", 0.4), true},
		{"opacity", chase, set("opacity", 0.5), true},
		{"colors", chase, set("colors", []any{"#ff0000", "#0000ff"}), true},
		{"tail", chase, set("tail", "3 m"), true},
		{"blend", chase, set("blend", "add"), true},
		{"fade in", chase, set("fade_in", "4s"), true},
		{"smooth", chase, set("smooth", true), true},
		{"white", chase, set("white", "none"), true},
		{"the same travel named", chase, set("mapping", "front-sweep"), true},
		{"noise speed", noise, set("speed", "2 m/s"), true},
		{"a show's cue", show, set("comets.speed", "3 m/s"), true},
		{"a show's opacity", show, set("opacity", 0.3), true},

		{"a place added", chase, func(l *stack.Layer) { l.AddArea("porch") }, false},
		{"a part taken off", chase, func(l *stack.Layer) { l.TakeOffArea("yard") }, false},
		{"another place", chase, func(l *stack.Layer) { l.SetTarget("porch") }, false},
		{"reverse", chase, set("reverse", true), false},
		{"offset", chase, set("offset", "0.5 m"), false},
		{"another travel", chase, set("mapping", "east-west"), false},
		{"an inline travel", chase, set("mapping", inline), false},
		{"coordinates read", noise, set("space", "xy"), false},
		{"another effect", chase, func(l *stack.Layer) { l.Effect = "gradient"; l.Params = nil }, false},
		{"a show's place", show, func(l *stack.Layer) { l.SetTarget("shed") }, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			e, s, c := setup(t)
			l, err := s.Push(journal.API, tc.layer)
			if err != nil {
				t.Fatal(err)
			}
			before := e.Resolve(s.Frame(c.Now(), nil), nil)[0]
			if _, err := s.Edit(journal.API, l.ID, tc.edit); err != nil {
				t.Fatal(err)
			}
			after := e.Resolve(s.Frame(c.Now(), nil), nil)[0]
			if after == before {
				t.Fatal("the edit wasn't resolved again")
			}
			if kept := after.Geometry == before.Geometry; kept != tc.keeps {
				t.Errorf("geometry kept: %v, want %v", kept, tc.keeps)
			}
			// What a fresh engine builds for the layer as it now is.
			fresh, fs, fc := setup(t)
			now, _ := s.Get(l.ID)
			now.Phase = nil
			if _, err := fs.Push(journal.API, now); err != nil {
				t.Fatal(err)
			}
			want := fresh.Resolve(fs.Frame(fc.Now(), nil), nil)[0]
			if !reflect.DeepEqual(after.Geometry, want.Geometry) {
				t.Error("the geometry differs from a fresh engine's")
			}
		})
	}
}

// TestEditsKeepTheGeometryOverALongDrag: thousands of edits of a value
// keep the one geometry, and a change of place in the middle builds one
// new geometry that the edits after it keep.
func TestEditsKeepTheGeometryOverALongDrag(t *testing.T) {
	e, s, c := setup(t)
	l, err := s.Push(journal.API, stack.Layer{Target: "everything", Effect: "chase"})
	if err != nil {
		t.Fatal(err)
	}
	geometries := map[*render.Geometry]bool{}
	for i := range 5000 {
		if i == 2500 {
			if _, err := s.Edit(journal.API, l.ID, func(x *stack.Layer) { x.SetTarget("yard") }); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := s.Edit(journal.API, l.ID, set("speed", fmt.Sprintf("%.2f m/s", float64(i%200-100)/50))); err != nil {
			t.Fatal(err)
		}
		c.Advance(8 * time.Millisecond)
		geometries[e.Resolve(s.Frame(c.Now(), nil), nil)[0].Geometry] = true
	}
	if len(geometries) != 2 {
		t.Errorf("%d geometries over the drag, want 2", len(geometries))
	}
}
