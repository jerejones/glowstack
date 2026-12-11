// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"math"
	"net/http"
	"slices"
	"strconv"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
)

// Overlays are what the house picture can draw over the lights, each one
// read from the layout in use (and, for power, the latest frame). Values
// per light are in global light order, with null for a light the overlay
// says nothing about.
var overlays = map[string]func(api *API, v app.Snapshot, r *http.Request) (any, error){
	"wiring":   wiringOverlay,
	"travel":   travelOverlay,
	"stretch":  travelOverlay,
	"measured": measuredOverlay,
	"places":   placesOverlay,
	"power":    powerOverlay,
}

// Overlays lists the overlay names, sorted.
func Overlays() []string {
	names := make([]string, 0, len(overlays))
	for k := range overlays {
		names = append(names, k)
	}
	slices.Sort(names)
	return names
}

func (api *API) overlay(w http.ResponseWriter, r *http.Request) error {
	name := r.PathValue("overlay")
	fn, ok := overlays[name]
	if !ok {
		return errorf(http.StatusNotFound, "no overlay %q (one of %v)", name, Overlays())
	}
	v := api.app.Current()
	out, err := fn(api, v, r)
	if err != nil {
		return err
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{"overlay": name, "gen": v.Gen, "data": out})
}

// Values are numbers per light; NaN is written as null.
type Values []float32

func (vs Values) MarshalJSON() ([]byte, error) {
	b := make([]byte, 0, 8*len(vs)+2)
	b = append(b, '[')
	for i, f := range vs {
		if i > 0 {
			b = append(b, ',')
		}
		if math.IsNaN(float64(f)) || math.IsInf(float64(f), 0) {
			b = append(b, "null"...)
			continue
		}
		b = strconv.AppendFloat(b, float64(f), 'g', 5, 32)
	}
	return append(b, ']'), nil
}

// WiringStrip is how one strip is wired: its controller and output, the
// controller indexes its data runs over, and the corners it starts and
// ends at.
type WiringStrip struct {
	Strip      string `json:"strip"`
	Controller string `json:"controller"`
	Output     int    `json:"output,omitempty"`
	First      int    `json:"first"`
	Last       int    `json:"last"`
	Lights     int    `json:"lights"`
	From       string `json:"from,omitempty"`
	To         string `json:"to,omitempty"`
}

func wiringOverlay(_ *API, v app.Snapshot, _ *http.Request) (any, error) {
	l := v.Layout
	out := []WiringStrip{}
	for _, s := range l.Strips {
		ws := WiringStrip{Strip: s.ID, Controller: l.Controllers[s.Controller].ID, First: s.First, Last: s.Last, Lights: s.Count}
		if n := len(s.Stretches); n > 0 {
			ws.Last = s.Stretches[n-1].Last
		}
		if s.Config != nil {
			ws.Output = s.Config.Output
		}
		if n := len(s.Path); n > 0 {
			ws.From, ws.To = cornerID(l, s.Path[0]), cornerID(l, s.Path[n-1])
		}
		out = append(out, ws)
	}
	return out, nil
}

func cornerID(l *layout.Layout, i int) string {
	if i >= 0 && i < len(l.Corners) {
		return l.Corners[i].ID
	}
	return ""
}

// Point3 is a 3-D point in meters (house coordinates, Z up).
type Point3 struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

// PathPiece is one straight, monotone piece of strip along a travel path,
// oriented the way the pattern moves (From → To).
type PathPiece struct {
	Strip int    `json:"strip"`
	From  Point3 `json:"from"`
	To    Point3 `json:"to"`
	Mid   Point3 `json:"mid"`
	Arrow bool   `json:"arrow"`
}

// TravelGap is a gap the travel path crosses, oriented From → To.
type TravelGap struct {
	From   Point3  `json:"from"`
	To     Point3  `json:"to"`
	Length float64 `json:"length"`
}

// PathJoin is a corner where two or more strips reached by a travel meet.
type PathJoin struct {
	At       Point3  `json:"at"`
	Distance float64 `json:"distance"`
}

