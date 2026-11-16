// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// FX7b (FX7 review 2, N3): a place refused for an id the site does not have
// names that id: an unknown exception is said as the exception, never as the
// target asked about, which exists; an unknown target is said as before.
func TestAnUnknownPlaceIsNamed(t *testing.T) {
	w := newWorld(t)
	for _, c := range []struct {
		name    string
		targets []string
		except  []string
		want    string
	}{
		{"an unknown exception", []string{"porch"}, []string{"no-such-place"}, "There is no place no-such-place."},
		{"an unknown target", []string{"no-such-place"}, []string{}, "There is no place no-such-place."},
		{"an unknown second target", []string{"porch", "no-such-place"}, []string{}, "There is no place no-such-place."},
	} {
		a := w.sc.do("tryon.add", "", map[string]any{"look": "glitter", "place": map[string]any{"targets": c.targets, "except": c.except}})
		a.refused(t, "not_found")
		if a.err.Text != c.want {
			t.Errorf("%s: %q, want %q", c.name, a.err.Text, c.want)
		}
	}
}
