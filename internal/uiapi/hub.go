// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// keepChanges is how many recent changes the hub holds for sockets that
// are a few messages behind.
const keepChanges = 256

// hub holds the state every screen shares: each topic's content and the
// version it last changed at, and the recent changes. It is the only
// thing that raises v.
//
// The app's listeners (the stack, the dimmers, the history, a reload) only
// mark what changed and wake the hub; they may run on the frame loop, so
// they never build anything. update then reads each marked topic whole
// from the app and publishes the ones whose content changed, with the
// changes the history recorded since. Taking a change marks its topic
// (record), and topics are read after the history recorded the change, so
// when a change is listed the state already holds its effect, from this
// message or an earlier one, whatever order the listeners ran in (E1: two
// changes at once may reach listeners in either order). The look a change
// names may since have changed again or gone (decision F3b.2).
type hub struct {
	// timers pace the rereads (the system's, but for tests).
	timers clock.Timers
	build  func(string) any
	gen    func() uint64
	src    func(journal.By) Source
	// reread, when set, is called at every reread (rereadEvery): it asks
	// for a new sample of the power figures, which marks the power topic when
	// it is taken.
	reread func()
	// everySecond, when set, is called once a second before the topics
	// nothing tells the hub about are marked: it takes the health
	// readings.
	everySecond func()
	// healthWatchers counts the sockets watching health (E5.1): the reread
	// reads it only while one does.
	healthWatchers atomic.Int64
	// scheduleWatchers counts the sockets watching the schedule (WP18
	// review 1, S2): it is built only while one does, since it reads the
	// whole history, and read afresh when one starts to.
	scheduleWatchers atomic.Int64
	// published, when set (tests), is told of each new v with the topics
	// that changed at it, as they now stand. It runs under the hub's lock,
	// so it must only take note.
	published atomic.Pointer[func(v uint64, topics map[string]json.RawMessage)]

	updating sync.Mutex // one update at a time

	mu      sync.Mutex
	v       uint64
	topics  map[string]topicData
	changes []Change // the last keepChanges, oldest first
	// The writes the marking point listed (decision 34): those not yet
	// published, and the last keepChanges published, oldest first; dropped
	// is the V of the newest one dropped from them.
	pending []Touch
	carry   []carried // listed early, kept until a build of their topics lists them again (update)
	touched []Touch
	dropped uint64
	ready   chan struct{}
	// What the listeners marked since the last update.
	dirty   map[string]bool
	entries []journal.Entry
	wake    chan struct{}

	// The private topic, mine: one per screen with a socket, sent to it
	// alone (setPrivate). Each is rebuilt when the house, the dimmers or
	// the library change (its try-on reads them), or when its own screen's
	// try-on or undo does (markMine).
	privBuild func(*session) any
	screens   func() []*session
	mine      map[*session]topicData
	dirtyMine map[*session]bool
	allMine   bool
}

// setPrivate gives the hub the private topic: build makes a screen's,
// screens lists the screens with a socket.
func (h *hub) setPrivate(build func(*session) any, screens func() []*session) {
	h.mu.Lock()
	h.privBuild, h.screens = build, screens
	h.mine, h.dirtyMine = map[*session]topicData{}, map[*session]bool{}
	h.mu.Unlock()
}

// markAllMine notes that every screen's private topic may have changed,
// and wakes the hub.
func (h *hub) markAllMine() {
	h.mu.Lock()
	h.allMine = true
	h.mu.Unlock()
	h.poke()
}

// markMine notes that these screens' private topic may have changed.
// The caller updates (or pokes) the hub.
func (h *hub) markMine(ss ...*session) {
	h.mu.Lock()
	for _, s := range ss {
		if h.dirtyMine != nil {
			h.dirtyMine[s] = true
		}
	}
	h.mu.Unlock()
}

// topicData is a topic's content, encoded, and the v it changed at.
type topicData struct {
	v   uint64
	gen uint64
	raw json.RawMessage
}

