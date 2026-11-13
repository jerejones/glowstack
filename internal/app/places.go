// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/storage"
)

// Places kept by the app (slice E7): the overlay in the data folder's
// places.yaml names, orders and groups places over areas.yaml. It never
// changes which lights a place is, so the stack, the outputs and the WLED
// devices' segments are as they were; only the words and the order a
// screen shows change. The file is the owner's too (decision 16 in the
// records): one that does not load is never written; a hand edit that is
// on disk at the app's final comparison is never overwritten (the command
// is refused, the file left alone). An edit landing in the instant between
// that comparison and the rename can be lost; each write keeps the file it
// replaced as places.yaml.prev.

// Errors a places write refuses with. Neither writes anything.
var (
	// ErrPlacesUnreadable: places.yaml does not load, so it is not
	// written over; the owner's file is kept as it is.
	ErrPlacesUnreadable = errors.New("places.yaml doesn't load")
	// ErrPlacesChanged: places.yaml changed on disk since Glowstack read
	// it, so it is not written over until the config is reloaded.
	ErrPlacesChanged = errors.New("places.yaml changed on disk since Glowstack read it")
	// ErrPlacesShadow: the overlay would give an id the config already
	// defines a meaning of its own.
	ErrPlacesShadow = errors.New("that id is the config's")
)

// LockData holds off reloads and every other write to the data folder's
// config files until the returned function is called. A command that may
// write places.yaml takes it before its house change, in the order a
// reload takes its locks (data, reload, then the dimmers and the stack).
func (a *App) LockData() (unlock func()) {
	a.lockPresets()
	a.reloadMu.Lock()
	return func() {
		a.reloadMu.Unlock()
		a.presetMu.Unlock()
	}
}

// HouseHeld reports whether someone holds the dimmers' or the stack's
// lock now (tests: a file's read or write must never happen with either
// held, decision 25). It takes neither for longer than a moment.
func (a *App) HouseHeld() bool {
	if !a.levels.mu.TryLock() {
		return true
	}
	a.levels.mu.Unlock()
	return a.Stack.Held()
}

// DataHeld reports whether the data gate is held now, both its mutexes
// (tests). It takes neither for longer than a moment.
func (a *App) DataHeld() bool {
	held := 0
	if a.presetMu.TryLock() {
		a.presetMu.Unlock()
	} else {
		held++
	}
	if a.reloadMu.TryLock() {
		a.reloadMu.Unlock()
	} else {
		held++
	}
	return held == 2
}

// ConfigHeld reports whether someone holds the app's config lock now, to
// read or to write (tests).
func (a *App) ConfigHeld() bool {
	if !a.mu.TryLock() {
		return true
	}
	a.mu.Unlock()
	return false
}

// ErrPlacesWrite: places.yaml could not be written; nothing changed.
var ErrPlacesWrite = errors.New("places.yaml couldn't be written")

// pendingPlaces is the overlay a change leaves, written at its commit.
type pendingPlaces struct {
	p    config.Places
	last func() error
	by   journal.By
	text string
	ids  []string
	// things and words are what the writer changed, for the watch.
	things []string
	words  string
	// note is what the replace could not do after it was made (keep the
	// previous file, sync the folder), or "".
	note string
}

// PlacesNote is, after a change that wrote places.yaml, what could not be
// done once it was replaced ("" for nothing): the change stands, and its
// reply says this beside it.
func (h *House) PlacesNote() string {
	if h.places == nil {
		return ""
	}
	return h.places.note
}

// SetPlaces makes p the overlay this change leaves (slice E7: names,
// order, groups, and E5's marks). It is written at the commit, as its
// last step: one replace of places.yaml (storage.Replacer). Everything
// that can fail comes before its rename: the new file and the previous
// generation written, the folder opened, last (the command's deadline),
// and, last of all, the comparison with what Glowstack read. If any of
// them refuses, the whole change is refused and nothing, the file
// included, changes. The rename is the commit; nothing after it fails the
// change (what could not be done then is PlacesNote). Once it is written the overlay is
// the config's at once, with a new generation so every screen reads the
// site again; nothing in it changes a light, so the layout is not solved
// again. by, text and ids are its change for the history; things and
// words are what the writer says it changed, for the watch (WatchPlaces),
// which the app does not read. Call it with LockData held.
func (h *House) SetPlaces(p config.Places, last func() error, by journal.By, text string, ids, things []string, words string) {
	h.places = &pendingPlaces{p: p.Clone(), last: last, by: by, text: text, ids: ids, things: things, words: words}
}

// errLast wraps the refusal of a write's last check, to tell it apart.
type errLast struct{ err error }

func (e errLast) Error() string { return e.err.Error() }
func (e errLast) Unwrap() error { return e.err }

