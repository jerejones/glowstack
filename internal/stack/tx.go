// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strconv"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
)

// A Tx is changes to the stack made as one (decision F5a.11 in
// docs/architecture.md). Begin takes the stack's lock and a staged copy of
// the layers; the Tx's reads and changes are of that copy, so they see the
// stack as it is at the write, and another writer waits for the lock and
// comes before or after, never between. Commit checks a Guard, with the
// lock still held, and then makes every change at once, or none; Abort
// makes none. The listeners are told when the caller runs Commit's notify,
// with no lock held, so a caller holding other locks (the dimmers') can
// let them go first.
//
// Every change to the stack goes through a Tx: Push, PutBack, Edit and
// Remove are each one.
type Tx struct {
	s       *Stack
	now     time.Time
	entries []*entry
	nextID  int
	events  []*Event
	done    bool
}

// A Guard is a last check on a transaction, made with the stack's lock
// held at the moment its changes would be made. If it returns an error
// nothing changes, and Commit returns that error. The UI's commands use it
// for their deadline (decision F3b.10): a change is never applied late.
type Guard func() error

// Was is a layer as it was just before a change, and where it was in the
// stack: what undoing the change needs, read in the same step as the
// change.
type Was struct {
	Layer Layer
	Place Place
}

// Begin starts a transaction. It holds the stack's lock until Commit or
// Abort, so keep it short and never block in it.
func (s *Stack) Begin() *Tx {
	s.mu.Lock()
	tx := &Tx{s: s, now: s.clock.Now(), nextID: s.nextID, entries: make([]*entry, len(s.entries))}
	for i, e := range s.entries {
		c := *e
		tx.entries[i] = &c
	}
	return tx
}

// Changed reports whether the transaction has changed anything yet.
func (tx *Tx) Changed() bool { return len(tx.events) > 0 }

// Abort ends the transaction with nothing changed.
func (tx *Tx) Abort() {
	if !tx.done {
		tx.done = true
		tx.s.mu.Unlock()
	}
}

// Commit makes the transaction's changes, if g (nil for none) passes at
// this moment, and lets go of the lock. notify tells the listeners, one
// event at a time as the changes were made; call it with no lock held. On
// an error nothing changed and notify does nothing.
func (tx *Tx) Commit(g Guard) (notify func(), err error) {
	s := tx.s
	if tx.done {
		return func() {}, errors.New("stack: the transaction is over")
	}
	if len(tx.events) > 0 && g != nil {
		if err := g(); err != nil {
			tx.Abort()
			return func() {}, err
		}
	}
	tx.done = true
	if len(tx.events) == 0 {
		s.mu.Unlock()
		return func() {}, nil
	}
	s.entries, s.nextID = tx.entries, tx.nextID
	s.syncPresence()
	evs := tx.events
	for _, ev := range evs {
		s.version++
		ev.Version = s.version
	}
	changes, listeners := slices.Clone(s.onChange), slices.Clone(s.onEvent)
	s.mu.Unlock()
	return func() {
		for _, ev := range evs {
			for _, fn := range changes {
				s.tell(fn)
			}
			for _, fn := range listeners {
				s.tell(func() { fn(*ev) })
			}
		}
	}, nil
}

// tell runs one listener: one that panics is reported (ListenerPanicked)
// and does not stop the others, or the change that was made.
func (s *Stack) tell(fn func()) {
	defer func() {
		if p := recover(); p != nil && s.ListenerPanicked != nil {
			s.ListenerPanicked(p)
		}
	}()
	fn()
}

// revision is the stack version the change being staged will have.
func (tx *Tx) revision() uint64 { return tx.s.version + uint64(len(tx.events)) + 1 }

func (tx *Tx) add(ev *Event) { tx.events = append(tx.events, ev) }

// Presence is the look id's presence revision as it will be when the
// transaction commits (Stack.Presence): a look the transaction puts on or
// takes off has its next revision.
func (tx *Tx) Presence(id string) uint64 {
	tx.s.syncPresence()
	for i, f := range tx.s.flipped(tx.entries) {
		if f == id {
			return tx.s.presenceSeq + uint64(i) + 1
		}
	}
	return tx.s.presence[id]
}

