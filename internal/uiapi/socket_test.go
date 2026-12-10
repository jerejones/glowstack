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
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"

	"github.com/coder/websocket"

	"github.com/jerejones/glowstack/internal/ctl"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

func errorsAs(err error, target any) bool { return errors.As(err, target) }

// push puts a solid look on through /api/v1 and returns its id.
func (r *rig) push(target, color string) string {
	r.t.Helper()
	var l struct{ ID string }
	if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": target, "effect": "solid", "params": map[string]any{"color": color}}, &l); code/100 != 2 {
		r.t.Fatalf("push %s: %d", target, code)
	}
	return l.ID
}

// clear takes every look off through /api/v1.
func (r *rig) clear() {
	r.t.Helper()
	r.do("DELETE", r.url+"/api/v1/layers", nil, nil)
}

// latest is last, under the client's lock, for reading outside until.
func latest[T any](c *client, pick func(Topics) *T) (*T, uint64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return last(c, pick)
}

// isClosed reads why the client's socket closed, under its lock.
func (c *client) isClosed() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.closed
}

// last is the newest copy of a topic the client holds, and the v it came
// at. The caller holds c.mu (until's condition does); use latest otherwise.
func last[T any](c *client, pick func(Topics) *T) (*T, uint64) {
	for _, s := range slices.Backward(c.states) {
		if t := pick(s.msg.Topics); t != nil {
			return t, s.msg.V
		}
	}
	return nil, 0
}

func house(t Topics) *House { return t.House }

func TestSessionAndFirstState(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	s := r.session(SessionRequest{Device: "phone"})
	if s.Session == "" || s.Screen == "" || s.Resumed || s.Boot == "" {
		t.Fatalf("new session %+v", s)
	}
	again := r.session(SessionRequest{Device: "phone", Resume: s.Session})
	if again.Session != s.Session || !again.Resumed || again.Boot != s.Boot {
		t.Errorf("resume: %+v, want %+v resumed", again, s)
	}
	other := r.session(SessionRequest{Device: "phone", Resume: "nobody-has-this"})
	if other.Session == s.Session || other.Resumed {
		t.Errorf("an unknown session resumed: %+v", other)
	}

	c := r.dial(s.Session)
	m := c.first()
	if m.Type != "state" || !m.First || m.Session != s.Session || m.Screen != s.Screen || m.Epoch != 1 || m.V == 0 {
		t.Errorf("first message %+v", m)
	}
	tp := m.Topics
	if tp.Server == nil || tp.House == nil || tp.Strips == nil || tp.Dimmers == nil || tp.Looks == nil || tp.Presence == nil {
		t.Fatalf("first message lacks a topic: %+v", tp)
	}
	if tp.Server.Boot != s.Boot || m.Gen != tp.Server.Gen || len(m.Changes) != 0 {
		t.Errorf("server %+v, gen %d, changes %v", tp.Server, m.Gen, m.Changes)
	}
	if len(tp.Strips.Strips) != len(siteOf(t, r.a).Strips) || len(tp.Dimmers.Zones) != 2 || len(tp.Looks.Looks) == 0 {
		t.Errorf("strips %d, zones %d, looks %d", len(tp.Strips.Strips), len(tp.Dimmers.Zones), len(tp.Looks.Looks))
	}
	if !slices.ContainsFunc(tp.Presence.Screens, func(x ScreenInfo) bool { return x.Screen == s.Screen && x.Label == "Phone "+s.Screen[1:] }) {
		t.Errorf("presence %+v lacks this screen", tp.Presence)
	}

	// A reconnect: the same session, a new epoch, every topic again.
	c.ws.CloseNow()
	c.closeStatus()
	c2 := r.dial(s.Session)
	m2 := c2.first()
	if m2.Session != s.Session || m2.Epoch != 2 || m2.Topics.House == nil || m2.Topics.Looks == nil || m2.V < m.V || len(m2.Changes) != 0 {
		t.Errorf("reconnect: session %s epoch %d v %d (was %d), house %v", m2.Session, m2.Epoch, m2.V, m.V, m2.Topics.House != nil)
	}

	// A socket for a session nobody has is told to ask for one.
	bad := r.dial("nobody-has-this")
	if code, _ := bad.closeStatus(); code != CloseNoSession {
		t.Errorf("unknown session closed with %d", code)
	}
}

// Two screens end up showing the same house, however fast the changes
// come; wherever both were sent the house at the same v, it is the same
// house; and each sees its versions in order.
//
// Not asserted: that the two were sent the house at some common v. A
// message carries the hub's v when it is built, which other topics raise
// too: the second screen's connection raises presence, so the two first
// messages differ; and the house can be published an update before the
// change that made it is listed (decision F3b.2), so one screen's writer
// can send the house at the update that read it and the other's, built
// after the next, an entry-only one, at that. Both hold the same house
// at different versions (review 4, finding 9).
func TestTwoScreensSeeTheSameHouse(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	r.clear()
	a := r.dial(r.session(SessionRequest{}).Session)
	b := r.dial(r.session(SessionRequest{}).Session)
	a.first()
	b.first()
	const n = 8
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() { r.push([]string{"shed", "yard", "porch"}[i%3], fmt.Sprintf("#%02x0000", 20*i)) })
	}
	wg.Wait()
	// Wait for every look and every change: a topic is read whole, so the
	// house can hold all the looks a message before the last of their
	// changes is listed (decision F3b.2).
	for _, c := range []*client{a, b} {
		c.until("every look on, and every change listed", func() bool {
			h, _ := last(c, house)
			puts := 0
			for _, s := range c.states {
				for _, ch := range s.msg.Changes {
					if ch.What == "put_on" {
						puts++
					}
				}
			}
			return h != nil && len(h.Looks) == n && puts >= n
		})
	}
	byV := func(c *client) map[uint64]string {
		c.mu.Lock()
		defer c.mu.Unlock()
		out := map[uint64]string{}
		var prev uint64
		for _, s := range c.states {
			if s.msg.V < prev {
				t.Errorf("v went down: %d after %d", s.msg.V, prev)
			}
			prev = s.msg.V
			if s.msg.Topics.House != nil {
				raw, _ := json.Marshal(s.msg.Topics.House)
				out[s.msg.V] = string(raw)
			}
		}
		return out
	}
	va, vb := byV(a), byV(b)
	for v, h := range va {
		if hb, ok := vb[v]; ok {
			if hb != h {
				t.Errorf("v %d: the two screens hold different houses", v)
			}
		}
	}
	// Both end up showing the same house, the one with every look on
	// (waited for: a reread can change the house, its amber lines, for one
	// screen a moment before the other).
	a.until("both screens showing the same house, with every look", func() bool {
		ha, _ := last(a, house)
		hb, _ := latest(b, house) // b's lock, inside a's: nothing takes them the other way round
		ra, _ := json.Marshal(ha)
		rb, _ := json.Marshal(hb)
		return ha != nil && len(ha.Looks) == n && string(ra) == string(rb)
	})
	// Every change is reported once, in order, with the v that carried it.
	for _, c := range []*client{a, b} {
		c.mu.Lock()
		var puts []Change
		prev := c.states[0].msg.V
		for _, s := range c.states[1:] {
			for _, ch := range s.msg.Changes {
				// A socket that was busy gets several versions in one
				// message, with each change's own v.
				if ch.V > s.msg.V || ch.V <= prev {
					t.Errorf("change at v %d in message v %d after v %d", ch.V, s.msg.V, prev)
				}
				if ch.What == "put_on" {
					puts = append(puts, ch)
				}
			}
			prev = s.msg.V
		}
		c.mu.Unlock()
		if len(puts) != n {
			t.Errorf("%d put_on changes, want %d", len(puts), n)
		}
		for _, p := range puts {
			if p.By.Kind != "api" || p.By.Label != "API" || !strings.HasPrefix(p.Text, "API put Solid on ") || len(p.IDs) != 1 {
				t.Errorf("change %+v", p)
			}
		}
	}
}