// TravelLight is one light at the distance a travel's scale takes it.
type TravelLight struct {
	Light    int32   `json:"light"`
	At       *Point3 `json:"at"`
	Distance float64 `json:"distance"`
}

// TravelValues is a travel's coordinate (u, meters), stretch (meters of
// strip per meter of u) at each light, and its 3-D pieces, gaps, and joins;
// its nearest and farthest lights; and, for an angular travel, the line
// from its center where each lap starts.
type TravelValues struct {
	Travel  string       `json:"travel"`
	U       Values       `json:"u" ts:"(number | null)[]"`
	Stretch Values       `json:"stretch" ts:"(number | null)[]"`
	Pieces  []PathPiece  `json:"pieces"`
	Gaps    []TravelGap  `json:"gaps"`
	Joins   []PathJoin   `json:"joins"`
	Near    *TravelLight `json:"near,omitempty"`
	Far     *TravelLight `json:"far,omitempty"`
	LapLine []Point3     `json:"lap_line,omitempty"`
}

// travelOverlay answers a saved travel (?travel=id, the default without
// one) or a definition not saved (?def=, a JSON object of mappings.yaml
// fields: the Travel paths page's moved path), solved on the layout in use.
func travelOverlay(_ *API, v app.Snapshot, r *http.Request) (any, error) {
	if raw := r.URL.Query().Get("def"); raw != "" {
		var def map[string]any
		if err := json.Unmarshal([]byte(raw), &def); err != nil {
			return nil, errorf(http.StatusBadRequest, "def is not a JSON object: %v", err)
		}
		st, err := config.ParseTravel("draft", def)
		if err != nil {
			return nil, errorf(http.StatusBadRequest, "that isn't a travel's definition: %v", err)
		}
		m, err := app.SolveTravelOn(v.Layout, st)
		if err != nil {
			return nil, errorf(http.StatusUnprocessableEntity, "%v", err)
		}
		return travelValues(v.Layout, "", m, st.Mapping), nil
	}
	id := r.URL.Query().Get("travel")
	if id == "" {
		id = v.Mappings.Default
	}
	m, ok := v.Mappings.Get(id)
	if !ok {
		return nil, errorf(http.StatusNotFound, "no travel %q", id)
	}
	return travelValues(v.Layout, m.ID, m, configMapping(v.Config, m.ID)), nil
}

// configMapping is the definition of mapping travel id (saved, or the
// config folder's), or nil for a flow or a built-in.
func configMapping(c *config.Config, id string) *config.Mapping {
	if c.Travels.Find(id) >= 0 {
		if st, err := config.ParseTravel(id, c.TravelFields(id)); err == nil {
			return st.Mapping
		}
	}
	for i := range c.Mappings {
		if c.Mappings[i].ID == id {
			return &c.Mappings[i]
		}
	}
	return nil
}

