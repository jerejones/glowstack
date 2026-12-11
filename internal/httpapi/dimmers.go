// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/units"
)

// Dimmers: the whole-house dimmer (master) and each zone's.
//
//	GET /api/v1/dimmers   {master, zones, power}
//	PUT /api/v1/dimmers   {"master": 0.5, "zones": {"porch": "30%"}, "drag_id": "…"}
//
// A level is a number 0–1 or a percentage string. Every level given is
// set, or none. Writes with the same drag_id one after another are one
// undo step.

// DimmersReply is the dimmers as the API shows them.
type DimmersReply struct {
	Master float64            `json:"master"`
	Zones  map[string]float64 `json:"zones"`
	// OnLevels is, per zone with a WLED device, the level turning it on
	// goes to (never 0; 1 until it is first dimmed).
	OnLevels map[string]float64 `json:"on_levels,omitempty"`
	// LastLit is, per zone, the level raising it from 0 goes back to: what
	// it had before it was last set to 0, or 1.
	LastLit map[string]float64 `json:"last_lit"`
	Power   *Power             `json:"power,omitempty"`
}

// Power is the estimated current of the latest frame, from the output
// pipeline's power limiter.
type Power struct {
	// Scale is the lowest scale the limiter applied to any light (1: none
	// held back).
	Scale float64 `json:"scale"`
	// DrawnMA is the whole house's estimated current after limiting, and
	// RequestedMA before.
	DrawnMA     float64           `json:"drawn_ma"`
	RequestedMA float64           `json:"requested_ma"`
	Controllers []ControllerPower `json:"controllers"`
}

// ControllerPower is one controller's estimate.
type ControllerPower struct {
	ID          string  `json:"id"`
	MaxMA       float64 `json:"max_ma"` // 0: no limit
	RequestedMA float64 `json:"requested_ma"`
	DrawnMA     float64 `json:"drawn_ma"`
	// Known is false when the controller has no LED current set, so the
	// figures mean nothing.
	Known bool `json:"known"`
	// Held is true when its limit holds its lights back.
	Held    bool          `json:"held"`
	Outputs []OutputPower `json:"outputs"`
}

// OutputPower is one output's estimate. FullMA is what it would draw with
// every light fully on (0: not known).
type OutputPower struct {
	Output      int     `json:"output"`
	MaxMA       float64 `json:"max_ma"` // 0: no limit
	DrawnMA     float64 `json:"drawn_ma"`
	RequestedMA float64 `json:"requested_ma"`
	FullMA      float64 `json:"full_ma"`
	Held        bool    `json:"held"`
}

// held says a limit asks its lights for less than all of their brightness.
func held(m output.MeterReport) bool { return m.MaxMA > 0 && m.Need < 0.999 }

// fullOn is what output n of controller id draws with every light fully on, or 0.
func fullOn(cfg *config.Config, id string, n int) float64 {
	c, ok := cfg.Controller(id)
	if !ok || !c.Power.KnowsCurrent() {
		return 0
	}
	ma := c.Power.LedMA
	light := ma.R + ma.G + ma.B
	if c.Channels == "rgbw" {
		light += ma.W
	}
	for _, o := range c.Outputs {
		if o.Number == n {
			return float64(o.Count) * (light + ma.Idle)
		}
	}
	return 0
}

// power is the pipeline's latest report, nil when the stage makes none.
func (api *API) power() (output.PowerReport, bool) {
	pr, ok := api.app.Stage().(output.PowerReporter)
	if !ok {
		return output.PowerReport{}, false
	}
	return pr.Power(), true
}

func (api *API) powerSummary() *Power {
	rep, ok := api.power()
	if !ok {
		return nil
	}
	return powerSummary(rep, api.app.Current().Config)
}

