// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Command glowstack loads an installation's config and data folders,
// solves the layout, prints a summary and runs the frame loop, sending
// frames to the controllers over DDP and serving the control API
// (/api/v1/, with calibration mode under /api/v1/calibration) and the
// live map (/map/) on --http, and the new UI at /v2/ with its API under
// /api/ui/v1/ (internal/uiapi).
//
// Each zone with a `device:` block is also a WLED device for Home
// Assistant (internal/wled), listening on its configured ip and port.
// --wled-bind=HOST:PORT moves them, for development: the first device on
// PORT, the next on PORT+1 and so on (PORT 0: free ports; each device's
// address is logged). --wled-bind=off runs none. --mdns advertises them.
//
// --output chooses the controllers to send to: none (the default; all with
// --loopback), all, or a comma-separated list of ids. --loopback=PORT sends
// controller i to 127.0.0.1:PORT+i instead of its configured address, for
// testing with cmd/fakewled; health checks then go there too.
//
// `glowstack ctl …` is the control API's command-line client instead (see
// internal/ctl).
//
// `glowstack anchors accept|shift|clear …` settles a run's measurements in
// anchors.yaml after its LED count changed (see anchorsMain).
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/asynclog"
	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/ctl"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/mapview"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/output/wire"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/uiapi"
	"github.com/jerejones/glowstack/internal/wled"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "ctl" {
		os.Exit(ctl.Main(os.Args[2:], os.Stdout, os.Stderr))
	}
	if len(os.Args) > 1 && os.Args[1] == "anchors" {
		os.Exit(anchorsMain(os.Args[2:]))
	}
	configDir := flag.String("config", "/config", "config folder (read-only)")
	dataDir := flag.String("data", "/data", "data folder (writable): state.json, anchors.yaml, presets.saved.yaml")
	fps := flag.Float64("fps", 0, "frame rate (default: glowstack.yaml's fps, else 40)")
	check := flag.Bool("check", false, "load, solve and print the summary, then exit")
	httpAddr := flag.String("http", ":8080", "HTTP listen address for the control API (/api/v1/), the live map (/map/) and the new UI (/v2/)")
	outputs := flag.String("output", "none", "controllers to send to: all, none, or comma-separated ids (default none; with --loopback, default all)")
	wledBind := flag.String("wled-bind", "", `listen address for the zones' WLED devices instead of their configured ones: HOST:PORT puts the first on PORT, the next on PORT+1 (PORT 0: free ports); "off" for none`)
	mdnsOn := flag.Bool("mdns", false, "advertise the zones' WLED devices over mDNS (_wled._tcp), for Home Assistant's discovery")
	loopback := flag.Int("loopback", 0, "send controller i to 127.0.0.1:PORT+i (DDP and health checks), for cmd/fakewled")
	clockAt := flag.String("clock-at", "", "a test server's clock, only with --loopback: it starts at this RFC 3339 instant and runs; a line \"clock <RFC 3339>\" on stdin moves it")
	flag.Parse()
	// Sending to real controllers takes over their lights, so it must be asked
	// for explicitly. --loopback only reaches local fakes, so it defaults to all.
	outputSet := false
	flag.Visit(func(f *flag.Flag) { outputSet = outputSet || f.Name == "output" })
	if !outputSet && *loopback > 0 {
		*outputs = "all"
	}

	// The log is written by one goroutine of its own, behind a bounded
	// queue: a stalled stderr can't stop a frame, whoever logs (lines that
	// don't fit are counted and the count said). The line that explains a
	// failed run is kept aside and written last; shutting the log down
	// waits a bounded time on stderr (internal/asynclog).
	logs := asynclog.New(slog.NewTextHandler(os.Stderr, nil), 4096, os.Stderr)
	log := slog.New(logs)
	exit := func(code int) {
		logs.Shutdown(clock.Real{})
		os.Exit(code)
	}
	defer func() {
		if logs.Recovered(recover(), clock.Real{}) {
			os.Exit(2)
		}
	}()
	if strings.TrimSpace(*httpAddr) == "" {
		fmt.Fprintln(os.Stderr, "--http cannot be empty; the web UI and HTTP API are required")
		exit(2)
	}
	var out *wire.Outputs
	// noSampling is the page's sampling seam (SIGUSR2 below, --loopback only).
	var noSampling atomic.Bool
	opts := app.Options{ConfigDir: *configDir, DataDir: *dataDir, FPS: *fps, Log: log}
	// A test server's one clock (FX5c review 1, M1): what the app reads its
	// time from (the schedule, Calibrate, the frames, the pong's wall), set
	// by the test, only with --loopback; a deployed Glowstack never runs
	// with --loopback, so never on the system's clock but its own.
	var testClock *clock.Settable
	if *clockAt != "" {
		if *loopback <= 0 {
			fmt.Fprintln(os.Stderr, "--clock-at is a test server's, only with --loopback")
			exit(2)
		}
		at, err := time.Parse(time.RFC3339, *clockAt)
		if err != nil {
			fmt.Fprintln(os.Stderr, "--clock-at:", err)
			exit(2)
		}
		testClock = clock.NewSettable(at)
		opts.Clock = testClock
	}
	opts.Effects = func(r *render.Registry) error {
		return errors.Join(effects.Register(r), calibrate.Register(r))
	}
	opts.NewSink = func(a *app.App) (output.Sink, error) {
		if *check {
			return nil, nil
		}
		var err error
		out, err = wire.New(a.Layout, wire.Options{Select: *outputs, Loopback: *loopback, Log: log})
		return out, err
	}
	opts.Services = append(opts.Services, func(ctx context.Context, a *app.App) error {
		if out == nil {
			return nil
		}
		return out.Run(ctx)
	})
	page := uiapi.Mount(uiapi.Options{Practice: *outputs == "none", NoSampling: &noSampling})
	opts.Services = append(opts.Services, httpserver.New(*httpAddr, api.Mount, mapview.Mount(mapview.Options{}), calibrate.Mount, page).Service())
	if *wledBind != "off" {
		opts.Services = append(opts.Services, wled.New(wled.Options{Bind: *wledBind, MDNS: *mdnsOn}).Service())
	}
	a, err := app.New(opts)
	if err != nil {
		var errs config.Errors
		if errors.As(err, &errs) {
			for _, e := range errs {
				fmt.Fprintln(os.Stderr, e)
			}
		} else {
			fmt.Fprintln(os.Stderr, err)
		}
		exit(1)
	}
	a.Summary(os.Stdout)
	for _, w := range output.Check(a.Layout, a.Ticker.FPS()) {
		fmt.Fprintln(os.Stdout, "warning:", w)
	}
	if *check {
		if err := a.Close(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			exit(1)
		}
		logs.Shutdown(clock.Real{})
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// SIGHUP reloads the config, like POST /api/v1/reload.
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	go func() {
		for range hup {
			if _, err := a.Reload(); err != nil {
				log.Error("reload failed; keeping the old config", "err", err)
			}
		}
	}()
	// SIGUSR1 checks the controllers now, only with --loopback: a test
	// server sending to cmd/fakewled, whose harness stops a fake and asks
	// rather than waiting for the minute's check (WP16 review 1, M5). A
	// deployed Glowstack never runs with --loopback, and a signal comes
	// only from this machine's same user, never from the network.
	if *loopback > 0 && out != nil {
		usr1 := make(chan os.Signal, 1)
		signal.Notify(usr1, syscall.SIGUSR1)
		go func() {
			for range usr1 {
				done := out.CheckNow()
				go func() {
					<-done
					log.Info("controllers checked now, asked by a signal")
				}()
			}
		}()
	}
	// SIGUSR2 stops the page's asks for a sample of what is sent, and starts
	// them again, only with --loopback: a test server whose harness stops
	// sampling without changing the house or anything sent (FX3a review 2,
	// M4). As SIGUSR1, never on a deployed Glowstack.
	if *loopback > 0 {
		usr2 := make(chan os.Signal, 1)
		signal.Notify(usr2, syscall.SIGUSR2)
		go func() {
			for range usr2 {
				off := !noSampling.Load()
				noSampling.Store(off)
				log.Info("sampling stopped or started, asked by a signal", "stopped", off)
			}
		}()
	}
	// The test's clock is moved by a line on stdin, "clock <RFC 3339>"
	// (--clock-at, with --loopback only): its pending timers are armed again
	// for the new time, and the line logged once it is.
	if testClock != nil {
		go func() {
			in := bufio.NewScanner(os.Stdin)
			for in.Scan() {
				arg, ok := strings.CutPrefix(strings.TrimSpace(in.Text()), "clock ")
				at, err := time.Parse(time.RFC3339, strings.TrimSpace(arg))
				if !ok || err != nil {
					log.Warn("the test clock's line was not read", "line", in.Text())
					continue
				}
				testClock.Set(at)
				log.Info("clock set", "at", at.Format(time.RFC3339))
			}
		}()
	}
	log.Info("running", "fps", a.Ticker.FPS())
	if err := a.Run(ctx); err != nil {
		logs.Last("stopped", "err", err)
		exit(1)
	}
	log.Info("stopped", "late_frames", a.Ticker.Late())
	logs.Shutdown(clock.Real{})
}

