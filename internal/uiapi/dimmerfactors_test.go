// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// FX2, S44: the dimmer step names the factors that act on the lights asked
// about, zone by zone where they are in more than one, never one chain
// across zones; FX2b, SB21: never a paragraph of sums either.
func TestDimmerFactorsZoneByZone(t *testing.T) {
	cases := []struct {
		name  string
		look  string
		zones []zoneFactor
		want  string
	}{
		{"no zone", "100%", nil, "Look 100% × Whole house 77%."},
		{"one zone", "50%", []zoneFactor{{"Shed", "40%"}}, "Look 50% × Shed 40% × Whole house 77%."},
		{"no look", "", []zoneFactor{{"Shed", "40%"}}, "Shed 40% × Whole house 77%."},
		// FX2b, SB21: several zones, never a paragraph of sums: one line a zone, under the factors they share.
		{"two zones", "100%", []zoneFactor{{"Shed", "40%"}, {"Tower", "0%"}},
			"Look 100% × its zone × Whole house 77%:\nShed 40%\nTower 0%"},
		{"every zone the same", "100%", []zoneFactor{{"Shed", "100%"}, {"Tower", "100%"}, {"Porch", "100%"}},
			"Look 100% × Shed, Tower and Porch 100% each × Whole house 77%."},
		{"the zones at 100% together", "50%", []zoneFactor{{"Shed", "100%"}, {"Tower", "40%"}, {"Porch", "100%"}},
			"Look 50% × its zone × Whole house 77%:\nTower 40%\nShed and Porch 100%"},
	}
	for _, c := range cases {
		if got := dimmerFactors(c.look, c.zones, "77%"); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}
