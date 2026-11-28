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
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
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
	// keepPongs is how many pongs a socket remembers, for a command's
	// stamp to name (Freshness): at two a second, many more than a stamp
	// lives (4 s).
	keepPongs = 64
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
	floor uint64 // the session's seq floor at attach (sessions.attach)

	watch chan queuedWatch // the newest watch not yet acted on, with what those it replaced let go
	acked atomic.Uint32    // the last frame the client acknowledged
	ackCh chan struct{}
	// acks is told of each acknowledgment, for a takeover waiting for
	// the frame on its way (answers); ackCh is the writer's.
	acks chan struct{}
	// inFlight is the frame on its way (0 for none) until the client
	// acknowledges it. quiet holds frames back while a newcomer pings this
	// socket (claim), so the ping isn't stuck behind frames on a slow link.
	inFlight atomic.Uint32
	quiet    atomic.Bool

	// The client's pings: the newest number asked, and the pongs sent.
	pinged   atomic.Uint64
	answered uint64 // write goroutine only
	pongMu   sync.Mutex
	pongs    []PongMessage // the last keepPongs, oldest first
}

// pong answers the newest ping and keeps it on the socket's record.
func (c *conn) pong(n uint64, at, wall int64) []byte {
	c.pongMu.Lock()
	c.pongs = append(c.pongs, PongMessage{Type: "pong", N: n, At: at})
	if len(c.pongs) > keepPongs {
		c.pongs = slices.Clone(c.pongs[len(c.pongs)-keepPongs:])
	}
	c.pongMu.Unlock()
	return []byte(`{"type":"pong","n":` + strconv.FormatUint(n, 10) + `,"at":` + strconv.FormatInt(at, 10) + `,"wall":` + strconv.FormatInt(wall, 10) + `}`)
}

// sentPong reports whether this socket answered ping n with a pong at at.
func (c *conn) sentPong(n uint64, at int64) bool {
	c.pongMu.Lock()
	defer c.pongMu.Unlock()
	return slices.ContainsFunc(c.pongs, func(p PongMessage) bool { return p.N == n && p.At == at })
}

// serverClock is the server's clock for durations: ms on Go's monotonic
// clock since the server started. It is never a time of day, so no
// adjustment of the wall clock moves it (docs/architecture.md, "The
// socket", section 8). It starts at 1, so a zero stamp is never valid.
// Tests move it on with skew, so a deadline can pass without waiting,
// and can hold it still with frozen, so a boundary is not raced by the
// scheduler.
type serverClock struct {
	start  time.Time
	skew   *atomic.Int64 // ms added; nil for none
	frozen *atomic.Int64 // when above 0, the ms it stands at (before skew); nil for never
}

func (c serverClock) ms() int64 {
	ms := time.Since(c.start).Milliseconds() + 1
	if c.frozen != nil {
		if f := c.frozen.Load(); f > 0 {
			ms = f
		}
	}
	if c.skew != nil {
		ms += c.skew.Load()
	}
	return ms
}

// freeze holds the clock at the ms it reads now (tests); thaw lets it run.
func (c serverClock) freeze() { c.frozen.Store(c.ms() - c.skew.Load()) }
func (c serverClock) thaw()   { c.frozen.Store(0) }

