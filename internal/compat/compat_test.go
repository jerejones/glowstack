// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package compat_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// OldTag is the last release before the new interface's engine work.
const OldTag = "v1-ui-final"

// TestOldBinary builds glowstack from this tree and from OldTag, runs the
// same requests against both on the fictional example, and checks that
//
//   - every /api/v1 reply, every WLED device reply and glowctl's output
//     are the same (once times, seeds and other values that differ from
//     run to run are set aside);
//   - the old binary, started on the data folder the new one wrote, reads
//     it all: the same layers, brightness, saved presets and WLED state,
//     with nothing dropped and no warning;
//   - the new binary reads the folder back after the old one wrote it.
//
// It needs git and the tag; without them (a shallow clone) it's skipped.
func TestOldBinary(t *testing.T) {
	if testing.Short() {
		t.Skip("-short")
	}
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	tmp := t.TempDir()
	newBin := build(t, root, filepath.Join(tmp, "new"))
	oldSrc := filepath.Join(tmp, "old-src")
	if err := os.MkdirAll(oldSrc, 0o755); err != nil {
		t.Fatal(err)
	}
	archive := exec.Command("sh", "-c", fmt.Sprintf("git archive %s | tar -x -C %q", OldTag, oldSrc))
	archive.Dir = root
	if out, err := archive.CombinedOutput(); err != nil {
		t.Skipf("no %s to build the old binary from: %v\n%s", OldTag, err, out)
	}
	oldBin := build(t, oldSrc, filepath.Join(tmp, "old"))

	config := filepath.Join(root, "examples/fictional/config")
	newData, oldData := copyData(t, root), copyData(t, root)

	// The same requests against each, from an equal start.
	n := start(t, newBin, config, newData)
	newReplies := script(t, n, newBin)
	newLayers := n.get(t, "/api/v1/layers")
	newBri := n.get(t, "/api/v1/brightness")
	newWLED := n.device(t, "front", "GET", "/json/state", "")
	// glowctl from the old tree against the new server, too.
	oldCtl := ctlOutput(t, oldBin, n.api)
	newCtl := ctlOutput(t, newBin, n.api)
	n.stop(t)

	o := start(t, oldBin, config, oldData)
	oldReplies := script(t, o, oldBin)
	o.stop(t)

	t.Logf("%d replies compared; for example:\n%s\n%s", len(newReplies), newReplies[1], newReplies[len(newReplies)-2])
	if len(newReplies) != len(oldReplies) {
		t.Fatalf("%d replies from the new binary, %d from the old", len(newReplies), len(oldReplies))
	}
	for i := range newReplies {
		if newReplies[i] != oldReplies[i] {
			t.Errorf("reply %d differs\nnew: %s\nold: %s", i, newReplies[i], oldReplies[i])
		}
	}
	for k := range newCtl {
		if newCtl[k] != oldCtl[k] {
			t.Errorf("glowctl %s differs\nnew glowctl: %s\nold glowctl: %s", k, newCtl[k], oldCtl[k])
		}
	}

	// The new binary wrote its side files.
	for _, f := range []string{"state.json", "brightness.json", "dimmers.json", "history.json", "presets.saved.yaml", "wled.json"} {
		if _, err := os.Stat(filepath.Join(newData, f)); err != nil {
			t.Errorf("the new binary didn't write %s: %v", f, err)
		}
	}

	// The old binary reads what the new one wrote.
	check := exec.Command(oldBin, "--config", config, "--data", newData, "--check")
	out, err := check.CombinedOutput()
	if err != nil || strings.Contains(string(out), "warning") {
		t.Errorf("old binary --check on the new data folder: %v\n%s", err, out)
	}
	o2 := start(t, oldBin, config, newData)
	if got := o2.get(t, "/api/v1/layers"); got != newLayers {
		t.Errorf("old binary's layers on the new data folder\nold: %s\nnew: %s", got, newLayers)
	}
	if got := o2.get(t, "/api/v1/brightness"); got != newBri {
		t.Errorf("old binary's brightness %s, new %s", got, newBri)
	}
	if got := o2.get(t, "/api/v1/presets/test-red"); !strings.Contains(normalize(strings.TrimPrefix(got, "200 ")), `"source":"saved"`) {
		t.Errorf("old binary lost the saved preset: %s", got)
	}
	if got := o2.device(t, "front", "GET", "/json/state", ""); got != newWLED {
		t.Errorf("old binary's WLED state\nold: %s\nnew: %s", got, newWLED)
	}
	o2.stop(t)
	if log := o2.logText(); strings.Contains(log, "level=WARN") || strings.Contains(log, "level=ERROR") {
		t.Errorf("old binary warned on the new data folder:\n%s", log)
	}

	// And the new binary reads it back after the old one saved over it.
	n2 := start(t, newBin, config, newData)
	if got := n2.get(t, "/api/v1/layers"); got != newLayers {
		t.Errorf("new binary after the old one\ngot:  %s\nwant: %s", got, newLayers)
	}
	n2.stop(t)
	if log := n2.logText(); strings.Contains(log, "level=WARN") || strings.Contains(log, "level=ERROR") {
		t.Errorf("new binary warned after the old one:\n%s", log)
	}
}

