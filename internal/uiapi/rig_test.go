// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/output/ddp"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/storage"
	"github.com/jerejones/glowstack/internal/wled"
)

// rig is the whole program in-process on an example site: the frame
// loop, the control API, the web UI, and the zones' WLED
// devices on loopback. Nothing is sent to a controller.
type rig struct {
	t     *testing.T
	a     *app.App
	fakes map[string]*fakewled.Device // controller id → its fake, with rigOptions.fakes
	url   string                      // http://127.0.0.1:PORT
	wled  map[string]string           // zone → device address
	log   *logRecorder
	stop  func()
	data  string // its data folder, which a restart keeps
	// sent is what the frames the test drew sent, with rigOptions.manual.
	sent *recorder
	seq  uint64

	// shown is, by session, the undo_step its last reply told it: what an
	// undo sent without a step names, as the page's Undo would.
	shownMu sync.Mutex
	shown   map[string]string
}

type rigOptions struct {
	site string // under examples/; "fictional" by default
	// config is a config folder to use instead of the site's (a copy a
	// test changes).
	config string
	// store, if set, wraps the data folder's store before anything runs.
	store func(storage.Store) storage.Store
	data  string // a data folder to use (a restart keeps it); a copy of the site's by default
	wled  bool
	// fakes sends the frames to fake controllers on loopback, one per
	// controller of examples/fictional (shed, yard), in rig.fakes.
	fakes bool
	// sink, when set, makes the sink (as app.Options.NewSink), and
	// services run beside the app's own.
	sink     func(*app.App) (output.Sink, error)
	services []app.Service
	// live runs with practice mode off, so calibration saves.
	live bool
	// manual runs the services but not the frame loop: the test draws
	// each frame it wants (rig.frame) at the time it chooses, on clock.
	manual bool
	// quiet runs nothing at all: no frame loop, no service and none of the
	// server's workers (the schedule's runner, the hub's loop). The UI is
	// mounted and served by a test server, and the commands run on the
	// goroutine that serves them. A lock held while a command runs is then
	// that command's, or a socket's (which takes none of the house's, the
	// config's or the schedule's).
	quiet bool
	clock clock.Source
	// keepAlive, with manual, runs the sockets' keep-alive on the clock the
	// test advances. Without it a manual rig's sockets have none: a test
	// that moves its clock on in steps would otherwise expire a ping
	// whose pong is still on the network, and end a socket that is
	// fine. Only a test about the keep-alive itself sets it, and then
	// synchronizes each pong with the steps it takes. (None does yet.)
	keepAlive bool
}

