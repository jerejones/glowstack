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
// The file is written as places.yaml is (decision 16 in the records;
// SetTravels, under the data gate, never in a house transaction): one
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

// TravelsWrite is one write of mappings.saved.yaml: the travels as they
// are to be, and its change for the history and the watch (the places'
// watch, the data folder's one).
type TravelsWrite struct {
	Travels config.Travels
	// Last is the command's last check before the rename (its deadline);
	// nil for none. A refusal is returned as it is.
	Last   func() error
	By     journal.By
	Text   string
	IDs    []string
	Things []string
	Words  string
	// Commit, if set, is called once the travels are published and the
	// watch told, with the gate still held: the command registers its
	// undo items there, and makes what goes with it (a try-on's look that
	// now names the travel). It must not fail.
	Commit func()
}

// SolveTravel solves a travel's definition on the layout in use, as the
// travel id: what a command checks before it stages a travel.
func (a *App) SolveTravel(s config.SavedTravel) (*layout.Mapping, error) {
	return SolveTravelOn(a.Current().Layout, s)
}

// SolveTravelOn solves a travel's definition on l: a caller that reads
// more of the layout than the solve keeps the one it read.
func SolveTravelOn(l *layout.Layout, s config.SavedTravel) (*layout.Mapping, error) {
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

// SetTravels writes mappings.saved.yaml and puts the travels in use,
// under the data gate and no house lock (the build's decision 25), as
// places are written (SetPlaces). First everything that can fail: the
// file must load (one that doesn't is never written over), the travels it
// changes are solved on the layout in use, the file is encoded and read
// back. Then one Keep: the deadline, the comparison with what Glowstack
// read, the rename. Then the new travels are put in use with one pointer
// swap, holding the stack's lock for it only (so a change to the house
// reads one set of travels throughout): the engine is given the new
// solves in place of the old, each look on a travel that changed is drawn
// along the new one from its next frame, and the generation moves on.
// Nothing is reloaded, and no other look changes.
//
// note is what could not be done once the file was in place ("" for
// nothing). told, run once the change is recorded as made, records it in
// the history and tells the reload listeners.
func (h Held) SetTravels(w TravelsWrite) (note string, told func(), err error) {
	a := h.a
	if a.opts.DataDir == "" {
		return "", nil, fmt.Errorf("%w: no data folder: keeping travels needs --data", ErrTravelsWrite)
	}
	cur := a.Current()
	if cur.Config.TravelsErr != nil {
		return "", nil, fmt.Errorf("%w (%v), so it wasn't written over: fix it, then reload", ErrTravelsUnreadable, cur.Config.TravelsErr)
	}
	data, err := config.EncodeTravelsFile(w.Travels.Clone())
	if err != nil {
		return "", nil, fmt.Errorf("%w: %v", ErrTravelsWrite, err)
	}
	// Read back as the loader reads it, so what is in use is what a
	// restart reads.
	t, err := config.DecodeTravelsFile(data)
	if err != nil {
		return "", nil, fmt.Errorf("%w: %v", ErrTravelsWrite, err)
	}
	next := cur.Config.WithTravels(t, data)
	solved, err := solveChanged(cur.Layout, cur.Config, next)
	if err != nil {
		return "", nil, err
	}
	publish := func() {
		held := a.Stack.Begin()
		defer held.Abort()
		a.mu.Lock()
		ms := a.Mappings.Replace(solved)
		a.Config, a.Mappings = next, ms
		// The same engine, so every pattern carries on; each look on a
		// travel that changed is drawn along the new one from its next
		// frame.
		a.Engine.SetMappings(ms)
		a.gen++
		a.mu.Unlock()
	}
	commit := func() {
		a.placesChanged(PlacesChange{By: w.By, Things: w.Things, Words: w.Words})
		if w.Commit != nil {
			w.Commit()
		}
	}
	after, err := h.Keep(config.TravelsFileName, cur.Config.TravelsRead, data, w.Last, publish, commit)
	switch {
	case errors.Is(err, ErrKeptChanged):
		return "", nil, fmt.Errorf("%w, so it wasn't written over: reload the config to read it, then try again", ErrTravelsChanged)
	case err != nil:
		return "", nil, err
	}
	if after != nil {
		note = strings.ReplaceAll(after.Error(), "\n", "; ")
		a.Log.Warn("mappings.saved.yaml was replaced, but not all of it was kept safe", "problem", after)
	}
	return note, func() { a.travelsWritten(w) }, nil
}

// travelsWritten tells the history and the reload listeners, once the
// change is recorded.
func (a *App) travelsWritten(w TravelsWrite) {
	a.Journal.Record(journal.Entry{By: w.By, What: journal.Travel, IDs: w.IDs, Text: w.Text})
	a.obsMu.RLock()
	fns := append([]func(){}, a.onReload...)
	a.obsMu.RUnlock()
	for _, fn := range fns {
		fn()
	}
}
