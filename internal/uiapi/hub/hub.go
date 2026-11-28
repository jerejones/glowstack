// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package hub holds the versioned topic publication hub shared by every
// connected UI screen, tracking dirty topics, journal changes, marking-point
// touches, and per-session private topic state.
package hub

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
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

// Topic names published by the hub.
const (
	TopicServer      = "server"
	TopicHouse       = "house"
	TopicStrips      = "strips"
	TopicDimmers     = "dimmers"
	TopicLooks       = "looks"
	TopicPresence    = "presence"
	TopicPower       = "power"
	TopicHealth      = "health"
	TopicMine        = "mine"
	TopicShows       = "shows"
	TopicCalibration = "calibration"
	TopicSchedule    = "schedule"
)

// Topic groups used by the hub and sockets.
var (
	AllTopics   = []string{TopicServer, TopicHouse, TopicStrips, TopicDimmers, TopicLooks, TopicPresence, TopicPower}
	KnownTopics = append(slices.Clone(AllTopics), TopicCalibration, TopicHealth, TopicSchedule, TopicShows)
	EventTopics = []string{TopicServer, TopicHouse, TopicStrips, TopicDimmers, TopicLooks, TopicPresence, TopicHealth, TopicShows}
	Watchable   = append(slices.Clone(AllTopics), TopicMine)
)

// KeepChanges is how many recent changes and touches the hub retains.
const KeepChanges = 256

const keepChanges = KeepChanges

// Stats summarizes the sizes of the hub's internal buffers (tests/diagnostics).
type Stats struct {
	Topics  int
	Mine    int
	Changes int
	Entries int
	Pending int
	Touched int
	Dropped uint64
}

// Stats returns a snapshot of the hub's buffer sizes.
func (h *Hub[S]) Stats() Stats {
	h.mu.Lock()
	defer h.mu.Unlock()
	return Stats{
		Topics:  len(h.topics),
		Mine:    len(h.mine),
		Changes: len(h.changes),
		Entries: len(h.entries),
		Pending: len(h.pending),
		Touched: len(h.touched),
		Dropped: h.dropped,
	}
}

// WrapBuild replaces the hub's topic builder with fn(topic, orig) and returns
// a restore function. Used by tests to synchronize with topic builds.
func (h *Hub[S]) WrapBuild(fn func(topic string, orig func(string) any) any) func() {
	h.updating.Lock()
	orig := h.build
	h.build = func(tp string) any { return fn(tp, orig) }
	h.updating.Unlock()
	return func() {
		h.updating.Lock()
		h.build = orig
		h.updating.Unlock()
	}
}

// Record queues a journal entry and marks the topics it touches.
func (h *Hub[S]) Record(e journal.Entry) { h.record(e) }

// Hub holds the state every screen shares: each topic's content and the
// version it last changed at, and the recent changes. It is the only thing
// that raises v. S is the comparable session handle type.
type Hub[S comparable] struct {
	Timers           clock.Timers
	RereadEvery      time.Duration
	build            func(string) any
	gen              func() uint64
	src              func(journal.By) wire.Source
	Reread           func()
	EverySecond      func()
	HealthWatchers   atomic.Int64
	ScheduleWatchers atomic.Int64
	Published        atomic.Pointer[func(v uint64, topics map[string]json.RawMessage)]

	updating sync.Mutex

	mu        sync.Mutex
	v         uint64
	topics    map[string]topicData
	changes   []wire.Change
	pending   []wire.Touch
	carry     []wire.Touch
	touched   []wire.Touch
	dropped   uint64
	ready     chan struct{}
	dirty     map[string]bool
	entries   []journal.Entry
	wake      chan struct{}
	privBuild func(S) any
	screens   func() []S
	mine      map[S]topicData
	dirtyMine map[S]bool
	allMine   bool
}

type topicData struct {
	v   uint64
	gen uint64
	raw json.RawMessage
}

// New creates a Hub and builds its initial topic snapshot.
func New[S comparable](build func(string) any, gen func() uint64, src func(journal.By) wire.Source, rereadEvery time.Duration) *Hub[S] {
	h := &Hub[S]{
		RereadEvery: rereadEvery,
		build:       build,
		gen:         gen,
		src:         src,
		topics:      map[string]topicData{},
		ready:       make(chan struct{}),
		dirty:       map[string]bool{},
		wake:        make(chan struct{}, 1),
	}
	h.Mark(KnownTopics...)
	h.Update()
	return h
}

