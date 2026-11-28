// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"encoding/base64"
	"encoding/json"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/layout"
)

// The Travel and Stretch views' figures (slices W5a, W5b; decision W5a.1
// in docs/architecture.md). GET /views/travel and /views/stretch answer
// the same document, PathView, for one path: a saved travel (?path=id) or
// a definition not saved (?def=, a JSON object, the Travel paths page's
// moved path). It reads the engine's solved mapping, the distance (U) and
// the stretch at each light, and changes nothing. What it works out is
// how the view draws those figures:
//
//   - the scale's ends, by how the path travels (from 0 along the
//     roofline and out from a point, from the nearest light across the
//     property, 0 to the length on an open route, 0 to one lap on a path
//     that laps); a distance past the end takes the end's color, and on a
//     path that laps a distance is taken within one lap;
//   - which strips are on the path: the engine's own list of unreached
//     strips is hairlines whatever distance they carry;
//   - each strip's straight parts, cut where the distance turns or a lap
//     starts over, each with an arrow where the distance changes along it
//     by a tenth of its length or more;
//   - each strip's ranges (two across where a lap starts), its stretch,
//     and how its data runs against the path;
//   - the marks: the pin, the nearest and farthest lights (a tie goes to
//     the earliest light in the house's order), an open route's end, the lap
//     line around the house, a roofline's gaps and joins.

// pathOff is a light not on the path, in PathView.Levels and Steps.
const pathOff = 255

// levelTop is the lighter end of the scale in PathView.Levels.
const levelTop = 250

// stretchSteps are the stretch steps' upper bounds: under ×0.5, ×0.5 to
// ×0.8, ×0.8 to ×1.25, ×1.25 to ×2, over ×2 (each 1.6 times the last).
var stretchSteps = [4]float64{0.5, 0.8, 1.25, 2}

// stretchStep is a stretch's step, 0 to 4.
func stretchStep(s float64) uint8 {
	switch {
	case s < stretchSteps[0]:
		return 0
	case s < stretchSteps[1]:
		return 1
	case s <= stretchSteps[2]:
		return 2
	case s <= stretchSteps[3]:
		return 3
	}
	return 4
}

// viewsPath is GET /views/{view} for the Travel and Stretch views.
func (u *ui) viewsPath(w http.ResponseWriter, r *http.Request) {
	view := r.PathValue("view")
	if view != "travel" && view != "stretch" {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no figures document for the view " + strconv.Quote(view) + ".",
			Fix: "The Travel and Stretch views read one; the others draw from the site and the Workshop's topics."})
		return
	}
	g := u.forGen(w, r)
	if g == nil {
		return
	}
	q := r.URL.Query()
	v, id := g.view, q.Get("path")
	var mp *layout.Mapping
	var f *config.Flow
	var m *config.Mapping
	switch {
	case id != "":
		got, ok := v.Mappings.Get(id)
		if !ok || !slices.Contains(listedTravels(v.Config), id) {
			writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no travel " + strconv.Quote(id) + "."})
			return
		}
		mp = got
		for i := range v.Config.Flows {
			if v.Config.Flows[i].ID == id {
				f = &v.Config.Flows[i]
			}
		}
		for i := range v.Config.Mappings {
			if v.Config.Mappings[i].ID == id {
				m = &v.Config.Mappings[i]
			}
		}
		if (f == nil && m == nil) || !isPath(defKind(v.Config, id, mp)) || v.Mappings.Fallback(id) != "" {
			writeError(w, http.StatusBadRequest, ErrorDetail{Code: "not_a_path", Text: travelName(v.Config, id) + " is not a path, so it has no distances to show.",
				Fix: "Choose a path: along the roofline, a drawn route, around the house, out from a point or across the property."})
			return
		}
	default:
		raw := q.Get("def")
		if len(raw) > maxPathDef {
			writeError(w, http.StatusRequestEntityTooLarge, ErrorDetail{Code: "too_large", Text: "A travel's definition is at most " + strconv.Itoa(maxPathDef) + " bytes."})
			return
		}
		var def map[string]any
		if err := json.Unmarshal([]byte(raw), &def); err != nil || len(def) == 0 {
			writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "Name a travel (path) or give its definition (def, a JSON object)."})
			return
		}
		st, err := config.ParseTravel("draft", def)
		if err != nil {
			writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "That isn't a travel's definition: " + err.Error() + "."})
			return
		}
		f, m = st.Flow, st.Mapping
		kind := config.KindFlow
		if m != nil {
			kind = m.Kind
		}
		if !isPath(kind) {
			writeError(w, http.StatusBadRequest, ErrorDetail{Code: "not_a_path", Text: "That travel is not a path, so it has no distances to show."})
			return
		}
		mp, err = app.SolveTravelOn(v.Layout, st)
		if err != nil {
			writeError(w, http.StatusUnprocessableEntity, ErrorDetail{Code: "doesnt_fit", Text: "That travel doesn't fit the house: " + strings.TrimPrefix(err.Error(), app.ErrTravelFit.Error()+": ") + "."})
			return
		}
	}
	pv := pathView(v.Layout, f, m, mp)
	pv.Gen, pv.Travel = v.Gen, id
	_ = httpserver.WriteJSON(w, http.StatusOK, pv)
}