func build(t *testing.T, dir, out string) string {
	t.Helper()
	cmd := exec.Command("go", "build", "-o", out, "./cmd/glowstack")
	cmd.Dir = dir
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("go build in %s: %v\n%s", dir, err, b)
	}
	return out
}

func copyData(t *testing.T, root string) string {
	t.Helper()
	d := t.TempDir()
	if err := os.CopyFS(d, os.DirFS(filepath.Join(root, "examples/fictional/data"))); err != nil {
		t.Fatal(err)
	}
	return d
}

// server is a running glowstack.
type server struct {
	cmd     *exec.Cmd
	cancel  context.CancelFunc
	api     string
	devices map[string]string
	logMu   sync.Mutex
	log     strings.Builder
	done    chan struct{}
}

func start(t *testing.T, bin, config, data string) *server {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	s := &server{cancel: cancel, devices: map[string]string{}, done: make(chan struct{})}
	s.cmd = exec.CommandContext(ctx, bin, "--config", config, "--data", data,
		"--http", "127.0.0.1:0", "--wled-bind", "127.0.0.1:0", "--output", "none")
	s.cmd.Cancel = func() error { return s.cmd.Process.Signal(os.Interrupt) }
	s.cmd.WaitDelay = 5 * time.Second
	stderr, err := s.cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.cancel(); _ = s.cmd.Wait() })
	ready := make(chan struct{})
	go func() {
		defer close(s.done)
		addrRE := regexp.MustCompile(`addr=(\S+)`)
		zoneRE := regexp.MustCompile(`zone=(\S+)`)
		sent := false
		lines := bufio.NewScanner(stderr)
		for lines.Scan() {
			line := lines.Text()
			s.logMu.Lock()
			s.log.WriteString(line + "\n")
			a := addrRE.FindStringSubmatch(line)
			switch {
			case a == nil:
			case strings.Contains(line, `msg="http listening"`):
				s.api = a[1]
			case strings.Contains(line, `msg="wled device listening"`):
				if z := zoneRE.FindStringSubmatch(line); z != nil {
					s.devices[z[1]] = a[1]
				}
			}
			if !sent && s.api != "" && len(s.devices) == 2 {
				close(ready)
				sent = true
			}
			s.logMu.Unlock()
		}
	}()
	select {
	case <-ready:
	case <-time.After(30 * time.Second):
		t.Fatalf("%s didn't log its listen addresses:\n%s", bin, s.logText())
	}
	return s
}

func (s *server) logText() string {
	s.logMu.Lock()
	defer s.logMu.Unlock()
	return s.log.String()
}

// stop interrupts the server, which saves its files, and waits.
func (s *server) stop(t *testing.T) {
	t.Helper()
	_ = s.cmd.Process.Signal(os.Interrupt)
	_ = s.cmd.Wait()
	<-s.done
	s.cancel()
}

