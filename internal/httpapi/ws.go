// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

// The WebSocket, GET /api/v1/ws. One connection carries two things:
//
// Updates, as JSON text messages {"type": topic, "data": ...}, one per
// topic when the connection opens and again whenever it changes:
//
//	house        the layers (with occlusion) and the undo state
//	dimmers      the dimmers, with power
//	presets      the presets
//	shows        the shows library
//	schedule     the schedule
//	health       controller health
//	calibration  the calibration state
//	site_gen     the site's generation: GET site again when it moves
//
// Pixel frames, as binary messages (the frames package's format), at the
// connection's frame rate: the house's, or the connection's own preview.
// Only one frame is in flight: the next is sent after the client acks it.
//
// The client sends JSON text messages:
//
//	{"type": "ack"}                       the last frame was drawn
//	{"type": "frames", "rate": 20}        frames a second (0.5 to 60); 0 pauses
//	{"type": "pause"}                     same as rate 0
//	{"type": "preview", "mode": "house"}  the house's frames (the default)
//	{"type": "preview", "mode": "tryon", "layers": [...], "hide": [...]}
//	{"type": "preview", "mode": "show", "show": id, "spec": {...},
//	 "at": showSeconds, "paused": bool, "speed": 1, "loop": bool}
//
// A try-on draws the given layers (POST /layers bodies, top first) over
// the house's layers, less those in hide. A show preview plays one show
// alone, the saved show or the client's draft of it (spec), on its own
// clock. Omitting loop uses the show's own setting. Neither changes the
// house. Both end when the connection does, and the client sends its
// drafts again on reconnect.
// A try-on layer's id keeps its seed and phase while others come and go.
// Problems with a preview come back as {"type": "error", "error": ...}.
// The server sends {"type": "ping"} every few seconds, so a client can
// tell a silent link from a live one.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// Frame rates, frames a second.
const (
	DefaultFPS = 20
	MinFPS     = 0.5
	MaxFPS     = 60
)

// The connection's limits: it is pinged every pingEvery and must answer
// within pingWait, and each message must be written within writeWait, so
// a phone that left the Wi-Fi without a close is dropped promptly.
const (
	pingEvery = 3 * time.Second
	pingWait  = 3 * time.Second
	writeWait = 5 * time.Second
)

// Topics are the update topics, in the order a new connection gets them.
var Topics = []string{"site_gen", "house", "dimmers", "presets", "shows", "schedule", "health", "calibration"}

// Update is a JSON update message.
type Update struct {
	Type string `json:"type"`
	Data any    `json:"data"`
}

// HouseUpdate is the house topic's data.
type HouseUpdate struct {
	Layers []Layer       `json:"layers"`
	Undo   app.UndoState `json:"undo"`
}

// SiteGen is the site_gen topic's data.
type SiteGen struct {
	Gen uint64 `json:"gen"`
}

// hub publishes the topics to every connection and the house's frames.
type hub struct {
	api   *API
	feed  *frames.Feed
	conns atomic.Int32 // connections open: house frames are captured while any is
	wake  chan struct{}

	mu    sync.Mutex
	dirty map[string]bool
	last  map[string][]byte // the newest message of each topic
	subs  map[*conn]struct{}
}

func (h *hub) init(api *API) {
	h.api = api
	h.feed = frames.NewFeed()
	h.wake = make(chan struct{}, 1)
	h.dirty = map[string]bool{}
	h.last = map[string][]byte{}
	h.subs = map[*conn]struct{}{}
	a := api.app
	house := func() { h.mark("house") }
	a.Stack.OnChange(house)
	a.Stack.OnEvent(func(stack.Event) { house() })
	api.occ.onChange(house)
	a.OnUndo(func(app.UndoState) { house() })
	a.OnBrightness(func(app.BrightnessEvent) { h.mark("dimmers") })
	a.OnReload(func() { h.mark(Topics...) })
	api.cal.OnChange(func() { h.mark("calibration") })
	frames.CaptureHouse(a, MaxFPS, func() bool { return h.conns.Load() > 0 }, func(fr *frames.Frame) {
		h.feed.Publish("house", fr)
	})
}