// pathView works out what the Travel and Stretch views draw for a path
// defined as flow f or mapping m (one of the two), solved as mp.
func pathView(l *layout.Layout, f *config.Flow, m *config.Mapping, mp *layout.Mapping) PathView {
	h := handleFor(l, f, m, mp)
	pv := PathView{Kind: config.KindFlow, Strips: []PathStrip{}, Unreached: []int{}, Pieces: []PathPiece{}, Gaps: []TravelGap{}, Joins: []PathJoin{}}
	if m != nil {
		pv.Kind = m.Kind
	}
	n := len(l.Pixels)
	// Which strips the path reaches: the engine's list of unreached strips is not on it, whatever it carries.
	off := make([]bool, len(l.Runs))
	if mp.Flow != nil {
		for _, id := range mp.Flow.Unreached {
			for k := range l.Runs {
				if l.Runs[k].ID == id {
					off[k] = true
				}
			}
		}
	}
	on := func(i int) bool {
		u := mp.U[i]
		px := &l.Pixels[i]
		return u == u && px.Run >= 0 && !off[px.Run] && !math.IsInf(float64(u), 0)
	}
	// Laps, and the scale's ends.
	switch {
	case pv.Kind == config.KindAngular:
		pv.Laps, pv.Lap = true, h.Lap
		if pv.Lap <= 0 {
			pv.Lap = 10
		}
	case pv.Kind == config.KindRoute && h.Closed:
		pv.Laps, pv.Lap = true, h.Lap
	}
	d := make([]float64, n) // each light's distance as the scale takes it
	lo, hi := math.Inf(1), math.Inf(-1)
	for i := range n {
		if !on(i) {
			continue
		}
		x := float64(mp.U[i])
		if pv.Laps && pv.Lap > 0 {
			x -= math.Floor(x/pv.Lap) * pv.Lap
		}
		d[i] = x
		lo, hi = min(lo, x), max(hi, x)
	}
	switch {
	case math.IsInf(lo, 1):
		// Nothing on the path.
	case pv.Laps:
		pv.From, pv.To = 0, pv.Lap
	case pv.Kind == config.KindAxis:
		pv.From, pv.To = lo, hi
	case pv.Kind == config.KindRoute:
		pv.From, pv.To = min(0, lo), h.Lap
	default: // along the roofline, out from a point
		pv.From, pv.To = min(0, lo), hi
	}
	levels, steps := make([]byte, n), make([]byte, n)
	for i := range n {
		if !on(i) {
			levels[i], steps[i] = pathOff, pathOff
			continue
		}
		lv := 0.0
		if pv.To > pv.From {
			lv = (d[i] - pv.From) / (pv.To - pv.From) * levelTop
		}
		levels[i] = byte(math.Round(math.Max(0, math.Min(levelTop, lv))))
		s := float64(mp.Stretch[i])
		st := stretchStep(s)
		steps[i] = st
		dl := float64(l.Pixels[i].Dl)
		pv.Meters[st] += dl
		pv.Length += dl
	}
	pv.Levels = base64.StdEncoding.EncodeToString(levels)
	pv.Steps = base64.StdEncoding.EncodeToString(steps)
	pv.Even = true
	for i := range n {
		if on(i) && math.Abs(float64(mp.Stretch[i])-1) > 1e-3 {
			pv.Even = false
			break
		}
	}
	// The ends: nearest and farthest as the scale takes them, a tie to the earliest light in the house's order.
	near, far := -1, -1
	for i := range n {
		if !on(i) {
			continue
		}
		if near < 0 || d[i] < d[near] {
			near = i
		}
		if far < 0 || d[i] > d[far] {
			far = i
		}
	}
	pv.Near, pv.Far = viewLight(l, near, d), viewLight(l, far, d)
	// Pieces: each straight part of a strip (an edge), cut where the distance turns or a lap starts over.
	type stripAcc struct {
		vals         []float64
		sLo, sHi     float64
		with, agains int
		pieces       int
		first        float64
		last         int  // the last light of it seen, in the house's order
		wrapped      bool // two of its lights side by side lie across where a lap starts
	}
	acc := map[int]*stripAcc{}
	for _, e := range l.Edges {
		if e.Kind != layout.Strip || e.Run < 0 || off[e.Run] {
			continue
		}
		var run []int32
		flush := func() {
			if p, ok := piece(l, d, run); ok {
				p.Strip = e.Run
				pv.Pieces = append(pv.Pieces, p)
				a := acc[e.Run]
				if p.Arrow {
					// Data runs the way the global ids rise.
					first, last := run[0], run[len(run)-1]
					if (d[last] > d[first]) == (last > first) {
						a.with++
					} else {
						a.agains++
					}
				}
				a.pieces++
			}
			run = run[:0]
		}
		dir := 0 // the way the distance is going along this part: +1, -1, or 0 not known yet
		for _, g := range e.Pixels {
			i := int(g)
			if !on(i) || !l.Pixels[i].HasPlan() {
				flush()
				dir = 0
				continue
			}
			if acc[e.Run] == nil {
				acc[e.Run] = &stripAcc{sLo: math.Inf(1), sHi: math.Inf(-1)}
			}
			if len(run) > 0 {
				prev := int(run[len(run)-1])
				step := d[i] - d[prev]
				switch {
				case pv.Laps && math.Abs(step) > pv.Lap/2:
					// A lap starts over here.
					flush()
					dir = 0
				case step > 1e-6 && dir < 0, step < -1e-6 && dir > 0:
					// The distance turns: the turning light ends this piece and starts the next.
					flush()
					run = append(run, int32(prev))
					dir = 0
				}
				if len(run) > 0 && dir == 0 {
					switch {
					case step > 1e-6:
						dir = 1
					case step < -1e-6:
						dir = -1
					}
				}
			}
			run = append(run, g)
		}
		flush()
	}
	// Every light of a strip on the path: its ranges and its stretch.
	for i := range n {
		if !on(i) {
			continue
		}
		k := int(l.Pixels[i].Run)
		a := acc[k]
		if a == nil {
			a = &stripAcc{sLo: math.Inf(1), sHi: math.Inf(-1)}
			acc[k] = a
		}
		if pv.Laps && len(a.vals) > 0 && i == a.last+1 && math.Abs(d[i]-d[a.last]) > pv.Lap/2 {
			a.wrapped = true
		}
		a.last = i
		a.vals = append(a.vals, d[i])
		s := float64(mp.Stretch[i])
		a.sLo, a.sHi = min(a.sLo, s), max(a.sHi, s)
	}
	for k := range l.Runs {
		a := acc[k]
		if a == nil || len(a.vals) == 0 {
			pv.Unreached = append(pv.Unreached, k)
			continue
		}
		ps := PathStrip{Strip: k, Ranges: ranges(a.vals, a.wrapped, pv.Lap), Stretch: [2]float64{round3(a.sLo), round3(a.sHi)}}
		switch {
		case a.with > 0 && a.agains > 0:
			ps.Runs = "both"
		case a.with > 0:
			ps.Runs = "with"
		case a.agains > 0:
			ps.Runs = "against"
		default:
			ps.Runs = "together"
		}
		a.first = slices.Min(a.vals)
		pv.Strips = append(pv.Strips, ps)
	}
	slices.SortStableFunc(pv.Strips, func(x, y PathStrip) int {
		return cmp.Or(cmp.Compare(acc[x.Strip].first, acc[y.Strip].first), cmp.Compare(x.Strip, y.Strip))
	})
	// The marks.
	if h.Start != nil && h.Start.At != nil && pv.Kind != config.KindAxis {
		pv.Start = h.Start.At
	}
	switch pv.Kind {
	case config.KindRoute:
		if len(h.Points) > 0 && h.Points[0].At != nil {
			pv.Start = h.Points[0].At
		}
		if !pv.Laps && len(h.Points) > 0 && h.Points[len(h.Points)-1].At != nil {
			pv.End = &TravelLight{Light: -1, Distance: h.Lap, At: h.Points[len(h.Points)-1].At}
		}
	case config.KindAxis:
		pv.Direction = h.Direction
	case config.KindAngular:
		if pv.Start != nil {
			c := *pv.Start
			r := 0.0
			for i := range n {
				if px := &l.Pixels[i]; on(i) && px.HasPlan() {
					r = max(r, math.Hypot(float64(px.X)-c.X, float64(px.Y)-c.Y))
				}
			}
			a := h.Angle * math.Pi / 180
			sy := 1.0
			if !l.HasScene() {
				sy = -1 // plan y points down
			}
			pv.LapLine = []Point{c, {X: c.X + r*math.Cos(a), Y: c.Y + sy*r*math.Sin(a), Z: c.Z}}
		}
	case config.KindFlow:
		fp := flowPath(l, mp)
		for _, g := range fp.Gaps {
			pv.Gaps = append(pv.Gaps, g)
		}
		pv.Joins = joins(l, mp)
	}
	return pv
}

