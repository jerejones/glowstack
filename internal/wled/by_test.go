// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package wled

import (
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// What a WLED device does is the home-automation system's: one source
// for every device.
func TestDeviceChangesAreAutomations(t *testing.T) {
	f := newFixture(t)
	front := journal.HomeAutomation
	f.post(`{"on": true, "bri": 128, "seg": [{"id": 1, "on": true, "fx": 0, "col": [[255, 0, 0]]}]}`)
	l := f.layer("front", 1)
	if l == nil {
		t.Fatal("segment 1 has no layer")
	}
	if l.ChangedBy != front {
		t.Errorf("layer changed by %+v, want %+v", l.ChangedBy, front)
	}
	if d := f.a.Dimmers().Zones["front"]; d.By != front {
		t.Errorf("front dimmer set by %+v", d.By)
	}
	f.post(`{"seg": [{"id": 1, "on": false}]}`)
	es := f.a.Journal.Entries()
	if len(es) == 0 {
		t.Fatal("no history")
	}
	for _, e := range es {
		if e.By != front {
			t.Errorf("%s by %+v", e.What, e.By)
		}
	}
	if last := es[len(es)-1]; last.What != journal.TakeOff || last.Text != "Home Assistant took Solid off Shed" {
		t.Errorf("last %+v", last)
	}
	// Porch's device is the same source.
	f.do(f.porch, "POST", "/json/state", `{"bri": 64}`)
	if d := f.a.Dimmers().Zones["porch"]; d.By != journal.HomeAutomation {
		t.Errorf("porch dimmer set by %+v", d.By)
	}
}
