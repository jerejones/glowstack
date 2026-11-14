// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// Shows made, changed and kept in the app (slice E9b; decision E9b.1 in
// docs/architecture.md).
//
// A show is an effect. The shows in effect are presets.yaml's, each in the
// app's version where it was changed here, then the shows made here
// (config.Config.ShowsInEffect, from the data folder's shows.saved.yaml).
// They are registered at start, again at each reload, and at once when a
// show is saved, without a restart: the registry is changed in place,
// with the house left alone.
//
// What plays never follows the library (the build's decision 17, for
// shows): every layer that plays a show owns a copy of it and of every
// show it contains (stack.Layer.Show), given when it is put on or given
// another look or pattern, saved beside it in state.json. The engine plays
// the registered show while its version is the copy's, and one built from
// the copy otherwise. So saving, changing, restoring or deleting a show,
// or a reload or restart after a hand edit, never changes a show that is
// on; putting it on again does.

// Errors from SetSavedShow.
var (
	// ErrShowsUnreadable: shows.saved.yaml doesn't load, so it is never
	// written over until it is fixed and the config reloaded.
	ErrShowsUnreadable = errors.New(config.SavedShowsFileName + " doesn't load")
	// ErrShowsChanged: shows.saved.yaml changed on disk since it was read.
	ErrShowsChanged = errors.New(config.SavedShowsFileName + " changed on disk since Glowstack read it")
	// ErrBadShow: the show doesn't check out, or would leave a show that
	// doesn't.
	ErrBadShow = errors.New("the show can't be kept")
)

// PinShow is the stack's Pin: a layer that plays a show is given its own
// copy of it, when it is given its look (fresh) or has no copy of this
// show; any other layer keeps the copy it has, and one that plays no show
// has none. A try-on's look and a screen's draft are pinned the same way.
func (a *App) PinShow(l *stack.Layer, fresh bool) error {
	v := a.Current()
	effect, _, err := v.Engine.Expand(l)
	if err != nil {
		return nil // the check that follows says why
	}
	if !fresh && l.Show != nil && l.Show.Effect == effect {
		return nil
	}
	def, ok := a.Effects.Get(effect)
	if !ok || def.Version == "" {
		if !ok && l.Show != nil && l.Show.Effect == effect {
			return nil // a show no longer registered: it plays its copy
		}
		l.Show = nil
		return nil
	}
	l.Show = a.ShowCopy(v.Config, effect)
	return nil
}

// ShowCopy is a copy of show id as cfg has it in effect, with every show
// it contains; nil for no such show.
func (a *App) ShowCopy(cfg *config.Config, id string) *stack.ShowCopy {
	all := showsByID(cfg.ShowsInEffect())
	if _, ok := all[id]; !ok {
		return nil
	}
	closure := effects.ShowClosure(all, id)
	return &stack.ShowCopy{Effect: id, Version: effects.ClosureVersion(closure), Shows: closure}
}

func showsByID(shows []config.Show) map[string]config.Show {
	m := make(map[string]config.Show, len(shows))
	for _, s := range shows {
		m[s.ID] = s
	}
	return m
}

// ShowsChange is a change of the shows in effect the watch is told of: a
// command's write of shows.saved.yaml, with the shows whose version it
// changed; or a reload (Reload), whatever it changed: a reload is a
// source, and nothing compares what it read (the build's decision 18;
// WP19 review 1, R2).
type ShowsChange struct {
	By     journal.By
	IDs    []string
	Reload bool
}

// WatchShows sets fn to be told of every change of the shows in effect,
// with the shows' lock held, at the one point each passes, before anyone
// else can change them: a write of shows.saved.yaml, at its rename, and
// every reload, whatever it changed. It is the equivalent of
// stack.Stack.Watch, for undo's marks (the build's decision 18). fn must
// be quick.
func (a *App) WatchShows(fn func(ShowsChange)) {
	a.showsWatch.Store(&fn)
}

func (a *App) showsChanged(c ShowsChange) {
	if len(c.IDs) == 0 && !c.Reload {
		return
	}
	if fn := a.showsWatch.Load(); fn != nil {
		(*fn)(c)
	}
}

// showDefs builds the shows in effect as cfg has them, without
// registering them: each show's cues take the shows from the list and
// every other effect from the registry.
func (a *App) showDefs(cfg *config.Config) (map[string]*render.Def, []string, config.Errors) {
	get := func(id string) (*render.Def, bool) {
		d, ok := a.Effects.Get(id)
		if ok && d.Version != "" {
			return nil, false // a show not in the list is no show
		}
		return d, ok
	}
	return effects.BuildShows(get, cfg.ShowsInEffect())
}

