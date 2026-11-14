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
	// A block of loopback UDP ports, one per controller, all free.
	for try := 0; ; try++ {
		if try == 50 {
			t.Fatal("no free block of loopback UDP ports")
		}
		f.base = 20000 + rand.IntN(30000)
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
func (h Health) controller(t *testing.T, id string) ControllerHealth {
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
		c := h.controller(t, id)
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
	if fe := h.controller(t, "fence-east"); !fe.Expected || !fe.CanMark || !slices.Contains(fe.Notes, "expected_off") {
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
		return h.controller(t, "awning").Answers != nil && h.controller(t, "porch").Answers != nil
	})
	f.stop("awning")
	f.failHTTP("porch", true)
	h := r.waitHealth("saw both stop answering", func(h Health) bool {
		return h.controller(t, "awning").State == "not_answering" && h.controller(t, "porch").State == "not_answering"
	})
	for _, id := range []string{"awning", "porch"} {
		c := h.controller(t, id)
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
	aw := h.controller(t, "awning")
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
		return h.controller(t, "awning").Answers != nil && *h.controller(t, "awning").Answers
	})
	aw = h.controller(t, "awning")
	if aw.State != "idle" && aw.State != "lighting" || !slices.Contains(aw.Notes, "expected_off") || !aw.Expected || !aw.CanMark || aw.LightUnknown {
		t.Errorf("answering while marked: %+v", aw)
	}
	// Undo takes the mark off again.
	sc.do("undo", "u1", nil).must(t)
	if aw := r.health().controller(t, "awning"); aw.Expected || slices.Contains(aw.Notes, "expected_off") {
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
	c := h.controller(t, "shed-low")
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
	f := u.healthTopic().controller(t, "shed-low").Frames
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
			if c := u.healthTopic().controller(t, "awning"); ok(c) {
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
			c := u.healthTopic().controller(t, "awning")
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
	read := func(what string) Health {
		t.Helper()
		r.measured(1) // a sample of the house as it is now; never the clock
		return r.health()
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
	porch := h.controller(t, "porch")
	if porch.State != "idle" || porch.Lit == nil || *porch.Lit != 0 || !porch.Sending {
		t.Errorf("dark house, porch: state %s, lit %v, sending %v; want idle, 0, sent to", porch.State, porch.Lit, porch.Sending)
	}

	// One look on the porch's rail: only the porch, with its four rail strips lit.
	r.push("porch-rail", "#ff0000")
	h = read("one look on")
	if got := lighting(h); !slices.Equal(got, []string{"porch"}) {
		t.Errorf("a look on the porch rail: lighting %v, want [porch]", got)
	}
	if p := h.controller(t, "porch"); p.Lit == nil || *p.Lit != 4 {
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
	h = r.waitHealth("awning found down", func(h Health) bool { return h.controller(t, "awning").State == "not_answering" })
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
		clear(u.health.ctlMinutes)
		clear(u.health.ctlSentMinutes)
		u.health.ctlMinute["porch"], u.health.ctlSentMinute["porch"] = tc.late, tc.sent
		u.health.mu.Unlock()
		h := u.healthTopic()
		var got *Need
		for i, n := range h.Needs {
			if n.Kind == "late_frames" {
				got = &h.Needs[i]
			}
		}
		f := h.controller(t, "porch").Frames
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
