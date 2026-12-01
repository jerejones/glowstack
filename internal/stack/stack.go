// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package stack is the ordered list of active layers: push, edit in place,
// remove with a fade-out, lifetimes, and persistence to state.json.
//
// Every change names who made it (a journal.By). The stack keeps, per
// layer, who changed it last and when, and tells OnEvent listeners what
// each change did and who did it. A lifetime ending is journal.Timer's.
//
// The stack stores layers as the API describes them (the place: a target
// area, or a set of areas less some; effect or preset; raw params). It knows nothing about pixels or effects; the engine
// resolves layers into render layers and checks them through Validate.
package stack

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
	"github.com/jerejones/glowstack/internal/units"
)

// Owners. A WLED device owns its segments' layers as
// "wled-device:<zone>/<segment>".
const (
	OwnerAPI         = "api"
	OwnerCLI         = "cli"
	OwnerScreen      = "screen" // a screen of the new interface
	OwnerCalibration = "calibration"
	OwnerSchedule    = "schedule" // a timed look (slice E8)
	OwnerWLEDPrefix  = "wled-device:"
)

// WLEDOwner returns the owner string for a WLED device segment.
func WLEDOwner(zone string, segment int) string {
	return OwnerWLEDPrefix + zone + "/" + strconv.Itoa(segment)
}

// Layer is one stack entry as stored and as the API sees it.
type Layer struct {
	Name  string `json:"name,omitempty"` // display name retained when a library edit detaches a preset
	ID    string `json:"id"`
	Owner string `json:"owner,omitempty"`
	// Target, Targets and Except are where the layer is: its place. A
	// place that is one area with nothing taken off is Target alone, as
	// before places were sets. Any other place is Targets (area ids, in
	// order) less Except (area ids), and Target is the first of Targets, so
	// a reader that knows only Target still sees a real area. Its pixels
	// are the union of Targets less the union of Except. Change a place
	// with SetPlace, SetTarget, AddArea or TakeOffArea, which keep that
	// form. Like Params, treat the slices as immutable: the stack copies
	// them on the way in, and readers share them.
	Target  string   `json:"target"`
	Targets []string `json:"targets,omitempty"`
	Except  []string `json:"except,omitempty"`
	Effect  string   `json:"effect,omitempty"` // effect id; or
	Preset  string   `json:"preset,omitempty"` // preset id, with Params as overrides
	// Params holds effect params and the common params (mapping, blend,
	// opacity, brightness, fade_in, …) as raw values. Treat it as
	// immutable: Edit replaces it rather than changing it in place.
	Params   map[string]any `json:"params,omitempty"`
	Lifetime Lifetime       `json:"lifetime,omitzero"`
	Seed     uint64         `json:"seed"`
	Created  time.Time      `json:"created"`
	Updated  time.Time      `json:"updated"`
	// Revision identifies a mutation independently of clock precision.
	Revision uint64 `json:"-"`
	// Key is the layer's place in the order, a key it keeps (keys.go).
	// The stack sets it; it is not saved (a restart numbers the layers in
	// order) and is not in the layer's JSON.
	Key Key `json:"-"`
	// Ephemeral layers are never written to state.json, so they don't
	// survive a restart (calibration's layers).
	Ephemeral bool `json:"ephemeral,omitempty"`
	// ResolvedFades is filled by Validate after preset expansion. A negative
	// duration uses the stack default. It is recalculated on every change
	// and restore, so persisted Params remain the caller's overrides.
	ResolvedFades *Fades `json:"-"`
	// ChangedBy and ChangedAt are who last pushed, edited or put back the
	// layer, and when. The stack sets them; whatever a caller passes is
	// replaced. They're kept in state.json beside the layer (as
	// changed_by and changed_at), not in the layer's own JSON, so the API's
	// layer replies are unchanged.
	ChangedBy journal.By `json:"-"`
	ChangedAt time.Time  `json:"-"`
	// Phase keeps the layer's patterns where they were when one of its
	// speeds (or other rates) changed while it was on: a clock.Anchor per
	// parameter path. The stack sets it through Reanchor on every Edit and
	// Reinstate; a pushed layer starts without. Like ChangedBy it is saved
	// beside the layer in state.json (as phase), not in its own JSON.
	// Treat the map as immutable.
	Phase clock.Anchors `json:"-"`
	// Base is the saved look a layer that names one (Preset) was put on
	// with: its pattern and settings as they were then, which the layer's
	// own Params override. The layer owns it: what it shows never follows
	// a later change to that look in the library, and only a layer given a
	// look anew (pushed, or Preset changed) is given its base (Fill). Like
	// ChangedBy it is saved beside the layer in state.json (as base), not
	// in its own JSON. Treat it as immutable.
	Base *Base `json:"-"`
	// Timed, on a layer a timed look put on (slice E8), says which and
	// the end the schedule gave it. When the layer's lifetime ends at
	// that moment, the end is the schedule's (journal.Schedule); a
	// lifetime someone has changed since ends as the timer's. Like Base it
	// is saved beside the layer in state.json (as timed), not in its own
	// JSON.
	Timed *Timed `json:"-"`
	// Show is, for a layer that plays a show (its pattern, or its look's),
	// the show as the layer was given it: the show and every show it
	// contains (slice E9b). The layer owns it as it owns its Base: saving,
	// changing or deleting the show in the app, or a reload, never changes
	// what a layer that is on plays; only a layer given the show anew (put
	// on, or given another look or pattern) is given the show as it is now
	// (Pin). Saved beside the layer in state.json (as show). Treat it as
	// immutable.
	Show *ShowCopy `json:"-"`
}