func newRig(t *testing.T, o rigOptions) *rig {
	t.Helper()
	if o.site == "" {
		o.site = "fictional"
	}
	dir := filepath.Join("../../examples", o.site)
	if o.data == "" {
		o.data = t.TempDir()
		copyTree(t, filepath.Join(dir, "data"), o.data)
	}
	r := &rig{t: t, log: &logRecorder{}, wled: map[string]string{}, data: o.data}
	srv := httpserver.New("127.0.0.1:0", api.Mount, calibrate.Mount, Mount(Options{Practice: !o.live}))
	services := append([]app.Service{srv.Service(), app.RunSchedule}, o.services...)
	if o.wled {
		services = append(services, wled.New(wled.Options{Bind: "127.0.0.1:0"}).Service())
	}
	cfgDir := filepath.Join(dir, "config")
	if o.config != "" {
		cfgDir = o.config
	}
	opts := app.Options{ConfigDir: cfgDir, DataDir: o.data, Services: services, Log: slog.New(r.log), Clock: o.clock,
		Effects: func(reg *render.Registry) error { return errors.Join(effects.Register(reg), calibrate.Register(reg)) }}
	if o.fakes {
		r.fakes = map[string]*fakewled.Device{}
		var targets []ddp.Target
		for _, c := range []fakewled.Config{{Name: "shed", Pixels: 604, Channels: "rgbw"}, {Name: "yard", Pixels: 480, Channels: "rgb"}} {
			d, addr := serveFake(t, c)
			r.fakes[c.Name] = d
			targets = append(targets, ddp.Target{ID: c.Name, Addr: addr})
		}
		opts.NewSink = func(*app.App) (output.Sink, error) { return ddp.New(targets, ddp.Options{}), nil }
	}
	if o.sink != nil {
		opts.NewSink = o.sink
	}
	var rec *recorder
	if o.manual {
		rec = &recorder{}
		opts.NewSink = func(*app.App) (output.Sink, error) { return rec, nil }
	}
	a, err := app.New(opts)
	if err != nil {
		t.Fatal(err)
	}
	if o.store != nil {
		a.Store = o.store(a.Store)
	}
	r.a = a
	if o.quiet {
		if err := srv.Mount(a); err != nil {
			t.Fatal(err)
		}
		ts := httptest.NewServer(srv.Handler())
		r.url = ts.URL
		r.uiOf().hooks.noKeepAlive.Store(true)
		r.uiOf().hub.Update() // the hub's loop is not running: its first topics now
		stopped := false
		r.stop = func() {
			if !stopped {
				stopped = true
				http.DefaultClient.CloseIdleConnections()
				ts.CloseClientConnections()
				ts.Close()
				_ = a.Close()
			}
		}
		t.Cleanup(r.stop)
		return r
	}
	ctx, cancel := context.WithCancel(context.Background())
	// done has Run's error, or Close's on a manual rig (whose services'
	// errors are dropped).
	done := make(chan error, 1)
	if o.manual {
		r.sent = rec
		go func() {
			var wg sync.WaitGroup
			for _, svc := range services {
				wg.Go(func() { _ = svc(ctx, a) })
			}
			wg.Wait()
			done <- a.Close()
		}()
	} else {
		go func() { done <- a.Run(ctx) }()
	}
	stopped := false
	r.stop = func() {
		if !stopped {
			stopped = true
			// Connections the client dialed and never used count as busy
			// to the server's shutdown until they are five seconds old:
			// closed here, the shutdown waits for none.
			http.DefaultClient.CloseIdleConnections()
			cancel()
			// A test that wraps the store may fail its saves on purpose,
			// and checks what it means to itself.
			if err := <-done; err != nil && o.store == nil {
				t.Errorf("stopping the app: %v", err)
			}
		}
	}
	t.Cleanup(r.stop)
	// The server's listener, when it is up: the test's own timeout is the
	// only deadline (E-redo review 2, M2b).
	addr, err := srv.ListenAddr(ctx)
	if err != nil {
		t.Fatal(err)
	}
	r.url = "http://" + addr.String()
	if o.manual && !o.keepAlive {
		r.uiOf().hooks.noKeepAlive.Store(true) // before any socket is opened
	}
	if o.manual {
		// On the test's clock, a command's freshness deadline does not
		// run on its own either: the command clock stands still, so a
		// command is never stale because a goroutine was slow (E-redo
		// review 1, M2). A test of a deadline moves it on with skew.
		r.uiOf().clock.freeze()
	}
	if o.wled {
		// Each device logs that it listens: read the log at each record.
		devices := 0
		for _, z := range a.Current().Config.Dimmers() {
			if z.Device.Present() {
				devices++
			}
		}
		for len(r.wled) < devices {
			more := r.log.logged() // before reading, so no record is missed
			for _, rec := range r.log.all() {
				if m := wledRE.FindStringSubmatch(rec); m != nil {
					r.wled[m[1]] = m[2]
				}
			}
			if len(r.wled) < devices {
				<-more
			}
		}
	}
	return r
}

// serveFake starts a fake controller: DDP on a free loopback UDP port, and
// its HTTP side, which logs every request, on a test server.
func serveFake(t *testing.T, cfg fakewled.Config) (*fakewled.Device, string) {
	t.Helper()
	return serveFakeOn(t, cfg, nil)
}