// sessionsHandler is POST /sessions.
func (u *ui) sessionsHandler(w http.ResponseWriter, r *http.Request) {
	var req SessionRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "The session request isn't JSON: " + err.Error()})
		return
	}
	s, resumed := u.sessions.resume(req.Resume, req.Device, req.Name, req.Rename)
	if resumed {
		u.hub.Mark(topicPresence) // its name may have changed
	}
	_ = httpserver.WriteJSON(w, http.StatusOK, SessionReply{Session: s.id, Screen: s.screen, Boot: u.boot, Resumed: resumed})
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
	c := &conn{ws: ws, ui: u, watch: make(chan queuedWatch, 1), ackCh: make(chan struct{}, 1), acks: make(chan struct{}, 1)}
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
		u.tries.want(s, c, false, "")
		u.sessions.detach(s, c)
		if hook := u.hooks.detached.Load(); hook != nil {
			(*hook)(s.id)
		}
		u.hub.Mark(topicPresence)
	}()
	u.hub.Mark(topicPresence)
	u.hub.MarkMine(s)
	u.hub.Update() // so the first message has this screen in presence, and its own topic
	if !u.hooks.noKeepAlive.Load() {
		// Armed here, before the first message, so it is there by then.
		go c.keepAlive(ctx, cancel, u.timers.Every(pingEvery))
	}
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
	expired := make(chan struct{})
	t := c.ui.timers.AfterFunc(frameClearWait, func() { close(expired) })
	defer t.Stop()
	for !c.frameThrough() {
		select {
		case <-ctx.Done():
			return false
		case <-expired:
			return false
		case <-c.acks:
		}
	}
	pctx, done := withTimeout(ctx, c.ui.timers, takeoverWait)
	defer done()
	return c.ws.Ping(pctx) == nil
}

// frameThrough reports whether no frame is on its way: none was sent, or
// the client has acknowledged the last one sent.
func (c *conn) frameThrough() bool {
	f := c.inFlight.Load()
	return f == 0 || c.acked.Load() >= f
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
			q := queuedWatch{w: w, topics: w.Topics}
			select {
			case old := <-c.watch: // a newer one replaces it, but what the older let go stays let go (T-corner)
				q.replace(old)
			default:
			}
			c.watch <- q
			if hook := c.ui.hooks.watchQueued.Load(); hook != nil {
				(*hook)()
			}
		case "ping":
			var p PingMessage
			if json.Unmarshal(data, &p) != nil {
				continue
			}
			// Only the newest matters: the client counts its newest pong.
			for {
				old := c.pinged.Load()
				if p.N <= old || c.pinged.CompareAndSwap(old, p.N) {
					break
				}
			}
			select {
			case c.ackCh <- struct{}{}: // wake the writer
			default:
			}
		case "ack":
			var a AckMessage
			if json.Unmarshal(data, &a) != nil {
				continue
			}
			c.acked.Store(a.Frame)
			select {
			case c.acks <- struct{}{}:
			default:
			}
			select {
			case c.ackCh <- struct{}{}:
			default:
			}
		}
	}
}

