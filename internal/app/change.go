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
	// places is the overlay the change leaves, written at the commit.
	places *pendingPlaces
}

// Change runs fn on the house as one change. If fn returns an error, or
// guard (nil for none) refuses at the moment of the commit, nothing
// changes. Otherwise every change fn staged is made at once, and the
// listeners are told after both locks are let go.
func (a *App) Change(guard func() error, fn func(*House) error) error {
	lv := &a.levels
	lv.mu.Lock()
	h := &House{a: a, Stack: a.Stack.Begin(), master: lv.master, zones: maps.Clone(lv.zones)}
	done := false
	defer func() {
		// fn panicked: nothing changes, and the locks are let go.
		if !done {
			h.Stack.Abort()
			lv.mu.Unlock()
		}
	}()
	err := fn(h)
	done = true
	if err == nil && guard != nil && (h.Stack.Changed() || len(h.changes) > 0) {
		err = guard()
	}
	// The overlay's replace is the commit's last step: after it nothing
	// can refuse, and if it refuses nothing has changed.
	if err == nil && h.places != nil {
		err = a.writePlaces(h.places)
	}
	if err != nil {
		h.Stack.Abort()
		lv.mu.Unlock()
		return err
	}
	notify, err := h.Stack.Commit(nil)
	if err != nil {
		lv.mu.Unlock()
		return err
	}
	var evs []*BrightnessEvent
	if len(h.changes) > 0 {
		for i, c := range h.changes {
			_, ev := a.setLevelLocked(h.by[i], c.Zone, c.Level)
			evs = append(evs, ev)
		}
		a.levelsSet(evs...)
	} else {
		lv.mu.Unlock()
	}
	notify()
	if h.places != nil {
		a.placesWritten(h.places)
	}
	return nil
}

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
	if zone == "" {
		h.master = v
	} else {
		h.zones[zone] = v
	}
	h.changes = append(h.changes, DimmerChange{Zone: zone, Level: v})
	h.by = append(h.by, by)
	return from, nil
}
