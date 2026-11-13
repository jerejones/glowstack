// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"maps"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// House is a change to the house made as one (decision F5a.11 in
// docs/architecture.md): its stack and its dimmers, read and changed as
// they are at the write. Change holds the dimmers' lock and the stack's
// lock (in that order, which no other path reverses) from the first read
// to the commit, so another writer comes wholly before or after it.
type House struct {
	a *App
	// Stack is the stack's transaction: read and change the layers here.
	Stack *stack.Tx

	master  float64
	zones   map[string]float64
	changes []DimmerChange
	by      []journal.By
	// places is the overlay the change leaves, written at the commit;
	// travels, the travels file (one or the other: a change writes one
	// file of the data folder).
	places  *pendingPlaces
	travels *pendingTravels
	// also are changes to state beyond the house (a screen's try-on),
	// made at the commit with the house's (Also).
	also []func()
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
	done := false
	defer func() {
		// fn panicked: nothing changes, and the locks are let go.
		if !done {
			h.Stack.Abort()
			lv.mu.Unlock()
		}
	}()
	err = fn(h)
	done = true
	if err == nil && guard != nil && (h.Stack.Changed() || len(h.changes) > 0 || len(h.also) > 0) {
		err = guard()
	}
	// The overlay's replace is the commit's last step: after it nothing
	// can refuse, and if it refuses nothing has changed.
	switch {
	case err != nil:
	case h.places != nil && h.travels != nil:
		// Two renames can't be one commit: no command stages both.
		err = fmt.Errorf("%w: a change writes places.yaml or mappings.saved.yaml, not both", ErrTravelsWrite)
	case h.places != nil:
		err = a.writePlaces(h.places)
	case h.travels != nil:
		err = a.writeTravels(h.travels)
	}
	nothing := func() {}
	if err != nil {
		h.Stack.Abort()
		lv.mu.Unlock()
		return nothing, err
	}
	for _, commit := range h.also {
		commit()
	}
	stackDone, err := h.Stack.Commit(nil)
	if err != nil {
		lv.mu.Unlock()
		return nothing, err
	}
	var evs []*BrightnessEvent
	for i, c := range h.changes {
		_, ev := a.setLevelLocked(h.by[i], c.Zone, c.Level)
		evs = append(evs, ev)
	}
	dimmersDone := func() {}
	if len(evs) > 0 {
		dimmersDone = a.levelsDone(evs...)
	} else {
		lv.mu.Unlock()
	}
	return func() {
		dimmersDone()
		stackDone()
		if h.places != nil {
			a.placesWritten(h.places)
		}
		if h.travels != nil {
			a.travelsWritten(h.travels)
		}
	}, nil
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
