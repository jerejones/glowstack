// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package describe

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
)

func look(t *testing.T, effect string, raw map[string]any, name, travel, kind string) Look {
	t.Helper()
	r := render.NewRegistry()
	if err := effects.Register(r); err != nil {
		t.Fatal(err)
	}
	d, ok := r.Get(effect)
	if !ok {
		t.Fatalf("no effect %s", effect)
	}
	v, err := render.Resolve(d.Params, raw, render.Env{Pitch: 0.03, Palettes: palette.NewRegistry(nil)})
	if err != nil {
		t.Fatal(err)
	}
	return Look{Name: name, Def: d, Values: v, Common: render.Common{Blend: render.BlendOver, Opacity: 1}, Travel: travel, TravelKind: kind}
}

func TestDerive(t *testing.T) {
	for _, c := range []struct {
		effect string
		raw    map[string]any
		name   string
		travel string
		kind   string
		line   string
		tags   []string
		main   []string
	}{
		{"solid", map[string]any{"color": "#ff9a40/c0"}, "Warm white", "", "flow",
			"Still warm white", []string{"Calm", "Warm"}, []string{"color"}},
		{"solid", map[string]any{"color": "#1e3cff"}, "Quiet blue", "", "flow",
			"Still blue", []string{"Calm", "Cool"}, []string{"color"}},
		{"bands", map[string]any{"bands": []any{map[string]any{"color": "#ff0000", "width": "10 px"}, map[string]any{"color": "#ffffff", "width": "10 px"}}, "speed": "0.05 m/s"},
			"Candy cane", "Front sweep", "flow", "Drifts along Front sweep", []string{"Calm", "Warm", "Christmas", "Holidays"}, []string{"bands", "speed"}},
		{"chase", map[string]any{"colors": []any{"#ff2000"}, "speed": "3 m/s"}, "Red comet", "", "axis",
			"Sweeps across the house", []string{"Lively", "Warm"}, []string{"colors", "speed", "width"}},
		{"sparkle", map[string]any{"color": "#0000ff"}, "Blue sparkle", "", "flow",
			"Sparkles in blue", []string{"Lively", "Sparkly", "Cool"}, []string{"color", "decay", "density"}},
		{"glitter", nil, "Glitter", "", "flow",
			"Sparkle on rainbow", []string{"Lively", "Sparkly", "Colorful"}, nil},
		{"breathe", map[string]any{"color": "#ff6000", "period": "8 s"}, "Spooky pumpkin", "", "local",
			"Breathes orange", []string{"Calm", "Warm", "Halloween", "Holidays"}, []string{"color", "period"}},
	} {
		d := Derive(look(t, c.effect, c.raw, c.name, c.travel, c.kind))
		if d.Line != c.line || !slices.Equal(d.Tags, c.tags) || (c.main != nil && !slices.Equal(d.Main, c.main)) {
			t.Errorf("%s: %q %v %v, want %q %v %v", c.name, d.Line, d.Tags, d.Main, c.line, c.tags, c.main)
		}
		if len(d.Main) > MaxMain {
			t.Errorf("%s: %d main settings", c.name, len(d.Main))
		}
	}
}

func TestDuration(t *testing.T) {
	for sec, want := range map[float64]string{40: "40 s", 120: "2 min", 360: "6 min", 3600: "1 h", 3900: "1 h 5 min"} {
		if got := Duration(sec); got != want {
			t.Errorf("%v: %q, want %q", sec, got, want)
		}
	}
}

func TestReadSeeThrough(t *testing.T) {
	r := render.NewRegistry()
	if err := effects.Register(r); err != nil {
		t.Fatal(err)
	}
	sparkle, _ := r.Get("sparkle")
	solid, _ := r.Get("solid")
	for _, c := range []struct {
		def   *render.Def
		blend string
		op    float32
		want  string
	}{
		{sparkle, render.BlendOver, 1, SeeMixes},
		{sparkle, render.BlendReplace, 1, SeeOff},
		{sparkle, render.BlendReplace, 0.5, SeeMixes},
		{solid, render.BlendOver, 1, SeeOff},
		{solid, render.BlendOver, 0.99, SeeMixes},
		{solid, render.BlendAdd, 1, SeeAdds},
		{solid, render.BlendMax, 1, SeeBrighter},
		{solid, render.BlendMultiply, 1, SeeTints},
	} {
		v, _ := render.Resolve(c.def.Params, nil, render.Env{Pitch: 0.03, Palettes: palette.NewRegistry(nil)})
		got := ReadSeeThrough(c.def, v, render.Common{Blend: c.blend, Opacity: c.op})
		if got.Mode != c.want || got.Covers() != (c.want == SeeOff) {
			t.Errorf("%s %s %v: %+v, want %s", c.def.ID, c.blend, c.op, got, c.want)
		}
	}
}