// ShowCopy is a show as a layer was given it (Layer.Show).
type ShowCopy struct {
	// Effect is the show's id, and Version its version
	// (effects.ShowVersion): the layer plays the registered show of that
	// id while it has this version, and a show built from Shows otherwise.
	Effect  string `json:"effect"`
	Version string `json:"version"`
	// Shows are the show and every show it contains.
	Shows []config.Show `json:"shows"`
}

// Timed is a timed look's mark on the layer it put on (Layer.Timed).
type Timed struct {
	Entry  string    `json:"entry"`
	Starts time.Time `json:"starts"`
	Ends   time.Time `json:"ends"`
}

// endedBy is who a layer's lifetime ending at t is recorded as: the
// schedule that set that end, or the timer.
func endedBy(l Layer, t time.Time) journal.By {
	if l.Timed != nil && l.Timed.Ends.Equal(t) {
		return journal.ScheduleOf(l.Timed.Entry)
	}
	return journal.Timer
}

// Base is a saved look as a layer was given it (Layer.Base).
type Base struct {
	Preset string         `json:"preset"`
	Name   string         `json:"name,omitempty"`
	Effect string         `json:"effect"`
	Params map[string]any `json:"params,omitempty"`
}

// Lifetime says when a layer removes itself. The zero value means "until
// removed".
type Lifetime struct {
	For   units.Duration `json:"for,omitzero"`   // from Created
	Until time.Time      `json:"until,omitzero"` // wall-clock time
}

// Expires returns when a layer with this lifetime, created at created,
// expires, and false if it never does.
func (lt Lifetime) Expires(created time.Time) (time.Time, bool) {
	var t time.Time
	if lt.For > 0 {
		t = created.Add(time.Duration(lt.For))
	}
	if !lt.Until.IsZero() && (t.IsZero() || lt.Until.Before(t)) {
		t = lt.Until
	}
	return t, !t.IsZero()
}

// Active is a layer as rendered this frame.
type Active struct {
	Layer
	// Fade is the fade-in/fade-out level, 0–1. It multiplies opacity.
	Fade float32
	// Removing is true while the layer fades out after removal.
	Removing bool
}

// Fades holds the default fade durations (glowstack.yaml `fade`).
type Fades struct{ In, Out time.Duration }

// Event is one change to the stack, told to OnEvent listeners.
type Event struct {
	// Version is the stack's version after the change.
	Version uint64
	At      time.Time
	By      journal.By
	What    journal.What
	// Layers are the layers the change put on, changed or put back, as
	// they are after it (bottom first).
	Layers []Layer
	// Was is, for an Edit, the layer as it was before (aligned with
	// Layers), so a listener can tell what changed (a place, say) and undo
	// it. For a Reinstate it is the same for each layer that was on, and
	// a zero Layer for one that was off. Other changes leave it nil.
	Was []Layer
	// Off are the layers the change took off, as they were (bottom
	// first), and Places says where each one was, so it can be put back.
	Off    []Layer
	Places []Place
	// Reordered is set when the change moved a layer that stayed on, or
	// was put back, out of its key's place: it was given a new Key.
	Reordered bool
}

// Place is where a live layer is in the stack, for putting it back there
// (PutBack). Over is the id of the live layer directly beneath it, ""
// if it was at the bottom. Index is how many live layers were beneath it,
// used when Over is no longer on the stack.
type Place struct {
	Over  string
	Index int
}

// ErrNotFound is returned for an unknown layer id.
var ErrNotFound = errors.New("no such layer")

type entry struct {
	Layer
	shown     time.Time // fade-in starts here (creation, or restore)
	removedAt time.Time // zero while live
	fadeIn    time.Duration
	fadeOut   time.Duration
	fromFade  float32 // fade level when removal started
}

// lock locks the stack, telling Contended first when it must wait.
func (s *Stack) lock() {
	if s.mu.TryLock() {
		return
	}
	if f := s.Contended.Load(); f != nil {
		(*f)()
	}
	s.mu.Lock()
}

