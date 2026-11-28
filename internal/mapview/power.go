// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package mapview

import (
	"net/http"

	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
)

// PowerReport is what the output stage knows about power limiting, for
// the house frames it sent (never the preview). FromStage converts the
// default stage's output.PowerReport; Options.Power supplies it.
type PowerReport struct {
	// Scale is the lowest limit scale applied to any pixel in the latest
	// frame (1 = not limiting).
	Scale float64 `json:"scale"`
	// Group is the power policy's limit group (glowstack.yaml power.group).
	Group string `json:"group,omitempty"`
	// Outputs are the stage's own current figures per output, after
	// limiting; Controllers are the controller totals.
	Outputs     []OutputPower `json:"outputs,omitempty"`
	Controllers []OutputPower `json:"controllers,omitempty"`
}

// FromStage converts the output stage's report.
func FromStage(r output.PowerReport) *PowerReport {
	out := &PowerReport{Scale: r.Scale, Group: r.Group}
	conv := func(ms []output.MeterReport) []OutputPower {
		var ps []OutputPower
		for _, m := range ms {
			ps = append(ps, OutputPower{Controller: m.Controller, Output: m.Output, MA: m.DrawnMA, MaxMA: m.MaxMA,
				RequestedMA: m.RequestedMA, Need: m.Need, Applied: m.Applied, Known: m.Known})
		}
		return ps
	}
	out.Outputs, out.Controllers = conv(r.Outputs), conv(r.Controllers)
	return out
}

type powerJSON struct {
	Frame    uint32        `json:"frame"`
	Preview  bool          `json:"preview"`
	Estimate []OutputPower `json:"estimate"`
	Totals   []ctrlPower   `json:"controllers"`
	Stage    *PowerReport  `json:"stage"` // null: the output stage doesn't report yet
}

type ctrlPower struct {
	Controller string  `json:"controller"`
	MA         float64 `json:"ma"`
	MaxMA      float64 `json:"max_ma,omitempty"`
	// Known is false when no LED current is set, so MA means nothing.
	Known bool `json:"known"`
}

// controllerTotals sums the outputs' estimates for each controller.
func controllerTotals(controllers []layout.Controller, power []OutputPower) []ctrlPower {
	totals := []ctrlPower{}
	for _, c := range controllers {
		t := ctrlPower{Controller: c.ID, Known: c.Config.Power.KnowsCurrent()}
		if c.Config.Power != nil {
			t.MaxMA = c.Config.Power.MaxMA
		}
		for _, o := range power {
			if o.Controller == c.ID {
				t.MA += o.MA
			}
		}
		totals = append(totals, t)
	}
	return totals
}

func (m *Map) handlePower(w http.ResponseWriter, r *http.Request) {
	show, ok := showParam(w, r)
	if !ok {
		return
	}
	m.touch(show)
	s, _ := m.latest(show)
	out := powerJSON{Estimate: []OutputPower{}, Totals: []ctrlPower{}}
	if s != nil {
		out.Frame, out.Preview, out.Estimate = s.Seq, s.Preview, s.Power
		out.Totals = controllerTotals(m.state().Layout.Controllers, s.Power)
	}
	if m.opts.Power != nil {
		out.Stage = m.opts.Power()
	}
	_ = httpserver.WriteJSON(w, http.StatusOK, out)
}