// mark has the topics sent again if they changed.
func (h *hub) mark(topics ...string) {
	h.mu.Lock()
	for _, t := range topics {
		h.dirty[t] = true
	}
	h.mu.Unlock()
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

// run publishes the marked topics as they change, and once a second the
// ones that change without telling (health, power, the site's gen).
func (h *hub) run(ctx context.Context) error {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	h.mark(Topics...)
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-h.wake:
		case <-tick.C:
			h.mark("health", "dimmers", "site_gen")
			continue
		}
		h.publish()
	}
}

func (h *hub) publish() {
	h.mu.Lock()
	dirty := h.dirty
	h.dirty = map[string]bool{}
	h.mu.Unlock()
	for _, t := range Topics {
		if !dirty[t] {
			continue
		}
		data, err := h.api.topic(t)
		if err != nil {
			h.api.app.Log.Warn("ws topic", "topic", t, "err", err)
			continue
		}
		b, err := json.Marshal(Update{Type: t, Data: data})
		if err != nil {
			continue
		}
		h.mu.Lock()
		if string(h.last[t]) != string(b) {
			h.last[t] = b
			for c := range h.subs {
				c.pending[t] = true
				c.poke()
			}
		}
		h.mu.Unlock()
	}
}

// topic is topic t's data now.
func (api *API) topic(t string) (any, error) {
	switch t {
	case "site_gen":
		return SiteGen{Gen: api.app.Current().Gen}, nil
	case "house":
		return HouseUpdate{Layers: api.layers(api.app.Stack), Undo: api.app.UndoState()}, nil
	case "dimmers":
		return api.dimmersReply(), nil
	case "presets":
		return api.presetList(), nil
	case "schedule":
		return api.scheduleState()
	case "shows":
		for _, k := range libraries {
			if k.name == t {
				h, unlock := api.app.LockData()
				defer unlock()
				return k.list(api, h)
			}
		}
	case "health":
		return api.health(api.app.Current()), nil
	case "calibration":
		return api.cal.State(), nil
	}
	return nil, fmt.Errorf("no topic %q", t)
}

// conn is one WebSocket connection's state. pending is guarded by the
// hub's mu; the rest by mu.
type conn struct {
	notify  chan struct{}
	pending map[string]bool

	mu       sync.Mutex
	rate     float64
	inFlight bool
	preview  *preview // nil: the house's frames
	err      string   // a preview problem to report
}

func (c *conn) poke() {
	select {
	case c.notify <- struct{}{}:
	default:
	}
}

// ClientMessage is a message from the client: {type:"ack"|"frames"|"pause"|"preview", ...}.
type ClientMessage struct {
	Type   string            `json:"type"`
	Rate   *float64          `json:"rate"`
	Mode   string            `json:"mode"`
	Layers []json.RawMessage `json:"layers"`
	Hide   []string          `json:"hide"`
	Show   string            `json:"show"`
	Spec   *config.Show      `json:"spec" ts:"unknown"`
	At     float64           `json:"at"`
	Paused bool              `json:"paused"`
	Speed  *float64          `json:"speed"`
	Loop   *bool             `json:"loop,omitempty"`
}

