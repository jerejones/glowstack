// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"strings"
	"testing"
)

// TestTheOpeningSentenceSaysEachGroupOnce holds FX1c's PT6 (and PT5's one phrase): the opening sentence of a light path
// says each group of lights once, with its count and its reason; a group of none is not said; one cause is not given
// twice; lights on strips that cannot light stay dark, never "not known". Lights here: L lit, U on strips not working,
// D measured dark.
func TestTheOpeningSentenceSaysEachGroupOnce(t *testing.T) {
	lights := func(lit, unwired, dark int) Lights {
		n := lit + unwired + dark
		l := Lights{known: true, n: n, lit: make([]bool, n), why: make([]Reason, n)}
		for i := 0; i < lit; i++ {
			l.lit[i] = true
		}
		for i := lit; i < lit+unwired; i++ {
			l.why[i] = StripNotWorking
		}
		return l
	}
	for _, c := range []struct {
		name, first string
		l           Lights
		confirmed   bool
		want        string
	}{
		{"all lit", "", lights(6, 0, 0), false, "It isn't dark: all of its lights are lit."},
		{"some lit, the rest unable to light", "Strips: 2 strips aren't wired yet", lights(4, 3, 0), false,
			"4 of its 7 lights are lit; 3 stay dark, on strips that aren't connected yet."},
		{"some lit, some unable, some dark for a confirmed cause", "No look covers this", lights(4, 3, 2), true,
			"4 of its 9 lights are lit; 3 stay dark, on strips that aren't connected yet; 2 are dark because no look is on it."},
		{"some lit, some unable, some dark, the strips step first", "Strips: 2 strips aren't wired yet", lights(4, 3, 2), false,
			"4 of its 9 lights are lit; 3 stay dark, on strips that aren't connected yet; 2 are dark."},
		{"none lit, all unable", "Strips: 2 strips aren't wired yet", lights(0, 5, 0), false,
			"It stays dark: it is on strips that aren't connected yet. 2 strips aren't wired yet."},
	} {
		got := Summary(c.l, 1, c.first, false, c.confirmed)
		if got != c.want {
			t.Errorf("%s:\n got %q\nwant %q", c.name, got, c.want)
		}
		if strings.Contains(got, "the rest") || strings.Contains(got, "not known") {
			t.Errorf("%s: a rest that is nothing, or not known for lights that cannot light: %q", c.name, got)
		}
	}
}
