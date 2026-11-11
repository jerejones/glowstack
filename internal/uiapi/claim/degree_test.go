// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import "testing"

// Degree words follow DegreeOf at each boundary (review 9 of WP2, M1):
// none at 0, part from 1 to of-1, all at of; the look step's no-light
// sentences say "these lights" only for all, and how many for part.
func TestDegreeWords(t *testing.T) {
	for _, c := range []struct {
		n, of int
		want  Degree
	}{{0, 0, None}, {0, 10, None}, {1, 10, Part}, {9, 10, Part}, {10, 10, All}, {1, 1, All}, {11, 10, All}} {
		if got := DegreeOf(c.n, c.of); got != c.want {
			t.Errorf("%d of %d: %v, want %v", c.n, c.of, got, c.want)
		}
	}
	for _, c := range []struct {
		noLight, black, of int
		text, short        string
	}{
		{10, 10, 10, "With it, what is sent to these lights is black: it darkens them.", "darkens these lights"},
		{10, 9, 10, "With it, 9 of these 10 lights are sent black: it darkens them.", "darkens 9 of these 10 lights"},
		{1, 1, 10, "With it, 1 of these 10 lights are sent black: it darkens them.", "darkens 1 of these 10 lights"},
		{10, 0, 10, "Taking it off would not have changed what was sent to these lights over the last two seconds.", "sends no light here"},
		{9, 0, 10, "Taking it off would not have changed what was sent to 9 of these 10 lights over the last two seconds.", "sends no light to 9 of these 10 lights"},
		{1, 0, 10, "Taking it off would not have changed what was sent to 1 of these 10 lights over the last two seconds.", "sends no light to 1 of these 10 lights"},
	} {
		k := Contribution{ok: true, noLight: c.noLight, black: c.black, of: c.of}
		if got := NoLight(k); got != c.text {
			t.Errorf("%+v: %q", c, got)
		}
		if got := NoLightShort(k, 1, 1); got != c.short {
			t.Errorf("%+v: short %q", c, got)
		}
	}
	if got := NoLightShort(Contribution{}, 1, 1); got != "has not been measured yet" {
		t.Errorf("no record: %q", got)
	}
}