const anchorsUsage = `usage: glowstack anchors [--config DIR] [--data DIR] accept RUN
       glowstack anchors [--config DIR] [--data DIR] shift RUN AT N
       glowstack anchors [--config DIR] [--data DIR] clear RUN

Settles a run's measurements in anchors.yaml after its LED count changed:
  accept  LEDs were added or removed at the run's far end; keep every offset
  shift   N LEDs were added (negative: removed) before offset AT; move the
          offsets at or past AT by N
  clear   drop the run's measurements and recalibrate it
`

// anchorsMain runs `glowstack anchors`.
func anchorsMain(args []string) int {
	fs := flag.NewFlagSet("anchors", flag.ContinueOnError)
	fs.Usage = func() { fmt.Fprint(os.Stderr, anchorsUsage) }
	configDir := fs.String("config", "/config", "config folder (read-only)")
	dataDir := fs.String("data", "/data", "data folder holding anchors.yaml")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	rest := fs.Args()
	want := map[string]int{calibrate.AdjustAccept: 2, calibrate.AdjustShift: 4, calibrate.AdjustClear: 2}
	if len(rest) == 0 || want[rest[0]] != len(rest) {
		fs.Usage()
		return 2
	}
	adj := calibrate.Adjustment{Op: rest[0], Run: rest[1]}
	if adj.Op == calibrate.AdjustShift {
		var err1, err2 error
		adj.At, err1 = strconv.Atoi(rest[2])
		adj.N, err2 = strconv.Atoi(rest[3])
		if err1 != nil || err2 != nil {
			fmt.Fprintln(os.Stderr, "shift: AT and N are whole numbers of LEDs")
			return 2
		}
	}
	msg, err := calibrate.Adjust(*configDir, *dataDir, adj)
	if msg != "" {
		fmt.Println(msg)
	}
	if err != nil {
		if msg != "" {
			fmt.Fprintln(os.Stderr, "the config still doesn't load:")
		}
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}
