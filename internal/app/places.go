// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"slices"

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
// screen shows change. The file is the owner's too: it is never written
// over when it changed on disk since it was read, or does not load.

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
	a.presetMu.Lock()
	a.reloadMu.Lock()
	return func() {
		a.reloadMu.Unlock()
		a.presetMu.Unlock()
	}
}

// WritePlaces makes p the places overlay: it writes places.yaml and swaps
// it into the current config at once, with a new generation so every
// screen reads the site again, without solving the layout again (nothing
// the overlay holds changes a light). Call it with LockData held. It
// refuses, writing nothing, when the file on disk does not load or is not
// what was read (the owner's edits are never written over), and when p
// gives a group an id the layout already has. undo puts the file and the
// overlay back as they were; tell (after the change is committed) runs the
// reload listeners and records the change in the history.
func (a *App) WritePlaces(p config.Places) (undo func(), tell func(by journal.By, text string, ids []string), err error) {
	if a.opts.DataDir == "" {
		return nil, nil, errors.New("no data folder: keeping places needs --data")
	}
	cur := a.Current()
	if cur.Config.PlacesErr != nil {
		return nil, nil, fmt.Errorf("%w (%v), so it wasn't written over: fix or remove it, then reload", ErrPlacesUnreadable, cur.Config.PlacesErr)
	}
	disk, err := a.Store.Read(config.PlacesFileName)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		disk = nil
	case err != nil:
		return nil, nil, fmt.Errorf("%w (%v), so it wasn't written over", ErrPlacesUnreadable, err)
	}
	if !bytes.Equal(disk, cur.Config.PlacesRead) || (disk == nil) != (cur.Config.PlacesRead == nil) {
		return nil, nil, fmt.Errorf("%w, so it wasn't written over: reload the config to read it, then try again", ErrPlacesChanged)
	}
	for _, g := range p.Groups {
		if _, ok := cur.Layout.Area(g.ID); ok {
			return nil, nil, fmt.Errorf("%w: %s is a place in the config files", ErrPlacesShadow, g.ID)
		}
	}
	data, err := config.EncodePlacesFile(p)
	if err != nil {
		return nil, nil, err
	}
	if err := a.Store.Write(config.PlacesFileName, data); err != nil {
		return nil, nil, err
	}
	next := *cur.Config
	next.Places, next.PlacesRead = p.Clone(), data
	a.mu.Lock()
	old := a.Config
	a.Config = &next
	a.gen++
	a.mu.Unlock()
	undo = func() {
		var err error
		if disk == nil {
			err = removeFile(a.Store, config.PlacesFileName)
		} else {
			err = a.Store.Write(config.PlacesFileName, disk)
		}
		if err != nil {
			a.Log.Warn("putting places.yaml back", "err", err)
		}
		a.mu.Lock()
		a.Config = old
		a.gen++
		a.mu.Unlock()
	}
	tell = func(by journal.By, text string, ids []string) {
		a.Journal.Record(journal.Entry{By: by, What: journal.Place, IDs: ids, Text: text})
		a.obsMu.RLock()
		fns := append([]func(){}, a.onReload...)
		a.obsMu.RUnlock()
		for _, fn := range fns {
			fn()
		}
	}
	return undo, tell, nil
}

// removeFile removes a file the store holds, where the store can.
func removeFile(s storage.Store, name string) error {
	if r, ok := s.(interface{ Remove(string) error }); ok {
		return r.Remove(name)
	}
	return s.Write(name, []byte("schema: 1\n"))
}

// keepPlaces is the overlay without what would shadow the config: a group
// whose id the layout already has (an area, a strip's or a controller's
// own id) is left out with a warning, so the config's meaning stands and
// no command is sent to other lights (checked at every load).
func keepPlaces(cfg *config.Config, l *layout.Layout, log func(msg string, args ...any)) {
	p := cfg.Places
	if len(p.Groups) == 0 {
		return
	}
	kept := p.Clone()
	kept.Groups = nil
	for _, g := range p.Groups {
		if _, ok := l.Area(g.ID); ok {
			log("places.yaml: a group has the id of a place in the config files; the config's place is kept", "id", g.ID)
			continue
		}
		kept.Groups = append(kept.Groups, g)
	}
	cfg.Places = kept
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