// powerSummary is a power report as the API gives it: each controller's
// figures and, under it, its outputs'.
func powerSummary(rep output.PowerReport, cfg *config.Config) *Power {
	p := &Power{Scale: round(rep.Scale, 4), Controllers: []ControllerPower{}}
	for _, c := range rep.Controllers {
		cp := ControllerPower{ID: c.Controller, MaxMA: c.MaxMA, RequestedMA: round(c.RequestedMA, 1), DrawnMA: round(c.DrawnMA, 1),
			Known: c.Known, Held: held(c), Outputs: []OutputPower{}}
		for _, o := range rep.Outputs {
			if o.Controller == c.Controller {
				cp.Outputs = append(cp.Outputs, OutputPower{Output: o.Output, MaxMA: o.MaxMA, DrawnMA: round(o.DrawnMA, 1), RequestedMA: round(o.RequestedMA, 1),
					FullMA: round(fullOn(cfg, o.Controller, o.Output), 1), Held: held(o)})
			}
		}
		p.Controllers = append(p.Controllers, cp)
		if c.Known {
			p.DrawnMA += c.DrawnMA
			p.RequestedMA += c.RequestedMA
		}
	}
	p.DrawnMA, p.RequestedMA = round(p.DrawnMA, 1), round(p.RequestedMA, 1)
	return p
}

func (api *API) dimmersReply() DimmersReply {
	b := api.app.Brightness()
	on := map[string]float64{}
	remembered := api.app.WLEDOnLevels()
	for _, z := range api.app.Current().Config.Zones {
		if z.Device.Name != "" {
			v, ok := remembered[z.ID]
			if !ok {
				v = 1
			}
			on[z.ID] = v
		}
	}
	lit := map[string]float64{}
	for id := range b.Zones {
		if v, ok := api.app.LastLit(id); ok {
			lit[id] = v
		} else {
			lit[id] = 1
		}
	}
	return DimmersReply{Master: b.Master, Zones: b.Zones, OnLevels: on, LastLit: lit, Power: api.powerSummary()}
}

func (api *API) dimmers(w http.ResponseWriter, r *http.Request) error {
	return httpserver.WritePrettyJSON(w, http.StatusOK, api.dimmersReply())
}

// setDimmers is PUT /api/v1/dimmers.
func (api *API) setDimmers(w http.ResponseWriter, r *http.Request) error {
	body, err := readJSON(r)
	if err != nil {
		return err
	}
	var changes []app.DimmerChange
	var dragID string
	for k, raw := range body {
		switch k {
		case "master":
			v, err := level(raw)
			if err != nil {
				return errorf(http.StatusBadRequest, "master: %v", err)
			}
			changes = append(changes, app.DimmerChange{Level: v})
		case "zones":
			var m map[string]json.RawMessage
			if err := json.Unmarshal(raw, &m); err != nil {
				return errorf(http.StatusBadRequest, `zones: want {"zone-id": 0.5, …}`)
			}
			cfg := api.app.Current().Config
			for z, raw := range m {
				v, err := level(raw)
				if err != nil {
					return errorf(http.StatusBadRequest, "zones.%s: %v", z, err)
				}
				if !hasZone(cfg, z) {
					return errorf(http.StatusBadRequest, "no zone %q", z)
				}
				changes = append(changes, app.DimmerChange{Zone: z, Level: v})
			}
		case "drag_id":
			if err := json.Unmarshal(raw, &dragID); err != nil {
				return errorf(http.StatusBadRequest, "drag_id: want a string")
			}
		default:
			return errorf(http.StatusBadRequest, "unknown field %q (fields: master, zones, drag_id)", k)
		}
	}
	if len(changes) > 0 {
		if err := api.app.Undoable(dragID, "dimmers", func() error {
			_, err := api.app.SetDimmers(httpserver.Source(r), changes, nil)
			return err
		}); err != nil {
			return invalid(err)
		}
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, api.dimmersReply())
}

// level parses a dimmer level: a number 0–1 or a percentage ("50%").
func level(raw json.RawMessage) (float64, error) {
	var x any
	if err := json.Unmarshal(raw, &x); err != nil {
		return 0, err
	}
	var v float64
	switch x := x.(type) {
	case float64:
		v = x
	case string:
		f, err := units.ParseFraction(x)
		if err != nil {
			return 0, err
		}
		v = float64(f)
	default:
		return 0, errors.New(`want a number 0–1 or a percentage such as "50%"`)
	}
	if v < 0 || v > 1 || math.IsNaN(v) {
		return 0, errors.New("brightness must be 0–1")
	}
	return v, nil
}