// piece is the part of a strip run (global ids along it, the distance
// one way along them) as a PathPiece, oriented the way the pattern moves;
// false for a part of fewer than two lights.
func piece(l *layout.Layout, d []float64, run []int32) (PathPiece, bool) {
	if len(run) < 2 {
		return PathPiece{}, false
	}
	at := func(g int32) Point {
		p := &l.Pixels[g]
		return Point{X: float64(p.X), Y: float64(p.Y), Z: float64(p.Z)}
	}
	length := 0.0
	for j := 1; j < len(run); j++ {
		a, b := &l.Pixels[run[j-1]], &l.Pixels[run[j]]
		length += math.Sqrt(sq(float64(b.X-a.X)) + sq(float64(b.Y-a.Y)) + sq(float64(b.Z-a.Z)))
	}
	first, last := run[0], run[len(run)-1]
	change := math.Abs(d[last] - d[first])
	p := PathPiece{From: at(first), To: at(last), Mid: at(run[len(run)/2]), Arrow: length > 0 && change >= length/10}
	if d[last] < d[first] {
		p.From, p.To = p.To, p.From
	}
	return p, true
}

func sq(x float64) float64 { return x * x }

// round3 is x to three decimals, the precision a stretch is read at.
func round3(x float64) float64 { return math.Round(x*1000) / 1000 }