// registerShows makes the registry's shows those of defs (in order):
// a show whose version changed is replaced in place, keeping its WLED
// id; a new one is registered with the next free id; one that is gone is
// removed. It returns the ids whose version changed, and what it could
// not do, for its caller to log once no lock but the gate is held. The
// shows' lock is held.
func (a *App) registerShows(defs map[string]*render.Def, order []string) (changed []string, problems []func()) {
	for _, d := range a.Effects.All() {
		if d.Version == "" {
			continue
		}
		if _, ok := defs[d.ID]; !ok {
			a.Effects.Remove(d.ID)
			changed = append(changed, d.ID)
		}
	}
	for _, id := range order {
		d := defs[id]
		old, ok := a.Effects.Get(id)
		switch {
		case ok && old.Version == "":
			problems = append(problems, func() { a.Log.Warn("a show has the id of another pattern, so it isn't used", "show", id) })
		case ok && old.Version == d.Version:
		case ok:
			d.WLED = nil
			if old.WLED != nil {
				effects.BindWLEDAt(d, old.WLED.FX) // it keeps its WLED id
			}
			if err := a.Effects.Replace(d); err != nil {
				problems = append(problems, func() { a.Log.Warn("a show couldn't be put in place", "show", id, "err", err) })
				continue
			}
			changed = append(changed, id)
		default:
			effects.BindWLED(a.Effects, d)
			if err := a.Effects.Register(d); err != nil {
				problems = append(problems, func() { a.Log.Warn("a show couldn't be registered", "show", id, "err", err) })
				continue
			}
			changed = append(changed, id)
		}
	}
	slices.Sort(changed)
	return changed, problems
}

// syncShows registers the shows in effect as cfg has them, at a reload:
// one that doesn't build is left out, with a warning. It tells the watch
// of every show whose version changed. reloadMu is held.
func (a *App) syncShows(by journal.By, cfg *config.Config) {
	a.showMu.Lock()
	defs, order, errs := a.showDefs(cfg)
	changed, problems := a.registerShows(defs, order)
	a.showsChanged(ShowsChange{By: by, IDs: changed, Reload: true})
	a.showMu.Unlock()
	// Said with no lock held but the gate.
	for _, e := range errs {
		a.Log.Warn("a show can't be played, so it is left out", "err", e)
	}
	for _, fn := range problems {
		fn()
	}
}

// SavedShowEntry is one show's entry in shows.saved.yaml: its version
// there (nil for none) and the hash kept of its original, for a config
// show changed here ("" for none).
type SavedShowEntry struct {
	ID       string // the show's id, as the write made it
	Show     *config.Show
	Original string
}

// entryOf is show id's entry in cfg's shows.saved.yaml, as a copy.
func entryOf(cfg *config.Config, id string) SavedShowEntry {
	e := SavedShowEntry{ID: id}
	if s, ok := cfg.SavedShow(id); ok {
		c := *s
		c.Pos, c.Saved = config.Pos{}, false
		c.Cues, c.Acts = slices.Clone(c.Cues), slices.Clone(c.Acts)
		e.Show = &c
	}
	e.Original = cfg.SavedShows.Originals[id]
	return e
}

// freeShowID is base if no show, pattern or look has it, else the first
// free of base-2, base-3, …: bounded, since among one more candidate than
// there are ids one is free.
func (a *App) freeShowID(cfg *config.Config, base string) (string, bool) {
	shows := showsByID(cfg.ShowsInEffect())
	taken := func(id string) bool {
		_, show := shows[id]
		_, pattern := a.Effects.Get(id)
		_, look := cfg.Preset(id)
		return show || pattern || look
	}
	limit := len(shows) + len(cfg.Presets) + len(a.Effects.All()) + 2
	for n := 1; n <= limit; n++ {
		id := base
		if n > 1 {
			id = base + "-" + strconv.Itoa(n)
		}
		if !taken(id) {
			return id, true
		}
	}
	return "", false
}

