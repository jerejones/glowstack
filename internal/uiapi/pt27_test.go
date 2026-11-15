// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// FX1c, PT27: "hidden under" names the looks that hide it; one over a small
// part of it (less than a tenth) is said "in places", never as what hides it.
func TestUnderNamesWhatHidesIt(t *testing.T) {
	for _, c := range []struct {
		names  []string
		lights []int
		of     int
		want   string
	}{
		{[]string{"Ember"}, []int{100}, 100, "Ember"},
		{[]string{"Ember", "Drift"}, []int{60, 40}, 100, "Ember and Drift"},
		{[]string{"Ember", "Drift"}, []int{95, 5}, 100, "Ember, and in places under Drift"},
		{[]string{"Ember", "Drift", "Tide"}, []int{90, 4, 6}, 100, "Ember, and in places under Drift and Tide"},
		{[]string{"Drift", "Ember"}, []int{3, 97}, 100, "Ember, and in places under Drift"},
		{[]string{"Drift", "Tide"}, []int{3, 4}, 100, "Drift and Tide"},
		{[]string{"Ember", "Drift"}, []int{90, 10}, 100, "Ember and Drift"},
		{[]string{"Ember", "Drift"}, nil, 100, "Ember and Drift"},
	} {
		if got := underWords(c.names, c.lights, c.of); got != c.want {
			t.Errorf("underWords(%v, %v, %d) = %q, want %q", c.names, c.lights, c.of, got, c.want)
		}
	}
}
