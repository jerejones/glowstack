// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jerejones/glowstack/internal/clock"
	"log/slog"
	"maps"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/output/wire"
)

// fleet is the large site's fakes as `dev.sh` runs them: one per
// controller, the three with no working strip not started. DDP goes to a
// free block of loopback ports, as --loopback sends it; the HTTP side (the
// read-only health checks) goes through a transport into each fake's
// handler, so a test can fail the management channel alone (http) or
// stop a fake outright (both).
type fleet struct {
	t    *testing.T
	base int
	mu   sync.Mutex
	devs map[string]*fakewled.Device
	port map[int]string // HTTP port → controller id
	http map[string]bool
	udp  map[string]context.CancelFunc
	pcs  map[string]net.PacketConn
	reqs map[string][]string // the requests each fake was sent
}

// ephemeralLow is the lowest port the system hands out for a port 0
// (Linux's ip_local_port_range; 32768, its default, where it can't be
// read).
func ephemeralLow() int {
	if b, err := os.ReadFile("/proc/sys/net/ipv4/ip_local_port_range"); err == nil {
		if f := strings.Fields(string(b)); len(f) == 2 {
			if n, err := strconv.Atoi(f[0]); err == nil {
				return n
			}
		}
	}
	return 32768
}

// largeSkipped are the fakes dev.sh leaves unstarted (fakewled.flags):
// none of their strips is wired yet.
var largeSkipped = []string{"shed-side", "tower-top", "hoops"}

func newFleet(t *testing.T, cfgDir string, skip []string) *fleet {
	t.Helper()
	cfg, err := config.Load(cfgDir, "")
	if err != nil {
		t.Fatal(err)
	}
	f := &fleet{t: t, devs: map[string]*fakewled.Device{}, port: map[int]string{}, http: map[string]bool{},
		udp: map[string]context.CancelFunc{}, pcs: map[string]net.PacketConn{}, reqs: map[string][]string{}}
	// A block of loopback UDP ports, one per controller, all free, below
	// the ports the system hands out for "127.0.0.1:0". The fleet's app
	// streams to every controller's port all the while, to those it
	// skips or stops too, and a port it has closed is free for anyone:
	// in the ephemeral range, another test's fake could be given it and
	// shown the fleet's frames (T-hang, the third failure).
	lo, hi := 20000, ephemeralLow()-len(cfg.Controllers)
	if hi-lo < 1000 {
		lo = 1024
	}
	for try := 0; ; try++ {
		if try == 50 {
			t.Fatal("no free block of loopback UDP ports")
		}
		f.base = lo + rand.IntN(hi-lo)
		ok := true
		for i := range cfg.Controllers {
			pc, err := net.ListenPacket("udp", net.JoinHostPort("127.0.0.1", strconv.Itoa(f.base+i)))
			if err != nil {
				ok = false
				break
			}
			f.pcs[cfg.Controllers[i].ID] = pc
		}
		if ok {
			break
		}
		for _, pc := range f.pcs {
			pc.Close()
		}
		clear(f.pcs)
	}
	for i, c := range cfg.Controllers {
		d, err := fakewled.New(fakewled.Config{Name: c.ID, Pixels: c.Pixels, Channels: c.Channels})
		if err != nil {
			t.Fatal(err)
		}
		f.devs[c.ID], f.port[f.base+i] = d, c.ID
		if slices.Contains(skip, c.ID) {
			f.pcs[c.ID].Close()
			delete(f.pcs, c.ID)
			continue
		}
		f.serveUDP(c.ID)
		f.http[c.ID] = true
	}
	t.Cleanup(func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		for _, cancel := range f.udp {
			cancel()
		}
	})
	return f
}

func (f *fleet) serveUDP(id string) {
	ctx, cancel := context.WithCancel(context.Background())
	f.udp[id] = cancel
	d, pc := f.devs[id], f.pcs[id]
	go func() { _ = d.ServeUDP(ctx, pc) }()
}

// RoundTrip serves a check from the fake on that port, or fails as a
// controller that does not answer.
func (f *fleet) RoundTrip(r *http.Request) (*http.Response, error) {
	_, p, _ := net.SplitHostPort(r.URL.Host)
	port, _ := strconv.Atoi(p)
	f.mu.Lock()
	id := f.port[port]
	up := f.http[id]
	f.reqs[id] = append(f.reqs[id], r.Method+" "+r.URL.Path)
	f.mu.Unlock()
	if !up {
		return nil, errors.New("connect: connection refused")
	}
	w := httptest.NewRecorder()
	in := httptest.NewRequestWithContext(r.Context(), r.Method, r.URL.String(), r.Body)
	f.devs[id].Handler().ServeHTTP(w, in)
	return w.Result(), nil
}

// failHTTP makes a fake stop answering checks; its DDP side keeps
// receiving frames.
func (f *fleet) failHTTP(id string, failed bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.http[id] = !failed
}

// stop closes a fake's DDP port and fails its checks.
func (f *fleet) stop(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.http[id] = false
	f.udp[id]()
	delete(f.udp, id)
}