func travelValues(l *layout.Layout, id string, m *layout.Mapping, def *config.Mapping) TravelValues {
	off := make([]bool, len(l.Strips))
	hasOff := false
	if m.Flow != nil {
		for _, uid := range m.Flow.Unreached {
			for k := range l.Strips {
				if l.Strips[k].ID == uid {
					off[k] = true
					hasOff = true
				}
			}
		}
	}
	uVals := m.U
	if hasOff {
		uVals = slices.Clone(m.U)
		nan32 := float32(math.NaN())
		for i := range uVals {
			if i < len(l.Pixels) && l.Pixels[i].Strip >= 0 && off[l.Pixels[i].Strip] {
				uVals[i] = nan32
			}
		}
	}
	out := TravelValues{Travel: id, U: uVals, Stretch: m.Stretch, Pieces: []PathPiece{}, Gaps: []TravelGap{}, Joins: []PathJoin{}}
	on := func(i int) bool {
		if i < 0 || i >= len(uVals) || i >= len(l.Pixels) {
			return false
		}
		px := &l.Pixels[i]
		u := float64(uVals[i])
		return !math.IsNaN(u) && !math.IsInf(u, 0) && px.Placed && px.Strip >= 0 && !off[px.Strip]
	}
	dist := func(i int) float64 {
		x := float64(uVals[i])
		if m.Lap > 0 {
			x -= math.Floor(x/m.Lap) * m.Lap
		}
		return x
	}
	at := func(g int32) Point3 {
		p := &l.Pixels[g]
		return Point3{X: float64(p.X), Y: float64(p.Y), Z: float64(p.Z)}
	}
	for _, e := range l.Edges {
		if e.Kind != layout.EdgeStrip || e.Strip < 0 || off[e.Strip] {
			continue
		}
		var run []int32
		flush := func() {
			if len(run) >= 2 {
				length := 0.0
				for j := 1; j < len(run); j++ {
					a, b := &l.Pixels[run[j-1]], &l.Pixels[run[j]]
					dx, dy, dz := float64(b.X-a.X), float64(b.Y-a.Y), float64(b.Z-a.Z)
					length += math.Sqrt(dx*dx + dy*dy + dz*dz)
				}
				first, last := run[0], run[len(run)-1]
				df, dl := dist(int(first)), dist(int(last))
				p := PathPiece{Strip: e.Strip, From: at(first), To: at(last), Mid: at(run[len(run)/2]),
					Arrow: length > 0 && math.Abs(dl-df) >= length/10}
				if dl < df {
					p.From, p.To = p.To, p.From
				}
				out.Pieces = append(out.Pieces, p)
			}
			run = run[:0]
		}
		dir := 0
		for _, g := range e.Pixels {
			i := int(g)
			if !on(i) {
				flush()
				dir = 0
				continue
			}
			if len(run) > 0 {
				prev := int(run[len(run)-1])
				step := dist(i) - dist(prev)
				switch {
				case m.Lap > 0 && math.Abs(step) > m.Lap/2:
					flush()
					dir = 0
				case (step > 1e-6 && dir < 0) || (step < -1e-6 && dir > 0):
					flush()
					run = append(run, int32(prev))
					dir = 0
				}
				if len(run) > 0 && dir == 0 {
					if step > 1e-6 {
						dir = 1
					} else if step < -1e-6 {
						dir = -1
					}
				}
			}
			run = append(run, g)
		}
		flush()
	}
	// The ends: nearest and farthest, a tie to the earliest light.
	light := func(i int) *TravelLight {
		p := at(int32(i))
		return &TravelLight{Light: int32(i), At: &p, Distance: dist(i)}
	}
	near, far := -1, -1
	for i := range uVals {
		if on(i) {
			if near < 0 || dist(i) < dist(near) {
				near = i
			}
			if far < 0 || dist(i) > dist(far) {
				far = i
			}
		}
	}
	if near >= 0 {
		out.Near, out.Far = light(near), light(far)
	}
	if def != nil && def.Kind == config.KindAngular && def.Center != nil {
		if x, y, z, _, err := l.Point(def.Center); err == nil {
			r := 0.0
			for i := range uVals {
				if on(i) {
					r = max(r, math.Hypot(float64(l.Pixels[i].X)-x, float64(l.Pixels[i].Y)-y))
				}
			}
			a := 0.0
			if def.Angle != nil {
				a = float64(*def.Angle)
			}
			out.LapLine = []Point3{{X: x, Y: y, Z: z}, {X: x + r*math.Cos(a), Y: y + r*math.Sin(a), Z: z}}
		}
	}
	if m.Flow != nil {
		for _, e := range l.Edges {
			if e.Kind != layout.EdgeGap {
				continue
			}
			uf, ut := m.Flow.NodeU[e.From], m.Flow.NodeU[e.To]
			a, b := &l.Corners[e.From], &l.Corners[e.To]
			if math.IsNaN(uf) || math.IsNaN(ut) || !a.Placed || !b.Placed {
				continue
			}
			g := TravelGap{From: Point3{X: a.X, Y: a.Y, Z: a.Z}, To: Point3{X: b.X, Y: b.Y, Z: b.Z}, Length: e.Length}
			if ut < uf {
				g.From, g.To = g.To, g.From
			}
			out.Gaps = append(out.Gaps, g)
		}
		for ni, nd := range l.Corners {
			u := m.Flow.NodeU[ni]
			if math.IsNaN(u) || !nd.Placed || math.IsNaN(nd.X) || math.IsNaN(nd.Y) {
				continue
			}
			strips := map[int]bool{}
			for _, ei := range nd.Edges {
				e := &l.Edges[ei]
				if e.Kind == layout.EdgeStrip && !math.IsNaN(m.Flow.NodeU[e.From]) && !math.IsNaN(m.Flow.NodeU[e.To]) {
					strips[e.Strip] = true
				}
			}
			if len(strips) >= 2 {
				out.Joins = append(out.Joins, PathJoin{At: Point3{X: nd.X, Y: nd.Y, Z: nd.Z}, Distance: u})
			}
		}
	}
	return out
}

