// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package strip

import (
	"image"
	"testing"

	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
)

func testEnv(t *testing.T) (*render.Registry, render.Env) {
	t.Helper()
	reg := render.NewRegistry()
	effects.Register(reg)
	pal := palette.NewRegistry(nil)
	return reg, render.Env{Palettes: pal}
}

func TestPlanStrip(t *testing.T) {
	reg, env := testEnv(t)
	chase, _ := reg.Get("chase")
	cases := []struct {
		raw    map[string]any
		length float64
	}{
		{nil, stripMin},
		{map[string]any{"spacing": "1 m"}, stripMin},
		{map[string]any{"spacing": "10 m", "width": "30 cm"}, 10},
		{map[string]any{"spacing": "60 m", "width": "50 cm", "speed": "4 m/s"}, stripMax},
	}
	for _, c := range cases {
		length, raw, err := planStrip(chase, c.raw, env)
		if err != nil {
			t.Fatal(err)
		}
		if length != c.length {
			t.Errorf("%v: strip %g m, want %g", c.raw, length, c.length)
		}
		v, err := render.Resolve(chase.Params, raw, render.Env{Pitch: length / Pixels, Palettes: env.Palettes})
		if err != nil {
			t.Fatalf("%v: %v", raw, err)
		}
		if px := v.Length("width").Meters / (length / Pixels); px < stripMinFeaturePx-0.01 {
			t.Errorf("%v: a pulse %.2f px wide", c.raw, px)
		}
		if sp := v.Speed("speed"); sp*stripSeconds < length-0.01 {
			t.Errorf("%v: at %g m/s a pulse does not cross %g m in %g s", c.raw, sp, length, stripSeconds)
		}
	}
	// Scaled down to fit, the sixty-meter chase keeps its proportions: spacing at the cap.
	_, raw, _ := planStrip(chase, map[string]any{"spacing": "60 m", "width": "50 cm", "tail": "3 m"}, env)
	v, _ := render.Resolve(chase.Params, raw, render.Env{Pitch: stripMax / Pixels})
	if s := v.Length("spacing").Meters; s < stripMax-0.01 || s > stripMax+0.01 {
		t.Errorf("spacing %g, want %g", s, stripMax)
	}
	if tail := v.Length("tail").Meters; tail < 0.99 || tail > 1.01 {
		t.Errorf("tail %g, want 1 (3 m scaled by a third)", tail)
	}
}

func TestRestFrameCyclicOrder(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 2, Frames))
	for y := 0; y < Frames; y++ {
		img.Pix[img.PixOffset(0, y)] = uint8(y + 1)
		if y == 7 {
			img.Pix[img.PixOffset(0, y)], img.Pix[img.PixOffset(1, y)] = 200, 200
		} else if y%2 == 0 {
			img.Pix[img.PixOffset(1, y)] = 200
		}
	}
	restFrame(img)
	if got := img.Pix[img.PixOffset(0, Rest)]; got != 200 {
		t.Errorf("row %d holds %d, want the brightest row", Rest, got)
	}
	if got := img.Pix[img.PixOffset(0, Rest+1)]; got != 9 {
		t.Errorf("the row after the resting row was row 8 (marked 9), got %d", got)
	}
	if got := img.Pix[img.PixOffset(0, Rest-1)]; got != 7 {
		t.Errorf("the row before the resting row was row 6 (marked 7), got %d", got)
	}
}

func TestDenserParamsAndBlackSolid(t *testing.T) {
	reg, env := testEnv(t)
	def, _ := reg.Get("sparkle")
	img, values, err := drawStrip(def, nil, render.Env{Pitch: stripMin / Pixels, Palettes: env.Palettes})
	if err != nil {
		t.Fatal(err)
	}
	if lit := litFraction(img); lit >= stripLitFloor {
		t.Fatalf("Sparkle as it runs lights %.1f%% of a strip; want under the floor", lit*100)
	}
	denser, ok := denserParams(def, nil, values, 4)
	if !ok || denser["density"] != "8 /m/s" {
		t.Errorf("denserParams = %v, %v; want density 8 /m/s", denser, ok)
	}
	if def.Params[0].Default != "2 /m/s" {
		t.Errorf("Sparkle's default density changed to %v", def.Params[0].Default)
	}
	solid, _ := reg.Get("solid")
	if _, ok := denserParams(solid, nil, values, 4); ok {
		t.Error("Solid has no density to raise")
	}
	pngBytes, err := renderStrip(solid, map[string]any{"color": "#000000"}, env)
	if err != nil || len(pngBytes) == 0 {
		t.Fatalf("a black Solid still has a sprite: %v", err)
	}
}