// ShowHash names a show as written (its name and acts included): the
// hash kept of a config show's original when it is first changed here.
func ShowHash(s config.Show) string {
	s.Pos, s.Saved = config.Pos{}, false
	s.Cues = slices.Clone(s.Cues)
	for i := range s.Cues {
		s.Cues[i].Pos = config.Pos{}
	}
	s.Acts = slices.Clone(s.Acts)
	for i := range s.Acts {
		s.Acts[i].Pos = config.Pos{}
	}
	b, _ := json.Marshal(s)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// ShowEdit is one show's entry change in a write of the shows kept in the
// app: show ID's entry in shows.saved.yaml becomes Show (nil takes it
// out: a show made here deleted, or a config show's original restored).
// The original's hash kept beside it is worked out under the shows'
// lock: kept as it is when the show was already changed here, the config
// original's when it is changed here for the first time, none when the
// entry is taken out; with Exact, it is Original as given (an undo puts
// back an entry exactly as it was).
type ShowEdit struct {
	ID   string
	Show *config.Show
	// Create makes a new show and never replaces one: under the write's
	// lock, ID is taken as it is if no show, pattern or look has it, and
	// otherwise the first free of ID-2, ID-3, … (a bounded search). The
	// id written is in the entries handed to Commit (SavedShowEntry.ID).
	// Without it, the change is to show ID, whatever is there.
	Create   bool
	Exact    bool
	Original string
}

// ShowChange is one write of the shows kept in the app that SetSavedShow
// makes: the edit given inline (ID, Show, Create, Exact, Original), and
// More, every other show's entry changed in the same write (a save of a
// show with the shows inside it that have changes, or its undo). All of
// them are made, in one file, or none.
type ShowChange struct {
	ID       string
	Show     *config.Show
	Create   bool
	Exact    bool
	Original string
	More     []ShowEdit
	// What and Text are the history's entry for it.
	What journal.What
	Text string
	// Guard, if set, is the last check before the change is made (a
	// command's deadline). A refusal makes nothing.
	Guard func() error
	// Check, if set, is called first, with the shows' locks held and the
	// config as it is there: whether the change may be made at all (a
	// restore's or a delete's rule, an undo's marks, a save's versions),
	// judged where every change of the shows passes, so none can come
	// between the judgment and the write. A refusal makes nothing.
	Check func(cur *config.Config) error
	// Commit, if set, is called once the change is made and the watch
	// told, with the shows' locks still held, with the entries the write
	// replaced (was) and the ones it left (now), one for each edit in
	// order (the inline one first), all read under those locks: the
	// command builds its undo item from them, and registers it there, at
	// the marking point, so no change can come between the write and its
	// item or its marks (the build's decision 18; WP19 reviews 1 and 2).
	// It must not fail.
	Commit func(was, now []SavedShowEntry)
}

// edits are c's edits, the inline one first.
func (c ShowChange) edits() []ShowEdit {
	return append([]ShowEdit{{ID: c.ID, Show: c.Show, Create: c.Create, Exact: c.Exact, Original: c.Original}}, c.More...)
}

// SetSavedShow makes one change to the shows kept in the app, of one show
// or of several in one file (ShowChange.More): the one change the new UI's
// show commands make, and their undo.
//
// It changes the shows and nothing else: no house lock, nothing written to
// state.json, no reload; every show that is on plays its own copy (see
// above). First everything that reads, waits or can fail: the shows in
// effect after the change built and checked (a show that contains another
// keeps building, a show can't go inside itself, its areas exist), the
// file encoded. Then one Keep of shows.saved.yaml (kept.go; decision 16),
// whose last steps are Guard, the comparison with the file as Glowstack
// read it, and the rename. Then, with nothing left that can fail, the
// registry and the published config are changed, the watch told and
// Commit called, under the shows' lock. The data gate is held (h) by the
// command throughout.
//
// On success it returns told, which the caller runs once it has recorded
// the change as made: it records the change in the history.
func (h Held) SetSavedShow(by journal.By, c ShowChange) (told func(), err error) {
	a := h.a
	if a.opts.DataDir == "" {
		return nil, ErrNoDataDir
	}
	edits := c.edits()
	for _, e := range edits {
		if !presetID.MatchString(e.ID) {
			return nil, fmt.Errorf("%w: id %q: use letters, digits, '.', '_' and '-'", ErrBadShow, e.ID)
		}
	}
	// The data gate is held (h), so the config this publishes has every
	// other change in it; then the shows' registry's lock.
	a.showMu.Lock()
	defer a.showMu.Unlock()
	cur := a.Current()
	for i, e := range edits {
		if !e.Create {
			continue
		}
		// Free now, under the lock the write holds: never a show a
		// reload brought in since the command was pressed (WP19 review
		// 3, M1).
		id, ok := a.freeShowID(cur.Config, e.ID)
		if !ok {
			return nil, fmt.Errorf("%w: every id made from %s is taken", ErrBadShow, e.ID)
		}
		edits[i].ID = id
	}
	for i, e := range edits {
		for _, o := range edits[:i] {
			if o.ID == e.ID {
				return nil, fmt.Errorf("%w: %s is changed twice in one write", ErrBadShow, e.ID)
			}
		}
	}
	if c.Check != nil {
		if err := c.Check(cur.Config); err != nil {
			return nil, err
		}
	}
	if cur.Config.SavedShowsErr != nil {
		return nil, fmt.Errorf("%w (%v), so it wasn't written over: fix it, then reload", ErrShowsUnreadable, cur.Config.SavedShowsErr)
	}
	file := cur.Config.SavedShows
	file.Shows = slices.Clone(file.Shows)
	file.Originals = maps.Clone(file.Originals)
	was := make([]SavedShowEntry, len(edits))
	now := make([]SavedShowEntry, len(edits))
	for k, e := range edits {
		// What this replaces, read here, under the lock the write holds.
		was[k] = entryOf(cur.Config, e.ID)
		now[k] = SavedShowEntry{ID: e.ID, Show: e.Show, Original: e.Original}
		if !e.Exact {
			now[k].Original = ""
			if e.Show != nil {
				now[k].Original = was[k].Original
				if orig, fromConfig := cur.Config.ConfigShow(e.ID); fromConfig && was[k].Show == nil {
					now[k].Original = ShowHash(*orig) // "Changed here" from now on
				}
			}
		}
		i := slices.IndexFunc(file.Shows, func(s config.Show) bool { return s.ID == e.ID })
		if e.Show != nil {
			s := *e.Show
			s.ID, s.Pos, s.Saved = e.ID, config.Pos{}, true
			if err := cur.Config.CheckShow(&s); err != nil {
				return nil, fmt.Errorf("%w: %v", ErrBadShow, err)
			}
			if i >= 0 {
				file.Shows[i] = s
			} else {
				file.Shows = append(file.Shows, s)
			}
		} else if i >= 0 {
			file.Shows = slices.Delete(file.Shows, i, i+1)
		}
		if now[k].Original != "" {
			if file.Originals == nil {
				file.Originals = map[string]string{}
			}
			file.Originals[e.ID] = now[k].Original
		} else {
			delete(file.Originals, e.ID)
		}
	}
	if len(file.Originals) == 0 {
		file.Originals = nil
	}
	next := cur.Config.WithSavedShows(file, cur.Config.SavedShowsRead)
	inEffect := showsByID(next.ShowsInEffect())
	for _, e := range edits {
		if _, ok := inEffect[e.ID]; ok {
			continue
		}
		// Gone: no show may still contain it.
		for _, s := range next.ShowsInEffect() {
			if slices.ContainsFunc(s.Cues, func(q config.ShowCue) bool { return q.Effect == e.ID }) {
				return nil, fmt.Errorf("%w: %s is used in %s", ErrBadShow, e.ID, cmpName(s.Name, s.ID))
			}
		}
	}
	defs, order, errs := a.showDefs(next)
	if len(errs) > 0 {
		return nil, fmt.Errorf("%w: %v", ErrBadShow, errs.Err())
	}
	for _, e := range edits {
		if d, ok := a.Effects.Get(e.ID); ok && d.Version == "" {
			return nil, fmt.Errorf("%w: %s is the id of a pattern", ErrBadShow, e.ID)
		}
	}
	data, err := config.EncodeShowsFile(file)
	if err != nil {
		return nil, err
	}
	if _, err := config.DecodeShowsFile(data); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrBadShow, err) // what would be written wouldn't read back
	}
	read := cur.Config.SavedShowsRead
	a.saveStep("staged")
	// Replaced, then, with nothing left that can fail: the registry and
	// the published config changed, the watch told, Commit called. What
	// the registry couldn't do is logged once the gate is let go.
	var problems []func()
	ids := make([]string, len(edits))
	for i, e := range edits {
		ids[i] = e.ID
	}
	publish := func() {
		a.saveStep("renamed")
		var changed []string
		changed, problems = a.registerShows(defs, order)
		a.mu.Lock()
		a.Config = next.WithSavedShows(file, data)
		a.mu.Unlock()
		for _, id := range ids {
			if !slices.Contains(changed, id) {
				changed = append(changed, id) // a name or its acts: a change all the same
			}
		}
		a.showsChanged(ShowsChange{By: by, IDs: changed})
	}
	commit := func() {
		if c.Commit != nil {
			for i := range now {
				if now[i].Show != nil {
					n := *now[i].Show
					n.ID, n.Pos, n.Saved = now[i].ID, config.Pos{}, false
					now[i].Show = &n
				}
			}
			c.Commit(was, now)
		}
	}
	after, err := h.Keep(config.SavedShowsFileName, read, data, c.Guard, publish, commit)
	switch {
	case errors.Is(err, ErrKeptChanged):
		return nil, fmt.Errorf("%w, so it wasn't written over: reload the config to read it, then try again", ErrShowsChanged)
	case err != nil:
		return nil, err
	}
	h.Later(func() {
		for _, fn := range problems {
			fn()
		}
		if after != nil {
			a.Log.Warn(config.SavedShowsFileName+" was replaced, but not all of it was kept safe", "problem", strings.ReplaceAll(after.Error(), "\n", "; "))
		}
	})
	a.saveStep("published")
	return func() {
		a.Journal.Record(journal.Entry{By: by, What: c.What, IDs: ids, Text: c.Text})
	}, nil
}