// Other hands' changes arrive at once, with who made them: the control
// API, the command line, a WLED device (a look and a dimmer). "At once"
// is held by cause, not by a stopwatch (WP19b review 1, M10): each source
// is tried on a rig of its own whose manual clock never moves, so no
// periodic reread or timer has run or can run, and nothing is queued
// from an earlier case (review 2, N2): the change reaching the screen was
// sent because it was made. How long it took is logged, as a figure,
// never asserted: under load a correct delivery can take any time. Then
// all of them on one rig, one after another, for who set the dimmers and
// presence's order.
func TestOtherHandsArriveQuickly(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		do   func(r *rig)
		by   Source
		what string
	}{
		{"control API", func(r *rig) { r.push("porch", "#00ff00") }, Source{Kind: "api", Label: "API"}, "put_on"},
		{"control API dimmer", func(r *rig) {
			r.do("PATCH", r.url+"/api/v1/brightness", map[string]any{"zones": map[string]any{"porch": 0.4}}, nil)
		}, Source{Kind: "api", Label: "API"}, "dimmer"},
		{"glowctl", func(r *rig) {
			if code := ctl.Main([]string{"--server", r.url, "push", "shed", "solid", "color=#0000ff"}, io.Discard, io.Discard); code != 0 {
				t.Fatalf("glowctl push: %d", code)
			}
		}, Source{Kind: "cli", Label: "Command line"}, "put_on"},
		{"glowctl dimmer", func(r *rig) {
			if code := ctl.Main([]string{"--server", r.url, "bri", "0.5"}, io.Discard, io.Discard); code != 0 {
				t.Fatalf("glowctl bri: %d", code)
			}
		}, Source{Kind: "cli", Label: "Command line"}, "dimmer"},
		{"WLED device look", func(r *rig) {
			r.do("POST", "http://"+r.wled["porch"]+"/json/state", map[string]any{"on": true, "seg": []any{map[string]any{"id": 0, "on": true, "fx": 0, "col": []any{[]int{255, 0, 0}}}}}, nil)
		}, Source{Kind: "automation", Label: "Home Assistant"}, ""},
		{"WLED device dimmer", func(r *rig) {
			r.do("POST", "http://"+r.wled["front"]+"/json/state", map[string]any{"bri": 77}, nil)
		}, Source{Kind: "automation", Label: "Home Assistant"}, "dimmer"},
	}
	// arrive does tc on r and waits for its change on c, returning when it
	// arrived.
	arrive := func(r *rig, c *client, name string, do func(*rig), by Source, what string) time.Duration {
		t.Helper()
		c.mu.Lock()
		from := len(c.states)
		c.mu.Unlock()
		do(r)
		done := time.Now()
		var at time.Time
		c.until(name+"'s change", func() bool {
			for _, s := range c.states[from:] {
				for _, ch := range s.msg.Changes {
					if ch.By == by && (what == "" || ch.What == what) {
						at = s.at
						return true
					}
				}
			}
			return false
		})
		return at.Sub(done)
	}
	for _, tc := range cases {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		start := clk.Now()
		r := newRig(t, rigOptions{wled: true, manual: true, clock: clk})
		c := r.dial(r.session(SessionRequest{}).Session)
		c.first()
		lag := arrive(r, c, tc.name, tc.do, tc.by, tc.what)
		if !clk.Now().Equal(start) {
			t.Fatalf("%s: the clock moved, so a timer could have sent it", tc.name)
		}
		t.Logf("%s: arrived %v after the request returned (informational)", tc.name, lag)
		r.stop()
	}
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{wled: true, manual: true, clock: clk})
	c := r.dial(r.session(SessionRequest{}).Session)
	c.first()
	for _, tc := range cases {
		arrive(r, c, tc.name, tc.do, tc.by, tc.what)
		clk.Advance(time.Second) // the next hand is later, for presence's order
	}
	// The dimmers say who set them.
	d, _ := latest(c, func(t Topics) *Dimmers { return t.Dimmers })
	if d.House.By == nil || d.House.By.Kind != "cli" || d.House.Level != 0.5 {
		t.Errorf("house dimmer %+v", d.House)
	}
	for _, z := range d.Zones {
		if z.By == nil || z.At == nil {
			t.Errorf("zone %s dimmer has no setter: %+v", z.Zone, z)
		}
	}
	// Presence lists the other hands, the latest first.
	p, _ := latest(c, func(t Topics) *Presence { return t.Presence })
	var labels []string
	for _, o := range p.Others {
		labels = append(labels, o.By.Label)
	}
	if !slices.Equal(labels, []string{"Home Assistant", "Command line", "API"}) {
		t.Errorf("others %v", labels)
	}
}

