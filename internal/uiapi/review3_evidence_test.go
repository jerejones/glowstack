// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// WP4 review 3, R1: a screen asks the light path again when the power
// topic's measured changes. It must change whenever what is measured
// changes, the window full and the house version the same, and stay while
// the house shows the same thing. A breathing look an hour long, its window
// filled at its trough and then at its peak, on the manual clock (the
// reviewer's probe).
func TestMeasuredChangesWithTheEvidence(t *testing.T) {
	r := newAgreeRig(t, true)
	l, err := r.a.Stack.Push(journal.API, stack.Layer{Effect: "breathe", Target: "shed", Params: map[string]any{"color": "#ff9a40", "period": "1 h", "min": 0, "max": 1, "fade_in": "0 s", "fade_out": "0 s"}})
	if err != nil {
		t.Fatal(err)
	}
	seq := uint64(0)
	start := r.clock.Now().Truncate(time.Hour).Add(time.Hour)
	r.samples(t, &seq, start)
	trough, _ := r.u.whyLook(r.u.gens.get(r.a), l.ID)
	m1 := r.u.powerTopic().Measured
	// The trough again, a whole window later: the same evidence, the same token.
	r.samples(t, &seq, start.Add(time.Hour))
	if m := r.u.powerTopic().Measured; m != m1 {
		t.Errorf("the same evidence, measured %q then %q: the topic would be sent for nothing", m1, m)
	}
	r.samples(t, &seq, start.Add(time.Hour+1800*time.Second))
	peak, _ := r.u.whyLook(r.u.gens.get(r.a), l.ID)
	m2 := r.u.powerTopic().Measured
	if trough.Version != peak.Version {
		t.Fatalf("the house version moved: %s, %s", trough.Version, peak.Version)
	}
	if trough.Shows == peak.Shows {
		t.Fatalf("the probe needs the answer to change: %s both times", trough.Shows)
	}
	if m1 == m2 {
		t.Errorf("the answer went from %s (%d lit) to %s (%d lit) and measured stayed %q", trough.Shows, trough.Lit, peak.Shows, peak.Lit, m1)
	}
}
