// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"fmt"
	"math"
	"reflect"
	"testing"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/render"
)

// A show of acts keeps no more as it plays on (E2c review 1, N3): lap
// after lap of a looping show whose acts are shows of their own (a chase,
// then fireworks), its cues' speeds changed at every frame as a drag
// does, what its effect holds (every byte its instance reaches) is no more
// after the third lap than after the second. The first lap is the
// warm-up: each act's cues are drawn, and their state made, once.
func TestAShowOfActsKeepsNoMoreAsItPlays(t *testing.T) {
	t.Parallel()
	act := func(name string, c Cue) *render.Def {
		d, err := Show(name, name, ShowSpec{Length: 4, Cues: []Cue{c}})
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	chase := act("chasing", Cue{Name: "c", Effect: Chase(), Opacity: 1, Params: map[string]any{"tail": "0.5 m"}})
	fireworks := act("fireworks", Cue{Name: "c", Effect: Burst(), Opacity: 1, Params: map[string]any{
		"rate": "4 /s", "life": "1.5 s", "centers": []any{map[string]any{"x": "1 m", "y": "0 m", "z": "0 m"}}}})
	d, err := Show("acts", "Acts", ShowSpec{Length: 8, Loop: true, Cues: []Cue{
		{Name: "one", Effect: chase, At: 0, For: 4, Opacity: 1},
		{Name: "two", Effect: fireworks, At: 4, For: 4, Opacity: 1},
	}})
	if err != nil {
		t.Fatal(err)
	}
	s := newStrip(60, 0.05, 1)
	fx := d.New()
	out := make([]color.Color, len(s.pixels))
	const fps = 40
	frame := 0
	lap := func() int {
		for range 8 * fps {
			x := float64(frame) / fps
			v := resolve(t, d, map[string]any{"loop": true,
				"one.c.speed": fmt.Sprintf("%.4f m/s", 1.2*math.Cos(x)),
				"two.c.speed": fmt.Sprintf("%.4f m/s", 5+4*math.Sin(x))}, s.pitch)
			fx.Render(s.showCtx(v, x), out)
			frame++
		}
		return keeps(reflect.ValueOf(fx), map[uintptr]bool{})
	}
	lap() // warm
	second, third := lap(), lap()
	if third > second {
		t.Errorf("the show keeps %d bytes after its second lap and %d after its third", second, third)
	}
	t.Logf("%d bytes kept", third)
}

// keeps is how many bytes v reaches: each slice's capacity and each map's
// entries, every pointer followed once.
func keeps(v reflect.Value, seen map[uintptr]bool) int {
	switch v.Kind() {
	case reflect.Pointer, reflect.Interface:
		if v.IsNil() {
			return 0
		}
		if v.Kind() == reflect.Pointer {
			if seen[v.Pointer()] {
				return 0
			}
			seen[v.Pointer()] = true
		}
		return keeps(v.Elem(), seen)
	case reflect.Struct:
		n := 0
		for i := range v.NumField() {
			n += keeps(v.Field(i), seen)
		}
		return n
	case reflect.Slice:
		if v.IsNil() || seen[v.Pointer()] {
			return 0
		}
		seen[v.Pointer()] = true
		n := v.Cap() * int(v.Type().Elem().Size())
		for i := range v.Len() {
			n += keeps(v.Index(i), seen)
		}
		return n
	case reflect.Array:
		n := 0
		for i := range v.Len() {
			n += keeps(v.Index(i), seen)
		}
		return n
	case reflect.Map:
		n := 0
		for it := v.MapRange(); it.Next(); {
			n += int(it.Key().Type().Size()+it.Value().Type().Size()) + keeps(it.Value(), seen)
		}
		return n
	case reflect.String:
		return v.Len()
	}
	return 0
}