// Stack is the layer stack. It's safe for concurrent use.
type Stack struct {
	// Contended, when set (tests), is told each time a caller finds the
	// stack locked (a transaction, another writer) and waits for it. It
	// runs on the caller's goroutine, which may hold other locks (the
	// app's dimmers), so it must only take note: never block, use the
	// stack, or panic.
	Contended atomic.Pointer[func()]

	mu       sync.Mutex
	clock    clock.Source
	fades    Fades
	entries  []*entry // bottom first
	nextID   int
	keys     keyGen // gives the layers' order keys
	version  uint64
	onChange []func()
	onEvent  []func(Event)

	// Validate, if set, checks a layer before it's pushed, edited or
	// restored. The engine sets it.
	Validate func(*Layer) error

	// Reanchor, if set, sets l.Phase so that a live layer changing from
	// was to l at now keeps its patterns where they are (clock.Anchor).
	// Edit and Reinstate call it once the change has passed Validate. The
	// engine provides it; without it a change of speed moves the pattern
	// as it always did.
	Reanchor func(was Layer, l *Layer, now time.Time)

	// Fill, if set, gives a layer that names a saved look and has no base
	// for it (pushed, put back without one, given another look, or
	// restored from a state.json written before bases) its base, from the
	// library as it is now. It runs before Validate. A layer that names no
	// look has none.
	Fill func(*Layer) error

	// Pin, if set, gives a layer that plays a show its own copy of it
	// (Layer.Show), after Fill, on every check. fresh says the layer was
	// just given its look; a layer that keeps its look and its pattern
	// keeps its copy.
	Pin func(l *Layer, fresh bool) error

	// Watch, if set, is told of every change someone made (each Event),
	// with the stack's lock held, at the one point every change passes
	// (changed, and Tx.Commit): before any listener and before anyone else
	// can change the stack. It must be quick and must not use the stack.
	// The UI's undo marks the steps a change overlaps here (decision F5a.12).
	Watch func(Event)

	// ListenerPanicked, if set, is told of a listener that panicked. The
	// change it was told of is made all the same, and the other listeners
	// are told.
	ListenerPanicked func(any)

	// drawn is the clock the layers are drawn on, when it isn't the
	// stack's own (SetDrawnClock).
	drawn clock.Source
}

// SetDrawnClock says the stack's layers are drawn on c rather than on the
// stack's own clock: the preview stack, drawn on the live map's preview
// clock, which can be paused and moved. Reanchor is then told c's time, so
// a change of speed keeps the pattern where it is as drawn. Lifetimes and
// fades still run on the stack's own clock.
func (s *Stack) SetDrawnClock(c clock.Source) {
	s.lock()
	s.drawn = c
	s.mu.Unlock()
}

// drawnNow is now on the clock the layers are drawn on. The lock is held.
func (s *Stack) drawnNow(now time.Time) time.Time {
	if s.drawn != nil {
		return s.drawn.Now()
	}
	return now
}

// New returns an empty stack.
func New(src clock.Source, fades Fades) *Stack {
	return &Stack{clock: src, fades: fades, nextID: 1}
}

// OnChange registers fn to run (without the lock held) after every change
// that should be persisted.
func (s *Stack) OnChange(fn func()) {
	s.lock()
	s.onChange = append(s.onChange, fn)
	s.mu.Unlock()
}

// Version increases on every change, including fades finishing.
func (s *Stack) Version() uint64 {
	s.lock()
	defer s.mu.Unlock()
	return s.version
}

// OnEvent registers fn to run (without the lock held) after every change
// someone made, with what it did and who did it. Fades finishing bump the
// version but are not events. fn may run on the frame loop (a lifetime
// ending), so it must be quick.
func (s *Stack) OnEvent(fn func(Event)) {
	s.lock()
	s.onEvent = append(s.onEvent, fn)
	s.mu.Unlock()
}

// changed bumps the version and tells the listeners, with the lock
// released for the calls. ev is nil for changes nobody made (a fade-out
// finishing).
func (s *Stack) changed(ev *Event) {
	if ev != nil && s.Watch != nil {
		s.Watch(*ev)
	}
	s.version++
	fns := slices.Clone(s.onChange)
	var evs []func(Event)
	if ev != nil {
		ev.Version = s.version
		evs = slices.Clone(s.onEvent)
	}
	s.mu.Unlock()
	for _, fn := range fns {
		s.tell(fn)
	}
	for _, fn := range evs {
		s.tell(func() { fn(*ev) })
	}
	s.lock()
}

func (s *Stack) event(by journal.By, what journal.What, now time.Time, layers ...Layer) *Event {
	return &Event{At: now, By: by, What: what, Layers: layers}
}

// placeOf returns where entry i is among the live layers.
func (s *Stack) placeOf(i int) Place { return placeIn(s.entries, i) }

// placeIn returns where entries[i] is among the live layers.
func placeIn(entries []*entry, i int) Place {
	var p Place
	for _, e := range entries[:i] {
		if e.removedAt.IsZero() {
			p.Over = e.ID
			p.Index++
		}
	}
	return p
}

// PlaceOf returns where the live layer id is, and false if it isn't on
// the stack.
func (s *Stack) PlaceOf(id string) (Place, bool) {
	s.lock()
	defer s.mu.Unlock()
	i := s.find(id)
	if i < 0 {
		return Place{}, false
	}
	return s.placeOf(i), true
}

// Push puts a new layer on top and returns it with its id, seed and times
// filled in. A caller-chosen id must be unused.
func (s *Stack) Push(by journal.By, l Layer) (Layer, error) {
	var out Layer
	err := s.one(func(tx *Tx) (err error) { out, err = tx.Push(by, l); return err })
	return out, err
}

// PutBack puts a layer that was taken off back on the stack at place p,
// exactly as it was: its id, owner, seed, creation time, lifetime and
// parameters. It goes directly above p.Over if that layer is still on the
// stack, otherwise above p.Index live layers (or on top, if there are
// fewer). If the layer is still fading out it is replaced, and fades in
// again. Its id must not be live. Undo uses it to take back a take-off.
func (s *Stack) PutBack(by journal.By, l Layer, p Place) (Layer, error) {
	var out Layer
	err := s.one(func(tx *Tx) (err error) { out, err = tx.PutBack(by, l, p); return err })
	return out, err
}

