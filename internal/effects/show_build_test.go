// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"fmt"
	"testing"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/render"
)

// WLED has sixteen custom effect ids (240 to 255). A config with more
// shows and composites than that loads: the first sixteen keep their ids
// in order, and every one after has no WLED binding (F2's engine bug: the
// 17th had fx -1 and the 18th failed as "WLED fx -1 already bound").
func TestTwentyShowsLoadAndTheFirstSixteenKeepTheirIDs(t *testing.T) {
	for _, comps := range []int{0, 3} {
		t.Run(fmt.Sprintf("%d composites first", comps), func(t *testing.T) {
			r := render.NewRegistry()
			if err := Register(r); err != nil {
				t.Fatal(err)
			}
			var cs []config.Composite
			for i := range comps {
				cs = append(cs, config.Composite{ID: fmt.Sprintf("comp-%d", i), Layers: []config.CompositeLayer{{Effect: "solid"}}})
			}
			if err := RegisterComposites(r, cs); err != nil {
				t.Fatal(err)
			}
			var shows []config.Show
			for i := range 20 {
				shows = append(shows, config.Show{ID: fmt.Sprintf("show-%02d", i), Cues: []config.ShowCue{{Effect: "solid", For: "1 s"}}})
			}
			if err := RegisterShows(r, shows); err != nil {
				t.Fatalf("20 shows don't load: %v", err)
			}
			want := FXCustom
			for i := range comps {
				d, _ := r.Get(fmt.Sprintf("comp-%d", i))
				if d.WLED == nil || d.WLED.FX != want {
					t.Errorf("%s: %+v, want fx %d", d.ID, d.WLED, want)
				}
				want++
			}
			for i, s := range shows {
				d, ok := r.Get(s.ID)
				if !ok {
					t.Fatalf("%s isn't registered", s.ID)
				}
				switch {
				case want <= 255 && (d.WLED == nil || d.WLED.FX != want):
					t.Errorf("show %d: %+v, want fx %d", i, d.WLED, want)
				case want > 255 && d.WLED != nil:
					t.Errorf("show %d (past the sixteenth): bound to %d, want no binding", i, d.WLED.FX)
				}
				want++
			}
			if n := len(WLEDEffects(r)); n == 0 {
				t.Error("no WLED effects listed")
			}
		})
	}
}

// A show with hold off ends at its end: its cues go out and only the
// background is left. With hold on (the default) the last frame holds,
// and a loop ignores hold.
func TestAShowEndsWithoutHold(t *testing.T) {
	s := newStrip(10, 1.0/60, 1)
	hold := false
	defs, _, errs := BuildShows(func(id string) (*render.Def, bool) {
		if id == "solid" {
			return Solid(), true
		}
		return nil, false
	}, []config.Show{
		{ID: "ends", Hold: &hold, Cues: []config.ShowCue{{Effect: "solid", Params: map[string]any{"color": "#ff0000"}, For: "4 s"}, {Name: "b", Effect: "solid", At: "2 s", Params: map[string]any{"color": "#00ff00"}}}},
		{ID: "holds", Cues: []config.ShowCue{{Effect: "solid", Params: map[string]any{"color": "#ff0000"}, For: "4 s"}}},
	})
	if len(errs) > 0 {
		t.Fatal(errs)
	}
	at := func(d *render.Def, params map[string]any, age float64) color.Color {
		v := resolve(t, d, params, s.pitch)
		out := make([]color.Color, len(s.pixels))
		d.New().Render(s.showCtx(v, age), out)
		return out[3]
	}
	red, green, black := lin("#ff0000"), lin("#00ff00"), lin("#000000")
	if c := at(defs["ends"], nil, 3); !near(c, green, 1e-5) {
		t.Errorf("ends, t=3: %+v, want green", c)
	}
	if c := at(defs["ends"], nil, 5); !near(c, black, 1e-5) {
		t.Errorf("ends, past its end: %+v, want the background", c)
	}
	if c := at(defs["holds"], nil, 9); !near(c, red, 1e-5) {
		t.Errorf("holds, past its end: %+v, want the last frame", c)
	}
	if c := at(defs["ends"], map[string]any{"loop": true}, 4.5); !near(c, red, 1e-5) {
		t.Errorf("ends, looped: %+v, want it started over", c)
	}
}

// A show's version covers the shows it contains and nothing that draws
// nothing; BuildShows builds shows in any order and refuses a cycle.
func TestShowVersionsAndBuilding(t *testing.T) {
	get := func(id string) (*render.Def, bool) {
		if id == "solid" {
			return Solid(), true
		}
		return nil, false
	}
	outer := config.Show{ID: "outer", Cues: []config.ShowCue{{Name: "act-1", Effect: "inner", For: "5 s"}}}
	inner := config.Show{ID: "inner", Cues: []config.ShowCue{{Effect: "solid", Params: map[string]any{"color": "#ff0000"}}}}
	byID := func(ss ...config.Show) map[string]config.Show {
		m := map[string]config.Show{}
		for _, s := range ss {
			m[s.ID] = s
		}
		return m
	}
	v1 := ShowVersion(byID(outer, inner), "outer")
	inner2 := inner
	inner2.Cues = []config.ShowCue{{Effect: "solid", Params: map[string]any{"color": "#00ff00"}}}
	if ShowVersion(byID(outer, inner2), "outer") == v1 {
		t.Error("a change inside a contained show doesn't change the version")
	}
	acted := outer
	acted.Acts = []config.ShowAct{{Name: "One"}}
	acted.Pos, acted.Saved = config.Pos{File: "x", Line: 3}, true
	if ShowVersion(byID(acted, inner), "outer") != v1 {
		t.Error("acts, a position or where it came from changed the version")
	}
	defs, order, errs := BuildShows(get, []config.Show{outer, inner})
	if len(errs) > 0 || len(order) != 2 || order[0] != "inner" || defs["outer"].Version != v1 {
		t.Errorf("built %v %v, want inner then outer at %s", order, errs, v1)
	}
	loop := config.Show{ID: "inner", Cues: []config.ShowCue{{Effect: "outer"}}}
	if _, _, errs := BuildShows(get, []config.Show{outer, loop}); len(errs) == 0 {
		t.Error("a show inside itself was built")
	}
}
