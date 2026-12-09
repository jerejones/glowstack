// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package health_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/output/health"
)

func quiet() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func server(t *testing.T, cfg fakewled.Config) *httptest.Server {
	t.Helper()
	d, err := fakewled.New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	var writes atomic.Int32
	h := d.Handler()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writes.Add(1)
		}
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(func() {
		srv.Close()
		if writes.Load() != 0 {
			t.Error("health checker wrote to the controller")
		}
	})
	return srv
}

func TestGoodController(t *testing.T) {
	srv := server(t, fakewled.Config{Name: "shed", Pixels: 604, Channels: "rgbw"})
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{
		{ID: "shed", URL: srv.URL, Pixels: 604, Channels: "rgbw", White: "explicit"},
	}}
	m.Check(t.Context())
	st := m.Status()[0]
	if !st.Reachable || st.Version != "0.15.0-fake" || st.Count != 604 || len(st.Mismatches) != 0 {
		t.Errorf("%+v", st)
	}
}

// WLED always lists LED map 0 in /json/info, file or not; only a
// ledmap.json remaps realtime data.
func TestRespectLedMapsWithoutMap(t *testing.T) {
	live := fakewled.GoodLive
	live.RespectLedMaps = true
	srv := server(t, fakewled.Config{Name: "shed", Pixels: 604, Channels: "rgbw", Live: &live})
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{
		{ID: "shed", URL: srv.URL, Pixels: 604, Channels: "rgbw", White: "explicit"},
	}}
	m.Check(t.Context())
	if st := m.Status()[0]; len(st.Mismatches) != 0 {
		t.Errorf("%+v", st.Mismatches)
	}
}

func TestMisconfiguredController(t *testing.T) {
	srv := server(t, fakewled.Config{Name: "yard", Pixels: 500, Channels: "rgbw", AutoWhite: 2, LedMaps: 1,
		Live: &fakewled.Live{Enabled: false, MainSegmentOnly: true, RespectLedMaps: true, Timeout: 650, DMXAddress: 9}})
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{
		{ID: "yard", URL: srv.URL, Pixels: 480, Channels: "rgbw", White: "explicit"},
	}}
	m.Check(t.Context())
	got := strings.Join(m.Status()[0].Mismatches, "\n")
	for _, want := range []string{
		"reports 500 LEDs, controllers.yaml says 480",
		"realtime receive is off",
		"main segment only",
		"timeout is infinite",
		"gamma correction is on",
		"Force max brightness",
		"LED map",
		"DMX start address 9 shifts DDP data by 2 pixels",
		`auto-white "accurate"`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	// With white: auto the controller is meant to compute W.
	m.Targets[0].White = "auto"
	m2 := &health.Monitor{Log: quiet(), Targets: m.Targets}
	m2.Check(t.Context())
	if got := strings.Join(m2.Status()[0].Mismatches, "\n"); strings.Contains(got, "auto-white") {
		t.Errorf("auto-white flagged under white: auto")
	}
	// With white: auto on an RGBW controller, WLED auto-white being off IS a mismatch.
	offSrv := server(t, fakewled.Config{Name: "yard", Pixels: 480, Channels: "rgbw", AutoWhite: 0})
	m3 := &health.Monitor{Log: quiet(), Targets: []health.Target{
		{ID: "yard", URL: offSrv.URL, Pixels: 480, Channels: "rgbw", White: "auto"},
	}}
	m3.Check(t.Context())
	if got := strings.Join(m3.Status()[0].Mismatches, "\n"); !strings.Contains(got, "auto-white off") {
		t.Errorf("auto-white off not flagged under white: auto; got:\n%s", got)
	}
}