// serveFakeOn is serveFake with the fake's port wrapped by wrap, when set,
// so a test sees every packet the port receives.
func serveFakeOn(t *testing.T, cfg fakewled.Config, wrap func(net.PacketConn) net.PacketConn) (*fakewled.Device, string) {
	t.Helper()
	d, err := fakewled.New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	var pc net.PacketConn
	pc, err = net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	if wrap != nil {
		pc = wrap(pc)
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go func() { _ = d.ServeUDP(ctx, pc) }()
	srv := httptest.NewServer(d.Handler())
	t.Cleanup(srv.Close)
	return d, pc.LocalAddr().String()
}

var wledRE = regexp.MustCompile(`msg="wled device listening".* zone=(\S+) .*addr=(\S+)`)

func copyTree(t *testing.T, from, to string) {
	t.Helper()
	err := filepath.WalkDir(from, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(from, p)
		if d.IsDir() {
			return os.MkdirAll(filepath.Join(to, rel), 0o755)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(to, rel), b, 0o644)
	})
	if err != nil {
		t.Fatal(err)
	}
}

// do sends a request with a JSON body (nil for none) and decodes the reply
// into out (nil to ignore it). It returns the status.
func (r *rig) do(method, url string, body, out any, headers ...string) int {
	r.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, rd)
	if err != nil {
		r.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	if out != nil {
		if err := json.Unmarshal(b, out); err != nil {
			r.t.Fatalf("%s %s: %v\n%s", method, url, err, b)
		}
	}
	return res.StatusCode
}

// session asks for a session.
func (r *rig) session(req SessionRequest) SessionReply {
	r.t.Helper()
	var rep SessionReply
	if code := r.do("POST", r.url+APIPath+"sessions", req, &rep); code != 200 {
		r.t.Fatalf("POST sessions: %d", code)
	}
	return rep
}

// client is one screen's socket, read in the background.
type client struct {
	t      *testing.T
	ws     *websocket.Conn
	cancel context.CancelFunc

	mu     sync.Mutex
	states []received[StateMessage]
	watch  []WatchingMessage
	frames []received[[]byte]
	closed error
	pongs  []PongMessage
	// pongFrames is, for each pong, how many frames had arrived before it;
	// watchFrames, for each watching message, likewise.
	pongFrames  []int
	watchFrames []int
	ack         bool // acknowledge each frame
	wake        chan struct{}
	// keeping, when set, is told of each state message before the client
	// keeps it, with no lock held: a test holds it there, as a reader
	// descheduled after the message arrived would be (E-redo review 2, M2b).
	keeping atomic.Pointer[func(StateMessage)]
}

type received[T any] struct {
	at  time.Time
	msg T
}

func (r *rig) dial(session string, base ...string) *client {
	r.t.Helper()
	u := r.url
	if len(base) > 0 {
		u = base[0]
	}
	c, err := dialClient(r.t, strings.Replace(u, "http", "ws", 1)+APIPath+"ws?session="+session)
	if err != nil {
		r.t.Fatal(err)
	}
	return c
}

func dialClient(t *testing.T, url string) (*client, error) {
	return dialClientWith(t, url, nil)
}