// A second tab with the same session gets its own: the first answers the
// ping.
func TestDuplicatedTabGetsItsOwnSession(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	s := r.session(SessionRequest{Device: "phone", Name: "Kitchen tablet"})
	a := r.dial(s.Session)
	a.first()
	b := r.dial(s.Session)
	m := b.first()
	if m.Session == s.Session || m.Screen == s.Screen || m.Session == "" || m.Epoch != 1 {
		t.Errorf("the duplicate got session %q screen %q epoch %d", m.Session, m.Screen, m.Epoch)
	}
	// The first tab is still open and still its session's.
	r.push("porch", "#ffffff")
	a.until("the first tab to hear of the change", func() bool { return len(a.states) > 1 })
	if err := a.isClosed(); err != nil {
		t.Errorf("the first tab was closed: %v", err)
	}
	p, _ := latest(b, func(t Topics) *Presence { return t.Presence })
	if p == nil || len(p.Screens) != 2 || p.Screens[1].Label != "Kitchen tablet" {
		t.Errorf("presence %+v", p)
	}
}

// A socket cut without a close (a phone off the Wi-Fi) does not answer the
// ping, so the reconnecting screen keeps its session, with a new epoch.
func TestCutSocketKeepsItsSession(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	s := r.session(SessionRequest{})
	px := newProxy(t, strings.TrimPrefix(r.url, "http://"))
	a := r.dial(s.Session, "http://"+px.addr)
	if a.first().Epoch != 1 {
		t.Fatal("epoch")
	}
	px.freeze() // nothing passes either way, and nothing is closed
	start := time.Now()
	b := r.dial(s.Session)
	m := b.first()
	if m.Session != s.Session || m.Screen != s.Screen || m.Epoch != 2 {
		t.Errorf("reconnect: session %q (want %q), epoch %d", m.Session, s.Session, m.Epoch)
	}
	if d := time.Since(start); d < takeoverWait || d > 3*takeoverWait {
		t.Errorf("took over after %v", d)
	}
	// The gate: a command from the cut socket's epoch is stale, and the
	// same id under the new epoch goes through.
	sess := r.uiOf().sessions.get(s.Session)
	now := r.uiOf().clock.ms()
	if _, _, refused := r.uiOf().sessions.admit(sess, 1, "c1", stampOn(sess.conn, now), now); refused == nil || refused.Code != "stale" {
		t.Errorf("old epoch: %+v", refused)
	}
	if reply, _, refused := r.uiOf().sessions.admit(sess, 2, "c1", stampOn(sess.conn, now), now); reply != nil || refused != nil {
		t.Errorf("new epoch: %s %+v", reply, refused)
	}
}

// uiOf finds the rig's ui through its socket handler's session table.
func (r *rig) uiOf() *ui { mountedMu.Lock(); defer mountedMu.Unlock(); return mounted[r.a] }

// The server restarted: the old session is gone, and the screen is told.
func TestNewBootMakesANewSession(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{data: data})
	s := r.session(SessionRequest{})
	r.stop()
	r2 := newRig(t, rigOptions{data: data})
	s2 := r2.session(SessionRequest{Resume: s.Session})
	if s2.Resumed || s2.Session == s.Session || s2.Boot == s.Boot {
		t.Errorf("after a restart: %+v (was %+v)", s2, s)
	}
	c := r2.dial(s.Session)
	if code, _ := c.closeStatus(); code != CloseNoSession {
		t.Errorf("the old session's socket closed with %d", code)
	}
}

// watchAll subscribes c to every light at fps.
func watchAll(c *client, fps float64) WatchingMessage {
	c.t.Helper()
	c.mu.Lock()
	n := len(c.watch)
	c.mu.Unlock()
	if err := c.send(WatchMessage{Type: "watch", Topics: allTopics, Frames: &FrameWatch{FPS: fps, Show: "house"}}); err != nil {
		c.t.Fatal(err)
	}
	c.until("watching", func() bool { return len(c.watch) > n })
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.watch[n]
}

// Frames are sent for the subscribed lights, and a frame
// the same as the last is not sent again.
func TestFrames(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.clear()
	r.push("everything", "#204060")
	c := r.dial(r.session(SessionRequest{}).Session)
	c.first()
	w := watchAll(c, 20)
	n := len(r.a.Current().Layout.Pixels)
	if w.Count != n || len(w.Ranges) != 1 || w.Ranges[0] != [2]int32{0, int32(n - 1)} || w.FPS != 20 || w.Show != "house" {
		t.Fatalf("watching %+v", w)
	}
	// pings is a barrier: the writer answers a ping before its next frame,
	// so by the second pong it has had its turn at any frame drawn before
	// the first ping.
	ping := uint64(0)
	pings := func() {
		for range 2 {
			ping++
			if err := c.send(PingMessage{Type: "ping", N: ping}); err != nil {
				t.Fatal(err)
			}
			c.pongFor(ping)
		}
	}
	// The clock moves less than pingEvery in all (3.3 s): the socket's
	// keep-alive, on the same manual clock, never pings, so no step can
	// end its wait before the client's pong has been read (a 10 s step
	// once did, and the server closed the socket).
	// The fade in (300 ms) over, the same frame drawn again and again.
	clk.Advance(time.Second)
	r.frame()
	c.until("a frame", func() bool { return len(c.frames) == 1 })
	for range 3 {
		clk.Advance(100 * time.Millisecond)
		r.frame()
		pings()
	}
	c.mu.Lock()
	got := len(c.frames)
	fr := c.frames[len(c.frames)-1].msg
	c.mu.Unlock()
	if got != 1 {
		t.Errorf("%d frames of a still house; the same frame is sent once", got)
	}
	if len(fr) != frames.HeaderSize+3*n || fr[0] != frames.Version || fr[1]&frames.FlagOwn != 0 {
		t.Errorf("frame: %d bytes, version %d, flags %d", len(fr), fr[0], fr[1])
	}
	if !bytes.Equal(fr[frames.HeaderSize:frames.HeaderSize+3], []byte{0x20, 0x40, 0x60}) {
		t.Errorf("light 0 shows %x", fr[frames.HeaderSize:frames.HeaderSize+3])
	}
	// A change sends frames again.
	r.push("everything", "#ff0000")
	clk.Advance(time.Second)
	r.frame()
	c.until("a red frame", func() bool {
		f := c.frames[len(c.frames)-1].msg
		return f[frames.HeaderSize] == 0xff && f[frames.HeaderSize+1] == 0
	})
	// One area, then none at 0 fps.
	if err := c.send(WatchMessage{Type: "watch", Frames: &FrameWatch{FPS: 5, Areas: []string{"porch", "nowhere"}}}); err != nil {
		t.Fatal(err)
	}
	c.until("watching porch", func() bool { return len(c.watch) == 2 })
	c.mu.Lock()
	w = c.watch[1]
	c.mu.Unlock()
	porch, _ := r.a.Current().Layout.Area("porch")
	if w.Count != len(porch.Pixels) || !slices.Equal(w.Unknown, []string{"nowhere"}) || w.FPS != 5 || !slices.Equal(w.Topics, allTopics) {
		t.Errorf("watching porch %+v", w)
	}
	clk.Advance(time.Second)
	r.frame()
	c.until("a porch frame", func() bool {
		return len(c.frames[len(c.frames)-1].msg) == frames.HeaderSize+3*len(porch.Pixels)
	})
	watchAll(c, 0)
	if r.uiOf().feed.watchers.Load() != 0 {
		t.Error("a screen at 0 fps still counts as wanting frames")
	}
}

