// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/jerejones/glowstack/internal/frames"
)

// The socket's limits.
const (
	// frameFPS is the most frames a second a screen gets.
	frameFPS = 20
	// writeWait is how long one message may take to write before the
	// socket is given up on.
	writeWait = 10 * time.Second
	// pingEvery is how often an idle socket is checked, and pingWait how
	// long it has to answer.
	pingEvery = 5 * time.Second
	pingWait  = 5 * time.Second
	// beatEvery is the longest the server stays silent on a socket: it
	// sends a heartbeat when it has sent nothing for this long. A client
	// that hears nothing for four of them (SILENT_MS in socket.ts) takes
	// the link for dead.
	beatEvery = time.Second
	// frameClearWait is how long a takeover waits for the frame on its
	// way to the old socket to be acknowledged before it pings.
	frameClearWait = 3 * time.Second
)

// Close codes the server ends a socket with. The client acts on each:
// CloseNoSession asks for a session again (POST /sessions), CloseTooMany
// says so, waits and tries again, and CloseReplaced means another socket
// took this one's session (it did not answer a ping in time): the screen's
// session, with its try-on and undo, is no longer its own, so it says so
// and starts a new one.
const (
	CloseNoSession websocket.StatusCode = 4404
	CloseReplaced  websocket.StatusCode = 4409
	CloseTooMany   websocket.StatusCode = 4429
)

// tooManyText is what a screen over the limit is told.
var tooManyText = "Glowstack is already open on " + strconv.Itoa(maxScreens) + " screens, the most it serves at once. Close it on another screen; this one keeps trying."

// conn is one open socket.
type conn struct {
	ws    *websocket.Conn
	ui    *ui
	sess  *session
	epoch uint64

	watch chan WatchMessage // the newest watch not yet acted on
	acked atomic.Uint32     // the last frame the client acknowledged
	ackCh chan struct{}
	// inFlight is the frame on its way (0 for none) until the client
	// acknowledges it. quiet holds frames back while a newcomer pings this
	// socket (claim), so the ping isn't stuck behind frames on a slow link.
	inFlight atomic.Uint32
	quiet    atomic.Bool
}

// beatMessage is a heartbeat (BeatMessage), with the server's clock.
func beatMessage(at int64) []byte {
	return []byte(`{"type":"beat","at":` + strconv.FormatInt(at, 10) + `}`)
}

// serverClock is the server's clock for durations: ms on Go's monotonic
// clock since the server started. It is never a time of day, so no
// adjustment of the wall clock moves it (docs/architecture.md, "The
// socket", section 8). It starts at 1, so a zero stamp is never valid.
type serverClock struct{ start time.Time }

func (c serverClock) ms() int64 { return time.Since(c.start).Milliseconds() + 1 }

// sessionsHandler is POST /sessions.
func (u *ui) sessionsHandler(w http.ResponseWriter, r *http.Request) {
	var req SessionRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "The session request isn't JSON: " + err.Error()})
		return
	}
	s, resumed := u.sessions.resume(req.Resume, req.Device, req.Name)
	writeJSON(w, http.StatusOK, SessionReply{Session: s.id, Screen: s.screen, Boot: u.boot, Resumed: resumed})
}

// socket is GET /ws?session=S: the screen's one socket. See
// docs/architecture.md, "The socket", for the contract.
func (u *ui) socket(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return // Accept has answered
	}
	defer ws.CloseNow()
	ws.SetReadLimit(1 << 16)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	c := &conn{ws: ws, ui: u, watch: make(chan WatchMessage, 1), ackCh: make(chan struct{}, 1)}
	// Read from the start, so a ping to this socket is answered while it
	// waits for its session.
	go c.read(ctx, cancel)

	s := u.sessions.get(r.URL.Query().Get("session"))
	if s == nil {
		ws.Close(CloseNoSession, "unknown session")
		return
	}
	s, ok := u.claim(ctx, s, c)
	if !ok {
		u.log.Debug("ui socket refused: too many screens", "max", maxScreens)
		ws.Close(CloseTooMany, tooManyText)
		return
	}
	c.sess = s
	defer func() {
		u.sessions.detach(s, c)
		u.hub.mark(topicPresence)
	}()
	u.hub.mark(topicPresence)
	u.hub.update() // so the first message has this screen in presence
	go c.keepAlive(ctx, cancel)
	err = c.write(ctx)
	switch {
	case ctx.Err() != nil || errors.Is(err, context.Canceled):
		u.log.Debug("ui socket closed", "screen", s.screen)
	default:
		u.log.Debug("ui socket dropped", "screen", s.screen, "err", err)
	}
}