// dialClientWith dials with opts (nil for the defaults).
func dialClientWith(t *testing.T, url string, opts *websocket.DialOptions) (*client, error) {
	ctx, cancel := context.WithCancel(context.Background())
	ws, _, err := websocket.Dial(ctx, url, opts)
	if err != nil {
		cancel()
		return nil, err
	}
	ws.SetReadLimit(1 << 24)
	c := &client{t: t, ws: ws, cancel: cancel, ack: true, wake: make(chan struct{}, 1)}
	t.Cleanup(func() { cancel(); ws.CloseNow() })
	go func() {
		for {
			typ, b, err := ws.Read(ctx)
			now := time.Now()
			c.mu.Lock()
			if err != nil {
				c.closed = err
				c.mu.Unlock()
				c.poke()
				return
			}
			if typ == websocket.MessageBinary {
				c.frames = append(c.frames, received[[]byte]{now, b})
				ack := c.ack
				c.mu.Unlock()
				if ack {
					seq := uint32(b[4]) | uint32(b[5])<<8 | uint32(b[6])<<16 | uint32(b[7])<<24
					_ = c.send(AckMessage{Type: "ack", Frame: seq})
				}
				c.poke()
				continue
			}
			var head struct{ Type string }
			_ = json.Unmarshal(b, &head)
			switch head.Type {
			case "state":
				var m StateMessage
				if err := json.Unmarshal(b, &m); err != nil {
					t.Errorf("state message: %v\n%s", err, b)
				}
				if hold := c.keeping.Load(); hold != nil {
					c.mu.Unlock()
					(*hold)(m)
					c.mu.Lock()
				}
				c.states = append(c.states, received[StateMessage]{now, m})
			case "pong":
				var p PongMessage
				_ = json.Unmarshal(b, &p)
				c.pongs = append(c.pongs, p)
				c.pongFrames = append(c.pongFrames, len(c.frames))
			case "watching":
				var m WatchingMessage
				_ = json.Unmarshal(b, &m)
				c.watch = append(c.watch, m)
				c.watchFrames = append(c.watchFrames, len(c.frames))
			default:
				t.Errorf("unknown message %s", b)
			}
			c.mu.Unlock()
			c.poke()
		}
	}()
	return c, nil
}

func (c *client) poke() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

// send writes m to the socket; the test's own timeout is the only deadline.
func (c *client) send(m any) error {
	b, _ := json.Marshal(m)
	return c.ws.Write(context.Background(), websocket.MessageText, b)
}

// until waits for ok to hold, checked under the client's lock: an event,
// never a duration (E-redo review 2, M2b, as frameFrom, K2b review 1, N1).
// Each message the client keeps wakes it (client.wake), and it checks
// again then. A condition may also read the server's state, which wakes
// nothing, so it checks again every 20 ms as well: a recheck, not a
// deadline, since nothing fails when it passes. It fails at once when the
// socket has closed and ok does not hold (nothing more will come), and
// holds no lock while it waits. The test's own timeout (go test -timeout)
// is the only deadline: reaching it is a deadlock to read from the
// goroutine dump, not a slow machine.
func (c *client) until(what string, ok func() bool) {
	c.t.Helper()
	for {
		c.mu.Lock()
		done, closed := ok(), c.closed
		c.mu.Unlock()
		if done {
			return
		}
		if closed != nil {
			c.mu.Lock()
			defer c.mu.Unlock()
			c.t.Fatalf("the socket closed waiting for %s; %d states, %d frames, closed %v", what, len(c.states), len(c.frames), c.closed)
		}
		select {
		case <-c.wake:
		case <-time.After(20 * time.Millisecond):
		}
	}
}

// first waits for the socket's first message.
func (c *client) first() StateMessage {
	c.t.Helper()
	c.until("the first state", func() bool { return len(c.states) > 0 })
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.states[0].msg
}

// closeStatus waits for the socket to close and returns its status.
func (c *client) closeStatus() (websocket.StatusCode, string) {
	c.t.Helper()
	// A busy machine can take seconds to refuse 74 sockets in a row
	// (TestDuplicateOverTheLimitEvictsNobody): no ceiling but the test's.
	c.until("the socket to close", func() bool { return c.closed != nil })
	var ce websocket.CloseError
	c.mu.Lock()
	defer c.mu.Unlock()
	if errorsAs(c.closed, &ce) {
		return ce.Code, ce.Reason
	}
	return -1, c.closed.Error()
}