// State goes ahead of frames (decision F3b.8): the socket's writer sends,
// each turn, any state not yet sent, then a pong to the newest ping, then
// at most one frame, and a frame only once the client has acknowledged
// the one before. A frame not sent is dropped, never queued. So with a
// frame on its way and unacknowledged (a slow link), a change and a pong
// still arrive, no second frame does, and the acknowledgment brings the
// newest frame, not the ones drawn meanwhile.
func TestStateAheadOfAFrameOnItsWay(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "all", "effect": "chase", "params": map[string]any{"fade_in": "0 s"}}, nil)
	s := r.session(SessionRequest{})
	c := r.dial(s.Session)
	c.first()
	c.mu.Lock()
	c.ack = false
	c.mu.Unlock()
	if err := c.send(WatchMessage{Type: "watch", Frames: &FrameWatch{FPS: frameFPS, Show: "house"}}); err != nil {
		t.Fatal(err)
	}
	c.until("watching", func() bool { return len(c.watch) > 0 && c.watch[len(c.watch)-1].FPS > 0 })
	draw := func() {
		clk.Advance(100 * time.Millisecond) // the chase moves: each frame is new
		r.frame()
	}
	draw()
	c.until("the first frame", func() bool { return len(c.frames) == 1 })
	seq := func(b []byte) uint32 { return uint32(b[4]) | uint32(b[5])<<8 | uint32(b[6])<<16 | uint32(b[7])<<24 }
	c.mu.Lock()
	first := seq(c.frames[0].msg)
	from := len(c.states)
	c.mu.Unlock()

	// Frames drawn while the first is on its way, then a change and two
	// pings: the writer's turns that send them come after the frames are
	// ready, so a writer that sent a frame unacknowledged would have.
	for range 3 {
		draw()
	}
	// The change and its effect, as the socket's contract has them (F3b.2): the effect in the message that lists
	// the change or an earlier one, never later. They may come in two messages (the house built before the history
	// records the change, or already marked by something else when the write's touch wakes the hub:
	// TestAChangeAndItsEffectInEveryOrder forces each order), so what arrived is read as the screen holds it, message
	// by message; both must be there before the acknowledged frame (K2d review 3, M2).
	id := r.push("porch", "#00ff00")
	c.until("the change and its effect", func() bool {
		if t.Failed() {
			return true
		}
		holds, changed := false, false
		for _, st := range c.states[from:] {
			if h := st.msg.Topics.House; h != nil {
				holds = slices.ContainsFunc(h.Looks, func(l HouseLook) bool { return l.ID == id })
			}
			for _, ch := range st.msg.Changes {
				if ch.What == "put_on" {
					if !holds {
						t.Errorf("the push's change was listed at v%d before the house held its look", ch.V)
						return true // a breach ends the wait: nothing later can mend it
					}
					changed = true
				}
			}
		}
		return holds && changed
	})
	for n := uint64(1); n <= 2; n++ {
		if err := c.send(PingMessage{Type: "ping", N: n}); err != nil {
			t.Fatal(err)
		}
		c.pongFor(n)
	}
	c.mu.Lock()
	got := len(c.frames)
	c.mu.Unlock()
	if got != 1 {
		t.Fatalf("%d frames arrived with the first unacknowledged; one at most is on its way", got)
	}

	// The acknowledgment lets the next frame go: the newest.
	if err := c.send(AckMessage{Type: "ack", Frame: first}); err != nil {
		t.Fatal(err)
	}
	c.until("the next frame", func() bool { return len(c.frames) == 2 })
	c.mu.Lock()
	next := seq(c.frames[1].msg)
	c.mu.Unlock()
	if next != first+3 {
		t.Errorf("after frame %d came frame %d; the newest was %d", first, next, first+3)
	}
}

// Nothing routine is logged at error level: sockets dropped, cut, refused
// or over the limit.
func TestRoutineSocketsLogNoErrors(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	gone := make(chan string, maxScreens+4)
	note := func(id string) { gone <- id }
	r.uiOf().hooks.detached.Store(&note)
	detached := func(n int) { // n sockets let go of by the server
		for range n {
			<-gone
		}
	}
	s := r.session(SessionRequest{})
	a := r.dial(s.Session)
	a.first()
	watchAll(a, 20)
	a.ws.CloseNow()
	r.dial("nobody-has-this").closeStatus()
	px := newProxy(t, strings.TrimPrefix(r.url, "http://"))
	b := r.dial(s.Session, "http://"+px.addr)
	b.first()
	px.freeze()
	d := r.dial(s.Session)
	d.first()
	px.close()
	d.ws.Close(websocket.StatusNormalClosure, "")
	d.closeStatus()
	detached(3) // a, b and d
	var open []*client
	for range maxScreens {
		c := r.dial(r.session(SessionRequest{}).Session)
		c.first()
		open = append(open, c)
	}
	over := r.dial(r.session(SessionRequest{}).Session)
	code, reason := over.closeStatus()
	if code != CloseTooMany || reason != tooManyText {
		t.Errorf("over the limit: %d %q", code, reason)
	}
	for _, c := range open {
		c.ws.Close(websocket.StatusNormalClosure, "")
	}
	detached(len(open))
	for _, rec := range r.log.all() {
		if strings.Contains(rec, "level=ERROR") || strings.Contains(rec, "level=WARN") {
			t.Errorf("logged: %s", rec)
		}
	}
}

