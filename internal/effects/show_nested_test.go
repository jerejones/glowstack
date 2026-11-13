// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"math"
	"testing"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/render"
)

// A cue with a place and a mapping of its own, inside a show that is a
// cue of another show, draws where its place and mapping say, as it would
// in a show of its own: the inner cue finds each pixel in the layer's
// geometry through the outer cue (render.Context.At). Before, the outer
// cue handed its show no geometry, and the inner cue drew nothing.
func TestACueInsideAShowInsideAShowDraws(t *testing.T) {
	s := newStrip(10, 0.1, 1)
	mapping := map[string]any{"kind": "index"} // any mapping: its key is what the geometry holds
	k, err := render.MappingKey(mapping)
	if err != nil {
		t.Fatal(err)
	}
	get := func(id string) (*render.Def, bool) {
		if id == "solid" {
			return Solid(), true
		}
		return nil, false
	}
	defs, _, errs := BuildShows(get, []config.Show{
		// The outer cue is on pixels 1–9, so a pixel's rank in the cue
		// is not its place in the geometry.
		{ID: "outer", Cues: []config.ShowCue{{Name: "act", Effect: "inner", Target: "most"}}},
		{ID: "inner", Cues: []config.ShowCue{
			// Red on the left place; green over it, where its mapping reaches.
			{Name: "placed", Effect: "solid", Target: "left", Params: map[string]any{"color": "#ff0000"}},
			{Name: "mapped", Effect: "solid", Mapping: mapping, Params: map[string]any{"color": "#00ff00"}},
		}},
	})
	if len(errs) > 0 {
		t.Fatal(errs)
	}
	d := defs["outer"]
	// The layer's geometry over the strip: the left place is pixels 0–4;
	// the cue's mapping reaches pixels 2 and 3 only.
	nan := float32(math.NaN())
	geo := &render.Geometry{Pixels: s.pixels, Index: s.index,
		Masks: map[string][]bool{
			"left": {true, true, true, true, true, false, false, false, false, false},
			"most": {false, true, true, true, true, true, true, true, true, true},
		},
		Extra: map[string]*render.ExtraCoords{k: {
			U:       []float32{nan, nan, 0.1, 0.2, nan, nan, nan, nan, nan, nan},
			Stretch: []float32{1, 1, 1, 1, 1, 1, 1, 1, 1, 1},
		}}}
	ctx := s.showCtx(resolve(t, d, nil, s.pitch), 1)
	ctx.Geometry = geo
	out := make([]color.Color, len(s.pixels))
	d.New().Render(ctx, out)
	red, green, black := lin("#ff0000"), lin("#00ff00"), lin("#000000")
	// Pixel 0 is the outer show's background; 5–9 the inner's.
	for i, want := range []color.Color{black, red, green, green, red, black, black, black, black, black} {
		if !near(out[i], want, 1e-5) {
			t.Errorf("pixel %d: %+v, want %+v", i, out[i], want)
		}
	}
}
