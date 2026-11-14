// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Command fakewled runs one or more fake WLED controllers on loopback, for
// running Glowstack with no hardware. Each fake receives DDP on a UDP port
// and serves /json/info, /json/cfg and a page showing its pixels on the
// same TCP port. It logs per-frame stats now and then.
//
// Fake every controller of an installation, on 127.0.0.1:40481 onwards in
// controllers.yaml order (matching glowstack --loopback=40481):
//
//	fakewled --from-config examples/fictional/config --base-port 40481
//
// Or describe the fakes in a small YAML file (see fakewled.Config):
//
//	devices:
//	  - { name: shed, listen: 127.0.0.1:40481, pixels: 604, channels: rgbw }
//	  - name: yard
//	    listen: 127.0.0.1:40482
//	    pixels: 480
//	    live: { en: true, timeout: 25, maxbri: false, no-gc: false }   # replaces all the defaults
//
// Or one fake from flags: fakewled --listen 127.0.0.1:40481 --pixels 300.
//
// --skip names fakes to leave unstarted, as controllers that are powered
// off. --stoppable names fakes that stop answering on request: SIGUSR1
// stops them (DDP and HTTP both close) and SIGUSR2 starts them again on
// the same address. examples/fictional-large/fake/fakewled.flags has both
// for that site:
//
//	fakewled --from-config examples/fictional-large/config --base-port 40481 \
//	    $(cat examples/fictional-large/fake/fakewled.flags)
//	kill -USR1 <pid>   # the stoppable fakes stop answering
//	kill -USR2 <pid>   # and come back
//
// Addresses must be loopback.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/fakewled"
)

