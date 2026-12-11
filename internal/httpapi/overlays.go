// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"math"
	"net/http"
	"slices"
	"strconv"

	"github.com/jerejones/glowstack/internal/app"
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

// TravelValues is a travel's coordinate (u, meters) and stretch (meters
// of strip per meter of u) at each light.
type TravelValues struct {
	Travel  string `json:"travel"`
	U       Values `json:"u" ts:"(number | null)[]"`
	Stretch Values `json:"stretch" ts:"(number | null)[]"`
}

func travelOverlay(_ *API, v app.Snapshot, r *http.Request) (any, error) {
	id := r.URL.Query().Get("travel")
	if id == "" {
		id = v.Mappings.Default
	}
	m, ok := v.Mappings.Get(id)
	if !ok {
		return nil, errorf(http.StatusNotFound, "no travel %q", id)
	}
	return TravelValues{Travel: m.ID, U: m.U, Stretch: m.Stretch}, nil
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