// writePlaces is the commit's replace of places.yaml.
func (a *App) writePlaces(w *pendingPlaces) error {
	if a.opts.DataDir == "" {
		return fmt.Errorf("%w: no data folder: keeping places needs --data", ErrPlacesWrite)
	}
	cur := a.Current()
	if cur.Config.PlacesErr != nil {
		return fmt.Errorf("%w (%v), so it wasn't written over: fix it, then reload", ErrPlacesUnreadable, cur.Config.PlacesErr)
	}
	for _, g := range w.p.Groups {
		if _, ok := cur.Layout.Area(g.ID); ok {
			return fmt.Errorf("%w: %s is a place in the config files", ErrPlacesShadow, g.ID)
		}
	}
	data, err := config.EncodePlacesFile(w.p)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrPlacesWrite, err)
	}
	r, ok := a.Store.(storage.Replacer)
	if !ok {
		return fmt.Errorf("%w: the data folder can't replace a file safely", ErrPlacesWrite)
	}
	last := func() error {
		if w.last == nil {
			return nil
		}
		if err := w.last(); err != nil {
			return errLast{err}
		}
		return nil
	}
	was := cur.Config.PlacesRead
	after, err := r.Replace(config.PlacesFileName, data, was, was != nil, last)
	var late errLast
	switch {
	case errors.As(err, &late):
		return late.err // the command's own refusal, as its guard says it
	case errors.Is(err, storage.ErrChanged):
		return fmt.Errorf("%w, so it wasn't written over: reload the config to read it, then try again", ErrPlacesChanged)
	case err != nil:
		return fmt.Errorf("%w: %v", ErrPlacesWrite, err)
	}
	// Replaced: the commit. Nothing from here fails the change; what the
	// replace could not do after it is reported (WP12 review 3, M2).
	if after != nil {
		w.note = strings.ReplaceAll(after.Error(), "\n", "; ")
		a.Log.Warn("places.yaml was replaced, but not all of it was kept safe", "problem", after)
	}
	next := *cur.Config
	next.Places, next.PlacesRead = w.p.Clone(), data
	a.mu.Lock()
	a.Config = &next
	a.gen++
	a.mu.Unlock()
	a.placesChanged(PlacesChange{By: w.by, Things: w.things, Words: w.words})
	return nil
}

// PlacesChange is a change of the places the watch is told of: a
// command's write of the overlay, with what it says it changed, or a
// reload, with nothing said of what it changed.
type PlacesChange struct {
	By journal.By
	// Reload is set for every reload, whatever it changed, nothing
	// included: the config files, places.yaml or both may have changed,
	// and nothing compares them (the build's decision 18; WP12 review 8).
	Reload bool
	// Things and Words are a command's write's, as it gave them to
	// SetPlaces.
	Things []string
	Words  string
}

// WatchPlaces sets fn to be told of every change of what places are, how
// they are named and grouped and in what order, with the data lock held,
// at the one point each passes, before anyone else can change it: a
// command's write of the overlay at its commit (inside the house's
// change) and every reload. It is the equivalent of stack.Stack.Watch and
// WatchDimmers, for undo's marks. fn must be quick.
func (a *App) WatchPlaces(fn func(PlacesChange)) {
	a.placesWatch.Store(&fn)
}

// placesChanged tells the watch of a change. Every writer of the overlay,
// and every reload, calls it with the data lock held
// (TestEveryPlacesChangeIsWatched).
func (a *App) placesChanged(c PlacesChange) {
	if fn := a.placesWatch.Load(); fn != nil {
		(*fn)(c)
	}
}

// placesWritten tells the history and the reload listeners, once the
// change is committed.
func (a *App) placesWritten(w *pendingPlaces) {
	a.Journal.Record(journal.Entry{By: w.by, What: journal.Place, IDs: w.ids, Text: w.text})
	a.obsMu.RLock()
	fns := append([]func(){}, a.onReload...)
	a.obsMu.RUnlock()
	for _, fn := range fns {
		fn()
	}
}

// checkPlaces refuses, at every load, an overlay with a group whose id
// the layout already has (an area, a strip's or a controller's own id):
// the app then runs without the overlay, says which line, and writes
// nothing until the owner fixes the file. The config's meaning always
// stands; no command is sent to other lights.
func checkPlaces(cfg *config.Config, l *layout.Layout, log func(msg string, args ...any)) {
	for _, g := range cfg.Places.Groups {
		if _, ok := l.Area(g.ID); ok {
			cfg.PlacesErr = &config.Error{Pos: g.Pos, Msg: "group " + g.ID + " has the id of a place in the config files"}
			cfg.Places = config.Places{}
			break
		}
	}
	if cfg.PlacesErr != nil {
		log("places.yaml doesn't load, so places keep their config names and order, and Glowstack won't write it until it is fixed", "err", cfg.PlacesErr.Error())
	}
}

// ZoneName is a zone as a person reads it: the name given it here, else
// the one made from its id and its WLED device's name.
func (a *App) ZoneName(zone string) string {
	cfg := a.Current().Config
	for _, z := range cfg.Zones {
		if z.ID == zone {
			if n := cfg.Places.Names[z.Area]; n != "" {
				return n
			}
			return names.Zone(z.ID, z.Device.Name)
		}
	}
	return names.Humanize(zone)
}

// groupFor is the overlay group whose places are exactly ids, in any
// order, or nil. Its places are compared as ids: a group of a zone and a
// place is that zone's id and the place's.
func groupFor(p config.Places, ids []string) *config.PlaceGroup {
	if len(ids) < 2 {
		return nil
	}
	want := slices.Sorted(slices.Values(ids))
	for i := range p.Groups {
		g := &p.Groups[i]
		if slices.Equal(slices.Sorted(slices.Values(g.Places)), want) {
			return g
		}
	}
	return nil
}
