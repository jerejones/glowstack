// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestLoadPerScreen measures what each connected screen costs the server,
// on the large site with a moving look on every light: the server's CPU
// (from /proc, Linux only) and the bytes sent, with 0 to maxScreens screens
// each taking every light at 20 frames a second. It runs only when asked:
//
//	go build -o /tmp/glowstack ./cmd/glowstack
//	GLOWSTACK_LOAD_BIN=/tmp/glowstack go test -run LoadPerScreen -v ./internal/uiapi
//
// docs/architecture.md (F3b.5) records what it measured.
func TestLoadPerScreen(t *testing.T) {
	t.Parallel()
	bin := os.Getenv("GLOWSTACK_LOAD_BIN")
	if bin == "" {
		t.Skip("GLOWSTACK_LOAD_BIN is not set")
	}
	site := "../../examples/fictional-large"
	data := t.TempDir()
	copyTree(t, filepath.Join(site, "data"), data)
	cmd := exec.Command(bin, "--config", filepath.Join(site, "config"), "--data", data, "--http", "127.0.0.1:0",
		"--output", "none", "--wled-bind", "off")
	stderr, _ := cmd.StderrPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	addr := make(chan string, 1)
	go func() {
		re := regexp.MustCompile(`msg="http listening" addr=(\S+)`)
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			if m := re.FindStringSubmatch(sc.Text()); m != nil {
				addr <- m[1]
			}
		}
	}()
	var url string
	select {
	case a := <-addr:
		url = "http://" + a
	case <-time.After(30 * time.Second):
		t.Fatal("glowstack did not start")
	}
	r := &rig{t: t, url: url}
	r.do("DELETE", url+"/api/v1/layers", nil, nil)
	r.do("POST", url+"/api/v1/layers", map[string]any{"target": "all", "effect": "chase"}, nil)

	cpu := func() time.Duration {
		b, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", cmd.Process.Pid))
		if err != nil {
			t.Fatal(err)
		}
		f := strings.Fields(string(b[strings.LastIndexByte(string(b), ')')+2:]))
		ut, _ := strconv.Atoi(f[11])
		st, _ := strconv.Atoi(f[12])
		return time.Duration(ut+st) * time.Second / 100 // USER_HZ
	}
	const span = 5 * time.Second
	var clients []*client
	var base float64
	for _, n := range []int{0, 1, 4, 8, maxScreens} {
		for len(clients) < n {
			c := r.dial(r.session(SessionRequest{Device: "desktop"}).Session)
			c.first()
			if err := c.send(WatchMessage{Type: "watch", Frames: &FrameWatch{FPS: 20, Show: "house"}}); err != nil {
				t.Fatal(err)
			}
			clients = append(clients, c)
		}
		time.Sleep(time.Second)
		frames0, bytes0 := 0, 0
		for _, c := range clients {
			c.mu.Lock()
			frames0 += len(c.frames)
			for _, f := range c.frames {
				bytes0 += len(f.msg)
			}
			c.frames = c.frames[:0]
			c.mu.Unlock()
		}
		c0, t0 := cpu(), time.Now()
		time.Sleep(span)
		used := float64(cpu()-c0) / float64(time.Since(t0)) * 100
		frames1, sent := 0, 0
		for _, c := range clients {
			c.mu.Lock()
			frames1 += len(c.frames)
			for _, f := range c.frames {
				sent += len(f.msg)
			}
			c.frames = c.frames[:0]
			c.mu.Unlock()
		}
		if n == 0 {
			base = used
		}
		per := 0.0
		if n > 0 {
			per = (used - base) / float64(n)
		}
		secs := span.Seconds()
		t.Logf("%2d screens: server CPU %5.1f%% of a core (%+.1f%% a screen), %4.1f frames/s a screen, %5.2f MB/s sent",
			n, used, per, float64(frames1)/secs/max(float64(n), 1), float64(sent)/secs/1e6)
	}
}