// Get returns a live layer, as the transaction has it.
func (tx *Tx) Get(id string) (Layer, bool) {
	if i := findIn(tx.entries, id); i >= 0 {
		return tx.entries[i].Layer, true
	}
	return Layer{}, false
}

// PlaceOf returns where the live layer id is, as the transaction has it.
func (tx *Tx) PlaceOf(id string) (Place, bool) {
	i := findIn(tx.entries, id)
	if i < 0 {
		return Place{}, false
	}
	return placeIn(tx.entries, i), true
}

// List returns the live layers, top first, as the transaction has them.
func (tx *Tx) List() []Layer {
	var out []Layer
	for _, e := range slices.Backward(tx.entries) {
		if e.removedAt.IsZero() {
			out = append(out, e.Layer)
		}
	}
	return out
}

// Push is Stack.Push in the transaction.
func (tx *Tx) Push(by journal.By, l Layer) (Layer, error) {
	s, now := tx.s, tx.now
	if l.ID == "" {
		for hasIDIn(tx.entries, strconv.Itoa(tx.nextID)) {
			tx.nextID++
		}
		l.ID = strconv.Itoa(tx.nextID)
		tx.nextID++
	} else if hasIDIn(tx.entries, l.ID) {
		return Layer{}, fmt.Errorf("layer %q already exists", l.ID)
	}
	if l.Seed == 0 {
		l.Seed = rand.Uint64() | 1
	}
	l.Params = cloneParams(l.Params)
	l.Targets, l.Except = slices.Clone(l.Targets), slices.Clone(l.Except)
	// A new layer's age starts now, so anchors made for another can't
	// apply.
	l.Phase = nil
	l.Created, l.Updated = now, now
	l.ChangedBy, l.ChangedAt = by, now
	l.Revision = tx.revision()
	if err := s.check(&l, now); err != nil {
		return Layer{}, err
	}
	e := &entry{Layer: l, shown: now}
	if err := s.setFades(e); err != nil {
		return Layer{}, err
	}
	tx.entries = append(tx.entries, e)
	tx.add(s.event(by, journal.PutOn, now, l))
	return l, nil
}

// PutBack is Stack.PutBack in the transaction.
func (tx *Tx) PutBack(by journal.By, l Layer, p Place) (Layer, error) {
	s, now := tx.s, tx.now
	if l.ID == "" {
		return Layer{}, errors.New("put back: the layer has no id")
	}
	if findIn(tx.entries, l.ID) >= 0 {
		return Layer{}, fmt.Errorf("layer %q is already on the stack", l.ID)
	}
	l.Params = cloneParams(l.Params)
	l.Targets, l.Except = slices.Clone(l.Targets), slices.Clone(l.Except)
	l.Updated = now
	l.ChangedBy, l.ChangedAt = by, now
	l.Revision = tx.revision()
	if l.Seed == 0 {
		l.Seed = rand.Uint64() | 1
	}
	if err := s.check(&l, now); err != nil {
		return Layer{}, err
	}
	e := &entry{Layer: l, shown: now}
	if err := s.setFades(e); err != nil {
		return Layer{}, err
	}
	// The same layer still fading out gives way to it.
	tx.entries = slices.DeleteFunc(tx.entries, func(x *entry) bool { return x.ID == l.ID })
	tx.entries = slices.Insert(tx.entries, insertAtIn(tx.entries, p), e)
	if n, err := strconv.Atoi(l.ID); err == nil {
		tx.nextID = max(tx.nextID, n+1)
	}
	tx.add(s.event(by, journal.PutBack, now, l))
	return l, nil
}

// insertAtIn returns the index in entries for a layer going back to p.
func insertAtIn(entries []*entry, p Place) int {
	if p.Over != "" {
		if i := findIn(entries, p.Over); i >= 0 {
			return i + 1
		}
	} else if p.Index == 0 {
		return 0
	}
	live := 0
	for i, e := range entries {
		if !e.removedAt.IsZero() {
			continue
		}
		if live == p.Index || e.Ephemeral {
			return i
		}
		live++
	}
	return len(entries)
}

// Edit is Stack.Edit in the transaction. It also says how the layer was.
// When the edit leaves the place empty the layer is taken off (staged) and
// the error is ErrTakenOff.
func (tx *Tx) Edit(by journal.By, id string, fn func(*Layer)) (Layer, Was, error) {
	return tx.edit(by, id, nil, fn)
}