func TestRebootAndUnreachable(t *testing.T) {
	var uptime atomic.Int64
	var cfgReads atomic.Int32
	uptime.Store(100)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/json/info":
			fmt.Fprintf(w, `{"ver":"0.15.0","uptime":%d,"leds":{"count":10}}`, uptime.Load())
		case "/json/cfg":
			cfgReads.Add(1)
			fmt.Fprint(w, `{"if":{"live":{"en":true,"mso":false,"timeout":25,"maxbri":true,"no-gc":true}}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{{ID: "a", URL: srv.URL, Pixels: 10, Channels: "rgb", White: "explicit"}}}
	m.Check(t.Context())
	uptime.Store(160)
	m.Check(t.Context())
	if st := m.Status()[0]; st.Reboots != 0 || cfgReads.Load() != 1 {
		t.Errorf("no reboot yet: %+v, cfg reads %d", st, cfgReads.Load())
	}
	uptime.Store(5)
	m.Check(t.Context())
	if st := m.Status()[0]; st.Reboots != 1 || cfgReads.Load() != 2 || len(st.Mismatches) != 0 {
		t.Errorf("after reboot: %+v, cfg reads %d", st, cfgReads.Load())
	}
	seen := m.Status()[0].LastSeen
	if seen.IsZero() {
		t.Fatal("successful check did not record last seen")
	}
	srv.Close()
	m.Check(t.Context())
	if st := m.Status()[0]; st.Reachable || st.Err == "" || !st.LastSeen.Equal(seen) {
		t.Errorf("closed server still reachable: %+v", st)
	}
}

func TestSetTargets(t *testing.T) {
	a := server(t, fakewled.Config{Name: "shed", Pixels: 10, Channels: "rgb"})
	b := server(t, fakewled.Config{Name: "tower", Pixels: 20, Channels: "rgb"})
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{
		{ID: "shed", URL: a.URL, Pixels: 10, Channels: "rgb", White: "explicit"},
	}}
	m.Check(t.Context())
	m.SetTargets([]health.Target{
		{ID: "shed", URL: a.URL, Pixels: 10, Channels: "rgb", White: "explicit"},
		{ID: "tower", URL: b.URL, Pixels: 20, Channels: "rgb", White: "explicit"},
	})
	if st := m.Status(); len(st) != 2 || !st[0].Reachable || st[1].Reachable || !st[1].Checked.IsZero() {
		t.Fatalf("before the next check: %+v", st)
	}
	m.Check(t.Context())
	if st := m.Status(); !st[1].Reachable || st[1].Count != 20 {
		t.Errorf("after: %+v", st)
	}
}

func TestChangedEndpointRechecksSettings(t *testing.T) {
	a := server(t, fakewled.Config{Name: "shed", Pixels: 10, Channels: "rgb"})
	b := server(t, fakewled.Config{Name: "shed", Pixels: 10, Channels: "rgb", Live: &fakewled.Live{Enabled: false}})
	target := health.Target{ID: "shed", URL: a.URL, Pixels: 10, Channels: "rgb"}
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{target}}
	m.Check(t.Context())
	target.URL = b.URL
	m.SetTargets([]health.Target{target})
	m.Check(t.Context())
	if got := strings.Join(m.Status()[0].Mismatches, "\n"); !strings.Contains(got, "realtime receive is off") {
		t.Fatalf("replacement controller's settings were not checked: %q", got)
	}
}

func TestChangedEndpointDiscardsInflightCheck(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	old := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		<-release
		fmt.Fprint(w, `{"ver":"old","uptime":100,"leds":{"count":10}}`)
	}))
	defer old.Close()
	replacement := server(t, fakewled.Config{Name: "shed", Pixels: 10, Channels: "rgb"})
	target := health.Target{ID: "shed", URL: old.URL, Pixels: 10, Channels: "rgb"}
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{target}}
	done := make(chan struct{})
	go func() { m.Check(t.Context()); close(done) }()
	<-entered
	target.URL = replacement.URL
	m.SetTargets([]health.Target{target})
	m.Check(t.Context())
	close(release)
	<-done
	if st := m.Status()[0]; st.Version != "0.15.0-fake" {
		t.Fatalf("old endpoint overwrote replacement health: %+v", st)
	}
}

func TestRebootAfterOfflineRefreshesSettings(t *testing.T) {
	var offline atomic.Bool
	var uptime atomic.Int64
	var cfgReads atomic.Int32
	uptime.Store(100)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if offline.Load() {
			http.Error(w, "offline", http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/json/info":
			fmt.Fprintf(w, `{"ver":"test","uptime":%d,"leds":{"count":10}}`, uptime.Load())
		case "/json/cfg":
			cfgReads.Add(1)
			fmt.Fprintf(w, `{"if":{"live":{"en":%t}}}`, uptime.Load() >= 100)
		}
	}))
	defer srv.Close()
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{{ID: "shed", URL: srv.URL, Pixels: 10}}}
	m.Check(t.Context())
	offline.Store(true)
	m.Check(t.Context())
	offline.Store(false)
	uptime.Store(5)
	m.Check(t.Context())
	st := m.Status()[0]
	if st.Reboots != 1 || cfgReads.Load() != 2 || !strings.Contains(strings.Join(st.Mismatches, "\n"), "realtime receive is off") {
		t.Fatalf("missed offline reboot: %+v; cfg reads %d", st, cfgReads.Load())
	}
}

// Run's schedule (WP16 review 1, M5): a round of checks at start, then one
// a minute (DefaultInterval), and one at once when CheckNow asks (the test
// servers' seam: SIGUSR1 with --loopback). Each tick is the test's, at a
// time the manual clock gives, so nothing here waits on the clock.
func TestRunChecksAtStartEveryMinuteAndWhenAsked(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/json/info" {
			hits.Add(1)
		}
		http.Error(w, "gone", http.StatusServiceUnavailable)
	}))
	t.Cleanup(srv.Close)
	m := &health.Monitor{Log: quiet(), Targets: []health.Target{{ID: "shed", URL: srv.URL, Pixels: 10, Channels: "rgb", White: "explicit"}}}
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	tick := make(chan time.Time)
	asked := make(chan time.Duration, 1)
	rounds := make(chan struct{}, 4)
	health.Schedule(m, func(d time.Duration) (<-chan time.Time, func()) {
		asked <- d
		return tick, func() {}
	}, func() { rounds <- struct{}{} })
	// A round that never comes fails here by name; the bound is a failure's, not a wait the test relies on.
	round := func(what string) {
		t.Helper()
		select {
		case <-rounds:
		case <-time.After(10 * time.Second):
			t.Fatalf("no round of checks %s", what)
		}
	}
	// OnRound is told after each round, before that round's asks are answered (T-power).
	// The third round is CheckNow's: its watcher waits until the test has published the ask's channel, so its check
	// that the ask is still open is always made (T-power review 1, N1).
	var told atomic.Int32
	var answeredFirst atomic.Bool
	var pending <-chan struct{}
	published := make(chan struct{})
	m.OnRound(func() {
		if told.Add(1) != 3 {
			return
		}
		<-published
		select {
		case <-pending:
			answeredFirst.Store(true)
		default:
		}
	})
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error)
	go func() { done <- m.Run(ctx) }()
	round("at start")
	if d := <-asked; d != time.Minute {
		t.Fatalf("the schedule's interval: %v, want a minute", d)
	}
	if n := hits.Load(); n != 1 {
		t.Fatalf("checks at start: %d", n)
	}
	clk.Advance(time.Minute)
	tick <- clk.Now()
	round("after a minute's tick")
	if n := hits.Load(); n != 2 {
		t.Fatalf("checks after a minute's tick: %d", n)
	}
	answered := m.CheckNow()
	pending = answered
	close(published)
	round("after CheckNow")
	if told.Load() != 3 || answeredFirst.Load() {
		t.Fatalf("OnRound told %d times (want a round's 3), the ask answered before it: %v", told.Load(), answeredFirst.Load())
	}
	select {
	case <-answered:
	default:
		t.Fatal("the round CheckNow asked for is done, and its channel is still open")
	}
	if n := hits.Load(); n != 3 || m.Status()[0].Reachable {
		t.Fatalf("checks after CheckNow: %d, %+v", n, m.Status()[0])
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if n := hits.Load(); n != 3 {
		t.Fatalf("a round with no tick and no ask: %d checks", n)
	}
}