// Edit changes a live layer in place, keeping its position, id, owner,
// seed and creation time (so a pattern keeps its phase). fn gets a copy to
// change (with its own Params map). Its place may change too: SetPlace,
// AddArea and TakeOffArea keep the stored form.
//
// If fn leaves the place empty (no area, or areas taken off that leave
// none of its pixels), the layer is taken off instead, as Remove does: the
// event is a take-off, and Edit returns the layer as it was with
// ErrTakenOff.
func (s *Stack) Edit(by journal.By, id string, fn func(*Layer)) (Layer, error) {
	var out Layer
	var off error
	err := s.one(func(tx *Tx) error {
		var err error
		out, _, err = tx.Edit(by, id, fn)
		if errors.Is(err, ErrTakenOff) {
			off = err
			return nil
		}
		return err
	})
	if err == nil {
		err = off
	}
	return out, err
}

// Remove starts a layer's fade-out. It disappears from Get and List at
// once and from frames when the fade ends.
func (s *Stack) Remove(by journal.By, id string) error {
	return s.one(func(tx *Tx) error { _, err := tx.Remove(by, id); return err })
}

// RemoveWithFade starts a layer's fade-out using fadeOut (when >= 0) instead
// of the layer's stored fade_out.
func (s *Stack) RemoveWithFade(by journal.By, id string, fadeOut time.Duration) error {
	return s.one(func(tx *Tx) error { _, err := tx.RemoveWithFade(by, id, fadeOut); return err })
}

// one makes one change as a transaction of its own.
func (s *Stack) one(fn func(*Tx) error) error {
	tx := s.Begin()
	if err := fn(tx); err != nil {
		tx.Abort()
		return err
	}
	notify, err := tx.Commit(nil)
	if err != nil {
		return err
	}
	notify()
	return nil
}

// Clear removes every layer (each fading out).
func (s *Stack) Clear(by journal.By) {
	s.ClearWithFade(by, -1)
}

// ClearWithFade removes every layer, overriding each layer's fade-out duration
// when fadeOut >= 0 (negative keeps each layer's stored fade_out).
func (s *Stack) ClearWithFade(by journal.By, fadeOut time.Duration) {
	s.lock()
	defer s.mu.Unlock()
	now := s.clock.Now()
	ev := s.event(by, journal.TakeOffAll, now)
	for i, e := range s.entries {
		if e.removedAt.IsZero() {
			ev.Off = append(ev.Off, e.Layer)
			ev.Places = append(ev.Places, s.placeOf(i))
		}
	}
	for _, e := range s.entries {
		if e.removedAt.IsZero() {
			if fadeOut >= 0 {
				e.fadeOut = fadeOut
			}
			s.remove(e, now)
		}
	}
	s.changed(ev)
}

// Prune drops live layers that check rejects, at once and without a
// fade (they can no longer be rendered), and returns a warning for each.
// A config reload uses it to drop layers whose area, effect, preset or
// mapping no longer exists.
func (s *Stack) Prune(by journal.By, check func(*Layer) error) (warnings []string) {
	s.lock()
	defer s.mu.Unlock()
	ev := s.event(by, journal.Drop, s.clock.Now())
	places := make([]Place, len(s.entries))
	for i := range s.entries {
		places[i] = s.placeOf(i)
	}
	kept := s.entries[:0]
	for i, e := range s.entries {
		if e.removedAt.IsZero() {
			if err := check(&e.Layer); err != nil {
				warnings = append(warnings, fmt.Sprintf("layer %q: %v; dropped", e.ID, err))
				ev.Off = append(ev.Off, e.Layer)
				ev.Places = append(ev.Places, places[i])
				continue
			}
		}
		kept = append(kept, e)
	}
	clear(s.entries[len(kept):])
	s.entries = kept
	if len(warnings) > 0 {
		s.changed(ev)
	}
	return warnings
}

// Rebase lets fn re-anchor each live layer (Layer.Phase) after
// something other than a change to the layer made it resolve differently:
// a config reload that changed a look's speed in the library. fn reports
// whether it changed the layer's anchors. Nobody made the change, so no
// event is sent and who changed the layer last stays; it is saved.
func (s *Stack) Rebase(fn func(l *Layer, now time.Time) bool) {
	s.lock()
	defer s.mu.Unlock()
	now := s.drawnNow(s.clock.Now())
	changed := false
	for _, e := range s.entries {
		if !e.removedAt.IsZero() {
			continue
		}
		l := e.Layer
		if fn(&l, now) {
			e.Phase, e.Base = l.Phase, l.Base
			e.Revision = s.version + 1
			changed = true
		}
	}
	if changed {
		s.changed(nil)
	}
}

// SetFades changes the default fade durations for layers that don't set
// their own. Layers already on the stack keep theirs until edited.
func (s *Stack) SetFades(f Fades) {
	s.lock()
	s.fades = f
	s.mu.Unlock()
}

func (s *Stack) remove(e *entry, now time.Time) {
	e.fromFade = e.fade(now)
	e.removedAt = now
}

// Get returns a live layer.
func (s *Stack) Get(id string) (Layer, bool) {
	s.lock()
	defer s.mu.Unlock()
	if i := s.find(id); i >= 0 {
		return s.entries[i].Layer, true
	}
	return Layer{}, false
}

