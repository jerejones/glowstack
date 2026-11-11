// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// A try-on's own frames (decision F5b.2 in docs/architecture.md). A
// screen that watches with show "mine" while it has a try-on gets frames
// drawn for it alone: the house's live looks with its try-on applied,
// without the dimmers, flagged as its own. Each is drawn by a goroutine
// of its own, with its own engine and compositor, so the house's frame
// loop never waits for one. At most maxTryFeeds are drawn at once; a
// screen past that is told (Mine.TryOn.TooMany) and gets the house's
// frames until a place is free, in the order the screens asked. A
// screen with no try-on, or no socket, or not watching "mine", costs no
// drawing at all.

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
	since time.Time
	n     uint64 // order of asking, for ties
}

func newTryFeeds(u *ui) *tryFeeds {
	return &tryFeeds{u: u, wants: map[*session]tryWant{}, drawing: map[*session]*tryDraw{},
		waiting: map[*session]bool{}, ctx: context.Background()}
}

// stream is the frame stream of a screen's own frames.
func tryStream(s *session) string { return "mine/" + s.screen }

// want records whether socket c of session s watches its own frames.
func (f *tryFeeds) want(s *session, c *conn, on bool) {
	f.mu.Lock()
	w, had := f.wants[s]
	switch {
	case on && (!had || w.c != c):
		f.order++
		f.wants[s] = tryWant{c: c, since: time.Now(), n: f.order}
	case !on && had && w.c == c:
		delete(f.wants, s)
	}
	f.mu.Unlock()
	f.assign()
}

// assign gives places to the screens that want their own frames and have
// a try-on, keeping those already drawn, then the earliest to ask, and
// stops drawing the rest. Screens whose state of drawing changed get
// their mine topic again.
func (f *tryFeeds) assign() {
	f.mu.Lock()
	var told []*session
	var want []*session
	for s := range f.wants {
		if s.try.Load().has() || s.draftOf().load() != nil {
			want = append(want, s)
		}
	}
	slices.SortFunc(want, func(a, b *session) int { return int(f.wants[a].n) - int(f.wants[b].n) })
	keep := map[*session]bool{}
	for _, s := range want {
		if _, on := f.drawing[s]; on {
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
		if !keep[s] {
			d.stop()
			delete(f.drawing, s)
			f.u.feed.frames.Drop(tryStream(s))
			told = append(told, s)
		}
	}
	for s := range keep {
		if _, on := f.drawing[s]; !on {
			ctx, stop := context.WithCancel(f.ctx)
			d := newTryDraw(f.u, s)
			d.stop = stop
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
		f.u.hub.markMine(told...)
		f.u.hub.poke()
	}
}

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
	f.u.feed.frames.Publish(tryStream(d.s), fr)
	return true
}

// tryDraw draws one screen's try-on.
type tryDraw struct {
	u    *ui
	s    *session
	stop context.CancelFunc
	gen  uint64
	eng  *engine.Engine
	comp *render.Compositor
	buf  *render.Buffer

	active []stack.Active
	layers []*render.Layer
	seq    uint64
	prev   time.Time
}

func newTryDraw(u *ui, s *session) *tryDraw { return &tryDraw{u: u, s: s} }

// run draws at the screens' frame rate until ctx is done. A frame that
// takes longer than the period makes the next one later, never queued.
func (d *tryDraw) run(ctx context.Context) {
	t := time.NewTicker(time.Second / frameFPS)
	defer t.Stop()
	for {
		if fr := d.frame(); fr != nil {
			if hook := drawn.Load(); hook != nil {
				(*hook)()
			}
			if !d.u.tries.publish(d, fr) {
				return
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// frame draws the screen's own frame now: its rehearsal while it has a
// draft show open (slice E9a), else its try-on; nil when it has neither
// any more.
func (d *tryDraw) frame() *frames.Frame {
	t := d.s.try.Load()
	show := d.s.draftOf()
	if t == nil && show == nil {
		return nil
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
	if show != nil {
		// The rehearsal: the draft by itself, on its own clock. Nothing on
		// the house is drawn, and the house's looks keep their own time.
		now = show.clock.Now()
		d.active = d.u.rehearsalActive(show, d.active[:0])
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
	fr := frames.Capture(f, app.View{Config: v.Config, Layout: v.Layout, Mappings: v.Mappings, Palettes: v.Palettes, Engine: d.eng, Gen: v.Gen},
		d.buf, d.comp, true)
	if show != nil {
		fr.Paused = show.clock.Paused()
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

// drawn, when set (tests), is told of each try-on frame after it is drawn
// and before it is published.
var drawn atomic.Pointer[func()]
