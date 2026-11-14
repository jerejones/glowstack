// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"strings"
	"testing"
)

// TestAConfirmedCauseLeads holds FX1's D11 for the light path's opening
// line: when what the lights show is not known and the first step that
// stops them is one known to (a dimmer at 0%), that cause leads; when the
// first step is itself why it is not known (a controller), the not known
// leads. Lights on strips that cannot light are said so, never "(above)".
func TestAConfirmedCauseLeads(t *testing.T) {
	l := Lights{known: true, n: 4, lit: []bool{false, false, false, false}, why: []Reason{NotAnswering, NotAnswering, NotAnswering, NotAnswering}}
	if got := Summary(l, 1, "Dimmers: the whole house is at 0%", true, true); !strings.HasPrefix(got, "It's dark because the whole house is at 0%.") || strings.Contains(got, "step") {
		t.Errorf("a dimmer at 0%% does not lead: %q", got)
	}
	if got := Summary(l, 1, "Controllers: Shed isn't answering", true, false); !strings.HasPrefix(got, "What it shows is not known") {
		t.Errorf("a controller's own not known does not lead: %q", got)
	}
	if got := StripNotWorking.Text(); strings.Contains(got, "(above)") || strings.Contains(got, "isn't working") {
		t.Errorf("strips that cannot light: %q", got)
	}
}