// A screen over the limit is told so and keeps its session: it gets in when
// another screen leaves.
func TestTooManyScreens(t *testing.T) {
	t.Parallel()
	if !strings.Contains(tooManyText, "16 screens") {
		t.Errorf("text %q", tooManyText)
	}
	r := newRig(t, rigOptions{})
	var open []*client
	for range maxScreens {
		c := r.dial(r.session(SessionRequest{}).Session)
		c.first()
		open = append(open, c)
	}
	s := r.session(SessionRequest{})
	if code, _ := r.dial(s.Session).closeStatus(); code != CloseTooMany {
		t.Fatalf("closed with %d", code)
	}
	left := detachedFrom(r.uiOf(), open[0].first().Session)
	open[0].ws.Close(websocket.StatusNormalClosure, "")
	open[0].closeStatus()
	<-left // the server has let go of it
	if m := r.dial(s.Session).first(); m.Session != s.Session || m.Epoch != 1 {
		t.Errorf("after one left: %+v", m)
	}
}

// A look on an id with no place in the site document still has a place:
// named from the id or its strip, marked unlisted, with its exact lights.
func TestLookOnAnUnlistedPlace(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	areas, _ := os.ReadFile(filepath.Join(cfg, "areas.yaml"))
	areas = bytes.Replace(areas, []byte("  - id: shed-north\n"), []byte("  - id: status-inop\n    include: [fence-east]\n  - id: shed-north\n"), 1)
	if err := os.WriteFile(filepath.Join(cfg, "areas.yaml"), areas, 0o644); err != nil {
		t.Fatal(err)
	}
	a := newSiteAppAt(t, cfg)
	srv := serve(t, a, Options{})
	_ = srv
	u := (&rig{a: a}).uiOf()
	site := siteOf(t, a)
	var tower, fenceEast Strip
	for _, st := range site.Strips {
		switch st.ID {
		case "tower":
			tower = st
		case "fence-east":
			fenceEast = st
		}
	}
	if tower.Place != "run:tower" || placeByID(site, "run:tower") != nil || placeByID(site, "status-inop") != nil {
		t.Fatalf("the site lists them: tower %q", tower.Place)
	}
	put := func(targets, except []string) {
		l := stack.Layer{Effect: "solid", Params: map[string]any{"color": "#ffffff"}}
		l.SetPlace(targets, except)
		if _, err := a.Stack.Push(journal.API, l); err != nil {
			t.Fatal(err)
		}
	}
	put([]string{site.Everything}, nil)
	put([]string{"run:tower"}, nil)
	put([]string{"status-inop", "porch"}, nil)
	put([]string{"shed"}, []string{"run:tower"})
	h := u.house()
	if len(h.Looks) != 4 {
		t.Fatalf("%d looks", len(h.Looks))
	}
	want := []struct {
		targets, except []PlaceRef
		spans           [][2]int32
		name            string
	}{
		{[]PlaceRef{{ID: "shed", Name: "Shed", Listed: true}}, []PlaceRef{{ID: "run:tower", Name: "Tower", Listed: false}}, nil, "Shed, except Tower"},
		{[]PlaceRef{{ID: "status-inop", Name: "Status inop", Listed: false}, {ID: "porch", Name: "Porch", Listed: true}}, []PlaceRef{}, nil, "Status inop and Porch"},
		{[]PlaceRef{{ID: "run:tower", Name: "Tower", Listed: false}}, []PlaceRef{}, [][2]int32{{tower.First, tower.Last}}, "Tower"},
		// The whole house reads as the site document names it.
		{[]PlaceRef{{ID: site.Everything, Name: "Everything", Listed: true}}, []PlaceRef{}, nil, "Everything"},
	}
	for i, w := range want {
		p := h.Looks[i].Place
		if !slices.Equal(p.Targets, w.targets) || !slices.Equal(p.Except, w.except) {
			t.Errorf("look %d: %+v less %+v", i, p.Targets, p.Except)
		}
		if w.spans != nil && !slices.Equal(p.Spans, w.spans) {
			t.Errorf("look %d: spans %v, want %v", i, p.Spans, w.spans)
		}
		lights := 0
		for _, sp := range p.Spans {
			lights += int(sp[1]-sp[0]) + 1
		}
		if lights != p.Lights || lights == 0 || p.Name != w.name {
			t.Errorf("look %d: %d lights in spans, %d said, name %q (want %q)", i, lights, p.Lights, p.Name, w.name)
		}
	}
	// The bookkeeping area's lights are fence-east's, with the porch's.
	porch := placeByID(site, "porch")
	if got := h.Looks[1].Place.Lights; got != fenceEast.Lights+porch.Lights {
		t.Errorf("status-inop and porch: %d lights, want %d", got, fenceEast.Lights+porch.Lights)
	}
	shed := placeByID(site, "shed")
	if got := h.Looks[0].Place.Lights; got != shed.Lights-tower.Lights {
		t.Errorf("shed less tower: %d lights", got)
	}
}

// An undo that only reorders makes a reinstate event with nothing in it; the
// house still changes, so v goes up.
func TestReorderOnlyUndoRaisesV(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	r.clear()
	r.push("porch", "#ff0000")
	r.push("shed", "#00ff00")
	c := r.dial(r.session(SessionRequest{}).Session)
	first := c.first()
	var evs []stack.Event
	var mu sync.Mutex
	r.a.Stack.OnEvent(func(e stack.Event) { mu.Lock(); evs = append(evs, e); mu.Unlock() })
	ls := r.a.Stack.List() // top first; Reinstate takes bottom first, so this swaps them
	r.a.Stack.Reinstate(journal.API, ls)
	c.until("the reordered house", func() bool {
		h, v := last(c, house)
		return v > first.V && len(h.Looks) == 2 && h.Looks[0].ID == ls[1].ID
	})
	mu.Lock()
	defer mu.Unlock()
	if len(evs) != 1 || evs[0].What != journal.Reinstate || len(evs[0].Layers)+len(evs[0].Off) != 0 {
		t.Errorf("events %+v", evs)
	}
}

