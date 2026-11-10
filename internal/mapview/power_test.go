// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package mapview

import (
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
)

func TestPowerWithoutLEDCurrentIsUnknown(t *testing.T) {
	limitOnly := &config.Controller{Power: &config.Power{MaxMA: 5000}}
	set := &config.Controller{Power: &config.Power{LedMA: config.LedMA{R: 12}}}
	l := &layout.Layout{Controllers: []layout.Controller{
		{ID: "bare", Pixels: 1, Config: &config.Controller{}},
		{ID: "limit-only", Pixels: 1, Base: 1, Config: limitOnly},
		{ID: "set", Pixels: 1, Base: 2, Config: set},
	}}
	est := frames.EstimatePower(l, render.NewBuffer(3))
	for i, want := range []bool{false, false, true} {
		if est[i].Known != want {
			t.Errorf("%s: known = %v, want %v", est[i].Controller, est[i].Known, want)
		}
	}
	totals := controllerTotals(l.Controllers, est)
	if totals[0].Known || totals[1].Known || !totals[2].Known || totals[1].MaxMA != 5000 {
		t.Errorf("totals %+v", totals)
	}
	if st := FromStage(output.PowerReport{Outputs: []output.MeterReport{{Controller: "bare", Output: 1}}}); st.Outputs[0].Known {
		t.Errorf("the stage's report must carry unknown through: %+v", st.Outputs[0])
	}
}