func (api *API) ws(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return
	}
	ws.SetReadLimit(MaxBody)
	defer ws.CloseNow()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	h := &api.hub
	c := &conn{notify: make(chan struct{}, 1), pending: map[string]bool{}, rate: DefaultFPS}
	h.mu.Lock()
	for _, t := range Topics {
		c.pending[t] = true
	}
	h.subs[c] = struct{}{}
	h.mu.Unlock()
	h.conns.Add(1)
	defer func() {
		h.mu.Lock()
		delete(h.subs, c)
		h.mu.Unlock()
		h.conns.Add(-1)
	}()

	go func() {
		defer cancel()
		for {
			typ, b, err := ws.Read(ctx)
			if err != nil {
				return
			}
			if typ != websocket.MessageText {
				continue
			}
			api.receive(c, b)
			c.poke()
		}
	}()
	go func() {
		defer cancel()
		t := time.NewTicker(pingEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
			pctx, done := context.WithTimeout(ctx, pingWait)
			err := ws.Ping(pctx)
			if err == nil {
				// Browsers can't see protocol pongs: this tells the client the link is alive.
				err = ws.Write(pctx, websocket.MessageText, []byte(`{"type":"ping"}`))
			}
			done()
			if err != nil {
				return
			}
		}
	}()

	if err := api.serve(ctx, ws, c); err != nil && !errors.Is(err, context.Canceled) {
		api.app.Log.Debug("ws closed", "err", err)
	}
	ws.Close(websocket.StatusNormalClosure, "")
}

// receive applies one client message to c.
func (api *API) receive(c *conn, b []byte) {
	var m ClientMessage
	if err := json.Unmarshal(b, &m); err != nil {
		c.mu.Lock()
		c.err = "bad message: " + err.Error()
		c.mu.Unlock()
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	switch m.Type {
	case "ack":
		c.inFlight = false
	case "pause":
		c.rate = 0
	case "frames":
		if m.Rate != nil {
			c.rate = 0
			if r := *m.Rate; r > 0 {
				c.rate = min(max(r, MinFPS), MaxFPS)
			}
		}
	case "preview":
		p, err := api.newPreview(c.preview, m)
		if err != nil {
			c.err = err.Error()
			return
		}
		c.preview = p
	default:
		c.err = fmt.Sprintf("unknown message type %q", m.Type)
	}
}

// serve writes c's updates and frames until ctx is done.
func (api *API) serve(ctx context.Context, ws *websocket.Conn, c *conn) error {
	h := &api.hub
	period := func(rate float64) time.Duration {
		if rate <= 0 {
			return time.Hour
		}
		return time.Duration(float64(time.Second) / rate)
	}
	c.mu.Lock()
	rate := c.rate
	c.mu.Unlock()
	tick := time.NewTicker(period(rate))
	defer tick.Stop()
	var lastSeq uint32
	var sent time.Time
	var buf []byte
	write := func(typ websocket.MessageType, b []byte) error {
		wctx, done := context.WithTimeout(ctx, writeWait)
		defer done()
		return ws.Write(wctx, typ, b)
	}
	for {
		// The updates pending, newest of each.
		h.mu.Lock()
		var msgs [][]byte
		for _, t := range Topics {
			if c.pending[t] && h.last[t] != nil {
				msgs = append(msgs, h.last[t])
				delete(c.pending, t)
			}
		}
		h.mu.Unlock()
		for _, b := range msgs {
			if err := write(websocket.MessageText, b); err != nil {
				return err
			}
		}

		c.mu.Lock()
		if problem := c.err; problem != "" {
			c.err = ""
			c.mu.Unlock()
			b, _ := json.Marshal(map[string]string{"type": "error", "error": problem})
			if err := write(websocket.MessageText, b); err != nil {
				return err
			}
			c.mu.Lock()
		}
		if c.rate != rate {
			rate = c.rate
			tick.Reset(period(rate))
		}
		var fr *frames.Frame
		if p := period(rate); !c.inFlight && rate > 0 && time.Since(sent) >= p-p/8 {
			if c.preview != nil {
				fr = c.preview.frame(api)
			} else if fr, _ = h.feed.Latest("house"); fr != nil && fr.Seq == lastSeq {
				fr = nil
			}
		}
		if fr != nil {
			c.inFlight = true
		}
		c.mu.Unlock()
		if fr != nil {
			buf = frames.Encode(buf[:0], fr, []frames.Range{{0, int32(len(fr.RGB)/3) - 1}})
			lastSeq, sent = fr.Seq, time.Now()
			if err := write(websocket.MessageBinary, buf); err != nil {
				return err
			}
		}

		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-c.notify:
		case <-tick.C:
		}
	}
}