// A dimmer nobody set here, or whose setter was lost, says so: by null.
func TestDimmerSetterUnknown(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	// brightness.json moved on without dimmers.json, as after a hard stop.
	os.WriteFile(filepath.Join(data, "brightness.json"), []byte(`{"schema":1,"master":0.8,"zones":{"porch":0.3}}`), 0o644)
	os.WriteFile(filepath.Join(data, "dimmers.json"), []byte(`{"schema":1,"master":{"by":{"kind":"cli","label":"Command line"},"at":"2026-01-01T00:00:00Z","level":0.5}}`), 0o644)
	r := newRig(t, rigOptions{data: data})
	m := r.dial(r.session(SessionRequest{}).Session).first()
	d := m.Topics.Dimmers
	if d.House.Level != 0.8 || d.House.By != nil || d.House.At != nil {
		t.Errorf("house %+v", d.House)
	}
	for _, z := range d.Zones {
		if z.By != nil || z.At != nil {
			t.Errorf("zone %+v", z)
		}
		if z.Zone == "porch" && z.Level != 0.3 {
			t.Errorf("porch %v", z.Level)
		}
	}
}

// The first state is read from the stack, whatever happened at start.
func TestFirstStateIsTheStack(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{data: data, manual: true, clock: clk})
	r.clear()
	r.push("porch", "#ff0000")
	ctx := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "shed", "effect": "solid", "params": map[string]any{"color": "#00ff00"}, "lifetime": map[string]any{"for": "50ms"}}, nil)
	_ = ctx
	r.stop()
	clk.Advance(time.Second)                                          // its 50 ms are over
	r2 := newRig(t, rigOptions{data: data, manual: true, clock: clk}) // drops the expired look at start
	m := r2.dial(r2.session(SessionRequest{}).Session).first()
	var ids []string
	for _, l := range m.Topics.House.Looks {
		ids = append(ids, l.ID)
	}
	var want []string
	for _, l := range r2.a.Stack.List() {
		want = append(want, l.ID)
	}
	if !slices.Equal(ids, want) || len(ids) != 1 {
		t.Errorf("first house %v, stack %v", ids, want)
	}
	if l := m.Topics.House.Looks[0]; l.ChangedBy == nil || l.ChangedBy.Kind != "api" || l.Place.Name != "Porch" || l.Pattern != "solid" || l.Brightness != 1 {
		t.Errorf("look %+v", l)
	}
}

// proxy is a TCP proxy that can stop passing bytes without closing, or
// pass them slowly one way (server to client).
type proxy struct {
	t    *testing.T
	addr string
	ln   net.Listener
	// mu guards frozen and conns; thawed is signaled when frozen clears.
	mu     sync.Mutex
	thawed *sync.Cond
	frozen bool
	conns  []net.Conn
}

func newProxy(t *testing.T, target string) *proxy {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	p := &proxy{t: t, addr: ln.Addr().String(), ln: ln}
	p.thawed = sync.NewCond(&p.mu)
	t.Cleanup(p.close)
	go func() {
		for {
			in, err := ln.Accept()
			if err != nil {
				return
			}
			out, err := net.Dial("tcp", target)
			if err != nil {
				in.Close()
				continue
			}
			p.mu.Lock()
			p.conns = append(p.conns, in, out)
			p.mu.Unlock()
			go p.pipe(out, in)
			go p.pipe(in, out)
		}
	}()
	return p
}

func (p *proxy) pipe(dst, src net.Conn) {
	buf := make([]byte, 4096)
	for {
		n, err := src.Read(buf)
		if err != nil {
			dst.Close()
			return
		}
		p.mu.Lock()
		for p.frozen {
			p.thawed.Wait()
		}
		p.mu.Unlock()
		if _, err := dst.Write(buf[:n]); err != nil {
			src.Close()
			return
		}
	}
}

// freeze stops every byte, both ways, without closing anything.
func (p *proxy) freeze() {
	p.mu.Lock()
	p.frozen = true
	p.mu.Unlock()
}

func (p *proxy) close() {
	p.ln.Close()
	p.mu.Lock()
	defer p.mu.Unlock()
	p.frozen = false
	p.thawed.Broadcast()
	for _, c := range p.conns {
		c.Close()
	}
}