// SetPrivate configures the per-session private topic (mine).
func (h *Hub[S]) SetPrivate(build func(S) any, screens func() []S) {
	h.mu.Lock()
	h.privBuild, h.screens = build, screens
	h.mine, h.dirtyMine = map[S]topicData{}, map[S]bool{}
	h.mu.Unlock()
}

// MarkAllMine notes that every screen's private topic may have changed.
func (h *Hub[S]) MarkAllMine() {
	h.mu.Lock()
	h.allMine = true
	h.mu.Unlock()
	h.poke()
}

// MarkMine notes that these screens' private topic may have changed.
func (h *Hub[S]) MarkMine(ss ...S) {
	h.mu.Lock()
	for _, s := range ss {
		if h.dirtyMine != nil {
			h.dirtyMine[s] = true
		}
	}
	h.mu.Unlock()
}

// Listen subscribes the hub to app stack, brightness, reload, and journal events.
func (h *Hub[S]) Listen(a *app.App) {
	a.Stack.OnEvent(func(stack.Event) { h.Mark(TopicHouse) })
	a.OnBrightness(func(app.BrightnessEvent) { h.Mark(TopicDimmers, TopicHouse) })
	a.OnReload(func() { h.Mark(EventTopics...) })
	a.Journal.OnRecord(h.record)
}

func (h *Hub[S]) record(e journal.Entry) {
	h.mu.Lock()
	h.entries = append(h.entries, e)
	h.dirty[TopicPresence] = true
	if t := EntryTopic(e.What); t != "" {
		h.dirty[t] = true
		if t == TopicLooks {
			h.dirty[TopicShows] = true
		}
	}
	switch {
	case e.By.Kind == journal.KindSchedule:
		h.dirty[TopicSchedule] = true
	case e.By.Kind == journal.KindAutomation && EntryTopic(e.What) != TopicLooks:
		h.dirty[TopicSchedule] = true
	case e.What == journal.TakeOff || e.What == journal.TakeOffAll || e.What == journal.Reinstate || e.What == journal.Drop:
		h.dirty[TopicSchedule] = true
	}
	h.mu.Unlock()
	h.poke()
}

// Touch lists a write as the marking point saw it (decision 34).
func (h *Hub[S]) Touch(t wire.Touch) {
	h.mu.Lock()
	t.Things = slices.Clone(t.Things)
	h.pending = append(h.pending, t)
	h.mu.Unlock()
	h.poke()
}

// TouchTopics returns the topics a write of things is shown in.
func TouchTopics(things []string) []string {
	var out []string
	for _, t := range things {
		switch {
		case strings.HasPrefix(t, "look:"):
			out = append(out, TopicHouse)
		case strings.HasPrefix(t, "dimmer:"):
			out = append(out, TopicDimmers)
		case strings.HasPrefix(t, "library:"):
			out = append(out, TopicLooks)
		case strings.HasPrefix(t, "show:"):
			out = append(out, TopicShows)
		case strings.HasPrefix(t, "cal:"):
			out = append(out, TopicCalibration)
		default:
			out = append(out, TopicServer, TopicHouse)
		}
	}
	return out
}

// EntryTopic returns the topic a journal entry kind affects.
func EntryTopic(what journal.What) string {
	switch what {
	case journal.Dimmer:
		return TopicDimmers
	case journal.Calibrate:
		return TopicCalibration
	case journal.Timed:
		return TopicSchedule
	case journal.SaveLook, journal.DeleteLook, journal.PinLook, journal.UnpinLook, journal.SaveShow, journal.DeleteShow:
		return TopicLooks
	case journal.MarkOff:
		return TopicHealth
	case journal.Place, journal.Travel:
		return TopicServer
	case journal.PutOn, journal.Change, journal.TakeOff, journal.TakeOffAll, journal.PutBack,
		journal.Reinstate, journal.Expire, journal.Drop, journal.Restore:
		return TopicHouse
	}
	return TopicHouse
}

// Mark notes that topics may have changed and wakes the hub.
func (h *Hub[S]) Mark(topics ...string) {
	h.mu.Lock()
	for _, t := range topics {
		h.dirty[t] = true
	}
	h.mu.Unlock()
	h.poke()
}

