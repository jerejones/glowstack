// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"fmt"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/render"
)

// A cue's brightness (WP20b) scales its own light before it is blended, as
// a layer's brightness scales its layer's: half is half the light, in
// linear terms; none is full, so a cue made without it is drawn as before.
func TestShowCueBrightness(t *testing.T) {
	s := newStrip(10, 1.0/60, 1)
	half, zero := 0.5, 0.0
	draw := func(cues []Cue, params map[string]any) color.Color {
		t.Helper()
		d, err := Show("b", "B", ShowSpec{Length: 10, Cues: cues})
		if err != nil {
			t.Fatal(err)
		}
		out := make([]color.Color, len(s.pixels))
		d.New().Render(s.showCtx(resolve(t, d, params, s.pitch), 1), out)
		return out[3]
	}
	white := func(b *float64) Cue {
		return Cue{Name: "w", Effect: Solid(), Opacity: 1, Brightness: b, Params: map[string]any{"color": "#ffffff"}}
	}
	full := draw([]Cue{white(nil)}, nil)
	if !near(full, lin("#ffffff"), 1e-5) {
		t.Fatalf("no brightness: %+v, want white as before", full)
	}
	if c := draw([]Cue{white(&half)}, nil); !near(c, full.Scale(0.5).WithAlpha(full.A), 1e-5) {
		t.Fatalf("half: %+v, want half of %+v", c, full)
	}
	if c := draw([]Cue{white(&zero)}, nil); c.R != 0 || c.G != 0 || c.B != 0 {
		t.Fatalf("zero: %+v, want no light", c)
	}
	// A cue with a brightness has it as a parameter of the show's, as its opacity is: set there, it is what is drawn.
	one := 1.0
	if c := draw([]Cue{white(&one)}, map[string]any{"w.brightness": 0.5}); !near(c, full.Scale(0.5).WithAlpha(full.A), 1e-5) {
		t.Fatalf("w.brightness 0.5: %+v", c)
	}
	// One without has no such parameter: a show written before lists what it always did.
	if d, _ := Show("b", "B", ShowSpec{Cues: []Cue{white(nil)}}); d != nil {
		if _, ok := d.Param("w.brightness"); ok {
			t.Error("a cue with no brightness has a brightness parameter")
		}
	}
	// Over another cue it is the upper cue's light that is dimmed, before the blend: red under a half white, added.
	red := Cue{Name: "r", Effect: Solid(), Opacity: 1, Params: map[string]any{"color": "#ff0000"}}
	add := white(&half)
	add.Blend = "add"
	if c, want := draw([]Cue{red, add}, nil), lin("#ff0000"); !near(c, color.Color{R: want.R + full.R*0.5, G: full.G * 0.5, B: full.B * 0.5, A: 1}, 1e-5) {
		t.Fatalf("red + half white: %+v", c)
	}
	// A cue that is a show inside the show is dimmed the same way: its whole light, whatever its own cues are.
	inner, err := Show("inner", "Inner", ShowSpec{Length: 10, Cues: []Cue{white(nil)}})
	if err != nil {
		t.Fatal(err)
	}
	if c := draw([]Cue{{Name: "in", Effect: inner, Opacity: 1, Brightness: &half}}, nil); !near(c, full.Scale(0.5).WithAlpha(full.A), 1e-5) {
		t.Fatalf("a show inside at half: %+v, want half of %+v", c, full)
	}
	for _, bad := range []float64{-0.1, 1.5} {
		if _, err := Show("x", "x", ShowSpec{Cues: []Cue{white(&bad)}}); err == nil || !strings.Contains(err.Error(), "brightness") {
			t.Errorf("brightness %v: err %v, want refused", bad, err)
		}
	}
}

// From the config: a show cue's brightness is the cue's; a cue without it is full.
func TestRegisterShowsCueBrightness(t *testing.T) {
	r := registry(t)
	half := 0.5
	if err := RegisterShows(r, []config.Show{{ID: "dim", Cues: []config.ShowCue{
		{Name: "a", Effect: "solid", Brightness: &half},
		{Name: "b", Effect: "solid"},
	}}}); err != nil {
		t.Fatal(err)
	}
	d, _ := r.Get("dim")
	if p, ok := d.Param("a.brightness"); !ok || p.Default != 0.5 {
		t.Errorf("a.brightness: %+v (%v), want default 0.5", p, ok)
	}
	if _, ok := d.Param("b.brightness"); ok {
		t.Error("b, with none, has a brightness parameter")
	}
}

// WP20b review, M1: the brightness cache is made with the show, never grown
// on the frame path; a show with no brightness anywhere has none, and its
// frames, the first included, do nothing more than they did.
func TestShowBrightnessCacheIsMadeWithTheShow(t *testing.T) {
	s := newStrip(10, 1.0/60, 1)
	half := 0.5
	build := func(b *float64) (*show, *render.Values) {
		t.Helper()
		var cues []Cue
		for i := range 30 {
			cues = append(cues, Cue{Name: fmt.Sprintf("c%d", i), Effect: Solid(), Opacity: 1, Brightness: map[bool]*float64{true: b}[i == 7], Params: map[string]any{"color": "#ffffff"}})
		}
		d, err := Show("x", "X", ShowSpec{Length: 10, Cues: cues})
		if err != nil {
			t.Fatal(err)
		}
		return d.New().(*show), resolve(t, d, nil, s.pitch)
	}
	out := make([]color.Color, len(s.pixels))
	plain, pv := build(nil)
	plain.Render(s.showCtx(pv, 1), out)
	if plain.bri != nil {
		t.Errorf("a show with no brightness has a cache of %d after its first frame", len(plain.bri))
	}
	dim, dv := build(&half)
	if len(dim.bri) != 30 {
		t.Fatalf("made with the show: %d, want 30", len(dim.bri))
	}
	at := &dim.bri[0]
	dim.Render(s.showCtx(dv, 1), out)
	if &dim.bri[0] != at || dim.bri[7] != 0.5 || dim.bri[0] != 1 {
		t.Errorf("the first frame grew or misread the cache: %v", dim.bri)
	}
	// Warm frames: the same allocations with brightness as without.
	warm := func(sh *show, v *render.Values) float64 {
		return testing.AllocsPerRun(20, func() { sh.Render(s.showCtx(v, 2), out) })
	}
	if a, b := warm(plain, pv), warm(dim, dv); a != b {
		t.Errorf("warm frame allocations: %v without brightness, %v with", a, b)
	}
}