// The hub answers a ping with a pong: the newest ping only, with its own
// clock, after the first state.
func TestPingPong(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	c := r.dial(r.session(SessionRequest{}).Session)
	c.first()
	before := r.uiOf().clock.ms()
	if err := c.send(PingMessage{Type: "ping", N: 1}); err != nil {
		t.Fatal(err)
	}
	p := c.pongFor(1)
	if p.At < before || p.At > r.uiOf().clock.ms() {
		t.Errorf("pong at %d, the hub's clock between %d and %d", p.At, before, r.uiOf().clock.ms())
	}
	c.mu.Lock()
	gotState := len(c.states) > 0
	c.mu.Unlock()
	if !gotState {
		t.Error("a pong before the first state")
	}
	// Several pings at once: the newest is answered.
	for _, n := range []uint64{5, 3, 4} {
		_ = c.send(PingMessage{Type: "ping", N: n})
	}
	if p := c.pongFor(5); p.N != 5 {
		t.Errorf("pong %+v", p)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, p := range c.pongs {
		if p.N == 3 || p.N == 4 {
			t.Errorf("an older ping answered after a newer: %+v", p)
		}
	}
}

// A duplicated tab retrying over the limit is refused before it is made a
// session, so it evicts nobody's session (a sleeping phone's).
func TestDuplicateOverTheLimitEvictsNobody(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	idle := r.session(SessionRequest{Device: "phone"})
	var open []*client
	for range maxScreens {
		c := r.dial(r.session(SessionRequest{}).Session)
		c.first()
		open = append(open, c)
	}
	live := open[0].first().Session
	before := len(r.uiOf().sessions.byID)
	for range maxSessions + 10 {
		// Refused (4429) when the live socket answers the ping, as it
		// does on an idle machine. On a busy one it may miss the second
		// it has, and then the newcomer takes that session over, as the
		// contract says. Neither makes a session, so neither evicts one.
		c := r.dial(live)
		c.until("a refusal or a takeover", func() bool { return c.closed != nil || len(c.states) > 0 })
		c.mu.Lock()
		closed, took := c.closed, len(c.states) > 0
		c.mu.Unlock()
		if took {
			if m := c.first(); m.Session != live {
				t.Fatalf("a newcomer over the limit was given a session of its own: %+v", m)
			}
			continue
		}
		var ce websocket.CloseError
		if !errorsAs(closed, &ce) || ce.Code != CloseTooMany {
			t.Fatalf("closed with %v", closed)
		}
	}
	if n := len(r.uiOf().sessions.byID); n != before {
		t.Errorf("%d sessions, was %d", n, before)
	}
	if s := r.session(SessionRequest{Device: "phone", Resume: idle.Session}); !s.Resumed {
		t.Error("the idle session was evicted")
	}
}

// A frame is through when none was sent or the last one sent is
// acknowledged: a takeover pings a live tab only then (answers), so on a
// slow link its ping never waits behind a frame, and the writer sends its
// next frame only then.
func TestAFrameIsThroughOnceAcknowledged(t *testing.T) {
	t.Parallel()
	var c conn
	for _, k := range []struct {
		inFlight, acked uint32
		through         bool
	}{
		{0, 0, true},
		{5, 4, false},
		{5, 5, true},
		{5, 6, true},
	} {
		c.inFlight.Store(k.inFlight)
		c.acked.Store(k.acked)
		if got := c.frameThrough(); got != k.through {
			t.Errorf("frame %d on its way, %d acknowledged: through %v", k.inFlight, k.acked, got)
		}
	}
}

// A live tab with a frame on its way (a slow link) answers a takeover's
// ping once its frame is through: the takeover waits for it, the
// duplicate gets its own session, and the live tab keeps its own.
func TestLiveTabWithAFrameOnItsWayKeepsItsSession(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "all", "effect": "chase", "params": map[string]any{"fade_in": "0 s"}}, nil)
	s := r.session(SessionRequest{})
	a := r.dial(s.Session)
	a.first()
	a.mu.Lock()
	a.ack = false
	a.mu.Unlock()
	if err := a.send(WatchMessage{Type: "watch", Frames: &FrameWatch{FPS: frameFPS, Show: "house"}}); err != nil {
		t.Fatal(err)
	}
	a.until("watching", func() bool { return len(a.watch) > 0 && a.watch[len(a.watch)-1].FPS > 0 })
	r.frame()
	a.until("a frame", func() bool { return len(a.frames) == 1 })
	a.mu.Lock()
	f := a.frames[0].msg
	a.mu.Unlock()
	armed := clk.Waiting()
	dup := make(chan *client, 1)
	go func() {
		b, err := dialClient(t, strings.Replace(r.url, "http", "ws", 1)+APIPath+"ws?session="+s.Session)
		if err != nil {
			t.Error(err)
		}
		dup <- b
	}()
	// The takeover arms its wait for the frame on its way; only then is
	// the frame acknowledged.
	clk.BlockUntil(armed + 1)
	if err := a.send(AckMessage{Type: "ack", Frame: uint32(f[4]) | uint32(f[5])<<8 | uint32(f[6])<<16 | uint32(f[7])<<24}); err != nil {
		t.Fatal(err)
	}
	b := <-dup
	if b == nil {
		t.FailNow()
	}
	if m := b.first(); m.Session == s.Session {
		t.Fatal("the duplicate took the live tab's session")
	}
	a.mu.Lock()
	closed := a.closed
	a.mu.Unlock()
	if closed != nil {
		t.Errorf("the live tab was closed: %v", closed)
	}
}

// An unnamed screen takes the lowest number free among its kind.
func TestScreenNumbersAreReused(t *testing.T) {
	t.Parallel()
	tb := newSessions(time.Now)
	p1, p2 := tb.create("phone", ""), tb.create("phone", "")
	d1 := tb.create("desktop", "")
	named := tb.create("phone", "Hall phone")
	if p1.label != "Phone 1" || p2.label != "Phone 2" || d1.label != "Desktop 1" || named.label != "Hall phone" {
		t.Fatalf("%q %q %q %q", p1.label, p2.label, d1.label, named.label)
	}
	tb.forget(p1)
	if p3 := tb.create("phone", ""); p3.label != "Phone 1" || p3.screen == p1.screen {
		t.Errorf("after one went: %q, screen %s (the gone one's was %s)", p3.label, p3.screen, p1.screen)
	}
	if p4 := tb.create("phone", ""); p4.label != "Phone 3" {
		t.Errorf("next: %q", p4.label)
	}
}

// Every text message carries the server's clock, and a heartbeat comes
// POST /do/check is the gate and nothing else: a fresh stamp under the
// socket's epoch passes; an old epoch, a stale view, a time the server has
// not reached, or an unknown session is refused; nothing is changed.
func TestCheckEndpoint(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	s := r.session(SessionRequest{})
	c := r.dial(s.Session)
	m := c.first()
	_ = c.send(PingMessage{Type: "ping", N: 1})
	p := c.pongFor(1)
	version := r.a.Stack.Version()
	post := func(req CheckRequest) (int, ErrorReply) {
		var rep ErrorReply
		code := r.do("POST", r.url+APIPath+"do/check", req, &rep)
		return code, rep
	}
	if code, rep := post(CheckRequest{Session: s.Session, Epoch: m.Epoch, Fresh: Freshness{N: 1, At: p.At, Ago: 50}}); code != 200 {
		t.Errorf("fresh: %d %+v", code, rep)
	}
	for _, bad := range []struct {
		name string
		req  CheckRequest
		code int
		err  string
	}{
		{"old epoch", CheckRequest{Session: s.Session, Epoch: m.Epoch + 1, Fresh: Freshness{N: 1, At: p.At, Ago: 50}}, 409, "stale"},
		{"its ping sent 3 s before the press", CheckRequest{Session: s.Session, Epoch: m.Epoch, Fresh: Freshness{N: 1, At: p.At, Ago: 3000}}, 409, "stale"},
		{"a time not reached", CheckRequest{Session: s.Session, Epoch: m.Epoch, Fresh: Freshness{N: 1, At: p.At + 60_000, Ago: 0}}, 409, "stale"},
		{"no stamp", CheckRequest{Session: s.Session, Epoch: m.Epoch}, 409, "stale"},
		{"unknown session", CheckRequest{Session: "nobody", Epoch: 1, Fresh: Freshness{N: 1, At: p.At, Ago: 1}}, 404, "no_session"},
	} {
		if code, rep := post(bad.req); code != bad.code || rep.Error.Code != bad.err {
			t.Errorf("%s: %d %+v", bad.name, code, rep)
		}
	}
	if r.a.Stack.Version() != version {
		t.Error("the check changed the stack")
	}
}