// Poke wakes the hub's goroutine to run an update.
func (h *Hub[S]) Poke() {
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

func (h *Hub[S]) poke() { h.Poke() }

// RereadTopics returns the topics marked on the n-th reread tick.
func RereadTopics(n int, rereadEvery time.Duration) []string {
	if n%int(time.Second/rereadEvery) == 0 {
		return []string{TopicStrips, TopicPresence, TopicHouse, TopicHealth}
	}
	return nil
}

// Run updates whenever something is marked and drives periodic rereads.
func (h *Hub[S]) Run(ctx context.Context) error {
	tick := h.Timers.Every(h.RereadEvery)
	defer tick.Stop()
	for n := 0; ; {
		select {
		case <-ctx.Done():
			return nil
		case <-h.wake:
		case <-tick.C():
			n++
			if h.Reread != nil {
				h.Reread()
			}
			if ts := RereadTopics(n, h.RereadEvery); len(ts) > 0 {
				if h.EverySecond != nil {
					h.EverySecond()
				}
				if h.HealthWatchers.Load() == 0 {
					ts = slices.DeleteFunc(ts, func(t string) bool { return t == TopicHealth })
				}
				h.Mark(ts...)
				<-h.wake
			}
		}
		h.Update()
	}
}

// Update builds dirty topics and publishes a new version if anything changed.
func (h *Hub[S]) Update() uint64 {
	h.updating.Lock()
	defer h.updating.Unlock()
	h.mu.Lock()
	dirty, entries := h.dirty, h.entries
	h.dirty, h.entries = map[string]bool{}, nil
	before := append(h.carry, h.pending...)
	h.carry, h.pending = nil, nil
	for _, t := range before {
		for _, tp := range TouchTopics(t.Things) {
			dirty[tp] = true
		}
	}
	allMine := h.allMine || dirty[TopicHouse] || dirty[TopicDimmers] || dirty[TopicLooks]
	dirtyMine := h.dirtyMine
	h.allMine = false
	if h.dirtyMine != nil {
		h.dirtyMine = map[S]bool{}
	}
	build, screens := h.privBuild, h.screens
	h.mu.Unlock()

	gen := h.gen()
	built := map[string]json.RawMessage{}
	for _, t := range KnownTopics {
		if !dirty[t] {
			continue
		}
		if t == TopicSchedule && h.ScheduleWatchers.Load() == 0 {
			continue
		}
		raw, err := json.Marshal(h.build(t))
		if err != nil {
			continue
		}
		built[t] = raw
	}
	slices.SortFunc(entries, func(a, b journal.Entry) int { return int(a.Seq) - int(b.Seq) })
	var mine map[S]json.RawMessage
	var live map[S]bool
	if build != nil && (allMine || len(dirtyMine) > 0) {
		mine, live = map[S]json.RawMessage{}, map[S]bool{}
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
	var mineChanged []S
	for s, raw := range mine {
		if old, ok := h.mine[s]; !ok || !bytes.Equal(old.raw, raw) {
			mineChanged = append(mineChanged, s)
		}
	}
	if allMine && live != nil {
		for s := range h.mine {
			if !live[s] {
				delete(h.mine, s)
			}
		}
	}
	during := h.pending
	h.pending = nil
	h.carry = slices.Clone(during)
	pending := append(before, during...)
	if len(h.carry) > 0 {
		defer h.poke()
	}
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
		h.changes = append(h.changes, wire.Change{V: h.v, At: e.At, By: h.src(e.By), What: string(e.What), IDs: ids, Text: e.Text})
	}
	if n := len(h.changes); n > keepChanges {
		h.changes = slices.Clone(h.changes[n-keepChanges:])
	}
	if f := h.Published.Load(); f != nil {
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

// TouchedAtLocked returns touches recorded at version v. Must only be called
// from within a Published callback (where the hub's lock is already held).
func (h *Hub[S]) TouchedAtLocked(v uint64) []wire.Touch {
	var out []wire.Touch
	for _, w := range h.touched {
		if w.V == v {
			out = append(out, w)
		}
	}
	return out
}

// HoldBuildUntilPending wraps the hub's topic builder once so the next build
// of topic blocks (signaling holding) until at least one Touch is pending.
// Used by tests to exercise writes arriving mid-build.
func (h *Hub[S]) HoldBuildUntilPending(topic string) <-chan struct{} {
	holding := make(chan struct{})
	h.updating.Lock()
	orig := h.build
	hold := true
	h.build = func(tp string) any {
		if tp == topic && hold {
			hold = false
			close(holding)
			for {
				h.mu.Lock()
				n := len(h.pending)
				h.mu.Unlock()
				if n > 0 {
					break
				}
				<-h.wake
			}
		}
		return orig(tp)
	}
	h.updating.Unlock()
	select {
	case <-h.wake:
	default:
	}
	return holding
}

// Version returns the last published version.
func (h *Hub[S]) Version() uint64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.v
}

// WaitReady returns a channel closed at the next publish.
func (h *Hub[S]) WaitReady() <-chan struct{} {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.ready
}

// Sent tracks the last version and per-topic versions delivered to one socket.
type Sent[S comparable] struct {
	V      uint64
	Topics map[string]uint64
	Sess   S
}

// FirstInfo is what only a socket's first state message carries.
type FirstInfo struct {
	Session, Screen string
	Seq             uint64
}

// Message returns the JSON state message bringing s up to date on watched topics.
func (h *Hub[S]) Message(s *Sent[S], watched []string, epoch uint64, first *FirstInfo) []byte {
	h.mu.Lock()
	defer h.mu.Unlock()
	var names []string
	for _, t := range KnownTopics {
		d, ok := h.topics[t]
		if ok && slices.Contains(watched, t) && (first != nil || d.v > s.Topics[t]) {
			names = append(names, t)
		}
	}
	var zero S
	mine, hasMine := h.mine[s.Sess]
	if s.Sess != zero && hasMine && slices.Contains(watched, TopicMine) && (first != nil || mine.v > s.Topics[TopicMine]) {
		names = append(names, TopicMine)
	}
	var changes []wire.Change
	var touched []wire.Touch
	gap := false
	if first == nil {
		i, _ := slices.BinarySearchFunc(h.changes, s.V+1, func(c wire.Change, v uint64) int { return int(c.V) - int(v) })
		changes = h.changes[i:]
		j, _ := slices.BinarySearchFunc(h.touched, s.V+1, func(t wire.Touch, v uint64) int { return int(t.V) - int(v) })
		touched = h.touched[j:]
		gap = h.dropped > s.V
	}
	if first == nil && len(names) == 0 && len(changes) == 0 && len(touched) == 0 && !gap {
		s.V = h.v
		return nil
	}
	var b bytes.Buffer
	b.WriteString(`{"type":"state","v":`)
	b.WriteString(strconv.FormatUint(h.v, 10))
	b.WriteString(`,"gen":`)
	gen := uint64(0)
	if d, ok := h.topics[TopicServer]; ok {
		gen = d.gen
	}
	b.WriteString(strconv.FormatUint(gen, 10))
	b.WriteString(`,"epoch":`)
	b.WriteString(strconv.FormatUint(epoch, 10))
	if first != nil {
		b.WriteString(`,"first":true,"session":`)
		writeString(&b, first.Session)
		b.WriteString(`,"screen":`)
		writeString(&b, first.Screen)
		if first.Seq > 0 {
			b.WriteString(`,"seq":`)
			b.WriteString(strconv.FormatUint(first.Seq, 10))
		}
	}
	b.WriteString(`,"topics":{`)
	for i, t := range names {
		if i > 0 {
			b.WriteByte(',')
		}
		d := h.topics[t]
		if t == TopicMine {
			d = mine
		}
		writeString(&b, t)
		b.WriteByte(':')
		b.Write(d.raw)
		s.Topics[t] = d.v
	}
	b.WriteString(`},"changes":`)
	if changes == nil {
		changes = []wire.Change{}
	}
	raw, _ := json.Marshal(changes)
	b.Write(raw)
	b.WriteString(`,"touched":`)
	if touched == nil {
		touched = []wire.Touch{}
	}
	raw, _ = json.Marshal(touched)
	b.Write(raw)
	if gap {
		b.WriteString(`,"gap":true`)
	}
	b.WriteByte('}')
	s.V = h.v
	return b.Bytes()
}

func writeString(b *bytes.Buffer, s string) {
	raw, _ := json.Marshal(s)
	b.Write(raw)
}