// claim binds c to session s, or to a new session when s is open in
// another tab: the old socket is pinged, and if it answers within
// takeoverWait the newcomer is a second tab; if not, it is closed and the
// newcomer takes the session over.
func (u *ui) claim(ctx context.Context, s *session, c *conn) (*session, bool) {
	s.bind.Lock()
	defer s.bind.Unlock()
	if old := u.sessions.current(s); old != nil {
		if old.answers(ctx) {
			// A second tab. Refuse it before making it a session when no
			// socket is free, so retrying over the cap evicts nobody.
			if u.sessions.full() {
				return s, false
			}
			ns := u.sessions.create(s.device, s.name)
			ns.bind.Lock()
			defer ns.bind.Unlock()
			epoch, ok := u.sessions.attach(ns, c)
			if !ok {
				u.sessions.forget(ns) // never had a socket: nothing to keep
			}
			c.epoch = epoch
			return ns, ok
		}
		u.log.Debug("ui socket taken over", "screen", s.screen)
		// It did not answer, so don't wait for its close either.
		go old.ws.Close(CloseReplaced, "This screen's session was opened again elsewhere.")
		u.sessions.detach(s, old)
	}
	epoch, ok := u.sessions.attach(s, c)
	c.epoch = epoch
	return s, ok
}

// answers reports whether the socket answers a ping within takeoverWait.
// Frames are held back while it waits, and the frame on its way gets
// frameClearWait to be acknowledged first: a ping written after it waits
// behind it in every buffer to the client, so on a slow link a live screen
// would look dead. A screen whose link can't deliver a frame in that time
// is taken over, and told so (CloseReplaced).
func (c *conn) answers(ctx context.Context) bool {
	c.quiet.Store(true)
	defer func() {
		c.quiet.Store(false)
		select {
		case c.ackCh <- struct{}{}: // wake its writer for the frames held back
		default:
		}
	}()
	deadline := time.Now().Add(frameClearWait)
	for {
		f := c.inFlight.Load()
		if f == 0 || c.acked.Load() >= f {
			break
		}
		if time.Now().After(deadline) {
			return false
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(20 * time.Millisecond):
		}
	}
	pctx, done := context.WithTimeout(ctx, takeoverWait)
	defer done()
	return c.ws.Ping(pctx) == nil
}

// read takes the client's messages: watch and ack. Anything else is
// ignored. It ends the socket when the client goes.
func (c *conn) read(ctx context.Context, cancel context.CancelFunc) {
	defer cancel()
	for {
		typ, data, err := c.ws.Read(ctx)
		if err != nil {
			return
		}
		if typ != websocket.MessageText {
			continue
		}
		var m struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(data, &m) != nil {
			continue
		}
		switch m.Type {
		case "watch":
			var w WatchMessage
			if json.Unmarshal(data, &w) != nil {
				continue
			}
			select {
			case <-c.watch: // a newer one replaces it
			default:
			}
			c.watch <- w
		case "ack":
			var a AckMessage
			if json.Unmarshal(data, &a) != nil {
				continue
			}
			c.acked.Store(a.Frame)
			select {
			case c.ackCh <- struct{}{}:
			default:
			}
		}
	}
}

// keepAlive pings the client now and then, and ends the socket when it
// stops answering: a phone that left the Wi-Fi without a close.
func (c *conn) keepAlive(ctx context.Context, cancel context.CancelFunc) {
	t := time.NewTicker(pingEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		pctx, done := context.WithTimeout(ctx, pingWait)
		err := c.ws.Ping(pctx)
		done()
		if err != nil {
			cancel()
			return
		}
	}
}

// subscription is what a socket's frames carry.
type subscription struct {
	fps     float64
	show    string
	areas   []string
	gen     uint64
	ranges  []frames.Range
	unknown []string
}

