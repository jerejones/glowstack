// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/storage"
)

// Travels kept by the app (slice E4): the data folder's
// mappings.saved.yaml, over mappings.yaml. A travel saved, restored or
// deleted here changes every look that moves along it at once, on the
// house, in the previews and in the try-ons, a look inside a show
// included: the travel's new solve is put in the engine in place of the
// old (engine.Engine.SetMappings), and each look on it is drawn along the
// new path from its next frame, its pattern carrying on. Nothing is
// reloaded, and no other look changes.
//
// The file is written as places.yaml is (decision 16 in the records): one
// that does not load is never written; a hand edit that is on disk at the
// app's final comparison is never overwritten (the command is refused,
// the file left alone); each write keeps the file it replaced as
// mappings.saved.yaml.prev.

// Errors a travels write refuses with. None writes anything.
var (
	// ErrTravelsUnreadable: mappings.saved.yaml does not load, so it is
	// not written over.
	ErrTravelsUnreadable = errors.New("mappings.saved.yaml doesn't load")
	// ErrTravelsChanged: mappings.saved.yaml changed on disk since
	// Glowstack read it.
	ErrTravelsChanged = errors.New("mappings.saved.yaml changed on disk since Glowstack read it")
	// ErrTravelsWrite: it could not be written; nothing changed.
	ErrTravelsWrite = errors.New("mappings.saved.yaml couldn't be written")
	// ErrTravelFit: a travel doesn't solve on the layout (a node it names
	// isn't there).
	ErrTravelFit = errors.New("that travel doesn't fit the house")
)

// pendingTravels is the travels file a change leaves, written at its
// commit.
type pendingTravels struct {
	t    config.Travels
	last func() error
	by   journal.By
	text string
	ids  []string
	// things and words are what the writer changed, for the watch.
	things []string
	words  string
	note   string
}

// SetTravels makes t the travels this change leaves. It is written at
// the commit, as places.yaml is (SetPlaces): everything that can fail
// before one replace of mappings.saved.yaml (the travels it changes
// solved, the new file and the previous generation written, last, and
// the comparison with what Glowstack read); the rename is the commit.
// Then the new travels are put in use, with a new generation, and every
// look on a travel it changed follows it. by, text and ids are its
// change for the history; things and words are what the writer says it
// changed, for the watch (WatchPlaces). Call it with LockData held.
func (h *House) SetTravels(t config.Travels, last func() error, by journal.By, text string, ids, things []string, words string) {
	h.travels = &pendingTravels{t: t.Clone(), last: last, by: by, text: text, ids: ids, things: things, words: words}
}

// TravelsNote is, after a change that wrote mappings.saved.yaml, what
// could not be done once it was replaced ("" for nothing).
func (h *House) TravelsNote() string {
	if h.travels == nil {
		return ""
	}
	return h.travels.note
}

// SolveTravel solves a travel's definition on the layout in use, as the
// travel id: what a command checks before it stages a travel.
func (a *App) SolveTravel(s config.SavedTravel) (*layout.Mapping, error) {
	l := a.Current().Layout
	var m *layout.Mapping
	var err error
	if s.Flow != nil {
		f := *s.Flow
		m, _, err = layout.SolveFlow(l, &f)
	} else {
		mp := *s.Mapping
		m, err = layout.SolveSpatial(l, &mp)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrTravelFit, strings.TrimPrefix(config.InlineError(err).Error(), "inline mapping: "))
	}
	return m, nil
}

// travelKey is what travel id is in cfg, in one form: two configs with
// equal keys solve it alike.
func travelKey(cfg *config.Config, id string) string {
	for _, f := range cfg.Flows {
		if f.ID == id {
			return "flow " + config.TravelVersion(cfg.TravelFields(id))
		}
	}
	for _, m := range cfg.Mappings {
		if m.ID == id {
			return m.Kind + " " + config.TravelVersion(cfg.TravelFields(id))
		}
	}
	return ""
}

