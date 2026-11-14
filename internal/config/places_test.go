// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"slices"
	"strings"
	"testing"
)

// TestAnEmptyOtherNameIsRefused: a place's other names are words to find
// it by (FX1, D19); a blank one is a mistake in the file, said with it.
func TestAnEmptyOtherNameIsRefused(t *testing.T) {
	if _, err := DecodePlacesFile([]byte("schema: 1\nalso:\n  porch: [\"Doorstep\", \" \"]\n")); err == nil || !strings.Contains(err.Error(), "porch") {
		t.Errorf("a blank other name: %v", err)
	}
	f, err := DecodePlacesFile([]byte("schema: 1\nalso:\n  porch: [Doorstep]\n"))
	if err != nil || !slices.Equal(f.Also["porch"], []string{"Doorstep"}) {
		t.Errorf("other names: %v %v", f, err)
	}
	if c := f.Places.Clone(); !slices.Equal(c.Also["porch"], []string{"Doorstep"}) {
		t.Errorf("a clone keeps them: %v", c.Also)
	}
}