// EditOwner is Edit that also gives the layer to owner: the one change of
// a layer that changes who it belongs to. A WLED device's look whose place
// a screen changes becomes the screen's, and undo gives it back.
func (tx *Tx) EditOwner(by journal.By, id, owner string, fn func(*Layer)) (Layer, Was, error) {
	return tx.edit(by, id, &owner, fn)
}

func (tx *Tx) edit(by journal.By, id string, owner *string, fn func(*Layer)) (Layer, Was, error) {
	s, now := tx.s, tx.now
	i := findIn(tx.entries, id)
	if i < 0 {
		return Layer{}, Was{}, fmt.Errorf("%w: %q", ErrNotFound, id)
	}
	e := tx.entries[i]
	was := Was{Layer: e.Layer, Place: placeIn(tx.entries, i)}
	l := e.Layer
	l.Params = cloneParams(l.Params)
	l.Targets, l.Except = slices.Clone(l.Targets), slices.Clone(l.Except)
	if l.Params == nil {
		l.Params = map[string]any{}
	}
	fn(&l)
	l.ID, l.Owner, l.Seed, l.Created = e.ID, e.Owner, e.Seed, e.Created
	if owner != nil {
		l.Owner = *owner
	}
	l.Updated = now
	l.ChangedBy, l.ChangedAt = by, now
	l.Revision = tx.revision()
	err := ErrEmptyPlace
	if len(l.Areas()) > 0 {
		err = s.check(&l, now)
	}
	if errors.Is(err, ErrEmptyPlace) {
		ev := s.event(by, journal.TakeOff, now)
		ev.Off, ev.Places = []Layer{e.Layer}, []Place{was.Place}
		off := *e
		s.remove(&off, now)
		tx.entries[i] = &off
		tx.add(ev)
		return was.Layer, was, ErrTakenOff
	}
	if err != nil {
		return Layer{}, was, err
	}
	l.Phase = e.Phase
	if s.Reanchor != nil {
		s.Reanchor(e.Layer, &l, s.drawnNow(now))
	}
	next := *e
	next.Layer = l
	if err := s.setFades(&next); err != nil {
		return Layer{}, was, err
	}
	ev := s.event(by, journal.Change, now, l)
	ev.Was = []Layer{e.Layer}
	tx.entries[i] = &next
	tx.add(ev)
	return l, was, nil
}

// Remove is Stack.Remove in the transaction. It says how the layer was.
func (tx *Tx) Remove(by journal.By, id string) (Was, error) {
	i := findIn(tx.entries, id)
	if i < 0 {
		return Was{}, fmt.Errorf("%w: %q", ErrNotFound, id)
	}
	was := Was{Layer: tx.entries[i].Layer, Place: placeIn(tx.entries, i)}
	ev := tx.s.event(by, journal.TakeOff, tx.now)
	ev.Off, ev.Places = []Layer{was.Layer}, []Place{was.Place}
	off := *tx.entries[i]
	tx.s.remove(&off, tx.now)
	tx.entries[i] = &off
	tx.add(ev)
	return was, nil
}

// Freeze stages, for every live layer that match picks, its look written
// into it: expand gives the pattern, settings and name it shows now, and
// the layer then names no preset, so a later change to that preset can't
// change it (Stack.FreezePreset, in a transaction). It returns the layers
// as they were. A layer expand can't resolve is left as it is.
func (tx *Tx) Freeze(by journal.By, match func(*Layer) bool, expand func(*Layer) (effect string, params map[string]any, name string, ok bool)) []Layer {
	var was []Layer
	var ev *Event
	for i, e := range tx.entries {
		if !e.removedAt.IsZero() || !match(&e.Layer) {
			continue
		}
		effect, params, name, ok := expand(&e.Layer)
		if !ok {
			continue
		}
		next := *e
		next.Effect, next.Params, next.Preset, next.Name = effect, cloneParams(params), "", name
		next.Revision = tx.revision()
		tx.entries[i] = &next
		was = append(was, e.Layer)
		if ev == nil {
			ev = tx.s.event(by, journal.Change, tx.now)
		}
		ev.Layers = append(ev.Layers, next.Layer)
	}
	if ev != nil {
		tx.add(ev)
	}
	return was
}
