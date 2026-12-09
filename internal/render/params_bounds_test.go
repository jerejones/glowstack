// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package render

import "testing"

func TestResolveLengthBounds(t *testing.T) {
	lo, hi := 0.05, 10.0
	params := []Param{
		{Name: "wavelength", Type: TLength, Default: "2 m", Min: &lo, Max: &hi},
	}
	env := Env{Pitch: 1.0 / 60}

	if _, err := Resolve(params, map[string]any{"wavelength": "0.05 m"}, env); err != nil {
		t.Errorf("min boundary rejected: %v", err)
	}
	if _, err := Resolve(params, map[string]any{"wavelength": "10 m"}, env); err != nil {
		t.Errorf("max boundary rejected: %v", err)
	}
	if _, err := Resolve(params, map[string]any{"wavelength": "0.01 m"}, env); err == nil {
		t.Errorf("below min length was not rejected")
	}
	if _, err := Resolve(params, map[string]any{"wavelength": "12 m"}, env); err == nil {
		t.Errorf("above max length was not rejected")
	}
}
