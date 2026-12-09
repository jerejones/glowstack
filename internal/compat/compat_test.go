// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package compat_test

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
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

	"github.com/coder/websocket"
)

// OldTag is the last release before the new interface's engine work.
const OldTag = "v1-ui-final"

// RequireEnv set to 1 makes a missing OldTag a failure instead of a skip.
const RequireEnv = "GLOWSTACK_REQUIRE_COMPAT"

// TestOldBinary builds glowstack from this tree and from OldTag, runs the
// same requests against both on the fictional example, and checks that
//
//   - every /api/v1 reply, every WLED device reply and glowctl's output
//     are the same (once times, seeds and other values that differ from
//     run to run are set aside), and so are the live map's /api/map/
//     replies and the frames its websocket sends (see liveMap);
//   - the old binary, started on the data folder the new one wrote, reads
//     it all: the same layers, brightness, saved presets and WLED state,
//     with nothing dropped and no warning;
//   - the new binary reads the folder back after the old one wrote it.
//
// It needs git and the tag. Without them (a shallow clone, a tarball) it's
// skipped (as it is with -short), unless $GLOWSTACK_REQUIRE_COMPAT is 1,
// when it runs and a missing tag is a failure: scripts/check.sh sets it
// when the tag is there.
func TestOldBinary(t *testing.T) {
	if testing.Short() && os.Getenv(RequireEnv) != "1" {
		t.Skip("-short")
	}
	root, newBin, oldBin := binaries(t)
	config := filepath.Join(root, "examples/fictional/config")
	newData, oldData := copyData(t, root), copyData(t, root)

	// The same requests against each, from an equal start.
	n := start(t, newBin, config, newData)
	newReplies := script(t, n, newBin)
	newReplies = append(newReplies, liveMap(t, n)...)
	newLayers := n.get(t, "/api/v1/layers")
	newBri := n.get(t, "/api/v1/brightness")
	// glowctl from the old tree against the new server, too.
	oldCtl := ctlOutput(t, oldBin, n.api)
	newCtl := ctlOutput(t, newBin, n.api)
	n.stop(t)

	o := start(t, oldBin, config, oldData)
	oldReplies := script(t, o, oldBin)
	oldReplies = append(oldReplies, liveMap(t, o)...)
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

	// What a fresh start of the new binary reads from its folder: WLED
	// devices keep a segment's look while it's off only in memory, so this,
	// not the running server, is what the old binary should match.
	nf := start(t, newBin, config, newData)
	newWLED := map[string]string{}
	for _, z := range []string{"front", "porch"} {
		newWLED[z] = nf.device(t, z, "GET", "/json/state", "")
	}
	nf.stop(t)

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
	for z, want := range newWLED {
		if got := o2.device(t, z, "GET", "/json/state", ""); got != want {
			t.Errorf("old binary's WLED state for %s\nold: %s\nnew: %s", z, got, want)
		}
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

// built is the two binaries, built once for every test in the package.
var built struct {
	sync.Mutex
	dir, root, newBin, oldBin string
	skip, fail                string
}

func TestMain(m *testing.M) {
	code := m.Run()
	if built.dir != "" {
		_ = os.RemoveAll(built.dir)
	}
	os.Exit(code)
}

// binaries returns the repository root, glowstack built from this tree and
// glowstack built from OldTag. Without the tag the test is skipped (or
// fails, with RequireEnv set).
func binaries(t *testing.T) (root, newBin, oldBin string) {
	t.Helper()
	built.Lock()
	defer built.Unlock()
	if built.newBin == "" && built.skip == "" && built.fail == "" {
		buildBoth()
	}
	if built.fail != "" {
		t.Fatal(built.fail)
	}
	if built.skip != "" {
		if os.Getenv(RequireEnv) == "1" {
			t.Fatal(built.skip + "(" + RequireEnv + "=1 requires this test)")
		}
		t.Skip(built.skip)
	}
	return built.root, built.newBin, built.oldBin
}

func buildBoth() {
	root, err := filepath.Abs("../..")
	if err != nil {
		built.fail = err.Error()
		return
	}
	tmp, err := os.MkdirTemp("", "glowstack-compat-")
	if err != nil {
		built.fail = err.Error()
		return
	}
	built.dir, built.root = tmp, root
	if built.newBin, built.fail = build(root, filepath.Join(tmp, "new")); built.fail != "" {
		return
	}
	oldSrc := filepath.Join(tmp, "old-src")
	if err := os.MkdirAll(oldSrc, 0o755); err != nil {
		built.fail = err.Error()
		return
	}
	archive := exec.Command("git", "archive", OldTag)
	archive.Dir = root
	var archiveErr, tarErr bytes.Buffer
	archive.Stderr = &archiveErr
	rc, err := archive.StdoutPipe()
	if err != nil {
		built.fail = fmt.Sprintf("git archive pipe: %v", err)
		return
	}
	untar := exec.Command("tar", "-x", "-C", oldSrc)
	untar.Stdin = rc
	untar.Stderr = &tarErr
	if err := archive.Start(); err != nil {
		built.skip = fmt.Sprintf("no %s to build the old binary from: %v", OldTag, err)
		return
	}
	untarRunErr := untar.Run()
	archiveWaitErr := archive.Wait()
	if archiveWaitErr != nil || untarRunErr != nil {
		built.skip = fmt.Sprintf("no %s to build the old binary from: git=%v (%s) tar=%v (%s)",
			OldTag, archiveWaitErr, strings.TrimSpace(archiveErr.String()), untarRunErr, strings.TrimSpace(tarErr.String()))
		return
	}
	built.oldBin, built.fail = build(oldSrc, filepath.Join(tmp, "old"))
}

func build(dir, out string) (bin, fail string) {
	cmd := exec.Command("go", "build", "-o", out, "./cmd/glowstack")
	cmd.Dir = dir
	if b, err := cmd.CombinedOutput(); err != nil {
		return "", fmt.Sprintf("go build in %s: %v\n%s", dir, err, b)
	}
	return out, ""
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
	for _, path := range []string{"/api/v1/", "/api/v1/status", "/api/v1/presets", "/api/v1/effects",
		"/api/v1/effects/solid", "/api/v1/palettes", "/api/v1/areas", "/api/v1/zones", "/api/v1/mappings",
		"/api/v1/controllers", "/api/v1/undo", "/api/v1/nothing"} {
		api("GET", path, "")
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
	api("PATCH", "/api/v1/presets/test-red/pin", `{"pinned": true}`)
	api("GET", "/api/v1/presets", "")
	api("PATCH", "/api/v1/presets/test-red/pin", `{"pinned": false}`)
	api("PUT", "/api/v1/presets/test-blue", `{"name": "Test blue", "effect": "solid", "params": {"color": "#0000ff"}}`)
	api("POST", "/api/v1/layers", `{"target": "yard", "preset": "test-blue"}`)
	api("DELETE", "/api/v1/presets/test-blue", "")
	api("PUT", "/api/v1/presets/warm", `{"effect": "solid"}`)
	api("POST", "/api/v1/layers", `{"target": "nowhere", "effect": "solid"}`)
	api("PATCH", "/api/v1/layers/99", `{"params": {}}`)
	api("POST", "/api/v1/layers", `{"target": "shed", "preset": "test-red"}`)
	api("POST", "/api/v1/preview/layers", `{"target": "yard", "effect": "solid"}`)
	api("GET", "/api/v1/preview/layers", "")
	dev("front", "POST", "/json/state", `{"on": true, "bri": 200, "seg": [{"id": 2, "on": true, "fx": 0, "col": [[0, 0, 255]]}]}`)
	dev("front", "GET", "/json/state", "")
	dev("front", "GET", "/json", "")
	for _, path := range []string{"/json/si", "/json/eff", "/json/pal", "/json/fxdata", "/json/cfg", "/json/nodes", "/presets.json"} {
		dev("front", "GET", path, "")
	}
	dev("front", "POST", "/json/state", `{"psave": 7, "n": "Saved here"}`)
	dev("front", "GET", "/presets.json", "")
	dev("front", "POST", "/json/state", `{"ps": 7}`)
	dev("front", "GET", "/json/state", "")
	dev("front", "POST", "/json/state", `{"pdel": 7}`)
	dev("porch", "POST", "/json/state", `{"bri": 64}`)
	dev("porch", "GET", "/json/info", "")
	api("GET", "/api/v1/layers", "")
	api("GET", "/api/v1/brightness", "")
	api("GET", "/api/v1/zones", "")
	api("DELETE", "/api/v1/layers/2", "")
	api("DELETE", "/api/v1/layers?owner=cli", "")
	api("GET", "/api/v1/layers", "")
	api("POST", "/api/v1/reload", "")
	api("GET", "/api/v1/status", "")
	// glowctl, from the binary under test.
	for _, args := range [][]string{{"push", "yard", "solid", "color=#123456"}, {"bri", "porch", "0.75"}, {"rm", "5"}} {
		cmd := exec.Command(bin, append([]string{"ctl", "--server", s.api}, args...)...)
		b, err := cmd.CombinedOutput()
		out = append(out, fmt.Sprintf("ctl %v → %v %s", args, err, normalize(string(b))))
	}
	api("GET", "/api/v1/layers", "")
	return out
}

// liveMap reads what the old page reads from /api/map/ once script has
// run: its JSON replies, the plan, and frames from its websocket for three
// subscriptions. The looks on by then are solid, so once their fades end
// the frames hold still; a frame is recorded when three in a row carry the
// same pixels. The frame number and time in its header differ from run to
// run and are left out.
func liveMap(t *testing.T, s *server) []string {
	t.Helper()
	var out []string
	// The WLED device's chase is on top of the shed and the porch: cover
	// it with still looks while the map is read, and take them off after.
	for _, body := range []string{
		`{"id": "compat-shed", "target": "shed", "effect": "solid", "params": {"color": "#40a0ff"}}`,
		`{"id": "compat-porch", "target": "porch", "effect": "solid", "params": {"color": "#a040ff/40"}}`,
	} {
		if code, reply := s.do(t, s.api, "POST", "/api/v1/layers", body); code != http.StatusCreated && code != http.StatusOK {
			t.Fatalf("POST /api/v1/layers %s → %d %s", body, code, reply)
		}
	}
	defer func() {
		for _, id := range []string{"compat-shed", "compat-porch"} {
			if code, reply := s.do(t, s.api, "DELETE", "/api/v1/layers/"+id, ""); code != http.StatusNoContent {
				t.Fatalf("DELETE /api/v1/layers/%s → %d %s", id, code, reply)
			}
		}
	}()
	time.Sleep(time.Second) // the fades
	// The map captures frames only once a request asks for them, so the
	// first replies that read a frame depend on whether one has come yet:
	// on a busy machine the two binaries can differ there. Ask until its
	// power estimate has a frame behind it, then read.
	for deadline := time.Now().Add(10 * time.Second); ; {
		_, reply := s.do(t, s.api, "GET", "/api/map/power", "")
		if !strings.Contains(reply, `"estimate":[]`) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the live map captured no frame in 10 s: %s", reply)
		}
		time.Sleep(20 * time.Millisecond)
	}
	for _, path := range []string{"/api/map/geometry", "/api/map/plans/0", "/api/map/plans/9",
		"/api/map/mappings/front-sweep", "/api/map/pixels/5", "/api/map/pixels/700?show=house",
		"/api/map/pixels/99999", "/api/map/power", "/api/map/preview", "/api/map/preview/layers"} {
		code, reply := s.do(t, s.api, "GET", path, "")
		out = append(out, fmt.Sprintf("GET %s → %d %s", path, code, normalizeMap(reply)))
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws://"+s.api+"/api/map/ws", nil)
	if err != nil {
		t.Fatalf("live map websocket: %v", err)
	}
	defer c.CloseNow()
	c.SetReadLimit(1 << 24)
	for _, sub := range []string{"", `{"areas": ["porch", "shed"], "fps": 5}`, `{"show": "house"}`} {
		if sub != "" {
			if err := c.Write(ctx, websocket.MessageText, []byte(sub)); err != nil {
				t.Fatal(err)
			}
		}
		var subscribed string
		for subscribed == "" {
			typ, b, err := c.Read(ctx)
			if err != nil {
				t.Fatalf("live map websocket, subscription %q: %v", sub, err)
			}
			if typ == websocket.MessageText {
				subscribed = normalizeMap(string(b))
			}
		}
		var last []byte
		same := 0
		for same < 3 {
			typ, b, err := c.Read(ctx)
			if err != nil {
				t.Fatalf("live map websocket, subscription %q: no steady frame: %v", sub, err)
			}
			if typ != websocket.MessageBinary || len(b) < 16 {
				t.Fatalf("live map websocket, subscription %q: unexpected %v message %q", sub, typ, b)
			}
			if last != nil && bytes.Equal(b[16:], last[16:]) && bytes.Equal(b[:4], last[:4]) {
				same++
			} else {
				same = 1
			}
			last = b
		}
		out = append(out, fmt.Sprintf("ws %s → %s; frame header %x, %d bytes of pixels, sha256 %x",
			sub, subscribed, last[:4], len(last)-16, sha256.Sum256(last[16:])))
	}
	return out
}

// normalizeMap is normalize, with the live map's frame number and its
// preview clock's times set aside too.
func normalizeMap(s string) string {
	var v map[string]any
	if json.Unmarshal([]byte(s), &v) == nil {
		for _, k := range []string{"frame", "t", "house_t", "offset"} {
			if _, ok := v[k]; ok {
				v[k] = "…"
			}
		}
		b, _ := json.Marshal(v)
		s = string(b)
	}
	return normalize(s)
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
// the undo point's id; the frame loop's own measures (rates, timings,
// frame counts, and the current drawn by the frame last rendered, pwr);
// and the WLED devices' clocks and addresses.
var volatile = map[string]bool{
	"created": true, "updated": true, "expires": true, "seed": true, "taken": true, "until": true,
	"uptime": true, "time": true, "ip": true, "pmt": true, "fps": true, "pwr": true,
	"started": true, "frames": true, "measured_fps": true, "frame_ms": true, "max_frame_ms": true,
	"late_frames": true,
}

// addedEffects are built-in effects added after OldTag. Filtering them out
// of the effects catalog when comparing against OldTag keeps every pre-existing
// effect checked bit-for-bit without blocking new additive effects.
var addedEffects = map[string]bool{
	"bulbs": true,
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
				} else if k == "effects" {
					if list, ok := v[k].([]any); ok {
						filtered := make([]any, 0, len(list))
						for _, item := range list {
							if m, ok := item.(map[string]any); ok {
								if id, ok := m["id"].(string); ok && addedEffects[id] {
									continue
								}
							}
							filtered = append(filtered, walk(item))
						}
						v[k] = filtered
					} else {
						v[k] = walk(v[k])
					}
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