// List returns the live layers, top first.
func (s *Stack) List() []Layer {
	s.lock()
	defer s.mu.Unlock()
	var out []Layer
	for _, e := range slices.Backward(s.entries) {
		if e.removedAt.IsZero() {
			out = append(out, e.Layer)
		}
	}
	return out
}

// Len is the number of live layers.
func (s *Stack) Len() int {
	s.lock()
	defer s.mu.Unlock()
	n := 0
	for _, e := range s.entries {
		if e.removedAt.IsZero() {
			n++
		}
	}
	return n
}

// ByOwner returns the live layers with the given owner, top first.
func (s *Stack) ByOwner(owner string) []Layer {
	var out []Layer
	for _, l := range s.List() {
		if l.Owner == owner {
			out = append(out, l)
		}
	}
	return out
}

// Frame expires layers whose lifetime has ended, drops finished fade-outs
// and appends the layers to render at now, top first, to dst.
func (s *Stack) Frame(now time.Time, dst []Active) []Active {
	out, _ := s.FrameVersion(now, dst)
	return out
}

// FrameVersion is Frame, and the stack's version the active layers are
// of: read with them, under the one lock.
func (s *Stack) FrameVersion(now time.Time, dst []Active) ([]Active, uint64) {
	s.lock()
	defer s.mu.Unlock()
	changed := false
	// One event per source: the timer's, and each timed look's
	// (endedBy), in the order their first layer is found.
	var expired []*Event
	for i, e := range s.entries {
		if e.removedAt.IsZero() {
			if t, ok := e.Lifetime.Expires(e.Created); ok && !now.Before(t) {
				by := endedBy(e.Layer, t)
				j := slices.IndexFunc(expired, func(ev *Event) bool { return ev.By == by })
				if j < 0 {
					expired = append(expired, s.event(by, journal.Expire, now))
					j = len(expired) - 1
				}
				expired[j].Off = append(expired[j].Off, e.Layer)
				expired[j].Places = append(expired[j].Places, s.placeOf(i))
			}
		}
	}
	kept := s.entries[:0]
	for _, e := range s.entries {
		if e.removedAt.IsZero() {
			if t, ok := e.Lifetime.Expires(e.Created); ok && !now.Before(t) {
				s.remove(e, t)
				changed = true
			}
		}
		if !e.removedAt.IsZero() && e.fade(now) <= 0 {
			changed = true
			continue
		}
		kept = append(kept, e)
	}
	clear(s.entries[len(kept):])
	s.entries = kept
	for _, e := range slices.Backward(s.entries) {
		dst = append(dst, Active{Layer: e.Layer, Fade: e.fade(now), Removing: !e.removedAt.IsZero()})
	}
	ver := s.version
	if changed {
		// What changed bumps it by one per event (one when only a fade
		// ended).
		if len(expired) == 0 {
			ver++
			s.changed(nil)
		}
		for _, ev := range expired {
			ver++
			s.changed(ev)
		}
	}
	return dst, ver
}

func (e *entry) fade(now time.Time) float32 {
	in := ramp(now.Sub(e.shown), e.fadeIn)
	if e.removedAt.IsZero() {
		return in
	}
	out := e.fromFade * (1 - ramp(now.Sub(e.removedAt), e.fadeOut))
	return min(in, out)
}

// ramp is elapsed/d clamped to 0–1 (1 when d is 0).
func ramp(elapsed, d time.Duration) float32 {
	if d <= 0 || elapsed >= d {
		return 1
	}
	if elapsed <= 0 {
		return 0
	}
	return float32(elapsed.Seconds() / d.Seconds())
}

// Held reports whether someone holds the stack's lock now (tests). It
// takes it for no longer than a moment.
func (s *Stack) Held() bool {
	if !s.mu.TryLock() {
		return true
	}
	s.mu.Unlock()
	return false
}

// hasID includes removed layers until their fade-out has finished.
func (s *Stack) hasID(id string) bool { return hasIDIn(s.entries, id) }

func (s *Stack) find(id string) int { return findIn(s.entries, id) }

func hasIDIn(entries []*entry, id string) bool {
	return slices.ContainsFunc(entries, func(e *entry) bool { return e.ID == id })
}

// findIn is the index of the live layer id in entries, or -1.
func findIn(entries []*entry, id string) int {
	return slices.IndexFunc(entries, func(e *entry) bool { return e.ID == id && e.removedAt.IsZero() })
}

func (s *Stack) check(l *Layer, now time.Time) error {
	l.ResolvedFades = nil
	if err := checkPlace(l); err != nil {
		return err
	}
	if (l.Effect == "") == (l.Preset == "") {
		return errors.New("layer needs exactly one of effect or preset")
	}
	fresh := false
	switch {
	case l.Preset == "":
		l.Base = nil
	case l.Base == nil || l.Base.Preset != l.Preset:
		if s.Fill != nil {
			if err := s.Fill(l); err != nil {
				return err
			}
		}
		fresh = true
	}
	if s.Pin != nil {
		if err := s.Pin(l, fresh); err != nil {
			return err
		}
	}
	if l.Lifetime.For < 0 {
		return errors.New("lifetime must be positive")
	}
	if t, ok := l.Lifetime.Expires(l.Created); ok && !t.After(now) {
		return fmt.Errorf("lifetime already ended at %s", t.Format(time.RFC3339))
	}
	if s.Validate != nil {
		return s.Validate(l)
	}
	return nil
}

