// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// Calibration's layers are calibration's changes, and stay out of the
// history (the pattern moves with every nudge).
func TestCalibrationChangesAreCalibrations(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	var evs []stack.Event
	f.app.Stack.OnEvent(func(e stack.Event) { evs = append(evs, e) })
	before := len(f.app.Journal.Entries())
	f.ok(f.m.Wide(cli).Start(nil))
	f.ok(f.m.Wide(cli).Nudge(0, 3))
	f.m.Wide(cli).End()
	if len(evs) < 3 {
		t.Fatalf("%d events, want a push, an edit and a take-off at least", len(evs))
	}
	whats := map[journal.What]bool{}
	for _, e := range evs {
		if e.By != journal.Calibration {
			t.Errorf("%s by %+v, want calibration", e.What, e.By)
		}
		whats[e.What] = true
	}
	for _, w := range []journal.What{journal.PutOn, journal.Change, journal.TakeOff} {
		if !whats[w] {
			t.Errorf("no %s event: %+v", w, evs)
		}
	}
	if n := len(f.app.Journal.Entries()); n != before {
		t.Errorf("calibration added %d history entries", n-before)
	}
}
