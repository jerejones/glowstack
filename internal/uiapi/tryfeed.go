// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// A screen's own frames (decision F5b.2 in docs/architecture.md;
// decision 32). A screen that watches with show "mine" while it has a
// try-on gets frames drawn for it alone: the house's live looks with its
// try-on applied, without the dimmers, flagged as its own; never a draft
// or a rehearsal. A screen that watches with show "rehearsal" and a show
// (of) gets that show as this session has it, alone, flagged as its own:
// on its rehearsal's clock when its rehearsal is of that show, else
// paused at 0:00, so the first picture needs no command. Each is drawn by
// a goroutine of its own, with its own engine and compositor, so the
// house's frame loop never waits for one, into a stream named by the
// session and what it draws: a frame of one subject never reaches a
// socket watching another. At most maxTryFeeds are drawn at once; a
// screen past that is told (TryOn.TooMany, RehearsalState.TooMany) and
// gets, for "mine", the house's frames, and for a rehearsal nothing,
// until a place is free, in the order the screens asked. A screen with no
// try-on and no rehearsal feed, or no socket, costs no drawing at all.

// maxTryFeeds is how many try-ons are drawn at once.
const maxTryFeeds = 8

// tooManyTryOns is what a screen past the limit is told.
var tooManyTryOns = "Glowstack is already drawing try-ons for " + strconv.Itoa(maxTryFeeds) +
	" screens, the most it draws at once, so this screen gets the house's own frames. Its try-on is drawn as soon as one of them stops."

// tryFeeds is the try-ons being drawn.
type tryFeeds struct {
	u  *ui
	mu sync.Mutex
	// wants are the screens watching their own frames, with the socket
	// that asked and when.
	wants map[*session]tryWant
	// drawing are the screens whose try-on is drawn now, each by its
	// drawer. Only the drawer that is there may publish its screen's
	// stream (publish), so one stopped mid-frame can't bring its frame
	// back after the stream was dropped.
	drawing map[*session]*tryDraw
	// waiting are the screens that want their own frames and have a
	// try-on but no place.
	waiting map[*session]bool
	ctx     context.Context
	order   uint64 // counts the asks, for ties
}

type tryWant struct {
	c     *conn
	of    string // the show a rehearsal feed draws; "" for "mine"
	since time.Time
	n     uint64 // order of asking, for ties
}

func newTryFeeds(u *ui) *tryFeeds {
	return &tryFeeds{u: u, wants: map[*session]tryWant{}, drawing: map[*session]*tryDraw{},
		waiting: map[*session]bool{}, ctx: context.Background()}
}

// tryStream is the frame stream of a screen's try-on.
func tryStream(s *session) string { return "mine/" + s.screen }

// rehearsalStream is the frame stream of a screen's rehearsal feed of
// show of.
func rehearsalStream(s *session, of string) string { return "rehearsal/" + s.screen + "/" + of }

// stream is the stream d publishes.
func (d *tryDraw) stream() string {
	if d.of != "" {
		return rehearsalStream(d.s, d.of)
	}
	return tryStream(d.s)
}

// want records whether socket c of session s watches its own frames: its
// try-on ("mine", of "") or its rehearsal feed of show of.
func (f *tryFeeds) want(s *session, c *conn, on bool, of string) {
	f.mu.Lock()
	w, had := f.wants[s]
	switch {
	case on && (!had || w.c != c || w.of != of):
		f.order++
		f.wants[s] = tryWant{c: c, of: of, since: time.Now(), n: f.order}
	case !on && had && w.c == c:
		delete(f.wants, s)
	}
	f.mu.Unlock()
	f.assign()
}

// wantOf is the show session s watches a rehearsal feed of, "" for none.
func (f *tryFeeds) wantOf(s *session) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.wants[s].of
}

// assign gives places to the screens that want their own frames and have
// a try-on, keeping those already drawn, then the earliest to ask, and
// stops drawing the rest. Screens whose state of drawing changed get
// their mine topic again.
func (f *tryFeeds) assign() {
	f.mu.Lock()
	var told []*session
	var want []*session
	for s, w := range f.wants {
		// A rehearsal feed is drawn whatever the session has: its show at
		// 0:00 needs no command.
		if w.of != "" || s.try.Load().has() {
			want = append(want, s)
		}
	}
	slices.SortFunc(want, func(a, b *session) int { return int(f.wants[a].n) - int(f.wants[b].n) })
	keep := map[*session]bool{}
	for _, s := range want {
		if d, on := f.drawing[s]; on && d.of == f.wants[s].of {
			keep[s] = true
		}
	}
	for _, s := range want {
		if len(keep) >= maxTryFeeds {
			break
		}
		keep[s] = true
	}
	for s, d := range f.drawing {
		if !keep[s] || d.of != f.wants[s].of {
			d.stop()
			delete(f.drawing, s)
			f.u.feed.frames.Drop(d.stream())
			told = append(told, s)
		}
	}
	for s := range keep {
		if _, on := f.drawing[s]; !on {
			ctx, stop := context.WithCancel(f.ctx)
			d := newTryDraw(f.u, s, f.wants[s].of)
			d.stop = stop
			// Its ticker is armed here, before the watch's answer goes out
			// (assign runs as the socket takes the watch), so a clock a test
			// moves after that answer always moves it.
			d.tick = f.u.timers.Every(time.Second / frameFPS)
			f.drawing[s] = d
			go d.run(ctx)
			told = append(told, s)
		}
	}
	waiting := map[*session]bool{}
	for _, s := range want {
		if !keep[s] {
			waiting[s] = true
		}
	}
	for s := range waiting {
		if !f.waiting[s] {
			told = append(told, s)
		}
	}
	for s := range f.waiting {
		if !waiting[s] {
			told = append(told, s)
		}
	}
	f.waiting = waiting
	f.mu.Unlock()
	if len(told) > 0 {
		f.u.hub.MarkMine(told...)
		f.u.hub.Poke()
	}
}