// preview is a connection's own frames: a try-on or a show. It is drawn
// on the connection's goroutine, with an engine of its own.
type preview struct {
	mode   string
	clock  *clock.Preview
	layers []stack.Layer // try-on: drawn over the house, top first
	hide   map[string]bool
	show   stack.Layer // show: the show's layer

	gen    uint64
	eng    *engine.Engine
	comp   *render.Compositor
	buf    *render.Buffer
	active []stack.Active
	rl     []*render.Layer
	seq    uint64
	prev   time.Time
}

// newPreview is the preview m asks for, carrying on from was where it
// can: the same clock, and a show's patterns kept where they are when
// only its draft changed (Engine.Rephase). nil for the house.
func (api *API) newPreview(was *preview, m ClientMessage) (*preview, error) {
	v := api.app.Current()
	switch m.Mode {
	case "house", "":
		return nil, nil
	case "tryon":
		p := &preview{mode: m.Mode, clock: clock.NewPreview(api.app.Clock), hide: map[string]bool{}}
		if was != nil && was.mode == m.Mode {
			p.clock = was.clock
			p.eng, p.comp, p.buf, p.gen = was.eng, was.comp, was.buf, was.gen
		}
		now := p.clock.Now()
		for i, raw := range m.Layers {
			var body map[string]json.RawMessage
			if err := json.Unmarshal(raw, &body); err != nil {
				return nil, fmt.Errorf("layer %d: %v", i+1, err)
			}
			req, err := parseRequest(body, false)
			if err != nil {
				return nil, fmt.Errorf("layer %d: %v", i+1, err)
			}
			l, err := api.buildPushLayer(req)
			if err != nil {
				return nil, fmt.Errorf("layer %d: %v", i+1, err)
			}
			if l.ID == "" {
				l.ID = fmt.Sprintf("try:%d", i)
			}
			if old := was.layer(l.ID); old != nil {
				l.Seed, l.Created, l.Updated, l.Phase = old.Seed, old.Created, now, old.Phase
				v.Engine.Rephase(*old, &l, now)
			} else {
				l.Seed, l.Created, l.Updated = uint64(i+1)*0x9e3779b97f4a7c15|1, now, now
			}
			if err := v.Engine.Check(&l); err != nil {
				return nil, fmt.Errorf("layer %d: %v", i+1, err)
			}
			p.layers = append(p.layers, l)
		}
		for _, id := range m.Hide {
			p.hide[id] = true
		}
		return p, nil
	case "show":
		all := map[string]config.Show{}
		for _, s := range v.Config.ShowsInEffect() {
			all[s.ID] = s
		}
		if m.Spec != nil {
			s := *m.Spec
			s.ID = m.Show
			all[m.Show] = s
		}
		spec, ok := all[m.Show]
		switch {
		case !ok:
			return nil, fmt.Errorf("there is no show %q", m.Show)
		case len(spec.Cues) == 0:
			return nil, fmt.Errorf("show %q has no cues yet", m.Show)
		}
		closure := effects.ShowClosure(all, m.Show)
		if _, _, errs := effects.BuildShows(api.app.Effects.Get, closure); len(errs) > 0 {
			return nil, fmt.Errorf("show %q can't be drawn: %v", m.Show, errs[0])
		}
		cp := &stack.ShowCopy{Effect: m.Show, Version: effects.ClosureVersion(closure), Shows: closure}
		p := &preview{mode: m.Mode}
		var origin time.Time
		same := was != nil && was.mode == m.Mode && was.show.Effect == m.Show
		if same {
			p.seq, p.prev = was.seq, was.prev
			p.clock, origin = was.clock, was.show.Created
			p.eng, p.comp, p.buf, p.gen = was.eng, was.comp, was.buf, was.gen
		} else {
			p.clock = clock.NewPreview(api.app.Clock)
			origin = p.clock.Now()
		}
		p.show = stack.Layer{ID: "show", Owner: stack.OwnerScreen, Target: layout.AreaAll, Effect: m.Show, Show: cp,
			Params: map[string]any{"fade_in": "0s", "fade_out": "0s"}, Seed: 1, Created: origin, Updated: origin}
		if m.Loop != nil {
			p.show.Params["loop"] = *m.Loop
		}
		layer, err := v.Engine.Inspect(&p.show)
		if err != nil {
			return nil, fmt.Errorf("show %q can't be drawn: %v", m.Show, err)
		}
		p.clock.Pause()
		now := p.clock.Now()
		if same {
			p.show.Revision = was.show.Revision + 1
			p.show.Phase = was.show.Phase
			v.Engine.Rephase(was.show, &p.show, now)
		}
		// Seek in show seconds without winding back the frame clock on
		// each lap. Travel = rate * age + offset, even at zero rate.
		if p.show.Phase == nil {
			p.show.Phase = clock.Phases{}
		}
		age := clock.Seconds(now) - layer.Created
		p.show.Phase["rate"] = clock.Phase{Offset: m.At - layer.Params.Number("rate")*age}
		if m.Speed != nil {
			p.clock.SetSpeed(*m.Speed)
		}
		if !m.Paused {
			p.clock.Resume()
		}
		return p, nil
	}
	return nil, fmt.Errorf("unknown preview mode %q", m.Mode)
}

