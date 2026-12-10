// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"net/url"
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/units"
)

// line is a layout of one strip per row of positions given, each strip
// one edge, with the mapping's distance u at each light (NaN: not on it).
func line(rows ...[][4]float64) (*layout.Layout, *layout.Mapping) {
	l := &layout.Layout{}
	mp := &layout.Mapping{}
	for k, row := range rows {
		e := layout.Edge{Kind: layout.EdgeStrip, Strip: k}
		first := len(l.Pixels)
		for _, p := range row {
			g := int32(len(l.Pixels))
			l.Pixels = append(l.Pixels, layout.Pixel{Strip: int32(k), Edge: int32(len(l.Edges)), Placed: true, X: float32(p[0]), Y: float32(p[1]), Z: float32(p[2]), Dl: 0.5})
			e.Pixels = append(e.Pixels, g)
			mp.U = append(mp.U, float32(p[3]))
			mp.Stretch = append(mp.Stretch, 1)
		}
		l.Strips = append(l.Strips, layout.Strip{ID: string(rune('a' + k)), First: first, Last: len(l.Pixels) - 1, Step: 1, Count: len(row)})
		l.Edges = append(l.Edges, e)
	}
	return l, mp
}

func levelsOf(t *testing.T, pv PathView) []byte {
	t.Helper()
	b, err := base64.StdEncoding.DecodeString(pv.Levels)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// TestThePathViewsRules holds W5a's rules for drawing a path's figures,
// on layouts small enough to see each answer.
func TestThePathViewsRules(t *testing.T) {
	radial := &config.Mapping{Kind: config.KindRadial}
	t.Run("a strip that passes the point is cut where the distance turns, its two arrows pointing apart", func(t *testing.T) {
		var row [][4]float64
		for x := -5; x <= 5; x++ {
			row = append(row, [4]float64{float64(x), 0, 0, math.Abs(float64(x))})
		}
		l, mp := line(row)
		pv := pathView(l, nil, radial, mp)
		if len(pv.Pieces) != 2 {
			t.Fatalf("pieces %+v, want 2", pv.Pieces)
		}
		for _, p := range pv.Pieces {
			if !p.Arrow || p.From.X != 0 || math.Abs(p.To.X) != 5 {
				t.Errorf("piece %+v: want an arrow from the point (x 0) out to an end (x ±5)", p)
			}
		}
		if pv.Strips[0].Runs != "both" {
			t.Errorf("its data runs %q, want both ways", pv.Strips[0].Runs)
		}
	})
	t.Run("a part the pattern reaches at about once has no arrow", func(t *testing.T) {
		// 10 m of strip whose distance changes by 0.9 m: under a tenth of its length.
		var row [][4]float64
		for x := 0; x <= 10; x++ {
			row = append(row, [4]float64{float64(x), 0, 0, 5 + 0.09*float64(x)})
		}
		l, mp := line(row)
		pv := pathView(l, nil, radial, mp)
		if len(pv.Pieces) != 1 || pv.Pieces[0].Arrow || pv.Strips[0].Runs != "together" {
			t.Errorf("pieces %+v, runs %q: want one piece, no arrow, lit together", pv.Pieces, pv.Strips[0].Runs)
		}
		// A tenth exactly has its arrow.
		for i := range mp.U {
			mp.U[i] = float32(5 + 0.1*float64(i))
		}
		if pv := pathView(l, nil, radial, mp); !pv.Pieces[0].Arrow || pv.Strips[0].Runs != "with" {
			t.Errorf("a change of a tenth of its length: %+v, runs %q, want an arrow, with its data", pv.Pieces, pv.Strips[0].Runs)
		}
	})
	t.Run("on a path that laps, a distance is taken within the lap, and a strip across the start has two ranges", func(t *testing.T) {
		ang := &config.Mapping{Kind: config.KindAngular, Lap: &units.Length{Value: 25}}
		l, mp := line([][4]float64{{0, 0, 0, 22}, {1, 0, 0, 23.5}, {2, 0, 0, 25.5}, {3, 0, 0, 27.31}}, [][4]float64{{0, 5, 0, 10}, {1, 5, 0, 12}})
		pv := pathView(l, nil, ang, mp)
		if !pv.Laps || pv.Lap != 25 || pv.From != 0 || pv.To != 25 {
			t.Fatalf("laps %v lap %v scale %v to %v, want a lap of 25 from 0 to 25", pv.Laps, pv.Lap, pv.From, pv.To)
		}
		lv := levelsOf(t, pv)
		if want := byte(math.Round(2.31 / 25 * levelTop)); lv[3] != want {
			t.Errorf("27.31 m on a 25 m lap: level %d, want %d (2.31 m)", lv[3], want)
		}
		got := pv.Strips[slices.IndexFunc(pv.Strips, func(s PathStrip) bool { return s.Strip == 0 })].Ranges
		if len(got) != 2 || got[0][0] != 22 || got[0][1] != 25 || got[1][0] != 0 || math.Abs(got[1][1]-2.31) > 1e-4 {
			t.Errorf("a strip across the lap's start: ranges %v, want [22 25] then [0 2.31]", got)
		}
		if r := pv.Strips[slices.IndexFunc(pv.Strips, func(s PathStrip) bool { return s.Strip == 1 })].Ranges; len(r) != 1 {
			t.Errorf("a strip inside the lap: ranges %v, want one", r)
		}
		// The strip across the start is two pieces, cut where the lap starts over.
		n := 0
		for _, p := range pv.Pieces {
			if p.Strip == 0 {
				n++
			}
		}
		if n != 2 {
			t.Errorf("the strip across the start is %d pieces, want 2", n)
		}
	})
	t.Run("ties go to the earliest light in the house's order", func(t *testing.T) {
		l, mp := line([][4]float64{{0, 0, 0, 4}, {1, 0, 0, 1}, {2, 0, 0, 1}, {3, 0, 0, 4}})
		pv := pathView(l, nil, &config.Mapping{Kind: config.KindAxis}, mp)
		if pv.Near.Light != 1 || pv.Far.Light != 0 {
			t.Errorf("near %d far %d, want 1 and 0", pv.Near.Light, pv.Far.Light)
		}
	})
	t.Run("where the scale starts and ends", func(t *testing.T) {
		row := [][4]float64{{0, 0, 0, 2}, {1, 0, 0, 3}, {2, 0, 0, 6}}
		for _, tc := range []struct {
			name     string
			m        *config.Mapping
			from, to float64
		}{
			{"out from a point: from 0", radial, 0, 6},
			{"across the property: from the nearest light", &config.Mapping{Kind: config.KindAxis}, 2, 6},
		} {
			l, mp := line(row)
			pv := pathView(l, nil, tc.m, mp)
			if pv.From != tc.from || pv.To != tc.to {
				t.Errorf("%s: %v to %v, want %v to %v", tc.name, pv.From, pv.To, tc.from, tc.to)
			}
		}
		// A flow whose distances go below 0 starts at its smallest.
		l, mp := line([][4]float64{{0, 0, 0, -2}, {1, 0, 0, 3}})
		if pv := pathView(l, &config.Flow{}, nil, mp); pv.From != -2 || pv.To != 3 {
			t.Errorf("a flow below 0: %v to %v, want -2 to 3", pv.From, pv.To)
		}
		// Equal ends: every light the first color.
		l, mp = line([][4]float64{{0, 0, 0, 4}, {1, 0, 0, 4}})
		pv := pathView(l, nil, &config.Mapping{Kind: config.KindAxis}, mp)
		if lv := levelsOf(t, pv); lv[0] != 0 || lv[1] != 0 || pv.From != pv.To {
			t.Errorf("equal ends: levels %v, scale %v to %v, want 0 for each and one figure", lv, pv.From, pv.To)
		}
	})
	t.Run("a light past an open route's end takes the lightest color", func(t *testing.T) {
		l, mp := line([][4]float64{{0, 0, 0, 0}, {1, 0, 0, 10}, {2, 0, 0, 12.5}})
		// An open route of two points 10 m apart: its length is 10.
		route := &config.Mapping{Kind: config.KindRoute, Closed: new(bool), Points: []config.PointRef{{X: units.Length{Value: 0}, HasZ: true}, {X: units.Length{Value: 10}, HasZ: true}}}
		pv := pathView(l, nil, route, mp)
		if pv.Laps || pv.To != 10 {
			t.Fatalf("open route: laps %v, scale to %v, want no lap and 10", pv.Laps, pv.To)
		}
		if lv := levelsOf(t, pv); lv[2] != levelTop {
			t.Errorf("12.5 m on a 10 m route: level %d, want %d (the lightest)", lv[2], levelTop)
		}
	})
	t.Run("a light the mapping leaves out is not on the path", func(t *testing.T) {
		l, mp := line([][4]float64{{0, 0, 0, 1}, {1, 0, 0, 2}}, [][4]float64{{0, 3, 0, math.NaN()}, {1, 3, 0, math.NaN()}})
		pv := pathView(l, nil, radial, mp)
		if lv := levelsOf(t, pv); lv[2] != pathOff || lv[3] != pathOff || !slices.Equal(pv.Unreached, []int{1}) {
			t.Errorf("levels %v, unreached %v: want strip 1 a hairline", lv, pv.Unreached)
		}
	})
}

// TestTheTravelViewOnTheLargeSite holds GET /views/travel on the large
// fictional site's own travels: the engine's unreached list, the lap,
// the straight-down path's ends and arrows, an open route's end, a
// definition not saved (a closed route) and the refusals.
func TestTheTravelViewOnTheLargeSite(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{site: "fictional-large", quiet: true})
	get := func(q string) (PathView, int) {
		var pv PathView
		code := r.do("GET", r.url+APIPath+"views/travel?"+q, nil, &pv)
		return pv, code
	}
	v := r.a.Current()
	l := v.Layout
	t.Run("the engine's unreached strips are hairlines whatever they carry", func(t *testing.T) {
		// yard-sweep travels the strips it doesn't reach each by itself (unreached: local), so they carry a distance.
		pv, code := get("path=yard-sweep")
		if code != 200 {
			t.Fatalf("GET: %d", code)
		}
		mp, _ := v.Mappings.Get("yard-sweep")
		if mp.Flow == nil || len(mp.Flow.Unreached) == 0 {
			t.Fatal("yard-sweep reaches every strip: the case needs one it doesn't")
		}
		lv := levelsOf(t, pv)
		carries := false
		for _, id := range mp.Flow.Unreached {
			k := slices.IndexFunc(l.Strips, func(r layout.Strip) bool { return r.ID == id })
			for i := range l.Pixels {
				if int(l.Pixels[i].Strip) == k && mp.U[i] == mp.U[i] {
					carries = true
				}
			}
			if !slices.Contains(pv.Unreached, k) {
				t.Errorf("unreached %s (%d) is not listed: %v", id, k, pv.Unreached)
			}
			for i := range l.Pixels {
				if int(l.Pixels[i].Strip) == k && lv[i] != pathOff {
					t.Fatalf("light %d of unreached %s has level %d", i, id, lv[i])
				}
			}
		}
		if !carries {
			t.Error("no unreached strip carries a distance: the case does not test the engine's list")
		}
		if pv.Start == nil || pv.From != 0 {
			t.Errorf("a roofline path: start %v, scale from %v, want its origin's pin and 0", pv.Start, pv.From)
		}
	})
	t.Run("around the tower: one lap, the lap line, two ranges across the start", func(t *testing.T) {
		pv, code := get("path=around-the-tower")
		if code != 200 || !pv.Laps || pv.Lap != 30 || pv.To != 30 || len(pv.LapLine) != 2 {
			t.Fatalf("GET %d: laps %v lap %v to %v lap line %v", code, pv.Laps, pv.Lap, pv.To, pv.LapLine)
		}
		if !slices.ContainsFunc(pv.Strips, func(s PathStrip) bool { return len(s.Ranges) == 2 }) {
			t.Error("no strip lies across where the lap starts: the rings around the tower should")
		}
	})
	t.Run("falling straight down: level strips lit together, upright ones point down, the nearest a tie to the earliest light", func(t *testing.T) {
		pv, code := get("path=falling")
		if code != 200 || pv.Start != nil || pv.Direction == nil {
			t.Fatalf("GET %d: start %v direction %v, want no pin and its direction", code, pv.Start, pv.Direction)
		}
		down, flat := 0, 0
		for _, p := range pv.Pieces {
			switch {
			case p.Arrow && p.From.Z > p.To.Z:
				down++
			case p.Arrow:
				t.Errorf("piece of strip %d points up: %+v", p.Strip, p)
			case math.Abs(p.From.Z-p.To.Z) < 0.01:
				flat++
			}
		}
		if down == 0 || flat == 0 {
			t.Errorf("%d pieces point down and %d level ones are lit together: want some of each", down, flat)
		}
		mp, _ := v.Mappings.Get("falling")
		first := -1
		for i := range mp.U {
			if mp.U[i] == mp.U[i] && l.Pixels[i].Strip >= 0 && (first < 0 || mp.U[i] < mp.U[first]) {
				first = i
			}
		}
		if pv.Near == nil || int(pv.Near.Light) != first {
			t.Errorf("nearest %v, want light %d, the first at the smallest distance", pv.Near, first)
		}
	})
	t.Run("an open route ends at its length", func(t *testing.T) {
		pv, code := get("path=fence-walk")
		if code != 200 || pv.Laps || pv.End == nil || pv.End.Distance != pv.To {
			t.Fatalf("GET %d: laps %v end %v to %v", code, pv.Laps, pv.End, pv.To)
		}
	})
	t.Run("a definition not saved: a closed route laps", func(t *testing.T) {
		def, _ := json.Marshal(map[string]any{"kind": "route", "points": []string{"fence-post-00", "fence-nw", "fence-ne"}, "closed": true, "lap": "30 m"})
		pv, code := get("def=" + url.QueryEscape(string(def)))
		if code != 200 || !pv.Laps || pv.Lap != 30 || pv.Travel != "" {
			t.Fatalf("GET %d: laps %v lap %v travel %q", code, pv.Laps, pv.Lap, pv.Travel)
		}
	})
	t.Run("refusals", func(t *testing.T) {
		if _, code := get("path=each-strip"); code != 400 {
			t.Errorf("each strip by itself: %d, want 400", code)
		}
		if _, code := get("path=nothing-here"); code != 404 {
			t.Errorf("no such travel: %d, want 404", code)
		}
		if code := r.do("GET", r.url+APIPath+"views/wiring?path=fence-run", nil, nil); code != 404 {
			t.Errorf("the Wiring view has no figures document: %d, want 404", code)
		}
	})
}