// requests is every request any fake was sent.
func (f *fleet) requests() map[string][]string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := map[string][]string{}
	for id, rs := range f.reqs {
		out[id] = slices.Clone(rs)
	}
	return out
}

// healthRig is the large site on its fakes, checked every 20 ms.
func healthRig(t *testing.T, data string, opts ...rigOptions) (*rig, *fleet) {
	t.Helper()
	site := "../../examples/fictional-large"
	f := newFleet(t, filepath.Join(site, "config"), largeSkipped)
	var out *wire.Outputs
	sink := func(a *app.App) (output.Sink, error) {
		var err error
		out, err = wire.New(a.Layout, wire.Options{Select: "all", Loopback: f.base, HealthInterval: 20 * time.Millisecond,
			Client: &http.Client{Transport: f, Timeout: time.Second}, Log: slog.New(slog.DiscardHandler)})
		return out, err
	}
	run := func(ctx context.Context, _ *app.App) error { return out.Run(ctx) }
	o := rigOptions{}
	if len(opts) > 0 {
		o = opts[0]
	}
	o.site, o.data, o.sink, o.services = "fictional-large", data, sink, []app.Service{run}
	r := newRig(t, o)
	return r, f
}

// health samples twice (rates need two) and reads the topic.
func (r *rig) health() Health {
	u := r.uiOf()
	u.health.sample()
	u.health.sample()
	return u.healthTopic()
}