// setFades reads fade_in and fade_out from the layer's params, falling
// back to the stack defaults.
func (s *Stack) setFades(e *entry) error {
	var err error
	if e.fadeIn, err = durationParam(e.Params, "fade_in", s.fades.In); err != nil {
		return err
	}
	e.fadeOut, err = durationParam(e.Params, "fade_out", s.fades.Out)
	if err != nil {
		return err
	}
	if f := e.ResolvedFades; f != nil {
		if f.In >= 0 {
			e.fadeIn = f.In
		}
		if f.Out >= 0 {
			e.fadeOut = f.Out
		}
	}
	return nil
}

func durationParam(params map[string]any, name string, def time.Duration) (time.Duration, error) {
	v, ok := params[name]
	if !ok || v == nil {
		return def, nil
	}
	var d time.Duration
	switch v := v.(type) {
	case string:
		u, err := units.ParseDuration(v)
		if err != nil {
			return 0, fmt.Errorf("%s: %w", name, err)
		}
		d = time.Duration(u)
	case float64:
		d = time.Duration(v * float64(time.Second))
	case int:
		d = time.Duration(v) * time.Second
	default:
		return 0, fmt.Errorf("%s: want a duration such as \"2s\", got %v", name, v)
	}
	if d < 0 {
		return 0, fmt.Errorf("%s: negative duration", name)
	}
	return d, nil
}

// WithLock runs fn while holding the stack's lock, without cloning the
// layer slice as Begin does. Keep fn short and memory-only.
func (s *Stack) WithLock(fn func()) {
	s.lock()
	defer s.mu.Unlock()
	fn()
}

// MergeParams returns a new parameter map copying base and applying
// overrides. A nil override deletes that key so it falls back to its default.
func MergeParams(base, overrides map[string]any) map[string]any {
	params := maps.Clone(base)
	if params == nil {
		params = map[string]any{}
	}
	for k, v := range overrides {
		if v == nil {
			delete(params, k)
		} else {
			params[k] = v
		}
	}
	return params
}

// Clone returns a copy of l with its mutable slices, maps and owned
// sub-structs cloned so mutating the copy cannot alias stored state.
func (l Layer) Clone() Layer {
	l.Params = cloneParams(l.Params)
	l.Targets = slices.Clone(l.Targets)
	l.Except = slices.Clone(l.Except)
	if l.Phase != nil {
		l.Phase = maps.Clone(l.Phase)
	}
	if l.ResolvedFades != nil {
		f := *l.ResolvedFades
		l.ResolvedFades = &f
	}
	if l.Base != nil {
		b := *l.Base
		b.Params = cloneParams(b.Params)
		l.Base = &b
	}
	if l.Timed != nil {
		t := *l.Timed
		l.Timed = &t
	}
	if l.Show != nil {
		sc := *l.Show
		sc.Shows = slices.Clone(sc.Shows)
		l.Show = &sc
	}
	return l
}

// cloneParams copies the raw YAML/JSON tree, so editing a nested list or
// mapping cannot mutate an active layer before validation succeeds.
func cloneParams(params map[string]any) map[string]any {
	if params == nil {
		return nil
	}
	out := make(map[string]any, len(params))
	for k, v := range params {
		out[k] = cloneParam(v)
	}
	return out
}

func cloneParam(v any) any {
	switch v := v.(type) {
	case map[string]any:
		return cloneParams(v)
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = cloneParam(item)
		}
		return out
	default:
		return v
	}
}

// SchemaVersion is the state.json schema.
const SchemaVersion = 1

// StateFile is the stack's file in the data folder.
const StateFile = config.StateFileName

// state is state.json: the live layers, bottom first.
type state struct {
	Schema int          `json:"schema"`
	Layers []savedLayer `json:"layers"`
}

// savedLayer is a layer in state.json: the layer's own fields, and beside
// them who changed it last. Older binaries ignore the extra fields, so the
// schema number stays 1.
type savedLayer struct {
	Layer
	ChangedBy *journal.By   `json:"changed_by,omitempty"`
	ChangedAt *time.Time    `json:"changed_at,omitempty"`
	Phase     clock.Anchors `json:"phase,omitempty"`
	Base      *Base         `json:"base,omitempty"`
	Timed     *Timed        `json:"timed,omitempty"`
	Show      *ShowCopy     `json:"show,omitempty"`
}

func toSaved(l Layer) savedLayer {
	out := savedLayer{Layer: l, Phase: l.Phase, Base: l.Base, Timed: l.Timed, Show: l.Show}
	if !l.ChangedBy.IsZero() {
		by := l.ChangedBy
		out.ChangedBy = &by
	}
	if !l.ChangedAt.IsZero() {
		at := l.ChangedAt
		out.ChangedAt = &at
	}
	return out
}

func (sl savedLayer) layer() Layer {
	l := sl.Layer
	l.ChangedBy, l.ChangedAt = journal.By{}, time.Time{}
	l.Phase, l.Base, l.Timed, l.Show = sl.Phase, sl.Base, sl.Timed, sl.Show
	if sl.ChangedBy != nil {
		l.ChangedBy = *sl.ChangedBy
	}
	if sl.ChangedAt != nil {
		l.ChangedAt = *sl.ChangedAt
	}
	return l
}

