// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/output"
)

// FX3a review 1, M4: what Health says is lit (LitAt) and what a strip's
// card says (Measured of its StripRecord) read the same samples by the
// same rule. A look that flashes, sampled lit and then dark at one house
// version, is lit in both; a version the window has no sample of is not
// known in both.
func TestLitAtAgreesWithAStripsClaim(t *testing.T) {
	ver := app.HouseVersion{Gen: 1, Stack: 1}
	other := app.HouseVersion{Gen: 1, Stack: 2}
	sample := func(v app.HouseVersion, lit ...bool) *Sample {
		return &Sample{snap: &Snap{ver: v, capture: &output.Capture{}}, start: make([]int32, len(lit)+1), litPre: lit, litPost: lit}
	}
	lights := []int32{0, 1}
	for _, tc := range []struct {
		name string
		w    Window
		lit  []bool // nil: not known
	}{
		{"steady", Window{sample(ver, true, false), sample(ver, true, false)}, []bool{true, false}},
		{"a look that flashes, newest dark", Window{sample(ver, false, false), sample(ver, true, false)}, []bool{true, false}},
		{"dark", Window{sample(ver, false, false), sample(ver, false, false)}, []bool{false, false}},
		{"lit at another version only (a look taken off)", Window{sample(other, true, true)}, nil},
		{"no sample", nil, nil},
	} {
		got := tc.w.LitAt(ver)
		if (got == nil) != (tc.lit == nil) {
			t.Errorf("%s: LitAt %v, want %v", tc.name, got, tc.lit)
			continue
		}
		card := Measured(tc.w.Strip(ver, lights), ver, nil)
		if tc.lit == nil {
			if card.Known() {
				t.Errorf("%s: the card's claim is known; Health's is not", tc.name)
			}
			continue
		}
		n := 0
		for k, want := range tc.lit {
			if got[k] != want {
				t.Errorf("%s: light %d lit %v, want %v", tc.name, k, got[k], want)
			}
			if want {
				n++
			}
		}
		if card.Lit() != n {
			t.Errorf("%s: the card says %d lit, Health %d", tc.name, card.Lit(), n)
		}
	}
}