// keepAlive pings the client now and then, and ends the socket when it
// stops answering: a phone that left the Wi-Fi without a close.
func (c *conn) keepAlive(ctx context.Context, cancel context.CancelFunc, t clock.Every) {
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C():
		}
		pctx, done := withTimeout(ctx, c.ui.timers, pingWait)
		if hook := c.ui.hooks.pinging.Load(); hook != nil {
			(*hook)() // its deadline is armed; the ping goes now
		}
		err := c.ws.Ping(pctx)
		done()
		if hook := c.ui.hooks.pinged.Load(); hook != nil {
			(*hook)(err)
		}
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
	of      string // the show a rehearsal feed draws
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
	topics := slices.Clone(watchable)
	st := hub.Sent[*session]{Topics: map[string]uint64{}, Sess: c.sess}
	// Whether this socket watches health, for the hub's reread (E5.1).
	watchesHealth, watchesSchedule := false, false
	defer func() {
		if watchesHealth {
			u.hub.HealthWatchers.Add(-1)
		}
		if watchesSchedule {
			u.hub.ScheduleWatchers.Add(-1)
		}
	}()
	send := func(typ websocket.MessageType, b []byte) error {
		wctx, done := context.WithTimeout(ctx, writeWait)
		defer done()
		return c.ws.Write(wctx, typ, b)
	}
	if err := send(websocket.MessageText, u.hub.Message(&st, topics, c.epoch, &hub.FirstInfo{Session: c.sess.id, Screen: c.sess.screen, Seq: c.floor})); err != nil {
		return err
	}

	var (
		sub     subscription
		pace    frames.Pacer
		buf     []byte
		last    []byte // the last frame sent, without its number and time
		pending *queuedWatch
	)
	defer func() { u.feed.wantChange(sub.fps, 0) }()
	watching := func() error {
		b, _ := json.Marshal(c.watching(topics, &sub))
		return send(websocket.MessageText, b)
	}
	for {
		ready := u.hub.WaitReady()
		if b := u.hub.Message(&st, topics, c.epoch, nil); b != nil {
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
		if q := pending; q != nil {
			pending = nil
			w := q.w
			if q.topics != nil { // the newest explicit list, kept across a newer null (T-corner review 1, S1)
				topics = slices.DeleteFunc(slices.Clone(q.topics), func(t string) bool { return !slices.Contains(watchable, t) && !slices.Contains(knownTopics, t) })
				switch now := slices.Contains(topics, topicHealth); {
				case now && !watchesHealth:
					u.hub.HealthWatchers.Add(1)
					u.hub.Mark(topicHealth) // read now: what it holds may be old
				case !now && watchesHealth:
					u.hub.HealthWatchers.Add(-1)
				}
				watchesHealth = slices.Contains(topics, topicHealth)
				switch now := slices.Contains(topics, topicSchedule); {
				case now && !watchesSchedule:
					u.hub.ScheduleWatchers.Add(1)
					u.hub.Mark(topicSchedule) // built now: nothing built it while nobody watched
				case !now && watchesSchedule:
					u.hub.ScheduleWatchers.Add(-1)
				}
				watchesSchedule = slices.Contains(topics, topicSchedule)
			}
			for t := range st.Topics {
				if !slices.Contains(topics, t) || q.letGo[t] {
					// Sent whole again if watched again: also a topic a replaced watch let go, which the
					// page forgot when it sent that watch, whatever the newest says (T-corner; review 1, S1).
					delete(st.Topics, t)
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
		// A pong answers the newest ping: after any state that was pending
		// (sent above) and ahead of frames (decision F3b.8).
		if n := c.pinged.Load(); n > c.answered {
			c.answered = n
			if err := send(websocket.MessageText, c.pong(n, u.clock.ms(), u.app.Clock.Now().UnixMilli())); err != nil {
				return err
			}
			continue
		}

		var fr *frames.Frame
		var feedReady <-chan struct{}
		if sub.fps > 0 && !c.quiet.Load() {
			fr, feedReady = u.feed.latest(c.streams(&sub)...)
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
		if c.frameThrough() {
			c.inFlight.Store(0)
		}
		var wait time.Duration
		var asOf time.Time // the moment wait was worked out at
		if fr != nil && c.inFlight.Load() == 0 {
			var due bool
			// Paced by the app's clock, the time frames are stamped with
			// (the real one, but for tests).
			asOf = u.app.Clock.Now()
			due, wait = pace.Due(fr, asOf)
			if due {
				buf = frames.Encode(buf[:0], fr, sub.ranges)
				pace.Sent(fr, u.app.Clock.Now(), sub.fps)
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
		// The next frame's time, on the app's clock, as the pacing is: set
		// at the moment it is due (asOf + wait), so a clock that moved
		// while it was worked out, past that moment, fires it at once, and
		// never a whole wait later (a manual clock moved by a test before
		// this timer was armed; the frame barrier relies on it).
		var wake chan struct{}
		var timer clock.Timer
		if wait > 0 {
			if hook := u.hooks.pacing.Load(); hook != nil {
				(*hook)()
			}
			wake, timer = dueTimer(u.timers, u.app.Clock, asOf.Add(wait))
		}
		if hook := u.hooks.waiting.Load(); hook != nil {
			(*hook)()
		}
		var done error
		select {
		case <-ctx.Done():
			done = ctx.Err()
		case <-ready:
		case <-feedReady:
		case <-wake:
		case <-c.ackCh:
		case w := <-c.watch:
			pending = &w // acted on at the top, after any state
		}
		if timer != nil { // on every way out, the socket's end included
			timer.Stop()
		}
		if done != nil {
			return done
		}
	}
}

// queuedWatch is a watch waiting for the writer, with what the watches it
// replaced before the writer took them said (T-corner). The page forgets a
// Workshop topic when it sends a watch without it (store.drop), so a topic
// one of them left out is sent whole again even when the newest names it
// again: a route change that lets a topic go and asks for it again sends
// the two together. What is kept is bounded by the topics there are
// (review 1, S2): the newest explicit list (topics: a newer null keeps the
// one before it, as a null means "keep them"; review 1, S1), and the known
// topics left out at least once (letGo), never the lists themselves.
type queuedWatch struct {
	w      WatchMessage
	topics []string
	letGo  map[string]bool
}

// replace takes over what an older queued watch, replaced before the
// writer took it, said: the topics its list left out are let go, and its
// list stands while the newest is null.
func (q *queuedWatch) replace(old queuedWatch) {
	q.letGo = old.letGo
	if old.topics != nil {
		for _, t := range slices.Concat(knownTopics, watchable) { // every topic a socket can be sent
			if !slices.Contains(old.topics, t) {
				if q.letGo == nil {
					q.letGo = map[string]bool{}
				}
				q.letGo[t] = true
			}
		}
	}
	if q.topics == nil {
		q.topics = old.topics
	}
}

// dueTimer is a timer on timers that closes wake at the moment due, on
// clock: at once, if clock is already past it (a clock moved while the
// wait was worked out; the frame barrier relies on it).
func dueTimer(timers clock.Timers, c clock.Source, due time.Time) (wake chan struct{}, t clock.Timer) {
	w := make(chan struct{})
	return w, timers.AfterFunc(due.Sub(c.Now()), func() { close(w) })
}

// subscribe sets the socket's frames from a watch.
func (c *conn) subscribe(sub *subscription, fw *FrameWatch) {
	old := sub.fps
	*sub = subscription{show: "house"}
	if fw != nil {
		sub.fps = min(max(fw.FPS, 0), frameFPS)
		switch fw.Show {
		case "mine":
			sub.show = "mine"
		case "rehearsal":
			if fw.Of != "" {
				sub.show, sub.of = "rehearsal", fw.Of
			}
		}
		sub.areas = slices.Clone(fw.Areas)
	}
	if sub.fps > 0 && sub.fps < 0.2 {
		sub.fps = 0.2
	}
	c.resubscribe(sub)
	c.ui.feed.wantChange(old, sub.fps)
	c.ui.tries.want(c.sess, c, sub.show != "house" && sub.fps > 0, sub.of)
}

// streams are the frame streams the socket is sent, the first that has a
// frame: for "mine", its screen's own while that is drawn, else the
// house's; for a rehearsal feed, that feed's alone, never the house's
// (decision 32).
func (c *conn) streams(sub *subscription) []string {
	switch sub.show {
	case "mine":
		return []string{tryStream(c.sess), streamHouse}
	case "rehearsal":
		return []string{rehearsalStream(c.sess, sub.of)}
	}
	return []string{streamHouse}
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
	w := WatchingMessage{Type: "watching", Gen: sub.gen, Topics: topics, FPS: sub.fps, Show: sub.show, Of: sub.of,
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

// withTimeout is context.WithTimeout on timers: a ping's wait is the
// clock's, so a test moves it on instead of waiting it out.
func withTimeout(ctx context.Context, timers clock.Timers, d time.Duration) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithCancel(ctx)
	t := timers.AfterFunc(d, cancel)
	return ctx, func() { t.Stop(); cancel() }
}