// solveChanged solves, on l, every travel next has differently from cur:
// each the saved file names in either.
func solveChanged(l *layout.Layout, cur, next *config.Config) (map[string]*layout.Mapping, error) {
	ids := map[string]bool{}
	for _, t := range []config.Travels{cur.Travels, next.Travels} {
		for _, s := range t.Saved {
			ids[s.ID] = true
		}
		for _, id := range t.Deleted {
			ids[id] = true
		}
	}
	out := map[string]*layout.Mapping{}
	for _, id := range slices.Sorted(maps.Keys(ids)) {
		if travelKey(cur, id) == travelKey(next, id) {
			continue
		}
		var m *layout.Mapping
		var err error
		if i := slices.IndexFunc(next.Flows, func(f config.Flow) bool { return f.ID == id }); i >= 0 {
			f := next.Flows[i]
			m, _, err = layout.SolveFlow(l, &f)
		} else if i := slices.IndexFunc(next.Mappings, func(m config.Mapping) bool { return m.ID == id }); i >= 0 {
			mp := next.Mappings[i]
			m, err = layout.SolveSpatial(l, &mp)
		} else {
			continue // gone from both: nothing names it
		}
		if err != nil {
			return nil, fmt.Errorf("%w: travel %s: %v", ErrTravelFit, id, err)
		}
		out[id] = m
	}
	return out, nil
}

// writeTravels is the commit's replace of mappings.saved.yaml, and the
// new travels put in use.
func (a *App) writeTravels(w *pendingTravels) error {
	if a.opts.DataDir == "" {
		return fmt.Errorf("%w: no data folder: keeping travels needs --data", ErrTravelsWrite)
	}
	cur := a.Current()
	if cur.Config.TravelsErr != nil {
		return fmt.Errorf("%w (%v), so it wasn't written over: fix it, then reload", ErrTravelsUnreadable, cur.Config.TravelsErr)
	}
	data, err := config.EncodeTravelsFile(w.t)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrTravelsWrite, err)
	}
	// Read back as the loader reads it, so what is in use is what a
	// restart reads.
	t, err := config.DecodeTravelsFile(data)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrTravelsWrite, err)
	}
	next := cur.Config.WithTravels(t, data)
	solved, err := solveChanged(cur.Layout, cur.Config, next)
	if err != nil {
		return err
	}
	r, ok := a.Store.(storage.Replacer)
	if !ok {
		return fmt.Errorf("%w: the data folder can't replace a file safely", ErrTravelsWrite)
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
	was := cur.Config.TravelsRead
	after, err := r.Replace(config.TravelsFileName, data, was, was != nil, last)
	var late errLast
	switch {
	case errors.As(err, &late):
		return late.err
	case errors.Is(err, storage.ErrChanged):
		return fmt.Errorf("%w, so it wasn't written over: reload the config to read it, then try again", ErrTravelsChanged)
	case err != nil:
		return fmt.Errorf("%w: %v", ErrTravelsWrite, err)
	}
	// Replaced: the commit. Nothing from here fails the change.
	if after != nil {
		w.note = strings.ReplaceAll(after.Error(), "\n", "; ")
		a.Log.Warn("mappings.saved.yaml was replaced, but not all of it was kept safe", "problem", after)
	}
	a.mu.Lock()
	ms := a.Mappings.Replace(solved)
	a.Config, a.Mappings = next, ms
	// The same engine, so every pattern carries on; each look on a travel
	// that changed is drawn along the new one from its next frame.
	a.Engine.SetMappings(ms)
	a.gen++
	a.mu.Unlock()
	a.placesChanged(PlacesChange{By: w.by, Things: w.things, Words: w.words})
	return nil
}

// travelsWritten tells the history and the reload listeners, once the
// change is committed.
func (a *App) travelsWritten(w *pendingTravels) {
	a.Journal.Record(journal.Entry{By: w.by, What: journal.Travel, IDs: w.ids, Text: w.text})
	a.obsMu.RLock()
	fns := append([]func(){}, a.onReload...)
	a.obsMu.RUnlock()
	for _, fn := range fns {
		fn()
	}
}
