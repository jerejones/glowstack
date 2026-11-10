// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package compat_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/stack"
)

// TestSpeedAnchorsAcrossVersions checks the data folder of a look whose
// speed changed while it was on, which only this build keeps where it was
// (state.json has its phase anchors beside the layer, as phase):
//
//   - this build's /api/v1 replies don't show them;
//   - OldTag's binary, started on that folder, drops nothing and warns of
//     nothing, and lists the same layers (it draws the look as if its
//     speed had always been the new one);
//   - once the old binary has saved over the folder the anchors are gone,
//     and this build reads it back with no warning.
func TestSpeedAnchorsAcrossVersions(t *testing.T) {
	if testing.Short() && os.Getenv(RequireEnv) != "1" {
		t.Skip("-short")
	}
	root, newBin, oldBin := binaries(t)
	cfgDir := filepath.Join(root, "examples/fictional/config")
	data := copyData(t, root)
	quiet := func(who string, srv *server) {
		t.Helper()
		if log := srv.logText(); strings.Contains(log, "level=WARN") || strings.Contains(log, "level=ERROR") {
			t.Errorf("%s warned:\n%s", who, log)
		}
	}
	checkOK := func(who, bin string) {
		t.Helper()
		out, err := exec.Command(bin, "--config", cfgDir, "--data", data, "--check").CombinedOutput()
		if err != nil || strings.Contains(string(out), "warning") {
			t.Errorf("%s --check: %v\n%s", who, err, out)
		}
	}

	// This build: a chase, its speed changed twice (through zero), and a
	// show whose cue's speed and own rate changed.
	n := start(t, newBin, cfgDir, data)
	n.do(t, n.api, "POST", "/api/v1/layers", `{"target": "everything", "preset": "comet-chase"}`)
	n.do(t, n.api, "POST", "/api/v1/layers", `{"target": "shed", "effect": "evening"}`)
	for _, body := range []string{`{"params": {"speed": "0 m/s"}}`, `{"params": {"speed": "-2 m/s"}}`} {
		if code, reply := n.do(t, n.api, "PATCH", "/api/v1/layers/1", body); code != 200 {
			t.Fatalf("PATCH %s: %d %s", body, code, reply)
		}
	}
	if code, reply := n.do(t, n.api, "PATCH", "/api/v1/layers/2", `{"params": {"comets.speed": "5 m/s", "rate": 2}}`); code != 200 {
		t.Fatalf("PATCH the show: %d %s", code, reply)
	}
	newLayers := n.get(t, "/api/v1/layers")
	if strings.Contains(newLayers, `"phase"`) || strings.Contains(newLayers, "offset") {
		t.Errorf("this build's layers show the anchors:\n%s", newLayers)
	}
	n.stop(t)
	quiet("this build", n)
	state, _ := os.ReadFile(filepath.Join(data, stack.StateFile))
	for _, want := range []string{`"phase"`, `"trail"`, `"speed"`, `"comets.speed"`, `"rate"`, `"schema": 1`} {
		if !strings.Contains(string(state), want) {
			t.Fatalf("this build's state.json lacks %s:\n%s", want, state)
		}
	}

	// The old binary on the folder this build wrote.
	checkOK("the old binary", oldBin)
	o := start(t, oldBin, cfgDir, data)
	if got, want := normalize(strings.TrimPrefix(o.get(t, "/api/v1/layers"), "200 ")), normalize(strings.TrimPrefix(newLayers, "200 ")); got != want {
		t.Errorf("the old binary's layers aren't this build's\nold: %s\nnew: %s", got, want)
	}
	// It saves over the folder.
	if code, reply := o.do(t, o.api, "PATCH", "/api/v1/layers/1", `{"params": {"width": "20 cm"}}`); code != 200 {
		t.Fatalf("the old binary's PATCH: %d %s", code, reply)
	}
	o.stop(t)
	quiet("the old binary", o)
	if b, _ := os.ReadFile(filepath.Join(data, stack.StateFile)); strings.Contains(string(b), `"phase"`) {
		t.Errorf("the old binary kept the anchors:\n%s", b)
	}

	// This build again, after the old one.
	checkOK("this build after the old one", newBin)
	n2 := start(t, newBin, cfgDir, data)
	if got := n2.get(t, "/api/v1/layers"); !strings.Contains(normalize(strings.TrimPrefix(got, "200 ")), `"speed":"-2 m/s"`) {
		t.Errorf("this build after the old one lost the speed:\n%s", got)
	}
	n2.stop(t)
	quiet("this build after the old one", n2)
}