// controllerHealth is one controller's row.
func healthController(h Health, t *testing.T, id string) ControllerHealth {
	t.Helper()
	for _, c := range h.Controllers {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no controller %s in %+v", id, h.Controllers)
	return ControllerHealth{}
}

// waitHealth reads health until ok, or fails.
func (r *rig) waitHealth(what string, ok func(Health) bool) Health {
	r.t.Helper()
	// Read again every 20 ms, a recheck, not a deadline: the test's own
	// timeout is the only one (E-redo review 2, M2b).
	for {
		h := r.health()
		if ok(h) {
			return h
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// checked is when every started fake has answered a check.
func checked(h Health) bool {
	for _, c := range h.Controllers {
		if c.Answers == nil {
			return false
		}
	}
	return true
}

// darkWords are what no part of health may say about a controller's
// lights: loss of contact does not establish darkness.
var darkWords = regexp.MustCompile(`(?i)\bdark\b|\bunlit\b|lights? (are|is) off`)

// noDarkClaim fails if health says lights are dark.
func noDarkClaim(t *testing.T, h Health) {
	t.Helper()
	b, _ := json.Marshal(h)
	if m := darkWords.Find(b); m != nil {
		t.Errorf("health claims lights are dark (%q):\n%s", m, b)
	}
}

// The large site with nothing wrong: every controller the config has, in
// its true state on the fakes, and the needs-you list empty.
func TestHealthWithNothingWrong(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data) // the east fence's controller carries the mark
	r, _ := healthRig(t, data)
	// Lighting is what Glowstack sends lit (FX3a, WS1): every strip a dim gray (lit, under every supply's limit), and a sample of it, so each controller with a
	// working strip has one lit, whatever the site's own looks are doing at that moment.
	r.clear()
	r.push("everything", "#101010")
	r.measured(1)
	h := r.waitHealth("checked every controller", func(h Health) bool {
		n := 0
		for _, c := range h.Controllers {
			if c.Answers != nil {
				n++
			}
		}
		return n == len(h.Controllers)
	})
	want := map[string]string{
		"shed-low": "lighting", "shed-high": "lighting", "tower-base": "lighting", "fence-west": "lighting",
		"porch": "lighting", "awning": "lighting", "fence-east": "idle",
		"shed-side": "powered_off", "tower-top": "powered_off", "hoops": "powered_off",
	}
	if len(h.Controllers) != len(r.a.Config.Controllers) || len(h.Controllers) != len(want) {
		t.Fatalf("%d controllers, the config has %d", len(h.Controllers), len(r.a.Config.Controllers))
	}
	for id, state := range want {
		c := healthController(h, t, id)
		if c.State != state {
			t.Errorf("%s is %s, want %s", id, c.State, state)
		}
		if c.State == "powered_off" && (c.Why != "no_working_strip" || c.CanMark || !c.LightUnknown) {
			t.Errorf("%s: %+v", id, c)
		}
		if c.Answers != nil && *c.Answers && (c.Power == nil || c.Frames == nil || c.Last != nil) {
			t.Errorf("%s answers but its figures are %+v %+v %+v", id, c.Power, c.Frames, c.Last)
		}
	}
	if len(h.Needs) != 0 {
		t.Errorf("needs with nothing wrong: %+v", h.Needs)
	}
	// Marked as expected to be off, and answering: its real state, noted.
	if fe := healthController(h, t, "fence-east"); !fe.Expected || !fe.CanMark || !slices.Contains(fe.Notes, "expected_off") {
		t.Errorf("the marked controller %+v", fe)
	}
	// Ordered: lighting, then idle, then powered off, config order inside.
	var order []string
	for _, c := range h.Controllers {
		order = append(order, c.ID)
	}
	if !slices.Equal(order, []string{"shed-low", "shed-high", "tower-base", "fence-west", "porch", "awning", "fence-east", "shed-side", "tower-top", "hoops"}) {
		t.Errorf("order %v", order)
	}
	if h.Frames.Target != 40 || len(h.Strips) == 0 || h.Strips[0].Condition != ConditionWorking {
		t.Errorf("frames %+v strips %+v", h.Frames, h.Strips)
	}
	noDarkClaim(t, h)
}

// A stopped fake, and one whose management channel fails while its
// frames keep arriving: both are "not answering" with the lights' state
// unknown and the last figures kept, and neither is said to be dark. The
// mark takes a stopped one out of Needs as "Powered off · expected"; when
// it answers again it shows its real state, noted, and the mark stays
// until it is taken off. Nothing reaches a fake but the checks and the
// frames: no power command, no write.
func TestHealthWhenAControllerStopsAnswering(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	// No mark yet: the overlay as the site has it, less its mark.
	if err := os.WriteFile(filepath.Join(data, "places.yaml"), []byte("schema: 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	r, f := healthRig(t, data)
	r.waitHealth("checked every started fake", func(h Health) bool {
		return healthController(h, t, "awning").Answers != nil && healthController(h, t, "porch").Answers != nil
	})
	f.stop("awning")
	f.failHTTP("porch", true)
	h := r.waitHealth("saw both stop answering", func(h Health) bool {
		return healthController(h, t, "awning").State == "not_answering" && healthController(h, t, "porch").State == "not_answering"
	})
	for _, id := range []string{"awning", "porch"} {
		c := healthController(h, t, id)
		if !c.LightUnknown || !c.CanMark || c.Last == nil || c.Power != nil || c.Frames != nil || c.LastAnswered == nil || c.Since == nil {
			t.Errorf("%s: %+v", id, c)
		}
	}
	if h.Controllers[0].State != "not_answering" || h.Controllers[1].State != "not_answering" {
		t.Errorf("not first: %v, %v", h.Controllers[0].ID, h.Controllers[1].ID)
	}
	var needs []string
	for _, n := range h.Needs {
		needs = append(needs, n.Kind+"/"+n.Controller)
	}
	if !slices.Equal(needs, []string{"not_answering/porch", "not_answering/awning"}) &&
		!slices.Equal(needs, []string{"not_answering/awning", "not_answering/porch"}) {
		t.Errorf("needs %v", needs)
	}
	noDarkClaim(t, h)
	// The porch's frames still arrive: it is only its checks that fail.
	<-f.devs["porch"].Shown() // the test's own timeout is the only deadline (E-redo review 2, M2b)

	sc := r.screen("Hall phone")
	sc.do("controller.mark_off", "m1", map[string]any{"controller": "awning", "off": true}).must(t)
	h = r.health()
	aw := healthController(h, t, "awning")
	if aw.State != "powered_off" || aw.Why != "expected" || !aw.Expected || !aw.CanMark || !aw.LightUnknown {
		t.Errorf("marked: %+v", aw)
	}
	for _, n := range h.Needs {
		if n.Controller == "awning" {
			t.Errorf("a marked controller is still in Needs: %+v", n)
		}
	}
	if b, err := os.ReadFile(filepath.Join(data, "places.yaml")); err != nil || !strings.Contains(string(b), "expected_off:\n  - awning") {
		t.Errorf("the mark was not kept: %v %s", err, b)
	}
	// It answers again while marked: its real state, with the note.
	f.failHTTP("awning", false)
	h = r.waitHealth("saw the awning answer again", func(h Health) bool {
		return healthController(h, t, "awning").Answers != nil && *healthController(h, t, "awning").Answers
	})
	aw = healthController(h, t, "awning")
	if aw.State != "idle" && aw.State != "lighting" || !slices.Contains(aw.Notes, "expected_off") || !aw.Expected || !aw.CanMark || aw.LightUnknown {
		t.Errorf("answering while marked: %+v", aw)
	}
	// Undo takes the mark off again.
	sc.do("undo", "u1", nil).must(t)
	if aw := healthController(r.health(), t, "awning"); aw.Expected || slices.Contains(aw.Notes, "expected_off") {
		t.Errorf("after undo: %+v", aw)
	}
	// Not offered where it changes nothing.
	sc.do("controller.mark_off", "m2", map[string]any{"controller": "shed-side", "off": true}).refused(t, "not_offered")
	sc.do("controller.mark_off", "m3", map[string]any{"controller": "fence-east", "off": true}).refused(t, "not_offered")

	for id, rs := range f.requests() {
		for _, rq := range rs {
			if !strings.HasPrefix(rq, "GET ") {
				t.Errorf("%s was sent %s", id, rq)
			}
		}
	}
	for id, d := range f.devs {
		for _, rq := range d.Requests() {
			if rq.Method != "GET" || rq.PowerOff() {
				t.Errorf("%s was sent %+v", id, rq)
			}
		}
	}
}

// Health is not on a socket that never asked for it: a new socket watches
// the default topics, and a watch that names health gets it.
func TestHealthOnlyWhenWatched(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	s := r.session(SessionRequest{})
	ctx, cancel := context.WithCancel(context.Background()) // no duration (E-redo review 2, M2b)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, strings.Replace(r.url, "http", "ws", 1)+APIPath+"ws?session="+s.Session, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	topicsOf := func() map[string]json.RawMessage {
		t.Helper()
		for {
			_, b, err := ws.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			var m struct {
				Type   string                     `json:"type"`
				Topics map[string]json.RawMessage `json:"topics"`
			}
			_ = json.Unmarshal(b, &m)
			if m.Type == "state" {
				return m.Topics
			}
		}
	}
	first := topicsOf()
	if _, ok := first["health"]; ok || first["house"] == nil || first["power"] == nil {
		t.Errorf("first message has %v", slices.Sorted(maps.Keys(first)))
	}
	b, _ := json.Marshal(WatchMessage{Type: "watch", Topics: []string{"house", "health"}})
	if err := ws.Write(ctx, websocket.MessageText, b); err != nil {
		t.Fatal(err)
	}
	for {
		if _, ok := topicsOf()["health"]; ok {
			break
		}
	}
}

// A stand-in for strips no controller feeds is one line, never a
// controller.
func TestHealthStandInIsOneLine(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS("../../examples/fictional/config")); err != nil {
		t.Fatal(err)
	}
	for name, edits := range map[string][2]string{
		"controllers.yaml": {"  - id: yard", "  - id: unassigned-coop"},
		"layout.yaml":      {"controller: yard", "controller: unassigned-coop"},
	} {
		b, _ := os.ReadFile(filepath.Join(cfg, name))
		if err := os.WriteFile(filepath.Join(cfg, name), []byte(strings.ReplaceAll(string(b), edits[0], edits[1])), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	a, err := app.New(app.Options{ConfigDir: cfg, DataDir: t.TempDir(), Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	u := &ui{app: a}
	u.health = newHealthModel(a)
	h := u.healthTopic()
	if len(h.Controllers) != 1 || h.Controllers[0].Name != "Shed" || len(h.Unassigned.Strips) == 0 || h.Unassigned.Lights == 0 {
		t.Errorf("controllers %+v unassigned %+v", h.Controllers, h.Unassigned)
	}
}

// The health topic's hour of frames is a minute at a time: each minute's
// late frames and rate are kept when the next begins, the last hour of
// them (healthHour), and the late frames of the hour add up the minutes
// in it and the minute under way.
func TestTheHourOfFramesGoesByTheMinute(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true})
	u := r.uiOf()
	clk := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 30, 0, time.UTC))
	u.health.mu.Lock()
	u.health.now = clk.Now
	u.health.mu.Unlock()
	for range healthHour + 3 {
		u.health.sample()
		clk.Advance(time.Minute)
	}
	u.health.sample()
	h := u.healthTopic()
	if len(h.Frames.Hour) != healthHour {
		t.Fatalf("%d minutes kept, want the last %d", len(h.Frames.Hour), healthHour)
	}
	if first, last := h.Frames.Hour[0].At, h.Frames.Hour[len(h.Frames.Hour)-1].At; last.Sub(first) != (healthHour-1)*time.Minute || clk.Now().Sub(last) > 2*time.Minute {
		t.Errorf("the hour kept runs from %v to %v; now is %v", first, last, clk.Now())
	}
	if h.Frames.LateHour != 0 {
		t.Errorf("%d late frames in an hour of none", h.Frames.LateHour)
	}
}

// WP16's figures: each strip's estimate by the output stage (the same
// estimate as its output's, worked out from its own lights), each
// output's draw fully on, and late frames by controller, since the start
// and in the hour. On the large site, Shed low's four outputs each feed
// one strip, so each strip's figure is its output's.
func TestHealthGivesEachStripAndEachControllersLateFrames(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 30, 0, time.UTC))
	r := newRig(t, rigOptions{site: "fictional-large", manual: true, clock: clk})
	r.push("shed-eave", "#ffffff")
	r.frame()
	clk.Advance(10 * time.Second) // past its fade
	u := r.uiOf()
	u.healthTopic() // asks the stage for strips' estimates on the next frame
	r.frame()
	h := u.healthTopic()
	c := healthController(h, t, "shed-low")
	if c.Power == nil || !c.Power.Known || len(c.Power.Strips) != 4 {
		t.Fatalf("shed-low's power: %+v", c.Power)
	}
	site := u.gens.get(r.a).site
	for _, sd := range c.Power.Strips {
		s := site.Strips[sd.Strip]
		ctl := site.Controllers[s.Controller]
		var out *OutputDraw
		for _, o := range ctl.Outputs {
			if int(s.First-ctl.First) == o.Start {
				for i := range c.Power.Outputs {
					if c.Power.Outputs[i].Output == o.Output {
						out = &c.Power.Outputs[i]
					}
				}
			}
		}
		if out == nil {
			t.Fatalf("no output starts at strip %s", s.ID)
		}
		if sd.DrawnMA != out.DrawnMA || sd.DrawnMA <= float64(s.Lights) {
			t.Errorf("strip %s draws %.0f mA, its output %d %.0f: want the same, and more than its idle current", s.ID, sd.DrawnMA, out.Output, out.DrawnMA)
		}
		if want := float64(s.Lights) * (12 + 12 + 12 + 1); out.FullMA != want {
			t.Errorf("output %d fully on: %.0f mA, want %.0f", out.Output, out.FullMA, want)
		}
	}
	// Late frames by controller: what the sender counts, since the start and in the hour.
	rec := r.sent
	report := func(late uint64) {
		rec.mu.Lock()
		rec.checks = map[string]output.ControllerHealth{"shed-low": {Sending: true, Late: late}}
		rec.mu.Unlock()
	}
	u.health.mu.Lock()
	u.health.now = clk.Now
	u.health.mu.Unlock()
	report(2)
	u.health.sample()
	report(5)
	clk.Advance(time.Minute)
	u.health.sample() // 3 late in the minute that ended
	report(6)
	u.health.sample() // 1 in this one
	f := healthController(u.healthTopic(), t, "shed-low").Frames
	if f == nil || f.Late != 6 || f.LateHour != 4 {
		t.Fatalf("shed-low's frames: %+v, want 6 late since the start and 4 in the hour", f)
	}
}

// T-power: a controller answers a check, a screen is told so, and the next
// check finds it down with no once-a-second sample between the two (the
// hub's clock is manual here, so nothing samples but the test). Its figures
// from the answered check are kept all the same, at the end of the round
// that checked it (output.RoundWatcher), and said as then: the Power view's "Not answering: its figures are its last"
// needs them (workshop.test.mjs, review 1, M5). Before T-power only the
// sample kept them, and a check that answered less than a second before the
// one that did not left the controller with no figures from before.
func TestTheLastFiguresAreKeptWithNoSampleBetweenTwoChecks(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	r, f := healthRig(t, data, rigOptions{clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	u := r.uiOf()
	topic := func(what string, ok func(ControllerHealth) bool) ControllerHealth {
		t.Helper()
		// Built again every 20 ms (the checks' own interval here), a recheck, not a deadline: the test's own timeout is the only one.
		for {
			if c := healthController(u.healthTopic(), t, "awning"); ok(c) {
				return c
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	told := topic("awning answering", func(c ControllerHealth) bool { return c.Answers != nil && *c.Answers })
	if told.Power == nil || !told.Power.Known {
		t.Fatalf("awning answering, its figures: %+v", told.Power)
	}
	f.stop("awning")
	c := topic("awning found down", func(c ControllerHealth) bool { return c.State == "not_answering" })
	if c.Last == nil || c.Last.Power == nil || !c.Last.Power.Known {
		t.Fatalf("awning not answering, with no sample since its last answered check: its last figures %+v; want the answered check's", c.Last)
	}
	if c.LastAnswered == nil || !c.Last.At.Equal(*c.LastAnswered) {
		t.Errorf("its last figures at %v, want its last answered check's time %v", c.Last.At, c.LastAnswered)
	}
}

// T-power review 1, M1: only a newer answered check replaces the figures
// kept. The schedule the review forced (a sample that read answered check
// A, then paused while round B kept its figures and a down round followed)
// cannot arise now that every reading is taken under the model's lock, so
// the rule is held where it is decided: B kept, then a reading of A
// arriving late, then a down reading. B stays.
func TestAnOlderReadingNeverReplacesNewerKeptFigures(t *testing.T) {
	m := &healthModel{fps: map[string]float64{}, last: map[string]*LastFigures{}, seen: map[string]time.Time{}}
	yes, no := true, false
	a, b := time.Unix(1_790_000_000, 0), time.Unix(1_790_000_060, 0)
	reading := func(up bool, at time.Time) output.ControllerHealth {
		r := up
		return output.ControllerHealth{Reachable: &r, LastSeen: &at}
	}
	figures := func(ma float64) *ControllerDraw { return &ControllerDraw{Known: true, DrawnMA: ma} }
	m.keepLast("awning", reading(yes, b), figures(900))
	m.keepLast("awning", reading(yes, a), figures(400)) // the older reading, late
	m.keepLast("awning", reading(no, b), figures(0))    // down: nothing kept
	if got := m.last["awning"]; got == nil || !got.At.Equal(b) || got.Power.DrawnMA != 900 {
		t.Fatalf("kept %+v; want check B's figures (900 mA at %v)", got, b)
	}
	m.keepLast("awning", reading(yes, b.Add(time.Minute)), figures(1200))
	if got := m.last["awning"]; !got.At.Equal(b.Add(time.Minute)) || got.Power.DrawnMA != 1200 {
		t.Fatalf("a newer answered check was not kept: %+v", got)
	}
}

// T-power review 1, M2: the UI registers its round watcher while the
// monitor may already be checking (they start side by side). Registered
// during an answered round, it is told at that round's end; registered
// between rounds, it is told at once of the last finished one. Either way
// the down round that follows finds the answered round's figures kept. The
// monitor runs with an hour's interval, so the only rounds are the ones
// held or asked for here, and the hub's clock is manual, so nothing
// samples.
func TestRegistrationKeepsTheAnsweredRoundAroundIt(t *testing.T) {
	for _, during := range []bool{true, false} {
		name := "between rounds"
		if during {
			name = "during an answered round"
		}
		t.Run(name, func(t *testing.T) {
			f := newFleet(t, filepath.Join("../../examples/fictional-large", "config"), largeSkipped)
			entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
			ctx, cancel := context.WithCancel(context.Background())
			var out *wire.Outputs
			var once sync.Once
			sink := func(a *app.App) (output.Sink, error) {
				var err error
				out, err = wire.New(a.Layout, wire.Options{Select: "all", Loopback: f.base, HealthInterval: time.Hour, Client: &http.Client{Transport: f}, Log: slog.New(slog.DiscardHandler)})
				if err != nil {
					return nil, err
				}
				if during {
					// Hold the first round at its end, its checks answered, before the UI is mounted.
					out.OnRound(func() { once.Do(func() { close(entered); <-release }) })
				}
				go func() { _ = out.Run(ctx); close(done) }()
				if during {
					<-entered
				} else {
					<-out.CheckNow() // an answered round, finished before the UI is mounted
				}
				return out, nil
			}
			r := newRig(t, rigOptions{site: "fictional-large", quiet: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), sink: sink})
			defer func() { cancel(); <-done }()
			u := r.uiOf() // the mount registers the model's round watcher here
			answered := out.Health()["awning"].LastSeen
			if answered == nil {
				t.Fatal("no answered check of awning before the mount")
			}
			f.stop("awning")
			if during {
				close(release)
			}
			<-out.CheckNow() // the down round
			c := healthController(u.healthTopic(), t, "awning")
			if c.State != "not_answering" || c.Last == nil || c.Last.Power == nil || !c.Last.Power.Known || !c.Last.At.Equal(*answered) {
				t.Fatalf("after the down round: state %s, last %+v; want the answered round's figures at %v", c.State, c.Last, *answered)
			}
		})
	}
}

// FX3a, WS1: a controller is "lighting" only while Glowstack sends at least
// one of its lights lit, after the dimmers and the power limit, read from
// the newest sample of what is sent (the source of a strip's "None of its
// lights is lit"). Sent frames alone are idle. The large site on its
// fakes, each case read after a sample of what is sent now.
func TestAControllerIsLightingOnlyWhileALightOfItIsSentLit(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	r, f := healthRig(t, data)
	r.waitHealth("checked every started fake", checked)
	sc := r.screen("Desk")
	// A sample of the house as it is now, never the clock. Lit is not known while the house's version has no sample (a
	// look taken off changes it again when its fade ends: FX3a review 1, M4), so the read is taken again until it has.
	read := func(what string) Health {
		t.Helper()
		for {
			r.measured(1)
			h := r.health()
			if !slices.ContainsFunc(h.Controllers, func(c ControllerHealth) bool { return c.Sending && c.Lit == nil }) {
				return h
			}
		}
	}
	states := func(h Health) map[string]string {
		out := map[string]string{}
		for _, c := range h.Controllers {
			out[c.ID] = c.State
		}
		return out
	}
	lighting := func(h Health) []string {
		var out []string
		for _, c := range h.Controllers {
			if c.State == "lighting" {
				out = append(out, c.ID)
			}
		}
		return out
	}

	// Dark: nothing on the house. Every answering controller is sent frames, and none is lighting.
	r.clear()
	h := read("dark")
	if got := lighting(h); len(got) != 0 {
		t.Errorf("dark house: lighting %v", got)
	}
	porch := healthController(h, t, "porch")
	if porch.State != "idle" || porch.Lit == nil || *porch.Lit != 0 || !porch.Sending {
		t.Errorf("dark house, porch: state %s, lit %v, sending %v; want idle, 0, sent to", porch.State, porch.Lit, porch.Sending)
	}

	// One look on the porch's rail: only the porch, with its four rail strips lit.
	r.push("porch-rail", "#ff0000")
	h = read("one look on")
	if got := lighting(h); !slices.Equal(got, []string{"porch"}) {
		t.Errorf("a look on the porch rail: lighting %v, want [porch]", got)
	}
	if p := healthController(h, t, "porch"); p.Lit == nil || *p.Lit != 4 {
		t.Errorf("porch lit strips %v, want 4 (the rail)", p.Lit)
	}

	// The same look with every zone's dimmer at 0: sent dark, so idle again.
	for _, z := range r.site().Zones {
		sc.do("dimmer.set", "", map[string]any{"zone": z.ID, "level": 0.0}).must(t)
	}
	if got := lighting(read("dimmed")); len(got) != 0 {
		t.Errorf("every dimmer at 0: lighting %v", got)
	}
	for _, z := range r.site().Zones {
		sc.do("dimmer.set", "", map[string]any{"zone": z.ID, "level": 1.0}).must(t)
	}

	// Lit and held at its supply's limit: everything at full white is still lighting where its lights are sent lit.
	r.clear()
	r.push("everything", "#ffffff")
	h = read("everything white")
	held := 0
	for _, c := range h.Controllers {
		if c.Power != nil && c.Power.Held && c.Working > 0 {
			held++
		}
		if c.Power != nil && c.Power.Held && c.Working > 0 && c.State != "lighting" {
			t.Errorf("%s held at its limit and sent lit: state %s, lit %v, working %d, sending %v, answers %v, power %+v", c.ID, c.State, c.Lit, c.Working, c.Sending, c.Answers, *c.Power)
		}
	}
	if held == 0 {
		t.Error("everything white held no controller with a working strip at its limit: the case reads nothing")
	}
	if got := lighting(h); !slices.Contains(got, "porch") || !slices.Contains(got, "awning") {
		t.Errorf("everything white: lighting %v", got)
	}

	// Not answering, and no working strip, keep their states whatever is sent.
	f.stop("awning")
	h = r.waitHealth("awning found down", func(h Health) bool { return healthController(h, t, "awning").State == "not_answering" })
	if s := states(h); s["shed-side"] != "powered_off" {
		t.Errorf("shed-side (no working strip): %s", s["shed-side"])
	}
}

// FX3a, WS2: late frames are a need when a controller's share over the
// window passes the model's threshold (DefaultLateNeed, a parameter), and
// only once enough frames were sent to judge. The window's counts are set
// on the model; what the sender counts as late is ddp's TestLateFrames.
func TestLateFramesAreANeedAboveTheThreshold(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	// The hub's clock is manual, so no sample adds to the window's counts while the test has set them.
	r, _ := healthRig(t, data, rigOptions{clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	r.waitHealth("checked every started fake", checked)
	u := r.uiOf()
	for _, tc := range []struct {
		name       string
		late, sent uint64
		need       bool
	}{
		{"a healthy controller counts none", 0, 4000, false},
		{"at the threshold is not more than it", 80, 4000, false},
		{"above the threshold is a need", 81, 4000, true},
		{"too few sent to judge", 50, DefaultLateNeedMin - 1, false},
	} {
		u.health.mu.Lock()
		u.health.ctlHour["porch"] = &frameHour{cur: minuteCount{at: u.health.now().Truncate(time.Minute), late: tc.late, sent: tc.sent}}
		u.health.mu.Unlock()
		h := u.healthTopic()
		var got *Need
		for i, n := range h.Needs {
			if n.Kind == "late_frames" {
				got = &h.Needs[i]
			}
		}
		f := healthController(h, t, "porch").Frames
		if f == nil || f.LateHour != tc.late || f.SentHour != tc.sent {
			t.Errorf("%s: porch's frames %+v", tc.name, f)
		}
		if (got != nil) != tc.need {
			t.Errorf("%s: need %+v, want one: %v", tc.name, got, tc.need)
		}
		if got != nil && (got.Controller != "porch" || got.Tile != "frames") {
			t.Errorf("%s: the need %+v, want porch's, opening Frames", tc.name, got)
		}
	}
}

// FX3a review 1, M5: a controller's hour is aged by each minute's start,
// its late frames and the frames sent together. Minute by minute, a burst
// is counted while its minute is one of the window's (the last 60 whole
// minutes and the minute under way) and then not; across a gap of two
// hours it is not counted at all.
func TestAControllersHourAgesByTheMinute(t *testing.T) {
	t0 := time.Unix(1_790_000_000, 0).Truncate(time.Minute)
	var f frameHour
	f.add(t0, 100, 4000) // the burst, in its minute
	for k := 1; k <= 61; k++ {
		at := t0.Add(time.Duration(k) * time.Minute)
		f.add(at, 0, 2400)
		f.prune(at)
		late, sent := f.total(at)
		want := uint64(0)
		if k <= healthHour {
			want = 100
		}
		if late != want {
			t.Errorf("%d minutes on: %d late, want %d", k, late, want)
		}
		// The window's minutes: the burst's and k after it while it is in it, then the last 61 of 2,400 each.
		wantSent := 4000 + uint64(k)*2400
		if k > healthHour {
			wantSent = (healthHour + 1) * 2400
		}
		if sent != wantSent {
			t.Errorf("%d minutes on: %d sent, want %d", k, sent, wantSent)
		}
	}
	var g frameHour
	g.add(t0, 100, 4000)
	later := t0.Add(2 * time.Hour)
	if late, sent := g.total(later); late != 0 || sent != 0 {
		t.Errorf("two hours on, before any sample: %d late of %d, want none", late, sent)
	}
	g.add(later, 0, 0)
	g.prune(later)
	if late, sent := g.total(later); late != 0 || sent != 0 || len(g.done) != 0 {
		t.Errorf("two hours on: %d late of %d (%d minutes kept), want none", late, sent, len(g.done))
	}
}

// FX3a review 1, M5, through the hub's sample: a burst that made a need,
// then two hours with no sample (a process suspended). The first sample
// after the gap neither keeps the burst nor counts what was sent during
// the gap (the porch's frames, set as unseen) as in the window: they go to
// the minute before the gap, more than an hour ago. No figure, no need.
func TestALateBurstIsNotANeedAfterAGapOfTwoHours(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r, _ := healthRig(t, data, rigOptions{clock: clk})
	r.waitHealth("checked every started fake", checked)
	u := r.uiOf()
	u.health.mu.Lock()
	u.health.ctlHour["porch"] = &frameHour{cur: minuteCount{at: u.health.now().Truncate(time.Minute), late: 100, sent: 4000}}
	u.health.mu.Unlock()
	need := func(h Health) bool {
		return slices.ContainsFunc(h.Needs, func(n Need) bool { return n.Kind == "late_frames" && n.Controller == "porch" })
	}
	if h := u.healthTopic(); !need(h) {
		t.Fatalf("the burst: no need; porch's frames %+v", healthController(h, t, "porch").Frames)
	}
	// Frames sent during the gap: the porch's sender has sent some, and the last sample before the gap saw none of them.
	// A health answer is no barrier for a send (FX3a review 2, M5r): the sender's own count of frames whose send
	// completed is waited for, bounded and named; it is rechecked every 20 ms, as waitHealth rechecks.
	limit := time.After(30 * time.Second)
	for healthOf(r.a)["porch"].Frames == 0 {
		select {
		case <-limit:
			t.Fatal("the porch's sender: no completed send within 30 s")
		case <-time.After(20 * time.Millisecond):
		}
	}
	u.health.mu.Lock()
	u.health.sent["porch"] = 0
	u.health.mu.Unlock()
	clk.Advance(2 * time.Hour)
	u.health.sample()
	h := u.healthTopic()
	if f := healthController(h, t, "porch").Frames; f == nil || f.LateHour != 0 || f.SentHour != 0 || need(h) {
		t.Errorf("two hours on: porch's frames %+v, need %v; want none counted and no need", f, need(h))
	}
}

// FX3a review 1, M4: a controller's lit strips are read from the samples
// of the house at its version now, and are not known without one. On a
// manual clock nothing is sampled but where the test asks (measureNow):
// one look on the porch's rail is lit; taken off, before the next sample,
// what is lit is not known (never the old version's light as now); a
// sample of the dark house says none; and with no new sample for longer
// than litStale (sampling stopped), not known again, on the strip's card
// as in Health.
func TestAControllersLitStripsAreOfTheHouseNowOrNotKnown(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{site: "fictional-large", quiet: true, clock: clk})
	u := r.uiOf()
	lit := func() *int {
		t.Helper()
		for _, c := range u.healthTopic().Controllers {
			if c.ID == "porch" {
				return c.Lit
			}
		}
		t.Fatal("no porch")
		return nil
	}
	say := func(p *int) string {
		if p == nil {
			return "not known"
		}
		return strconv.Itoa(*p)
	}
	card := func() string { // what the strip's card reads (why), of the strip in the porch's rail
		w, ok := u.whyStrip(u.gens.get(r.a), "porch-rail-west")
		if !ok {
			t.Fatal("no porch-rail-west")
		}
		return w.Shows
	}
	r.clear()
	r.push("porch-rail", "#ff0000")
	measureNow(t, r.a, u)
	if got := lit(); got == nil || *got == 0 || card() != "all" {
		t.Fatalf("a look on the porch's rail: lit %s, the strip's card %q", say(got), card())
	}
	r.clear()
	if got := lit(); got != nil {
		t.Errorf("the look taken off, before a sample: lit %s, want not known", say(got))
	}
	measureNow(t, r.a, u)
	if got := lit(); got == nil || *got != 0 {
		t.Errorf("a sample of the dark house: lit %s, want 0", say(got))
	}
	measured := func() string { return u.powerTopic().Measured }
	if m := measured(); strings.HasSuffix(m, "/not-lately") {
		t.Errorf("sampling: measured %q", m)
	}
	clk.Advance(litStale + time.Second) // no frame is drawn, so no sample is taken
	if got := lit(); got != nil || card() != "unknown" {
		t.Errorf("no sample for %v: lit %s, the strip's card %q; want both not known", litStale+time.Second, say(got), card())
	}
	// Review 2, M4: an open card asks again when power's measured changes; it says sampling stopped, and the card's
	// words say not lately, as Health's do (the hub publishes it at the change: the rendered read in workshop.test.mjs).
	if m := measured(); !strings.HasSuffix(m, "/not-lately") {
		t.Errorf("sampling stopped: measured %q, want it to say so", m)
	}
	if w, _ := u.whyStrip(u.gens.get(r.a), "porch-rail-west"); !strings.Contains(w.Says, "hasn't been measured lately") {
		t.Errorf("sampling stopped: the card says %q", w.Says)
	}
	// Sampling again: known, on both, and measured no longer says stopped.
	measureNow(t, r.a, u)
	if got := lit(); got == nil || *got != 0 || card() != "none" || strings.HasSuffix(measured(), "/not-lately") {
		t.Errorf("sampling again: lit %s, the strip's card %q, measured %q", say(got), card(), measured())
	}
}