// MeasuredAnchor is one anchor of a strip: the light at a corner, and
// whether it was measured, estimated, or is the strip's end.
type MeasuredAnchor struct {
	Strip  string  `json:"strip"`
	Corner string  `json:"corner"`
	Light  int32   `json:"light"`
	At     float64 `json:"at"`
	Source string  `json:"source"`
}

func measuredOverlay(_ *API, v app.Snapshot, _ *http.Request) (any, error) {
	l := v.Layout
	out := []MeasuredAnchor{}
	for _, s := range l.Strips {
		for _, a := range s.Anchors {
			p, _ := l.PixelID(l.Controllers[a.Controller].ID, a.Index)
			out = append(out, MeasuredAnchor{Strip: s.ID, Corner: cornerID(l, a.Corner), Light: p, At: a.At, Source: a.Source})
		}
	}
	return out, nil
}

// PlaceLights are the lights of one zone, as inclusive [first, last]
// runs of global light ids.
type PlaceLights struct {
	Zone   string     `json:"zone"`
	Lights [][2]int32 `json:"lights"`
}

func placesOverlay(_ *API, v app.Snapshot, _ *http.Request) (any, error) {
	l := v.Layout
	out := []PlaceLights{}
	add := func(id string) {
		if pix, ok := zonePixels(v, id); ok {
			out = append(out, PlaceLights{Zone: id, Lights: lightRuns(pix)})
		}
	}
	for _, a := range l.Areas {
		add(a.ID)
	}
	for _, g := range v.Config.Places.Groups {
		add(g.ID)
	}
	return out, nil
}

// lightRuns are sorted ids as inclusive runs.
func lightRuns(ids []int32) [][2]int32 {
	out := [][2]int32{}
	for _, p := range ids {
		if n := len(out); n > 0 && out[n-1][1]+1 == p {
			out[n-1][1] = p
			continue
		}
		out = append(out, [2]int32{p, p})
	}
	return out
}

// PowerOverlay is the latest frame's estimate: the summary, and each
// light's scale from the power limit (1: not held back) as lights.
type PowerOverlay struct {
	Power
	Lights Values `json:"lights,omitempty" ts:"(number | null)[]"`
}

func powerOverlay(api *API, v app.Snapshot, _ *http.Request) (any, error) {
	p := api.powerSummary()
	if p == nil {
		return nil, errorf(http.StatusConflict, "no power estimate: the output stage doesn't limit power")
	}
	return PowerOverlay{Power: *p, Lights: api.lightScales(v.Layout)}, nil
}

// lightScales is each light's power scale in the latest frame, or nil.
func (api *API) lightScales(l *layout.Layout) Values {
	ls, ok := api.app.Stage().(output.LightScaler)
	if !ok {
		return nil
	}
	sc := ls.LightScales()
	if sc.Layout != l || len(sc.Class) != len(l.Pixels) {
		return nil
	}
	out := make(Values, len(sc.Class))
	for i, c := range sc.Class {
		out[i] = sc.Scale[c]
	}
	return out
}