func (s *server) do(t *testing.T, host, method, path, body string) (int, string) {
	t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req, err := http.NewRequest(method, "http://"+host+path, rd)
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func (s *server) get(t *testing.T, path string) string {
	t.Helper()
	code, body := s.do(t, s.api, "GET", path, "")
	return fmt.Sprintf("%d %s", code, strings.TrimSpace(body))
}

func (s *server) device(t *testing.T, zone, method, path, body string) string {
	t.Helper()
	code, out := s.do(t, s.devices[zone], method, path, body)
	return fmt.Sprintf("%d %s", code, normalize(out))
}

// script runs the requests both binaries get, and returns each reply with
// the values that differ from run to run set aside.
func script(t *testing.T, s *server, bin string) []string {
	t.Helper()
	var out []string
	api := func(method, path, body string) map[string]any {
		code, reply := s.do(t, s.api, method, path, body)
		out = append(out, fmt.Sprintf("%s %s → %d %s", method, path, code, normalize(reply)))
		var m map[string]any
		_ = json.Unmarshal([]byte(reply), &m)
		return m
	}
	dev := func(zone, method, path, body string) {
		code, reply := s.do(t, s.devices[zone], method, path, body)
		out = append(out, fmt.Sprintf("%s %s %s → %d %s", zone, method, path, code, normalize(reply)))
	}
	api("GET", "/api/v1/layers", "")
	api("POST", "/api/v1/layers", `{"target": "porch", "effect": "solid", "params": {"color": "#ff5a00"}, "for": "1 h"}`)
	api("PATCH", "/api/v1/layers/1", `{"params": {"color": "#00ff00"}}`)
	api("PUT", "/api/v1/brightness", `{"master": 0.5, "zones": {"porch": 0.25}}`)
	api("GET", "/api/v1/brightness", "")
	mark := api("PUT", "/api/v1/undo", "")
	api("POST", "/api/v1/layers", `{"target": "shed", "use": "solid", "owner": "cli"}`)
	api("POST", "/api/v1/undo", fmt.Sprintf(`{"id": %q}`, mark["id"]))
	api("PUT", "/api/v1/presets/test-red", `{"name": "Test red", "effect": "solid", "params": {"color": "#ff0000"}}`)
	api("GET", "/api/v1/presets/test-red", "")
	api("POST", "/api/v1/layers", `{"target": "shed", "preset": "test-red"}`)
	api("POST", "/api/v1/preview/layers", `{"target": "yard", "effect": "solid"}`)
	api("GET", "/api/v1/preview/layers", "")
	dev("front", "POST", "/json/state", `{"on": true, "bri": 200, "seg": [{"id": 2, "on": true, "fx": 0, "col": [[0, 0, 255]]}]}`)
	dev("front", "GET", "/json/state", "")
	dev("front", "GET", "/json", "")
	dev("porch", "POST", "/json/state", `{"bri": 64}`)
	dev("porch", "GET", "/json/info", "")
	api("GET", "/api/v1/layers", "")
	api("GET", "/api/v1/brightness", "")
	api("GET", "/api/v1/zones", "")
	api("DELETE", "/api/v1/layers/2", "")
	api("DELETE", "/api/v1/layers?owner=cli", "")
	api("GET", "/api/v1/layers", "")
	// glowctl, from the binary under test.
	for _, args := range [][]string{{"push", "yard", "solid", "color=#123456"}, {"bri", "porch", "0.75"}, {"rm", "5"}} {
		cmd := exec.Command(bin, append([]string{"ctl", "--server", s.api}, args...)...)
		b, err := cmd.CombinedOutput()
		out = append(out, fmt.Sprintf("ctl %v → %v %s", args, err, normalize(string(b))))
	}
	api("GET", "/api/v1/layers", "")
	return out
}

// ctlOutput runs read-only glowctl commands from bin against api.
func ctlOutput(t *testing.T, bin, api string) map[string]string {
	t.Helper()
	out := map[string]string{}
	for _, args := range [][]string{{"--json", "layers"}, {"bri"}, {"zones"}, {"areas"}, {"presets"}, {"--json", "presets"}} {
		cmd := exec.Command(bin, append([]string{"ctl", "--server", api}, args...)...)
		var b bytes.Buffer
		cmd.Stdout, cmd.Stderr = &b, &b
		err := cmd.Run()
		out[strings.Join(args, " ")] = fmt.Sprintf("%v %s", err, normalize(b.String()))
	}
	return out
}

// volatile are reply fields that differ from run to run: times, seeds,
// the undo point's id, and the WLED devices' clocks, addresses and ports.
var volatile = map[string]bool{
	"created": true, "updated": true, "expires": true, "seed": true, "taken": true, "until": true,
	"uptime": true, "time": true, "ip": true, "pmt": true, "fps": true,
}

// normalize sets aside volatile fields in a JSON reply (any other text is
// returned as is) and prints it with sorted keys.
func normalize(s string) string {
	var v any
	if json.Unmarshal([]byte(s), &v) != nil {
		return strings.TrimSpace(s)
	}
	var walk func(any) any
	walk = func(v any) any {
		switch v := v.(type) {
		case map[string]any:
			keys := make([]string, 0, len(v))
			for k := range v {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				if volatile[k] {
					v[k] = "…"
				} else {
					v[k] = walk(v[k])
				}
			}
			if id, ok := v["id"].(string); ok && regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(id) {
				v["id"] = "…" // an undo point
			}
			return v
		case []any:
			for i := range v {
				v[i] = walk(v[i])
			}
		}
		return v
	}
	b, _ := json.Marshal(walk(v))
	return string(b)
}