// logRecorder keeps every log record as text.
type logRecorder struct {
	mu   sync.Mutex
	recs []string
	more chan struct{} // closed at the next record (logged)
	// writing, when set, is told of each record as it is written, on the
	// logging goroutine, before it is kept: a test holds the write there,
	// as a stalled stderr would.
	writing atomic.Pointer[func(slog.Record)]
}

// logged is closed when the next record is kept.
func (l *logRecorder) logged() <-chan struct{} {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.more == nil {
		l.more = make(chan struct{})
	}
	return l.more
}

func (l *logRecorder) Enabled(context.Context, slog.Level) bool { return true }
func (l *logRecorder) Handle(_ context.Context, r slog.Record) error {
	if w := l.writing.Load(); w != nil {
		(*w)(r)
	}
	var b strings.Builder
	h := slog.NewTextHandler(&b, &slog.HandlerOptions{Level: slog.LevelDebug})
	_ = h.Handle(context.Background(), r)
	l.mu.Lock()
	l.recs = append(l.recs, strings.TrimSpace(b.String()))
	if l.more != nil {
		close(l.more)
		l.more = nil
	}
	l.mu.Unlock()
	return nil
}
func (l *logRecorder) WithAttrs([]slog.Attr) slog.Handler { return l }
func (l *logRecorder) WithGroup(string) slog.Handler      { return l }
func (l *logRecorder) all() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.recs...)
}

// uiFor is the ui mounted on a.
func uiFor(a *app.App) *ui {
	mountedMu.Lock()
	defer mountedMu.Unlock()
	return mounted[a]
}

// mounted is every ui the tests mounted, by app.
var mounted = map[*app.App]*ui{}
var mountedMu sync.Mutex

func init() {
	mountHook = func(a *app.App, u *ui) {
		mountedMu.Lock()
		mounted[a] = u
		mountedMu.Unlock()
	}
}

// newSiteAppAt is an app on the config folder dir, with no data folder.
func newSiteAppAt(t *testing.T, dir string) *app.App {
	t.Helper()
	a, err := app.New(app.Options{ConfigDir: dir, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

// pongFor waits for the pong to ping n.
func (c *client) pongFor(n uint64) PongMessage {
	c.t.Helper()
	var p PongMessage
	c.until(fmt.Sprintf("the pong to ping %d", n), func() bool {
		for _, q := range c.pongs {
			if q.N == n {
				p = q
				return true
			}
		}
		return false
	})
	return p
}

// dataFile is a file's path in the rig's data folder.
func (r *rig) dataFile(name string) string { return filepath.Join(r.data, name) }

// recorder is a sink that keeps the last frame sent to each controller.
type recorder struct {
	mu   sync.Mutex
	last map[string][]byte
	// checks, when a test sets them, are what it reports as the
	// controllers' checks and traffic (output.HealthReporter); nil, as
	// with no reporter, by default.
	checks map[string]output.ControllerHealth
}

func (s *recorder) Health() map[string]output.ControllerHealth {
	s.mu.Lock()
	defer s.mu.Unlock()
	return maps.Clone(s.checks)
}

func (s *recorder) Send(f *output.Frame) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.last == nil {
		s.last = map[string][]byte{}
	}
	s.last[f.ID] = append(s.last[f.ID][:0], f.Data...)
	return nil
}

func (s *recorder) Close() error { return nil }

// frame draws one frame at the app clock's time, with rigOptions.manual,
// and returns what each controller was sent.
func (r *rig) frame() map[string][]byte {
	r.t.Helper()
	r.seq++
	now := r.a.Clock.Now()
	if err := r.a.RenderFrame(clock.Frame{Seq: r.seq, Time: now, T: clock.Seconds(now), Dt: 0.025}); err != nil {
		r.t.Fatal(err)
	}
	r.sent.mu.Lock()
	defer r.sent.mu.Unlock()
	out := map[string][]byte{}
	for id, b := range r.sent.last {
		out[id] = slices.Clone(b)
	}
	return out
}
