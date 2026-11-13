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

// HouseHeld reports whether someone holds the dimmers', the stack's or
// the previews' lock now, each of which the frame loop takes (tests: a
// file's read or write must never happen with one held, decision 25). It
// takes none for longer than a moment.
func (a *App) HouseHeld() bool {
	if !a.levels.mu.TryLock() {
		return true
	}
	a.levels.mu.Unlock()
	return a.Stack.Held() || a.Preview.Held()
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

// PlacesWrite is one write of the overlay (slice E7: names, order,
// groups, and E5's marks): the overlay as it is to be, and its change for
// the history and the watch.
type PlacesWrite struct {
	Places config.Places
	// Last is the command's last check before the rename (its deadline);
	// nil for none. A refusal is returned as it is.
	Last func() error
	// By, Text and IDs are its change for the history.
	By   journal.By
	Text string
	IDs  []string
	// Things and Words are what the writer says it changed, for the watch
	// (WatchPlaces), which the app does not read.
	Things []string
	Words  string
	// Commit, if set, is called once the overlay is published and the
	// watch told, with the gate still held: the command registers its undo
	// items there. It must not fail.
	Commit func()
}

// SetPlaces writes places.yaml and puts the overlay in use, under the data
// gate and no house lock (the build's decision 25). First everything that
// can fail: the file must load (one that doesn't is never written over),
// no group may take an id the config defines, the overlay is encoded.
// Then one Keep: the deadline, the comparison with what Glowstack read,
// the rename. Once it is written the overlay is the config's at once,
// with a new generation so every screen reads the site again; nothing in
// it changes a light, so the layout is not solved again. The new config
// is published holding the stack's lock for the pointer swap only, as a
// reload's is, so a change to the house reads one overlay throughout.
//
// note is what could not be done once the file was in place ("" for
// nothing): the change stands, and its reply says this beside it. told,
// run once the change is recorded as made, records it in the history and
// tells the reload listeners.
func (h Held) SetPlaces(w PlacesWrite) (note string, told func(), err error) {
	a := h.a
	if a.opts.DataDir == "" {
		return "", nil, fmt.Errorf("%w: no data folder: keeping places needs --data", ErrPlacesWrite)
	}
	cur := a.Current()
	if cur.Config.PlacesErr != nil {
		return "", nil, fmt.Errorf("%w (%v), so it wasn't written over: fix it, then reload", ErrPlacesUnreadable, cur.Config.PlacesErr)
	}
	for _, g := range w.Places.Groups {
		if _, ok := cur.Layout.Area(g.ID); ok {
			return "", nil, fmt.Errorf("%w: %s is a place in the config files", ErrPlacesShadow, g.ID)
		}
	}
	p := w.Places.Clone()
	data, err := config.EncodePlacesFile(p)
	if err != nil {
		return "", nil, fmt.Errorf("%w: %v", ErrPlacesWrite, err)
	}
	next := *cur.Config
	next.Places, next.PlacesRead = p, data
	publish := func() {
		held := a.Stack.Begin()
		defer held.Abort()
		a.mu.Lock()
		a.Config = &next
		a.gen++
		a.mu.Unlock()
	}
	commit := func() {
		a.placesChanged(PlacesChange{By: w.By, Things: w.Things, Words: w.Words})
		if w.Commit != nil {
			w.Commit()
		}
	}
	after, err := h.Keep(config.PlacesFileName, cur.Config.PlacesRead, data, w.Last, publish, commit)
	switch {
	case errors.Is(err, ErrKeptChanged):
		return "", nil, fmt.Errorf("%w, so it wasn't written over: reload the config to read it, then try again", ErrPlacesChanged)
	case err != nil:
		return "", nil, err
	}
	// Replaced: the change is made. Nothing from here fails it; what the
	// replace could not do after it is reported (WP12 review 3, M2).
	if after != nil {
		note = strings.ReplaceAll(after.Error(), "\n", "; ")
		a.Log.Warn("places.yaml was replaced, but not all of it was kept safe", "problem", after)
	}
	return note, func() { a.placesWritten(w) }, nil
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
// command's write of the overlay, once it is published, and every reload. It is the equivalent of stack.Stack.Watch and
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
func (a *App) placesWritten(w PlacesWrite) {
	a.Journal.Record(journal.Entry{By: w.By, What: journal.Place, IDs: w.IDs, Text: w.Text})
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
