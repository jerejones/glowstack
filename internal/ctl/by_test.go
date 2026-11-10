// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package ctl

import (
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// glowctl says who it is, so everything it changes is the command line's.
func TestGlowctlChangesAreTheCommandLines(t *testing.T) {
	a, url := serve(t)
	run := func(args ...string) {
		t.Helper()
		if code, _, errs := ctl(url, args...); code != 0 {
			t.Fatalf("%v: exit %d: %s", args, code, errs)
		}
	}
	run("push", "porch", "solid", "color=#ff0000")
	run("edit", "1", "color=#00ff00")
	run("bri", "0.5")
	run("bri", "porch", "0.25")
	run("rm", "1")
	es := a.Journal.Entries()
	if len(es) != 5 {
		t.Fatalf("history %+v", es)
	}
	for _, e := range es {
		if e.By != journal.CLI {
			t.Errorf("%s by %+v, want the command line", e.What, e.By)
		}
	}
	if es[0].Text != "Command line put Solid on Porch" {
		t.Errorf("text %q", es[0].Text)
	}
	if d := a.Dimmers(); d.Master.By != journal.CLI || d.Zones["porch"].By != journal.CLI {
		t.Errorf("dimmers %+v", d)
	}
}