// write sends the socket's messages until it ends. State always goes
// first: each turn sends any state the socket has not had, then at most
// one frame. A frame goes only when the client has acknowledged the one
// before it, so at most one frame is ever on its way, and a state message
// waits behind at most that one, however slow the link. A frame not sent
// is dropped, never queued: the next is the newest.
func (c *conn) write(ctx context.Context) error {
	u := c.ui
	topics := slices.Clone(allTopics)
	st := sent{topics: map[string]uint64{}}
	// lastText is when the last text message went: a heartbeat follows a
	// second of none, frames or not, so the screen always holds a recent
	// server clock to stamp its commands with (Freshness).
	var lastText time.Time
	send := func(typ websocket.MessageType, b []byte) error {
		wctx, done := context.WithTimeout(ctx, writeWait)
		defer done()
		err := c.ws.Write(wctx, typ, b)
		if typ == websocket.MessageText {
			lastText = time.Now()
		}
		return err
	}
	if err := send(websocket.MessageText, u.hub.message(&st, topics, c.epoch, &firstInfo{c.sess.id, c.sess.screen})); err != nil {
		return err
	}

	var (
		sub     subscription
		pace    frames.Pacer
		buf     []byte
		last    []byte // the last frame sent, without its number and time
		pending *WatchMessage
		timer   = time.NewTimer(time.Hour)
	)
	defer timer.Stop()
	defer func() { u.feed.wantChange(sub.fps, 0) }()
	watching := func() error {
		b, _ := json.Marshal(c.watching(topics, &sub))
		return send(websocket.MessageText, b)
	}
	for {
		ready := u.hub.waitReady()
		if b := u.hub.message(&st, topics, c.epoch, nil); b != nil {
			if err := send(websocket.MessageText, b); err != nil {
				return err
			}
		}
		if pending == nil {
			select {
			case w := <-c.watch:
				pending = &w
			default:
			}
		}
		if w := pending; w != nil {
			pending = nil
			if w.Topics != nil {
				topics = slices.DeleteFunc(slices.Clone(w.Topics), func(t string) bool { return !slices.Contains(allTopics, t) })
				for t := range st.topics {
					if !slices.Contains(topics, t) {
						delete(st.topics, t) // sent whole again if watched again
					}
				}
			}
			c.subscribe(&sub, w.Frames)
			pace.Resend()
			last = nil
			if err := watching(); err != nil {
				return err
			}
			continue // its new topics go first
		}

		var fr *frames.Frame
		var feedReady <-chan struct{}
		if sub.fps > 0 && !c.quiet.Load() {
			fr, feedReady = u.feed.latest()
			if fr != nil && fr.Gen != sub.gen {
				if fr.Gen > sub.gen {
					c.resubscribe(&sub)
					pace.Resend()
					last = nil
					if err := watching(); err != nil {
						return err
					}
				}
				if fr.Gen != sub.gen {
					fr = nil
				}
			}
		}
		if f := c.inFlight.Load(); f != 0 && c.acked.Load() >= f {
			c.inFlight.Store(0)
		}
		var wait time.Duration
		if fr != nil && c.inFlight.Load() == 0 {
			var due bool
			due, wait = pace.Due(fr, time.Now())
			if due {
				buf = frames.Encode(buf[:0], fr, sub.ranges)
				pace.Sent(fr, time.Now(), sub.fps)
				// The same lights and flags as the last frame sent: not
				// sent again. Bytes 4 to 15 are its number and time.
				if last != nil && buf[1] == last[0] && bytes.Equal(buf[frames.HeaderSize:], last[1:]) {
					continue
				}
				c.inFlight.Store(fr.Seq)
				if c.quiet.Load() { // a ping got in first: this frame waits
					c.inFlight.Store(0)
					pace.Resend()
					continue
				}
				if err := send(websocket.MessageBinary, buf); err != nil {
					return err
				}
				last = append(append(last[:0], buf[1]), buf[frames.HeaderSize:]...)
				continue
			}
		}
		// The heartbeat: something at least every beatEvery, so a client
		// can tell a quiet house from a dead link.
		beat := time.Until(lastText.Add(beatEvery))
		if beat <= 0 {
			if err := send(websocket.MessageText, beatMessage(u.clock.ms())); err != nil {
				return err
			}
			continue
		}
		if wait <= 0 || beat < wait {
			wait = beat
		}
		timer.Reset(wait)
		wake := timer.C
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ready:
		case <-feedReady:
		case <-wake:
		case <-c.ackCh:
		case w := <-c.watch:
			pending = &w // acted on at the top, after any state
		}
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
	}
}

// subscribe sets the socket's frames from a watch.
func (c *conn) subscribe(sub *subscription, fw *FrameWatch) {
	old := sub.fps
	*sub = subscription{show: "house"}
	if fw != nil {
		sub.fps = min(max(fw.FPS, 0), frameFPS)
		if fw.Show == "mine" {
			sub.show = "mine"
		}
		sub.areas = slices.Clone(fw.Areas)
	}
	if sub.fps > 0 && sub.fps < 0.2 {
		sub.fps = 0.2
	}
	c.resubscribe(sub)
	c.ui.feed.wantChange(old, sub.fps)
}

// resubscribe works out the ranges on the current layout.
func (c *conn) resubscribe(sub *subscription) {
	v := c.ui.app.Current()
	sub.gen = v.Gen
	sub.ranges, sub.unknown = frames.AreaRanges(v.Layout, sub.areas)
	if sub.ranges == nil {
		sub.ranges = []frames.Range{}
	}
}

// watching is the answer to a watch.
func (c *conn) watching(topics []string, sub *subscription) WatchingMessage {
	w := WatchingMessage{Type: "watching", At: c.ui.clock.ms(), Gen: sub.gen, Topics: topics, FPS: sub.fps, Show: sub.show,
		Count: frames.Count(sub.ranges), Ranges: make([][2]int32, 0, len(sub.ranges)), Unknown: sub.unknown}
	if w.Show == "" {
		w.Show = "house"
	}
	if w.Unknown == nil {
		w.Unknown = []string{}
	}
	if w.Topics == nil {
		w.Topics = []string{}
	}
	for _, r := range sub.ranges {
		w.Ranges = append(w.Ranges, [2]int32(r))
	}
	return w
}