func newHub(build func(string) any, gen func() uint64, src func(journal.By) Source) *hub {
	h := &hub{build: build, gen: gen, src: src, topics: map[string]topicData{},
		ready: make(chan struct{}), dirty: map[string]bool{}, wake: make(chan struct{}, 1)}
	h.mark(knownTopics...)
	h.update()
	return h
}

// listen marks the topics each of the app's changes touches.
func (h *hub) listen(a *app.App) {
	a.Stack.OnEvent(func(stack.Event) { h.mark(topicHouse) })
	// A dimmer changes what shows, so a look's amber line (E3c).
	a.OnBrightness(func(app.BrightnessEvent) { h.mark(topicDimmers, topicHouse) })
	a.OnReload(func() { h.mark(eventTopics...) }) // power waits for its next sample
	a.Journal.OnRecord(h.record)
}

// record takes a change the history recorded. The topic it changed is
// marked in the same step as the change is queued, so the update that
// publishes the change always rebuilds that topic: the history records a
// change after it is made, and before every other listener has been told
// (the hub's own stack listener included), so waiting for those would let
// an update publish the change one version ahead of its effect.
func (h *hub) record(e journal.Entry) {
	h.mu.Lock()
	h.entries = append(h.entries, e)
	h.dirty[topicPresence] = true
	if t := entryTopic(e.What); t != "" {
		h.dirty[t] = true
		if t == topicLooks {
			h.dirty[topicShows] = true // the shows, with their cues
		}
	}
	switch {
	case e.By.Kind == journal.KindSchedule:
		h.dirty[topicSchedule] = true // a run put on or ended: its status
	case e.By.Kind == journal.KindAutomation && entryTopic(e.What) != topicLooks:
		h.dirty[topicSchedule] = true // the night's record of what the home-automation system did (W7)
	case e.What == journal.TakeOff || e.What == journal.TakeOffAll || e.What == journal.Reinstate || e.What == journal.Drop:
		h.dirty[topicSchedule] = true // a look a run put on may have come off: "Taken off at 8:12 pm" (W7)
	}
	h.mu.Unlock()
	h.poke()
}

// touch lists a write as the marking point saw it (decision 34), for the
// next update to publish; it wakes the hub, so a write that changed no
// topic (an equal value written) is still published.
func (h *hub) touch(t Touch) {
	h.mu.Lock()
	t.Things = slices.Clone(t.Things)
	h.pending = append(h.pending, t)
	h.mu.Unlock()
	h.poke()
}

// carried is a write the hub has listed early and lists again with the first build of its topics after it was taken.
type carried struct {
	t      Touch
	listed bool
	age    int
}

// keepCarried is how many builds a write is kept for when none reads its topics.
const keepCarried = 8

func carriedOf(ts []Touch) []carried {
	out := make([]carried, len(ts))
	for i, t := range ts {
		out[i] = carried{t: t}
	}
	return out
}

// touchTopics are the topics a write of these things is shown in: its
// value is in them (update builds them when it lists the write).
func touchTopics(things []string) []string {
	var out []string
	for _, t := range things {
		switch {
		case strings.HasPrefix(t, "look:"):
			out = append(out, topicHouse)
		case strings.HasPrefix(t, "dimmer:"):
			out = append(out, topicDimmers)
		case strings.HasPrefix(t, "library:"):
			out = append(out, topicLooks)
		case strings.HasPrefix(t, "show:"):
			out = append(out, topicShows)
		default: // the places overlay's and a reload's: the site, read again by its generation
			out = append(out, topicServer, topicHouse)
		}
	}
	return out
}

// entryTopic is the topic a change of this kind is in.
func entryTopic(what journal.What) string {
	switch what {
	case journal.Dimmer:
		return topicDimmers
	case journal.Calibrate:
		return topicCalibration
	case journal.Timed:
		return topicSchedule
	case journal.SaveLook, journal.DeleteLook, journal.PinLook, journal.UnpinLook, journal.SaveShow, journal.DeleteShow:
		return topicLooks
	case journal.MarkOff:
		return topicHealth
	case journal.Place, journal.Travel:
		return topicServer // the reload it makes raises the generation; every topic is read again
	case journal.PutOn, journal.Change, journal.TakeOff, journal.TakeOffAll, journal.PutBack,
		journal.Reinstate, journal.Expire, journal.Drop, journal.Restore:
		return topicHouse
	}
	return topicHouse // a kind added later: the house is the likeliest, and rebuilding it is cheap
}

