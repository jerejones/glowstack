// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package ctl

import (
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// glowctl lists a look on several places, and one with part taken off,
// by its whole place.
func TestLayersShowsASet(t *testing.T) {
	a, url := serve(t)
	for _, place := range [][2][]string{{{"porch", "yard"}, nil}, {{"shed"}, {"shed-north"}}} {
		l := stack.Layer{Effect: "solid"}
		l.SetPlace(place[0], place[1])
		if _, err := a.Stack.Push(journal.API, l); err != nil {
			t.Fatal(err)
		}
	}
	code, out, errs := ctl(url, "layers")
	if code != 0 || !strings.Contains(out, "1   porch+yard ") || !strings.Contains(out, "2   shed except shed-north ") {
		t.Errorf("exit %d\n%s%s", code, out, errs)
	}
	code, out, _ = ctl(url, "edit", "1", "color=#00ff00")
	if code != 0 || !strings.Contains(out, "edited layer 1: solid on porch+yard color=#00ff00") {
		t.Errorf("edit: %d %s", code, out)
	}
}
