// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"slices"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
)

// Param is a parameter declaration as the API lists it.
type Param struct {
	Name    string   `json:"name"`
	Type    string   `json:"type"`
	Default any      `json:"default,omitempty"`
	Doc     string   `json:"doc,omitempty"`
	Enum    []string `json:"enum,omitempty"`
	Min     *float64 `json:"min,omitempty"`
	Max     *float64 `json:"max,omitempty"`
	Measure string   `json:"measure,omitempty"` // length: flow | physical
	Fields  []Param  `json:"fields,omitempty"`  // list: fields of each element
}

// Effect is an effect definition as the API lists it.
type Effect struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Coords   []string `json:"coords"`
	Stateful bool     `json:"stateful,omitempty"`
	Show     bool     `json:"show,omitempty"` // draws on the site's own areas, so it has no strip sprite
	Params   []Param  `json:"params"`
	WLED     *WLED    `json:"wled,omitempty"`
}

// WLED is an effect's WLED binding.
type WLED struct {
	FX       int       `json:"fx"`
	Name     string    `json:"name"`
	Bindings []Binding `json:"bindings,omitempty"`
}

// Binding maps a WLED control to a parameter.
type Binding struct {
	Slider string `json:"slider"`
	Param  string `json:"param"`
	Curve  string `json:"curve,omitempty"`
	Min    any    `json:"min,omitempty"`
	Max    any    `json:"max,omitempty"`
}

func toParams(ps []render.Param) []Param {
	out := make([]Param, len(ps))
	for i, p := range ps {
		out[i] = Param{Name: p.Name, Type: string(p.Type), Default: p.Default, Doc: p.Doc, Enum: p.Enum,
			Min: p.Min, Max: p.Max, Fields: toParams(p.Fields)}
		if p.Type == render.TLength {
			out[i].Measure = string(p.Measure)
			if p.Measure == "" {
				out[i].Measure = string(render.MeasureFlow)
			}
		}
		if len(out[i].Fields) == 0 {
			out[i].Fields = nil
		}
	}
	return out
}

func toEffect(d *render.Def) Effect {
	e := Effect{ID: d.ID, Name: d.Name, Stateful: d.Stateful, Show: d.Extra != nil, Params: toParams(d.Params), Coords: []string{}}
	for _, c := range []struct {
		bit  render.Coords
		name string
	}{{render.CoordU, "u"}, {render.CoordXY, "xy"}, {render.CoordIndex, "index"}} {
		if d.Coords&c.bit != 0 {
			e.Coords = append(e.Coords, c.name)
		}
	}
	if w := d.WLED; w != nil {
		e.WLED = &WLED{FX: w.FX, Name: w.Name}
		for _, b := range w.Bindings {
			e.WLED.Bindings = append(e.WLED.Bindings, Binding{Slider: string(b.Slider), Param: b.Param, Curve: string(b.Curve), Min: b.Min, Max: b.Max})
		}
	}
	return e
}

// Palette is a palette as the API lists it.
type Palette struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	WLED        *int    `json:"wled,omitempty"` // WLED palette id
	Stops       [][]any `json:"stops"`          // [position, "#rrggbb"]
	Interpolate string  `json:"interpolate"`    // linear | step
	Wrap        bool    `json:"wrap"`
}

// Health is the stable wrapper shared by status and controller listings,
// with the frame loop's measured rate.
type Health struct {
	Controllers map[string]ControllerStatus `json:"controllers"`
	FPS         float64                     `json:"fps"`
}

// ControllerStatus is a controller's health, and whether it is marked as
// switched off on purpose (library.yaml's places.expected_off).
type ControllerStatus struct {
	output.ControllerHealth
	ExpectedOff bool `json:"expected_off,omitempty"`
}

// health asks the output sink, then the stage, and fills unmonitored ids
// from the same layout snapshot used by the enclosing response.
func (api *API) health(v app.Snapshot) Health {
	var reported map[string]output.ControllerHealth
	if h := api.app.HealthReporter(); h != nil {
		reported = h.Health()
	}
	h := Health{Controllers: make(map[string]ControllerStatus, len(v.Layout.Controllers)), FPS: round(api.app.Stats().FPS, 0)}
	for _, c := range v.Layout.Controllers {
		h.Controllers[c.ID] = ControllerStatus{ControllerHealth: reported[c.ID], ExpectedOff: slices.Contains(v.Config.Places.ExpectedOff, c.ID)}
	}
	return h
}