func main() {
	file := flag.String("config", "", "YAML file listing fake devices")
	fromConfig := flag.String("from-config", "", "Glowstack config folder: fake each controller in controllers.yaml")
	basePort := flag.Int("base-port", 40481, "with --from-config: first port; controller i gets base+i")
	listen := flag.String("listen", "127.0.0.1:40481", "single fake: UDP and TCP address")
	pixels := flag.Int("pixels", 300, "single fake: LED count")
	channels := flag.String("channels", "rgb", "single fake: rgb or rgbw")
	name := flag.String("name", "fake", "single fake: name")
	every := flag.Duration("stats", 5*time.Second, "log frame stats this often (0 = never)")
	skip := flag.String("skip", "", "comma-separated fakes to leave unstarted")
	stoppable := flag.String("stoppable", "", "comma-separated fakes that SIGUSR1 stops and SIGUSR2 starts again")
	flag.Parse()

	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	cfgs, err := devices(*file, *fromConfig, *basePort, fakewled.Config{Name: *name, Listen: *listen, Pixels: *pixels, Channels: *channels})
	if err == nil {
		cfgs, err = without(cfgs, names(*skip))
	}
	if err == nil {
		err = known(cfgs, names(*stoppable))
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	var devs []*fakewled.Device
	for _, c := range cfgs {
		if err := loopbackOnly(c.Listen); err != nil {
			fmt.Fprintf(os.Stderr, "fake %s: %v\n", c.Name, err)
			os.Exit(1)
		}
		d, err := fakewled.New(c)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		devs = append(devs, d)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// Listen for the stop and start signals before any fake starts, so a
	// signal sent just after launch is never the default (which exits).
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGUSR1, syscall.SIGUSR2)
	defer signal.Stop(sig)
	f := newFleet(ctx, log)
	for _, d := range devs {
		c := d.Config()
		log.Info("fake WLED", "name", c.Name, "listen", c.Listen, "pixels", c.Pixels, "channels", c.Channels,
			"page", "http://"+c.Listen+"/")
		f.start(d)
	}
	if s := names(*skip); len(s) > 0 {
		log.Info("not started", "fakes", strings.Join(s, ","))
	}
	// The last line of the start: every fake above has been started (the
	// end-to-end harness waits for it, then for each to take connections,
	// before it starts Glowstack, so Glowstack's first check finds them).
	log.Info("fakes started", "count", len(devs))
	f.wg.Go(func() { onRequest(f, devs, names(*stoppable), sig) })
	if *every > 0 {
		f.wg.Go(func() { logStats(f.ctx, log, devs, *every) })
	}
	f.wg.Wait()
}

// fleet runs the fakes until its context is done or one fails. A fake
// can be stopped and started again on its own.
type fleet struct {
	ctx  context.Context
	fail context.CancelFunc
	log  *slog.Logger
	wg   sync.WaitGroup

	mu      sync.Mutex
	running map[string]func() // stops a running fake and waits for it
}

func newFleet(ctx context.Context, log *slog.Logger) *fleet {
	ctx, cancel := context.WithCancel(ctx)
	return &fleet{ctx: ctx, fail: cancel, log: log, running: map[string]func(){}}
}

// start serves d unless it is already running.
func (f *fleet) start(d *fakewled.Device) {
	name := d.Config().Name
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.running[name]; ok {
		return
	}
	ctx, cancel := context.WithCancel(f.ctx)
	done := make(chan struct{})
	f.running[name] = func() { cancel(); <-done }
	f.wg.Go(func() {
		defer close(done)
		if err := d.Serve(ctx); err != nil {
			f.log.Error("fake stopped", "name", name, "err", err)
			f.fail()
		}
	})
}

// stop closes a running fake's ports and returns once they are closed.
func (f *fleet) stop(name string) {
	f.mu.Lock()
	stop, ok := f.running[name]
	delete(f.running, name)
	f.mu.Unlock()
	if ok {
		stop()
	}
}

// onRequest stops the named fakes on SIGUSR1 and starts them again on
// SIGUSR2, until the fleet ends. With none named, the signals do nothing.
func onRequest(f *fleet, devs []*fakewled.Device, which []string, sig <-chan os.Signal) {
	for {
		select {
		case <-f.ctx.Done():
			return
		case s := <-sig:
			for _, d := range devs {
				name := d.Config().Name
				if !slices.Contains(which, name) {
					continue
				}
				if s == syscall.SIGUSR1 {
					f.stop(name)
					f.log.Info("fake stopped on request", "name", name)
				} else {
					f.start(d)
					f.log.Info("fake started again", "name", name)
				}
			}
		}
	}
}

// names splits a comma-separated list, dropping empty entries.
func names(list string) []string {
	var out []string
	for _, n := range strings.Split(list, ",") {
		if n = strings.TrimSpace(n); n != "" {
			out = append(out, n)
		}
	}
	return out
}

// known checks that every name is one of the fakes.
func known(cfgs []fakewled.Config, names []string) error {
	for _, n := range names {
		if !slices.ContainsFunc(cfgs, func(c fakewled.Config) bool { return c.Name == n }) {
			return fmt.Errorf("no fake named %q", n)
		}
	}
	return nil
}

// without drops the named fakes; every name must be one of them.
func without(cfgs []fakewled.Config, skip []string) ([]fakewled.Config, error) {
	if err := known(cfgs, skip); err != nil {
		return nil, err
	}
	return slices.DeleteFunc(cfgs, func(c fakewled.Config) bool { return slices.Contains(skip, c.Name) }), nil
}

func devices(file, fromConfig string, base int, single fakewled.Config) ([]fakewled.Config, error) {
	switch {
	case file != "" && fromConfig != "":
		return nil, errors.New("use --config or --from-config, not both")
	case file != "":
		b, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		var f struct {
			Devices []fakewled.Config `yaml:"devices"`
		}
		if err := yaml.Unmarshal(b, &f); err != nil {
			return nil, fmt.Errorf("%s: %w", file, err)
		}
		if len(f.Devices) == 0 {
			return nil, fmt.Errorf("%s: no devices", file)
		}
		return f.Devices, nil
	case fromConfig != "":
		c, err := config.Load(fromConfig, "")
		if err != nil {
			return nil, err
		}
		var out []fakewled.Config
		for i, ctl := range c.Controllers {
			out = append(out, fakewled.Config{Name: ctl.ID, Listen: net.JoinHostPort("127.0.0.1", strconv.Itoa(base+i)),
				Pixels: ctl.Pixels, Channels: ctl.Channels})
		}
		return out, nil
	default:
		return []fakewled.Config{single}, nil
	}
}

// loopbackOnly refuses anything but a loopback address: the fakes are for
// testing on this machine.
func loopbackOnly(addr string) error {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return err
	}
	if host == "localhost" {
		return nil
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("listen address %q is not loopback", addr)
	}
	return nil
}

func logStats(ctx context.Context, log *slog.Logger, devs []*fakewled.Device, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	prev := make([]uint64, len(devs))
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		for i, d := range devs {
			frame, st := d.Frame()
			if st.Frames == prev[i] {
				continue
			}
			c := d.Config()
			ch := len(frame) / c.Pixels
			lit := 0
			for p := 0; p < len(frame); p += ch {
				for _, b := range frame[p : p+ch] {
					if b != 0 {
						lit++
						break
					}
				}
			}
			sample := func(p int) string { return fmt.Sprintf("%d:%x", p, frame[p*ch:p*ch+ch]) }
			log.Info("frames", "name", c.Name, "frames", st.Frames-prev[i], "fps", fmt.Sprintf("%.1f", st.FPS),
				"pixels", c.Pixels, "lit", lit, "crc32", fmt.Sprintf("%08x", st.Checksum),
				"sample", sample(0)+" "+sample(c.Pixels/2)+" "+sample(c.Pixels-1), "rejected", st.Rejected, "from", st.Source)
			prev[i] = st.Frames
		}
	}
}