// Marshal returns the live stack as state.json. Layers fading out are left
// out: they're already gone as far as anyone is concerned.
func (s *Stack) Marshal() ([]byte, error) {
	s.lock()
	st := state{Schema: SchemaVersion, Layers: []savedLayer{}}
	for _, e := range s.entries {
		if e.removedAt.IsZero() && !e.Ephemeral {
			st.Layers = append(st.Layers, toSaved(e.Layer))
		}
	}
	s.mu.Unlock()
	return json.MarshalIndent(st, "", "  ")
}

// Restore replaces the stack with state.json's layers. Layers that no
// longer validate (say, their area was deleted from the config) or whose
// lifetime has ended are dropped with a warning. Restored layers fade in.
//
// Listeners are told of the restore (Restore, by journal.Start), then of
// what it dropped: Expire for lifetimes that ended while the program was
// off, Drop for the rest, each by journal.Start, with the place the layer
// would have had.
func (s *Stack) Restore(data []byte) (warnings []string, err error) {
	var st state
	if err := json.Unmarshal(data, &st); err != nil {
		return nil, fmt.Errorf("state: %w", err)
	}
	if st.Schema != SchemaVersion {
		return nil, fmt.Errorf("state: schema %d, want %d", st.Schema, SchemaVersion)
	}
	s.lock()
	defer s.mu.Unlock()
	now := s.clock.Now()
	s.entries = s.entries[:0]
	seen := map[string]bool{}
	var restored []Layer
	dropped := s.event(journal.Start, journal.Drop, now)
	expired := s.event(journal.Start, journal.Expire, now)
	drop := func(ev *Event, l Layer) {
		ev.Off = append(ev.Off, l)
		ev.Places = append(ev.Places, s.placeOf(len(s.entries)))
	}
	for _, sl := range st.Layers {
		l := sl.layer()
		if l.Ephemeral {
			continue // never saved; a hand-edited state.json may still have one
		}
		if seen[l.ID] || l.ID == "" {
			warnings = append(warnings, fmt.Sprintf("layer %q: duplicate or missing id; dropped", l.ID))
			continue
		}
		if t, ok := l.Lifetime.Expires(l.Created); ok && !t.After(now) {
			warnings = append(warnings, fmt.Sprintf("layer %q: lifetime already ended at %s; dropped", l.ID, t.Format(time.RFC3339)))
			drop(expired, l)
			continue
		}
		if err := s.check(&l, now); err != nil {
			warnings = append(warnings, fmt.Sprintf("layer %q: %v; dropped", l.ID, err))
			drop(dropped, l)
			continue
		}
		l.Revision = s.version + 1
		e := &entry{Layer: l, shown: now}
		if err := s.setFades(e); err != nil {
			warnings = append(warnings, fmt.Sprintf("layer %q: %v; dropped", l.ID, err))
			drop(dropped, l)
			continue
		}
		seen[l.ID] = true
		e.Key = s.keys.at(int64(len(s.entries) + 1))
		l.Key = e.Key
		s.entries = append(s.entries, e)
		restored = append(restored, l)
		if n, err := strconv.Atoi(l.ID); err == nil {
			s.nextID = max(s.nextID, n+1)
		}
	}
	s.changed(s.event(journal.Start, journal.Restore, now, restored...))
	for _, ev := range []*Event{expired, dropped} {
		if len(ev.Off) > 0 {
			s.changed(ev)
		}
	}
	return warnings, nil
}

// Snapshot returns the live layers that are saved (not the ephemeral ones),
// bottom first, exactly as they are: ids, seeds, times, order and their own
// copies of the parameters. Reinstate puts a snapshot back.
func (s *Stack) Snapshot() []Layer {
	s.lock()
	defer s.mu.Unlock()
	out := []Layer{}
	for _, e := range s.entries {
		if e.removedAt.IsZero() && !e.Ephemeral {
			out = append(out, e.Layer.Clone())
		}
	}
	return out
}

