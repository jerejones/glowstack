// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"strings"
	"testing"
)

// TestTheHouseStepsStripsAreTheDarkOnes holds FX2b's SB17: the strips the
// house step counts as outlined above are those of its dark lights, said
// with them, so the count is never read as the strips step's count of
// strips not wired (which the panel says just above, with its own number).
func TestTheHouseStepsStripsAreTheDarkOnes(t *testing.T) {
	// Two dark (measured, not lit), two on strips not working.
	l := Lights{known: true, n: 4, lit: []bool{false, false, false, false}, why: []Reason{0, 0, StripNotWorking, StripNotWorking}}
	got := House(l, 3, 1, StripNotWorking)
	if want := "2 of 4 lights are dark, on this 1 strip, outlined above; 2 of 4 stay dark, on strips that aren't connected yet."; got != want {
		t.Errorf("house step:\n got %q\nwant %q", got, want)
	}
	// Two dark, two not known for a controller that does not answer.
	l.why = []Reason{0, 0, NotAnswering, NotAnswering}
	if got := House(l, 3, 2, NotAnswering); got != "2 of 4 lights are dark, on these 2 strips, outlined above; 2 of 4 are not known." {
		t.Errorf("house step with a controller not answering: %q", got)
	}
}

// TestLightsOnStripsNotWorkingStayDark holds FX2b's SB18 at the server: a
// look or a place none of whose lights can light (every strip not wired
// yet) is said to stay dark, its cause known, and never "not known".
func TestLightsOnStripsNotWorkingStayDark(t *testing.T) {
	l := Lights{known: true, n: 3, lit: []bool{false, false, false}, why: []Reason{StripNotWorking, StripNotWorking, StripNotWorking}}
	for name, got := range map[string]string{
		"house":   House(l, 2, 0, StripNotWorking),
		"summary": Summary(l, 1, "Strips: 2 strips aren't wired yet", true, false),
		"here":    LookHere(l, 0),
	} {
		if strings.Contains(got, "not known") || !strings.HasPrefix(got, "It stays dark: ") {
			t.Errorf("%s: %q", name, got)
		}
	}
	// Not answering is still not known.
	l.why = []Reason{NotAnswering, NotAnswering, NotAnswering}
	if got := House(l, 2, 0, NotAnswering); !strings.HasPrefix(got, "What it shows is not known") {
		t.Errorf("not answering: %q", got)
	}
}
