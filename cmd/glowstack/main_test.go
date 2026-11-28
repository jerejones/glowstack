// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"errors"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestEmptyHTTPFlagIsRejected(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "glowstack")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("build glowstack: %v\n%s", err, out)
	}
	cmd := exec.Command(bin, "--http=", "--check", "--config", "../../examples/fictional/config")
	out, err := cmd.CombinedOutput()
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) || exitErr.ExitCode() != 2 {
		t.Fatalf("want exit code 2 for --http=, got err=%v output=%q", err, out)
	}
	if !strings.Contains(string(out), "--http cannot be empty") {
		t.Fatalf("unexpected stderr: %q", out)
	}
}