// Reinstate makes the live, saved layers exactly a snapshot's (bottom
// first): the same layers, order, targets, parameters, seeds and times. A
// layer that is still live keeps its place in its fade, so putting the
// stack back doesn't blink what never left; one that had been removed
// fades in again; live layers the snapshot doesn't have fade out, as Remove
// does. Ephemeral layers (calibration's) are not part of a snapshot and
// stay on top. A snapshot layer that no longer validates, or whose
// lifetime has ended, is dropped with a warning. It only changes the
// stack: like any other change, the frames that follow carry it.
//
// Only the layers it puts back or changes are by, now; a live layer that
// is already as the snapshot has it (it may move in the order) keeps who
// changed it last. The event lists those layers, and the ones it takes off
// with their places.
func (s *Stack) Reinstate(by journal.By, layers []Layer) (warnings []string) {
	s.lock()
	defer s.mu.Unlock()
	now := s.clock.Now()
	live := map[string]*entry{}
	places := map[string]Place{}
	for i, e := range s.entries {
		if e.removedAt.IsZero() && !e.Ephemeral {
			live[e.ID] = e
			places[e.ID] = s.placeOf(i)
		}
	}
	ev := s.event(by, journal.Reinstate, now)
	var kept, fading, ephemeral []*entry
	seen := map[string]bool{}
	for _, l := range layers {
		if l.Ephemeral || l.ID == "" || seen[l.ID] {
			continue
		}
		if old, ok := live[l.ID]; ok && sameLayer(old.Layer, l) {
			seen[l.ID] = true
			kept = append(kept, old)
			continue
		}
		if old, ok := live[l.ID]; ok {
			l.Key = old.Key // still on: its own key, wherever the snapshot has it
		}
		l.Params = cloneParams(l.Params)
		l.Targets, l.Except = slices.Clone(l.Targets), slices.Clone(l.Except)
		if err := s.check(&l, now); err != nil {
			warnings = append(warnings, fmt.Sprintf("layer %q: %v; dropped", l.ID, err))
			continue
		}
		l.Revision = s.version + 1
		l.ChangedBy, l.ChangedAt = by, now
		e := &entry{Layer: l, shown: now}
		if old, ok := live[l.ID]; ok {
			// Still on: the change keeps its patterns where they are,
			// as an Edit does.
			e.Layer.Phase = old.Phase
			if s.Reanchor != nil {
				s.Reanchor(old.Layer, &e.Layer, s.drawnNow(now))
			}
			next := *old
			next.Layer = e.Layer
			e = &next
		}
		if err := s.setFades(e); err != nil {
			warnings = append(warnings, fmt.Sprintf("layer %q: %v; dropped", l.ID, err))
			continue
		}
		seen[l.ID] = true
		kept = append(kept, e)
		ev.Layers = append(ev.Layers, e.Layer)
		var was Layer // none: it was off
		if old, ok := live[l.ID]; ok {
			was = old.Layer
		}
		ev.Was = append(ev.Was, was)
	}
	for _, e := range s.entries {
		switch {
		case !e.removedAt.IsZero():
			fading = append(fading, e)
		case e.Ephemeral:
			ephemeral = append(ephemeral, e)
		case !seen[e.ID]:
			ev.Off = append(ev.Off, e.Layer)
			ev.Places = append(ev.Places, places[e.ID])
			s.remove(e, now)
			fading = append(fading, e)
		}
	}
	// Layers on their way out draw beneath what is live, as they fade.
	ev.Reordered = s.keys.rekey(kept, live)
	for i := range ev.Layers {
		for _, e := range kept {
			if e.ID == ev.Layers[i].ID {
				ev.Layers[i].Key = e.Key
			}
		}
	}
	s.entries = append(append(fading, kept...), ephemeral...)
	s.changed(ev)
	return warnings
}

// sameLayer reports whether a live layer is already as a snapshot has it:
// the same look, place (the whole set), parameters, lifetime, owner, seed and times.
func sameLayer(a, b Layer) bool {
	return a.ID == b.ID && a.Name == b.Name && a.Owner == b.Owner && samePlace(a, b) &&
		a.Effect == b.Effect && a.Preset == b.Preset && a.Seed == b.Seed &&
		a.Lifetime.For == b.Lifetime.For && a.Lifetime.Until.Equal(b.Lifetime.Until) &&
		a.Created.Equal(b.Created) && a.Updated.Equal(b.Updated) && reflect.DeepEqual(a.Params, b.Params) &&
		reflect.DeepEqual(a.Base, b.Base) && reflect.DeepEqual(a.Timed, b.Timed) && a.Show.same(b.Show)
}

// same reports whether two copies are of the same show at the same
// version (or both none).
func (c *ShowCopy) same(o *ShowCopy) bool {
	if c == nil || o == nil {
		return c == o
	}
	return c.Effect == o.Effect && c.Version == o.Version
}

// Save writes state.json to st.
func (s *Stack) Save(st storage.Store) error {
	data, err := s.Marshal()
	if err != nil {
		return err
	}
	return st.Write(StateFile, data)
}

// Load restores state.json from st. A missing file is an empty stack.
func (s *Stack) Load(st storage.Store) (warnings []string, err error) {
	data, err := st.Read(StateFile)
	if storage.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return s.Restore(data)
}

// FreezePreset keeps the rendered specification of existing looks when their
// saved preset is edited/deleted. IDs, timing, fades and seeds stay intact.
func (s *Stack) FreezePreset(by journal.By, id, name string, expand func(*Layer) (string, map[string]any, error)) {
	s.lock()
	defer s.mu.Unlock()
	ev := s.event(by, journal.Change, s.clock.Now())
	changed := false
	for _, e := range s.entries {
		if e.Preset != id {
			continue
		}
		effect, params, err := expand(&e.Layer)
		if err != nil {
			continue
		}
		e.Effect, e.Params, e.Preset, e.Name, e.Base = effect, cloneParams(params), "", name, nil
		e.Revision = s.version + 1
		ev.Layers = append(ev.Layers, e.Layer)
		changed = true
	}
	if changed {
		s.changed(ev)
	}
}

// NeedsBases reports whether a state.json has a layer that names a saved
// look and has no base of its own (one written before bases). A file it
// can't decode is an error, not a file that needs nothing.
func NeedsBases(data []byte) (bool, error) {
	var st state
	if err := json.Unmarshal(data, &st); err != nil {
		return false, err
	}
	for _, sl := range st.Layers {
		if sl.Preset != "" && (sl.Base == nil || sl.Base.Preset != sl.Preset) {
			return true, nil
		}
	}
	return false, nil
}