// mark notes that topics may have changed and wakes the hub.
func (h *hub) mark(topics ...string) {
	h.mu.Lock()
	for _, t := range topics {
		h.dirty[t] = true
	}
	h.mu.Unlock()
	h.poke()
}

// poke wakes the hub's goroutine.
func (h *hub) poke() {
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

// run updates whenever something is marked. Every rereadEvery it asks
// for a new sample of what the power limit lets through (the sample marks
// the power topic when a frame has taken it, decision E3b.2), and every second
// it reads the topics nothing tells it about: the controllers' health,
// and presence as sources age out of it.
func (h *hub) run(ctx context.Context) error {
	tick := h.timers.Every(rereadEvery)
	defer tick.Stop()
	for n := 0; ; {
		select {
		case <-ctx.Done():
			return nil
		case <-h.wake:
		case <-tick.C():
			n++
			if h.reread != nil {
				h.reread()
			}
			if ts := rereadTopics(n); len(ts) > 0 {
				if h.everySecond != nil {
					h.everySecond()
				}
				if h.healthWatchers.Load() == 0 {
					// Nobody watches health: its figures, new every second,
					// must not raise the version every screen shares.
					ts = slices.DeleteFunc(ts, func(t string) bool { return t == topicHealth })
				}
				h.mark(ts...)
				<-h.wake // mark's own wake
			}
		}
		h.update()
	}
}

// rereadTopics are the topics the n-th reread marks: the strips,
// presence and health once a second, and the house with them, whose amber
// lines follow the controllers' health and the power limit (E3c). Each is
// published only when it changed. The power topic is marked by its
// sample instead.
func rereadTopics(n int) []string {
	if n%int(time.Second/rereadEvery) == 0 {
		return []string{topicStrips, topicPresence, topicHouse, topicHealth}
	}
	return nil
}

// update builds the marked topics, and publishes a new v when any of them
// changed or a change was recorded. It returns the v that holds what it
// read: its own, or the last one when nothing changed. A command's reply
// carries it, so a topic another update raised meanwhile (one the screen
// may not watch, such as health) is never what the screen waits for.
func (h *hub) update() uint64 {
	h.updating.Lock()
	defer h.updating.Unlock()
	h.mu.Lock()
	dirty, entries := h.dirty, h.entries
	h.dirty, h.entries = map[string]bool{}, nil
	// The writes listed before this build begins, and those kept from earlier builds: their values are committed (a
	// write is listed at its marking point, inside its commit, before anyone can read it), so a build of their topics
	// now reads them. Nothing is built for them that is not marked: a change and its effect stay in one message (the
	// listeners mark a write's topics with its history entry; TestChangeIsPublishedWithItsEffect, and
	// TestStateAheadOfAFrameOnItsWay, which K2d's first form of this broke by building the house ahead of its change).
	before := append(h.carry, carriedOf(h.pending)...)
	h.carry, h.pending = nil, nil
	// A screen's own topic reads the house, the dimmers and the library.
	allMine := h.allMine || dirty[topicHouse] || dirty[topicDimmers] || dirty[topicLooks]
	dirtyMine := h.dirtyMine
	h.allMine = false
	if h.dirtyMine != nil {
		h.dirtyMine = map[*session]bool{}
	}
	build, screens := h.privBuild, h.screens
	h.mu.Unlock()

	gen := h.gen()
	built := map[string]json.RawMessage{}
	for _, t := range knownTopics {
		if !dirty[t] {
			continue
		}
		if t == topicSchedule && h.scheduleWatchers.Load() == 0 {
			continue // nobody watches it: built when one starts to (socket.go)
		}
		raw, err := json.Marshal(h.build(t))
		if err != nil {
			continue // every topic is plain data; see TestTopicsEncode
		}
		built[t] = raw
	}
	slices.SortFunc(entries, func(a, b journal.Entry) int { return int(a.Seq) - int(b.Seq) })
	var mine map[*session]json.RawMessage
	var live map[*session]bool
	if build != nil && (allMine || len(dirtyMine) > 0) {
		mine, live = map[*session]json.RawMessage{}, map[*session]bool{}
		for _, s := range screens() {
			live[s] = true
			if allMine || dirtyMine[s] {
				if raw, err := json.Marshal(build(s)); err == nil {
					mine[s] = raw
				}
			}
		}
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	var changed []string
	for t, raw := range built {
		if old, ok := h.topics[t]; !ok || !bytes.Equal(old.raw, raw) {
			changed = append(changed, t)
		}
	}
	var mineChanged []*session
	for s, raw := range mine {
		if old, ok := h.mine[s]; !ok || !bytes.Equal(old.raw, raw) {
			mineChanged = append(mineChanged, s)
		}
	}
	if allMine && live != nil {
		for s := range h.mine {
			if !live[s] {
				delete(h.mine, s) // its socket is gone; rebuilt when one comes
			}
		}
	}
	// The writes listed while the topics were built: this build may or may not have read their values. Each is listed
	// now (its value may be here) and carried to the next build, which reads it and lists it again: so a write is
	// listed in the message that first holds its value, whichever side of this build it landed on, and a screen
	// ends what began between the two messages (K2d review 1, M1). A write listed twice ends an interaction twice;
	// it never lets one survive.
	// So each write is listed when it is first taken (an early notice: its value may not be in this message), and
	// again with the first build of its topics that began after it was taken (its value is in that message, if it
	// changed one), and is then let go: a write is listed in the message that first holds its value, whichever side
	// of a build it landed on, and a screen ends what began between the two (K2d review 1, M1). A write listed twice
	// ends an interaction twice; it never lets one survive. One whose topics no build reads after keepCarried builds
	// (none marks them: its write changed nothing shown) is let go.
	var pending []Touch
	for _, c := range before {
		built := slices.ContainsFunc(touchTopics(c.t.Things), func(tp string) bool { return dirty[tp] })
		switch {
		case built:
			pending = append(pending, c.t) // with its value
		case !c.listed:
			pending = append(pending, c.t) // early
			h.carry = append(h.carry, carried{t: c.t, listed: true, age: 1})
		case c.age < keepCarried:
			h.carry = append(h.carry, carried{t: c.t, listed: true, age: c.age + 1})
		}
	}
	for _, c := range carriedOf(h.pending) { // listed while this build ran: early, and kept for a later build
		pending = append(pending, c.t)
		h.carry = append(h.carry, carried{t: c.t, listed: true, age: 1})
	}
	h.pending = nil
	if len(changed) == 0 && len(entries) == 0 && len(mineChanged) == 0 && len(pending) == 0 {
		return h.v
	}
	h.v++
	for _, t := range pending {
		t.V = h.v
		h.touched = append(h.touched, t)
	}
	if n := len(h.touched); n > keepChanges {
		h.dropped = h.touched[n-keepChanges-1].V
		h.touched = slices.Clone(h.touched[n-keepChanges:])
	}
	for _, t := range changed {
		h.topics[t] = topicData{v: h.v, gen: gen, raw: built[t]}
	}
	for _, s := range mineChanged {
		h.mine[s] = topicData{v: h.v, gen: gen, raw: mine[s]}
	}
	for _, e := range entries {
		ids := e.IDs
		if ids == nil {
			ids = []string{}
		}
		h.changes = append(h.changes, Change{V: h.v, At: e.At, By: h.src(e.By), What: string(e.What), IDs: ids, Text: e.Text})
	}
	if n := len(h.changes); n > keepChanges {
		h.changes = slices.Clone(h.changes[n-keepChanges:])
	}
	if f := h.published.Load(); f != nil {
		at := make(map[string]json.RawMessage, len(changed))
		for _, t := range changed {
			at[t] = built[t]
		}
		(*f)(h.v, at)
	}
	close(h.ready)
	h.ready = make(chan struct{})
	return h.v
}

// version is the last v published.
func (h *hub) version() uint64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.v
}

// waitReady returns a channel closed at the next publish.
func (h *hub) waitReady() <-chan struct{} {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.ready
}

// sent is what one socket has been sent: the v of its last state message
// and of each topic in it. sess is its screen, whose private topic it
// may be sent.
type sent struct {
	v      uint64
	topics map[string]uint64
	sess   *session
}

// message returns the state message that brings a socket from s up to
// date on the topics it watches, and records it in s; nil when it is up
// to date. first makes the socket's first message: every watched topic,
// no changes.
func (h *hub) message(s *sent, watched []string, epoch uint64, first *firstInfo) []byte {
	h.mu.Lock()
	defer h.mu.Unlock()
	var names []string
	for _, t := range knownTopics {
		d, ok := h.topics[t]
		if ok && slices.Contains(watched, t) && (first != nil || d.v > s.topics[t]) {
			names = append(names, t)
		}
	}
	// A screen's own topic goes to it alone.
	mine, hasMine := h.mine[s.sess]
	if s.sess != nil && hasMine && slices.Contains(watched, topicMine) && (first != nil || mine.v > s.topics[topicMine]) {
		names = append(names, topicMine)
	}
	var changes []Change
	var touched []Touch
	gap := false
	if first == nil {
		i, _ := slices.BinarySearchFunc(h.changes, s.v+1, func(c Change, v uint64) int { return int(c.V) - int(v) })
		changes = h.changes[i:]
		j, _ := slices.BinarySearchFunc(h.touched, s.v+1, func(t Touch, v uint64) int { return int(t.V) - int(v) })
		touched = h.touched[j:]
		gap = h.dropped > s.v // a write since this socket's last message is no longer listed
	}
	if first == nil && len(names) == 0 && len(changes) == 0 && len(touched) == 0 && !gap {
		s.v = h.v
		return nil
	}
	var b bytes.Buffer
	b.WriteString(`{"type":"state","v":`)
	b.WriteString(strconv.FormatUint(h.v, 10))
	b.WriteString(`,"gen":`)
	gen := uint64(0)
	if d, ok := h.topics[topicServer]; ok {
		gen = d.gen
	}
	b.WriteString(strconv.FormatUint(gen, 10))
	b.WriteString(`,"epoch":`)
	b.WriteString(strconv.FormatUint(epoch, 10))
	if first != nil {
		b.WriteString(`,"first":true,"session":`)
		writeString(&b, first.session)
		b.WriteString(`,"screen":`)
		writeString(&b, first.screen)
		if first.seq > 0 { // omitempty, as StateMessage.Seq
			b.WriteString(`,"seq":`)
			b.WriteString(strconv.FormatUint(first.seq, 10))
		}
	}
	b.WriteString(`,"topics":{`)
	for i, t := range names {
		if i > 0 {
			b.WriteByte(',')
		}
		d := h.topics[t]
		if t == topicMine {
			d = mine
		}
		writeString(&b, t)
		b.WriteByte(':')
		b.Write(d.raw)
		s.topics[t] = d.v
	}
	b.WriteString(`},"changes":`)
	if changes == nil {
		changes = []Change{}
	}
	raw, _ := json.Marshal(changes)
	b.Write(raw)
	b.WriteString(`,"touched":`)
	if touched == nil {
		touched = []Touch{}
	}
	raw, _ = json.Marshal(touched)
	b.Write(raw)
	if gap {
		b.WriteString(`,"gap":true`)
	}
	b.WriteByte('}')
	s.v = h.v
	return b.Bytes()
}

// firstInfo is what only a socket's first message carries.
type firstInfo struct {
	session, screen string
	seq             uint64 // the session's floor (session.taken at attach)
}

func writeString(b *bytes.Buffer, s string) {
	raw, _ := json.Marshal(s)
	b.Write(raw)
}
