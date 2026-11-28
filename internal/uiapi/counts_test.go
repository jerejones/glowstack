// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

// TestCountsAreWrittenOneWay holds FX1's D13 for the server's sentences
// about light: a count of lights or strips is written by claim.Count,
// with thousands separators, never by a bare %d, in the
// files that say what is lit (the claims, the light path, the house).
func TestCountsAreWrittenOneWay(t *testing.T) {
	if got := claim.Count(18640); got != "18,640" {
		t.Errorf("Count(18640) = %q", got)
	}
	if got := claim.Count(999); got != "999" {
		t.Errorf("Count(999) = %q", got)
	}
	files, _ := filepath.Glob("claim/*.go")
	files = append(files, "path.go", "why.go", "coverage.go", "site/placeshow.go")
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for i, line := range strings.Split(string(b), "\n") {
			code, _, _ := strings.Cut(line, "//")
			if strings.Contains(code, "%d") {
				t.Errorf("%s:%d writes a count on its own: %s (use claim.Count)", f, i+1, strings.TrimSpace(line))
			}
		}
	}
}

// TestQuotedWordsAreGone holds FX1's D11 and D15 for the server's words on
// a household screen: none the council quoted as wrong is in the files
// that say what is lit.
func TestQuotedWordsAreGone(t *testing.T) {
	files, _ := filepath.Glob("claim/*.go")
	files = append(files, "path.go", "why.go")
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, q := range []string{"(above)", `"Wire `, "in the config files", "isn't working", "The light stops at", "can't light yet"} {
			if strings.Contains(string(b), q) {
				t.Errorf("%s still says %q", f, q)
			}
		}
	}
}