func (p *preview) layer(id string) *stack.Layer {
	if p == nil {
		return nil
	}
	for i := range p.layers {
		if p.layers[i].ID == id {
			return &p.layers[i]
		}
	}
	return nil
}

// frame draws p now, on an engine of its own so it never holds the
// house engine's locks.
func (p *preview) frame(api *API) *frames.Frame {
	v := api.app.Current()
	if p.eng == nil || p.gen != v.Gen {
		p.gen = v.Gen
		p.eng = engine.New(v.Config, v.Layout, v.Mappings, api.app.Effects, v.Palettes)
		p.eng.OnError = func(id string, err error) { api.app.Log.Debug("preview can't be drawn", "layer", id, "err", err) }
		p.comp = render.NewCompositor(len(v.Layout.Pixels))
		p.buf = render.NewBuffer(len(v.Layout.Pixels))
	}
	now := p.clock.Now()
	p.active = p.active[:0]
	if p.mode == "show" {
		p.active = append(p.active, stack.Active{Layer: p.show, Fade: 1})
	} else {
		for _, l := range p.layers {
			p.active = append(p.active, stack.Active{Layer: l, Fade: 1})
		}
		for _, l := range api.app.Stack.List() {
			if p.hide[l.ID] {
				continue
			}
			if t, ok := l.Lifetime.Expires(l.Created); ok && !now.Before(t) {
				continue
			}
			l.ID = "house:" + l.ID
			p.active = append(p.active, stack.Active{Layer: l, Fade: 1})
		}
	}
	f := clock.Frame{Seq: p.seq, Time: now, T: clock.Seconds(now)}
	if p.seq > 0 {
		f.Dt = max(now.Sub(p.prev).Seconds(), 0)
	}
	p.seq++
	p.prev = now
	p.rl = p.eng.Resolve(p.active, p.rl[:0])
	p.comp.Render(f, p.rl, p.buf)
	fr := frames.Capture(f, app.Snapshot{Config: v.Config, Layout: v.Layout, Mappings: v.Mappings, Palettes: v.Palettes, Engine: p.eng, Gen: v.Gen},
		p.buf, p.comp, true)
	fr.Paused = p.clock.Paused()
	return fr
}
