// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"maps"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// House is a change to the house made as one (decision F5a.11 in
// docs/architecture.md): its stack and its dimmers, read and changed as
// they are at the write. Change holds the dimmers' lock and the stack's
// lock (in that order, which no other path reverses) from the first read
// to the commit, so another writer comes wholly before or after it. The
// frame loop takes the same two locks, so a change does no file work: a
// file the app keeps is written under the data gate, before or without
// the house's locks (library.go).
type House struct {
	a *App
	// Stack is the stack's transaction: read and change the layers here.
	Stack *stack.Tx

	master  float64
	zones   map[string]float64
	changes []DimmerChange
	by      []journal.By
	// also are changes to state beyond the house (a screen's try-on),
	// made at the commit with the house's (Also).
	also []func()
	// lit are the levels KeepLastLit stages, by zone.
	lit map[string]float64
}

// KeepLastLit stages v as the level zone had before it was set to 0
// (LastLit), in place of the level it had just before this change: for a
// change that ends one adjustment made of several (a screen's run of key
// steps), what the raise goes back to is the level before the adjustment.
// It takes effect at the commit, and only if the zone is then at 0.
func (h *House) KeepLastLit(zone string, v float64) {
	if v <= 0 {
		return
	}
	if h.lit == nil {
		h.lit = map[string]float64{}
	}
	h.lit[zone] = v
}

// Also stages a change to something beyond the house that is made with
// the house's changes or not at all: commit runs after the guard has
// passed, with both locks still held, before anything is told. It must
// not block (a pointer swap). Staging one makes the change a change, so
// the guard is checked even if the house itself is left as it was.
func (h *House) Also(commit func()) { h.also = append(h.also, commit) }

// Change runs fn on the house as one change. If fn returns an error, or
// guard (nil for none) refuses at the moment of the commit, nothing
// changes. Otherwise every change fn staged is made at once, both locks
// are let go, and Change returns without telling anyone: notify tells the
// listeners (the history, the hub, the WLED devices), each contained, so
// a caller can first record what it did (decision F5a.11). Call notify
// exactly once; on an error it does nothing.
func (a *App) Change(guard func() error, fn func(*House) error) (notify func(), err error) {
	lv := &a.levels
	lv.lock()
	h := &House{a: a, Stack: a.Stack.Begin(), master: lv.master, zones: maps.Clone(lv.zones)}
	start := time.Now()
	held := func() {
		if f := a.held.Load(); f != nil {
			(*f)(time.Since(start))
		}
	}
	done := false
	defer func() {
		// fn panicked: nothing changes, and the locks are let go.
		if !done {
			h.Stack.Abort()
			held()
			lv.stateMu.Unlock()
		}
	}()
	err = fn(h)
	done = true
	if err == nil && guard != nil && (h.Stack.Changed() || len(h.changes) > 0 || len(h.also) > 0) {
		err = guard()
	}
	nothing := func() {}
	if err != nil {
		h.Stack.Abort()
		held()
		lv.stateMu.Unlock()
		return nothing, err
	}
	for _, commit := range h.also {
		commit()
	}
	stackDone, err := h.Stack.Commit(nil)
	held()
	if err != nil {
		lv.stateMu.Unlock()
		return nothing, err
	}
	var evs []*BrightnessEvent
	for i, c := range h.changes {
		_, ev := a.setLevelLocked(h.by[i], c.Zone, c.Level)
		evs = append(evs, ev)
	}
	for zone, v := range h.lit {
		if h.Level(zone) == 0 {
			lv.lit[zone] = v
		}
	}
	dimmersDone := func() {}
	if len(evs) > 0 {
		dimmersDone = a.levelsDone(evs...)
	} else {
		lv.stateMu.Unlock()
	}
	return func() {
		dimmersDone()
		stackDone()
	}, nil
}

// OnHeld sets fn (nil for none) to be told, for every Change, how long it
// held the house's locks: from taking them to committing (tests and
// benchmarks, E-private). fn runs with them still held, so it must only
// take note.
func (a *App) OnHeld(fn func(time.Duration)) {
	if fn == nil {
		a.held.Store(nil)
		return
	}
	a.held.Store(&fn)
}

// Changed reports whether the change changed anything: a look, or a
// dimmer.
func (h *House) Changed() bool { return h.Stack.Changed() || len(h.changes) > 0 }

// Level is a dimmer's level as the change has it: a zone's, or the whole
// house's ("").
func (h *House) Level(zone string) float64 {
	if zone == "" {
		return h.master
	}
	if v, ok := h.zones[zone]; ok {
		return v
	}
	return 1
}

// LastLit is App.LastLit, read inside the change.
func (h *House) LastLit(zone string) (float64, bool) {
	v, ok := h.a.levels.lit[zone]
	return v, ok
}

// Dimmer is who set a dimmer last, as the change finds it.
func (h *House) Dimmer(zone string) Setter { return h.a.levels.setters[zone] }

// SetDimmer stages a dimmer's new level, as by, and returns the level it
// had.
func (h *House) SetDimmer(by journal.By, zone string, v float64) (float64, error) {
	if err := validLevel(v); err != nil {
		return 0, err
	}
	if zone != "" && !hasZone(h.a.Current().Config, zone) {
		return 0, fmt.Errorf("no zone %q", zone)
	}
	from := h.Level(zone)
	if from == v {
		return from, nil // nothing to change: no change to commit or tell
	}
	if zone == "" {
		h.master = v
	} else {
		h.zones[zone] = v
	}
	h.changes = append(h.changes, DimmerChange{Zone: zone, Level: v})
	h.by = append(h.by, by)
	return from, nil
}

// LevelsVersion is the dimmers' version as the change found them
// (App.LevelsVersion).
func (h *House) LevelsVersion() uint64 { return h.a.levels.version }
