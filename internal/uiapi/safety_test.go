// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// uiapi never writes to a controller (plan 3.2, "Safety in code"): it has
// no HTTP client at all. Its commands change the stack and the dimmers,
// which reach the lights only as frames; TestALateChangeNeverReachesTheLights
// and TestEveryCommandSendsOnlyFrames watch the fakes.
func TestNoHTTPClient(t *testing.T) {
	t.Parallel()
	client := regexp.MustCompile(`http\.(Get|Head|Post|PostForm|NewRequest|NewRequestWithContext|DefaultClient|Client\b|DefaultTransport|Transport\b)`)
	files, _ := filepath.Glob("*.go")
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if m := client.Find(b); m != nil {
			t.Errorf("%s uses %s: the UI API makes no requests of its own", f, m)
		}
	}
}