// tooManyRehearsals is what a screen past the limit is told for a
// rehearsal feed.
var tooManyRehearsals = "Glowstack is already drawing " + strconv.Itoa(maxTryFeeds) +
	" screens' own pictures, the most it draws at once, so this rehearsal isn't drawn. It is drawn as soon as one of them stops."

// tooMany reports whether s wants its own frames and has no place.
func (f *tryFeeds) tooMany(s *session) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.waiting[s]
}

// drawn reports how many try-ons are being drawn.
func (f *tryFeeds) drawn() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.drawing)
}

// stop ends every drawing goroutine: the server is stopping.
func (f *tryFeeds) stopAll() {
	f.mu.Lock()
	defer f.mu.Unlock()
	for s, d := range f.drawing {
		d.stop()
		delete(f.drawing, s)
	}
}

// publish makes fr the newest frame of d's screen, if d is still the one
// drawing it. It is checked and published under the lock that stops a
// drawer and drops its stream, so a drawer stopped while its frame was
// drawn publishes nothing.
func (f *tryFeeds) publish(d *tryDraw, fr *frames.Frame) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.drawing[d.s] != d {
		return false
	}
	f.u.feed.frames.Publish(d.stream(), fr)
	return true
}

// tryDraw draws one screen's own frames: its try-on, or its rehearsal
// feed of show of.
type tryDraw struct {
	u    *ui
	s    *session
	of   string
	stop context.CancelFunc
	tick clock.Every // its frame ticker, armed by assign
	// still is the rehearsal of show of drawn while the session's
	// rehearsal is of another show (or none): at 0:00, paused.
	still *rehearsal
	gen   uint64
	eng   *engine.Engine
	comp  *render.Compositor
	buf   *render.Buffer

	active []stack.Active
	layers []*render.Layer
	seq    uint64
	prev   time.Time
}

func newTryDraw(u *ui, s *session, of string) *tryDraw { return &tryDraw{u: u, s: s, of: of} }