// ranges are a strip's distances as one range, or, where two of its
// lights side by side lie across where a lap starts (wrapped), two: from
// its lights just before the lap's end to the lap, then from 0 (the
// higher first), split at the largest gap between its distances.
func ranges(vals []float64, wrapped bool, lap float64) [][2]float64 {
	v := slices.Clone(vals)
	slices.Sort(v)
	lo, hi := v[0], v[len(v)-1]
	if wrapped && lap > 0 && len(v) > 1 {
		gap, at := (lo+lap)-hi, -1 // the gap through the lap's start
		for j := 1; j < len(v); j++ {
			if g := v[j] - v[j-1]; g > gap {
				gap, at = g, j
			}
		}
		if at > 0 {
			return [][2]float64{{v[at], lap}, {0, v[at-1]}}
		}
	}
	return [][2]float64{{lo, hi}}
}

// viewLight is light i at the distance the scale takes, or nil.
func viewLight(l *layout.Layout, i int, d []float64) *TravelLight {
	if i < 0 {
		return nil
	}
	t := &TravelLight{Light: int32(i), Distance: d[i]}
	if p := l.Pixels[i]; p.HasPlan() {
		t.At = &Point{X: float64(p.X), Y: float64(p.Y), Z: float64(p.Z)}
	}
	return t
}

// joins are the nodes of a path along the roofline where two strips the
// path reaches meet, each at the distance the path reaches it.
func joins(l *layout.Layout, mp *layout.Mapping) []PathJoin {
	out := []PathJoin{}
	if mp.Flow == nil {
		return out
	}
	for ni, nd := range l.Nodes {
		u := mp.Flow.NodeU[ni]
		if math.IsNaN(u) || nd.Plan < 0 || math.IsNaN(nd.X) || math.IsNaN(nd.Y) {
			continue
		}
		runs := map[int]bool{}
		for _, ei := range nd.Edges {
			e := &l.Edges[ei]
			if e.Kind == layout.Strip && !math.IsNaN(mp.Flow.NodeU[e.From]) && !math.IsNaN(mp.Flow.NodeU[e.To]) {
				runs[e.Run] = true
			}
		}
		if len(runs) >= 2 {
			out = append(out, PathJoin{At: Point{X: nd.X, Y: nd.Y, Z: nd.Z}, Distance: u})
		}
	}
	return out
}