// A takeover waits for the frame on its way to be acknowledged before it
// pings (answers): it stops waiting when its request ends, and gives the
// screen up when frameClearWait passes on the clock without it.
func TestATakeoverWaitsForTheFrameOnItsWay(t *testing.T) {
	t.Parallel()
	waiting := func(clk *clock.Manual) (*conn, context.Context, context.CancelFunc) {
		c := &conn{ui: &ui{timers: clk}, ackCh: make(chan struct{}, 1), acks: make(chan struct{}, 1)}
		c.inFlight.Store(5)
		c.acked.Store(4)
		ctx, cancel := context.WithCancel(t.Context())
		return c, ctx, cancel
	}
	t.Run("its request ends", func(t *testing.T) {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		c, ctx, cancel := waiting(clk)
		cancel()
		if c.answers(ctx) {
			t.Error("a screen whose frame is still on its way answered a takeover that had gone")
		}
		if c.quiet.Load() {
			t.Error("its frames are still held back")
		}
	})
	t.Run("the frame never comes through", func(t *testing.T) {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		c, ctx, cancel := waiting(clk)
		defer cancel()
		got := make(chan bool)
		go func() { got <- c.answers(ctx) }()
		clk.BlockUntil(1) // its wait is armed
		// An acknowledgment of an older frame is not the one on its way.
		// acks holds one, so the third goes in only once it has taken the
		// second: it went on waiting after the first. Had it stopped, its
		// answer would come first.
		c.acked.Store(4)
		for range 3 {
			select {
			case c.acks <- struct{}{}:
			case ok := <-got:
				t.Fatalf("it answered %v on an acknowledgment of an older frame", ok)
			}
		}
		// Its wait is the clock's one timer, gone from it once reached.
		clk.Advance(frameClearWait - time.Millisecond)
		if clk.Waiting() != 1 {
			t.Fatal("it gave up before frameClearWait")
		}
		if !c.quiet.Load() {
			t.Error("frames are not held back while it waits")
		}
		clk.Advance(time.Millisecond)
		if <-got {
			t.Error("a screen whose frame never came through answered")
		}
	})
}

// A reload while a screen watches frames: the first frame drawn on the new
// generation makes the socket subscribe again and tell the screen what it
// now watches, at that generation, before the frame.
func TestAReloadResubscribesTheFrames(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.push("everything", "#204060")
	c := r.dial(r.session(SessionRequest{}).Session)
	c.first()
	w := watchAll(c, 20)
	clk.Advance(10 * time.Second)
	r.frame()
	c.until("a frame", func() bool { return len(c.frames) == 1 })
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Second)
	r.frame()
	c.until("watching again", func() bool { return len(c.watch) == 2 })
	c.mu.Lock()
	again := c.watch[1]
	c.mu.Unlock()
	if again.Gen <= w.Gen || again.Count != w.Count {
		t.Errorf("after the reload the screen watches %+v; before, %+v", again, w)
	}
}

// Glowstack stopping stops the try-ons being drawn for screens.
func TestStoppingStopsTheTryOnsDrawn(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("A")
	sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	if err := sc.c.send(WatchMessage{Type: "watch", Frames: &FrameWatch{FPS: 5, Show: "mine"}}); err != nil {
		t.Fatal(err)
	}
	sc.c.until("its own frame", func() bool {
		for _, f := range sc.c.frames {
			if f.msg[1]&frames.FlagOwn != 0 {
				return true
			}
		}
		return false
	})
	u := r.uiOf()
	r.stop()
	if n := u.tries.drawn(); n != 0 {
		t.Errorf("%d try-ons still drawn after the stop", n)
	}
}

// pacingTimers are a manual clock's timers that keep each AfterFunc of
// at most a frame's time (the writer's wait for its next frame; a
// socket's other waits are seconds) and tell paced of it.
type pacingTimers struct {
	*clock.Manual
	mu    sync.Mutex
	made  []clock.Timer
	paced chan struct{}
}

func (p *pacingTimers) AfterFunc(d time.Duration, f func()) clock.Timer {
	tm := p.Manual.AfterFunc(d, f)
	if d <= time.Second/5 {
		p.mu.Lock()
		p.made = append(p.made, tm)
		p.mu.Unlock()
		select {
		case p.paced <- struct{}{}:
		default:
		}
	}
	return tm
}

// A socket that ends while its writer waits for the next frame's time
// stops that wait's timer: none is left armed for a socket that is gone.
func TestAClosedSocketLeavesNoPacingTimer(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	timers := &pacingTimers{Manual: clk, paced: make(chan struct{}, 1)}
	r.uiOf().timers = timers
	r.push("everything", "#ff0000")
	c := r.dial(r.session(SessionRequest{}).Session)
	sess := c.first().Session
	watchAll(c, 5) // a frame each 200 ms
	r.frame()
	c.until("a frame", func() bool { return len(c.frames) > 0 })
	clk.Advance(100 * time.Millisecond)
	r.frame() // due in 100 ms: the writer waits for it
	<-timers.paced
	gone := detachedFrom(r.uiOf(), sess)
	c.ws.CloseNow()
	<-gone
	timers.mu.Lock()
	defer timers.mu.Unlock()
	for _, tm := range timers.made {
		if tm.Stop() {
			t.Error("the socket ended with its wait for the next frame still armed")
		}
	}
}