// run draws at the screens' frame rate until ctx is done. A frame that
// takes longer than the period makes the next one later, never queued.
func (d *tryDraw) run(ctx context.Context) {
	if hook := d.u.hooks.drawerStarting.Load(); hook != nil {
		(*hook)()
	}
	t := d.tick
	if t == nil { // a drawer made outside assign (benchmarks)
		t = d.u.timers.Every(time.Second / frameFPS)
	}
	defer t.Stop()
	for {
		if fr := d.frame(); fr != nil {
			if hook := d.u.hooks.drawn.Load(); hook != nil {
				(*hook)()
			}
			ok := d.u.tries.publish(d, fr)
			if hook := d.u.hooks.published.Load(); hook != nil {
				(*hook)(ok)
			}
			if !ok {
				return
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C():
		}
	}
}

// frame draws the screen's own frame now: its rehearsal feed's show, or
// its try-on; nil when there is nothing to draw (a show that can't be
// drawn, no try-on any more): never the house's frames in a rehearsal's
// place.
func (d *tryDraw) frame() *frames.Frame {
	var t *tryOn
	var r *rehearsal
	if d.of != "" {
		if r = d.s.rehearsal.Load(); r == nil || r.show != d.of {
			if d.still == nil {
				d.still = d.u.newRehearsal(d.s, d.of)
			}
			r = d.still
		}
	} else if t = d.s.try.Load(); t == nil {
		return nil
	}
	var show stack.Layer
	if r != nil {
		var ok bool
		if show, _, ok, _ = d.u.built(d.s, r); !ok {
			return nil
		}
	}
	v := d.u.app.Current()
	if d.eng == nil || d.gen != v.Gen {
		d.gen = v.Gen
		d.eng = engine.New(v.Config, v.Layout, v.Mappings, d.u.app.Effects, v.Palettes)
		// A look that can't be drawn here is the house's to report.
		d.eng.OnError = func(id string, err error) { d.u.log.Debug("try-on look can't be drawn", "look", id, "err", err) }
		d.comp = render.NewCompositor(len(v.Layout.Pixels))
		d.buf = render.NewBuffer(len(v.Layout.Pixels))
	}
	var now time.Time
	if r != nil {
		// The rehearsal: the show by itself, on its own clock. Nothing on
		// the house is drawn, and the house's looks keep their own time.
		now = r.clock.Now()
		d.active = append(d.active[:0], stack.Active{Layer: show, Fade: 1})
	} else {
		now = t.clock.Now()
		var ok bool
		d.active, ok = tryActive(d.u, d.s, t, now, d.active[:0])
		if !ok {
			return nil
		}
	}
	f := clock.Frame{Seq: d.seq, Time: now, T: clock.Seconds(now)}
	if d.seq > 0 {
		f.Dt = max(now.Sub(d.prev).Seconds(), 0)
	}
	d.seq++
	d.prev = now
	d.layers = d.eng.Resolve(d.active, d.layers[:0])
	d.comp.Render(f, d.layers, d.buf)
	fr := frames.Capture(f, app.Snapshot{Config: v.Config, Layout: v.Layout, Mappings: v.Mappings, Palettes: v.Palettes, Engine: d.eng, Gen: v.Gen},
		d.buf, d.comp, true)
	if r != nil {
		fr.Paused = r.clock.Paused()
	}
	return fr
}

// tryActive is what a try-on's frame draws at now, top first: its new
// looks (the last on top), then the house's live looks, each look it
// changes drawn as changed. Ids are given a prefix, since the two stacks'
// ids may clash and the engine caches by id. false when it has no look.
func tryActive(u *ui, s *session, t *tryOn, now time.Time, dst []stack.Active) ([]stack.Active, bool) {
	house := u.app.Stack.List()
	looks := u.view(t, house).items
	if len(looks) == 0 {
		return dst, false
	}
	edits := map[string]stack.Layer{}
	for i := len(looks) - 1; i >= 0; i-- {
		l := looks[i]
		if l.gone {
			continue
		}
		if l.edit != "" {
			edits[l.edit] = l.layer
			continue
		}
		l.layer.ID = "try:" + l.layer.ID
		dst = append(dst, stack.Active{Layer: l.layer, Fade: 1})
	}
	for _, l := range house {
		if t, ok := l.Lifetime.Expires(l.Created); ok && !now.Before(t) {
			continue
		}
		if e, ok := edits[l.ID]; ok {
			e.ID = "try:" + e.ID
			dst = append(dst, stack.Active{Layer: e, Fade: 1})
			continue
		}
		l.ID = "house:" + l.ID
		dst = append(dst, stack.Active{Layer: l, Fade: 1})
	}
	return dst, true
}

// privEngines is the engine every private builder uses (E-private): a
// private command's checks and anchors, a try-on's or a rehearsal's
// layers made for its topic or its frames. It is the house's engine made
// again on the same config, layout, mappings and palettes, with caches of
// its own (shows built from copies, inline mappings, places that are
// sets), so a private build never holds a lock of the house's engine,
// which the frame loop and every house command use. It is made again when
// the house's engine, config or mappings are replaced. Its cost is one more set of
// those caches.
type privEngines struct {
	mu   sync.Mutex // held only to read or replace the pointers below
	base *engine.Engine
	cfg  *config.Config
	ms   *layout.Mappings
	view app.Snapshot // the view it was made on, with it as its engine
}

// privEngine is the private builders' engine for the house as it is now.
func (u *ui) privEngine() *engine.Engine { return u.privCurrent().Engine }

// privCurrent is the published view as it is now with the private
// builders' engine in place of the house's: what a private builder reads
// its config, layout, palettes and engine from, all one view (E-private
// review 1, S1).
func (u *ui) privCurrent() app.Snapshot {
	v := u.app.Current()
	p := &u.priv
	p.mu.Lock()
	if p.view.Engine != nil && p.base == v.Engine && p.cfg == v.Config && p.ms == v.Mappings && p.view.Gen == v.Gen {
		pv := p.view
		p.mu.Unlock()
		return pv
	}
	p.mu.Unlock()
	// Made outside the lock: two builders may each make one, and the last
	// is kept; both are right.
	e := engine.New(v.Config, v.Layout, v.Mappings, u.app.Effects, v.Palettes)
	e.OnError = func(id string, err error) { u.log.Debug("a private look can't be drawn", "look", id, "err", err) }
	pv := v
	pv.Engine = e
	p.mu.Lock()
	p.base, p.cfg, p.ms, p.view = v.Engine, v.Config, v.Mappings, pv
	p.mu.Unlock()
	return pv
}

// eng is the engine a command builds with: the house's inside the house
// transaction (a put on, a raise), else the private builders' (E-private).
func (x *run) eng() *engine.Engine {
	if x.h != nil {
		return x.u.app.Current().Engine
	}
	if hook := x.u.hooks.privateBuilding.Load(); hook != nil {
		(*hook)()
	}
	return x.u.privEngine()
}
