// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/preset"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// Errors from SavePreset and DeletePreset.
var (
	// ErrNoDataDir: there's no data folder to save presets in.
	ErrNoDataDir = errors.New("no data folder: saving presets needs --data")
	// ErrReadOnlyPreset: the preset is in the config folder's presets.yaml,
	// which Glowstack never rewrites.
	ErrReadOnlyPreset = errors.New("the preset is in presets.yaml, which Glowstack never changes")
	// ErrNoSavedPreset: there's no saved preset with that id.
	ErrNoSavedPreset = errors.New("no saved preset")
	// ErrBadPreset: the preset doesn't check out (id, effect, params,
	// palette or mapping).
	ErrBadPreset = errors.New("invalid preset")
)

// PresetOptions enables the library UI's non-destructive editing semantics.
// The legacy CLI/API behavior is unchanged when Library is false.
type PresetOptions struct {
	Library bool
	Pinned  *bool
}

var presetID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

// SavePreset adds p to presets.saved.yaml in the data folder, or replaces
// the saved preset with its id, then reloads so it can be used at once.
// It's checked first against the effects, palettes and mappings. A preset
// that's only in presets.yaml can't be replaced (ErrReadOnlyPreset); save
// it under another id, unless PresetOptions.Library is set. Library edits
// preserve running looks. created is false if a saved preset was replaced.
//
// The file is written atomically through the Store. If the reload fails,
// the old file is put back and nothing changes.
func (a *App) SavePreset(by journal.By, p config.Preset, options ...PresetOptions) (created bool, res *ReloadResult, err error) {
	var opt PresetOptions
	if len(options) > 0 {
		opt = options[0]
	}
	if !presetID.MatchString(p.ID) {
		return false, nil, fmt.Errorf("%w: id %q: use letters, digits, '.', '_' and '-'", ErrBadPreset, p.ID)
	}
	h, unlock := a.LockData()
	defer unlock()
	f, old, err := h.readSaved()
	if err != nil {
		return false, nil, err
	}
	i := slices.IndexFunc(f.Presets, func(q config.Preset) bool { return q.ID == p.ID })
	v := a.Current()
	if q, ok := v.Config.Preset(p.ID); ok && !q.Saved && i < 0 && !opt.Library {
		return false, nil, fmt.Errorf("preset %q: %w; save it under another id", p.ID, ErrReadOnlyPreset)
	}
	if err := preset.CheckSpec(preset.Expand(p, nil), a.Effects, v.Palettes, v.Layout.Pitch, v.Engine.CheckMapping); err != nil {
		return false, nil, fmt.Errorf("%w %s: %v", ErrBadPreset, p.ID, err)
	}
	if len(p.Except) > 0 && len(p.Targets) == 0 {
		return false, nil, fmt.Errorf("%w %s: except requires targets", ErrBadPreset, p.ID)
	}
	for _, areaID := range append(slices.Clone(p.Targets), p.Except...) {
		if _, ok := v.Layout.Area(areaID); !ok {
			return false, nil, fmt.Errorf("%w %s: unknown area %q", ErrBadPreset, p.ID, areaID)
		}
	}
	if len(p.Targets) > 0 {
		probe := stack.Layer{Effect: p.Effect, Params: p.Params}
		probe.SetPlace(p.Targets, p.Except)
		if err := v.Engine.Check(&probe); err != nil {
			return false, nil, fmt.Errorf("%w %s: %v", ErrBadPreset, p.ID, err)
		}
	}
	p.Pos, p.Saved = config.Pos{}, false
	if i >= 0 {
		f.Presets[i] = p
	} else {
		f.Presets = append(f.Presets, p)
	}
	f.Hidden = slices.DeleteFunc(f.Hidden, func(id string) bool { return id == p.ID })
	if opt.Pinned != nil {
		if f.Pins == nil {
			f.Pins = map[string]bool{}
		}
		f.Pins[p.ID] = *opt.Pinned
	}
	var preserve []string
	if opt.Library {
		preserve = []string{p.ID}
	}
	res, err = h.writeSaved(by, p.ID, f, old, preserve...)
	if err == nil {
		h.Later(func() { a.recordLibrary(by, journal.SaveLook, p.ID, p.Name) })
	}
	return i < 0, res, err
}

// DeletePreset removes a preset from presets.saved.yaml and reloads. A
// configured preset with the same id, if any, takes effect again. Layers
// that named the preset and no longer validate are dropped (see
// ReloadResult.Dropped). With Library set, the ID is hidden even if configured,
// and running looks keep their expanded specification.
func (a *App) DeletePreset(by journal.By, id string, options ...PresetOptions) (*ReloadResult, error) {
	h, unlock := a.LockData()
	defer unlock()
	f, old, err := h.readSaved()
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(f.Presets, func(q config.Preset) bool { return q.ID == id })
	if len(options) > 0 && options[0].Library {
		if _, ok := a.Current().Config.Preset(id); !ok {
			return nil, fmt.Errorf("%w %q", ErrNoSavedPreset, id)
		}
		if i >= 0 {
			f.Presets = slices.Delete(f.Presets, i, i+1)
		}
		if !slices.Contains(f.Hidden, id) {
			f.Hidden = append(f.Hidden, id)
		}
		delete(f.Pins, id)
		return h.recordDelete(by, id, f, old, id)
	}
	if i < 0 {
		if _, ok := a.Current().Config.Preset(id); ok {
			return nil, fmt.Errorf("preset %q: %w", id, ErrReadOnlyPreset)
		}
		return nil, fmt.Errorf("%w %q", ErrNoSavedPreset, id)
	}
	f.Presets = slices.Delete(f.Presets, i, i+1)
	return h.recordDelete(by, id, f, old)
}

// recordDelete writes f and records the deletion of preset id if the
// write and reload worked.
func (h Held) recordDelete(by journal.By, id string, f *config.PresetsFile, old []byte, preserve ...string) (*ReloadResult, error) {
	a := h.a
	name := ""
	if p, ok := a.Current().Config.Preset(id); ok {
		name = p.Name
	}
	res, err := h.writeSaved(by, id, f, old, preserve...)
	if err == nil {
		h.Later(func() { a.recordLibrary(by, journal.DeleteLook, id, name) })
	}
	return res, err
}

// readSaved reads presets.saved.yaml from the disk, for the old entry
// points, which take a hand edit made since the last reload into their
// write and reload it with it, as they always have. old is its content,
// nil if there's no file yet.
func (h Held) readSaved() (f *config.PresetsFile, old []byte, err error) {
	if h.a.opts.DataDir == "" {
		return nil, nil, ErrNoDataDir
	}
	old, err = h.Read(config.SavedPresetsFileName)
	if errors.Is(err, fs.ErrNotExist) {
		return &config.PresetsFile{Schema: 1}, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	if f, err = config.DecodePresetsFile(config.SavedPresetsFileName, old); err != nil {
		return nil, nil, fmt.Errorf("%s doesn't load, so it wasn't changed: %w", config.SavedPresetsFileName, err)
	}
	return f, old, nil
}

// writeSaved writes f, if the file is still old, and reloads, putting old
// back if the reload fails: the old entry points' write of the library
// (/api/v1, glowctl, the WLED devices). It marks the screens' undo items
// on look id as a change by another hand (WatchLibrary), and the reload
// marks every item on a look, as every reload does.
func (h Held) writeSaved(by journal.By, id string, f *config.PresetsFile, old []byte, preserve ...string) (*ReloadResult, error) {
	a := h.a
	data, err := config.EncodePresetsFile(f)
	if err != nil {
		return nil, err
	}
	r, ok := a.Store.(storage.Replacer)
	if !ok {
		return h.writeConfig(by, config.SavedPresetsFileName, data, old, preserve...)
	}
	// Compared with what was just read, up to the rename (decision 16).
	after, err := r.Replace(config.SavedPresetsFileName, data, old, old != nil, nil)
	if err != nil {
		if errors.Is(err, storage.ErrChanged) {
			return nil, fmt.Errorf("%s changed on disk while it was being saved, so it wasn't written over; try again", config.SavedPresetsFileName)
		}
		return nil, err
	}
	a.libraryChanged(SavedLooksChange{By: by, IDs: []string{id}})
	res, err := h.reload(by, preserve)
	if err == nil {
		if after != nil {
			// Saved; what could not be done once it was in place is said
			// with the reload's warnings, and logged.
			problem := h.warnDurability(config.SavedPresetsFileName, after)
			res.Warnings = append(res.Warnings, config.SavedPresetsFileName+" was saved, but "+problem+", so it may not survive a power cut")
		}
		return res, nil
	}
	back := old
	if back == nil {
		back = []byte("schema: 1\n")
	}
	if _, werr := r.Replace(config.SavedPresetsFileName, back, data, true, nil); werr != nil {
		h.Later(func() { a.Log.Error("restoring "+config.SavedPresetsFileName, "err", werr) })
		return nil, fmt.Errorf("reload failed: %v; restoring %s: %w", err, config.SavedPresetsFileName, werr)
	}
	return nil, err
}

// PinPreset stores a shared library preference without changing a preset.
func (a *App) PinPreset(by journal.By, id string, pinned bool) (*ReloadResult, error) {
	h, unlock := a.LockData()
	defer unlock()
	if _, ok := a.Current().Config.Preset(id); !ok {
		return nil, fmt.Errorf("%w %q", ErrNoSavedPreset, id)
	}
	f, old, err := h.readSaved()
	if err != nil {
		return nil, err
	}
	if f.Pins == nil {
		f.Pins = map[string]bool{}
	}
	f.Pins[id] = pinned
	res, err := h.writeSaved(by, id, f, old)
	if err == nil {
		name := ""
		if p, ok := res.Config.Preset(id); ok {
			name = p.Name
		}
		what := journal.PinLook
		if !pinned {
			what = journal.UnpinLook
		}
		h.Later(func() { a.recordLibrary(by, what, id, name) })
	}
	return res, err
}

// SavedLook is what the data folder's presets.saved.yaml holds for one
// look id: its saved version (nil for none, so the config's shows, if
// there is one) and whether it is pinned to Tonight.
type SavedLook struct {
	Preset *config.Preset
	Pinned bool
}

// SavedLookOf is what presets.saved.yaml holds for id, as it was last
// read or written (the published config): it reads no file and never
// waits on one.
func (a *App) SavedLookOf(id string) (SavedLook, error) {
	if a.opts.DataDir == "" {
		return SavedLook{}, ErrNoDataDir
	}
	return savedLookIn(a.Current().Config, id)
}

// savedLookIn is what cfg's presets.saved.yaml holds for id.
func savedLookIn(cfg *config.Config, id string) (SavedLook, error) {
	f, err := cfg.SavedFile()
	if err != nil {
		return SavedLook{}, err
	}
	var s SavedLook
	if i := slices.IndexFunc(f.Presets, func(q config.Preset) bool { return q.ID == id }); i >= 0 {
		p := f.Presets[i]
		s.Preset = &p
	}
	s.Pinned = f.Pins[id]
	return s, nil
}

// LibraryChange is one change to the library that SetSavedLook makes:
// look ID's entry in presets.saved.yaml becomes Look.
type LibraryChange struct {
	ID   string
	Look SavedLook
	// What and Text are the history's entry for it.
	What journal.What
	Text string
	// Guard, if set, is the last check before the change is made (a
	// command's deadline). A refusal makes nothing.
	Guard func() error
	// Companion, if set, is another kept file written with it (the UI's
	// library.json), compared with what was last read like any kept file.
	Companion *Companion
	// Commit, if set, is called once the change is made, published and
	// the watch told, with the data gate still held, with the entry the
	// write replaced (was) and the one it left (now), was read under the
	// gate: the command builds its undo item from them and registers it
	// there, so no change can come between the write and its item or its
	// marks (the build's decisions 18 and 25). It must not fail.
	Commit func(was, now SavedLook)
}

// Companion is a kept file written with a library change, through Keep:
// put in place just before presets.saved.yaml (Before) or just after it.
// A file that must hold something whenever the saved file does (an
// original's hash for a look changed here) goes before; one that must
// lose something only once the saved file has (the hash of a look
// restored) after. So a stop between the two renames leaves each as safe
// as it can be.
type Companion struct {
	Name string
	// Read is the file as last read or written (nil: there is none); Data
	// is what it is to be.
	Read, Data []byte
	// Back, for one put in place before, is what puts it back if the
	// change is then refused at the saved file: written only if the file
	// is still Data.
	Back   []byte
	Before bool
	// Published is told, memory only, what the file now holds (data), or
	// that Glowstack no longer knows (err: a write after the saved file's,
	// or a putting back, was refused or failed; the file is left as it is,
	// and its writes are refused until a reload reads it again).
	Published func(data []byte, err error)
}

// SavedLooksChange is a change of presets.saved.yaml the watch is told of:
// a write, with the looks whose entry it changed, or a reload (Reload),
// whatever it changed: a reload is a source, and nothing compares what it
// read (the build's decision 18).
type SavedLooksChange struct {
	By     journal.By
	IDs    []string
	Reload bool
}

// WatchLibrary sets fn to be told of every change of presets.saved.yaml,
// with the data gate held, at the one point each passes, before anyone
// else can change it: a new UI library command's write (its undo
// included) once it is published, an old entry point's write (/api/v1,
// glowctl, the WLED devices), and every reload. It is the equivalent of
// stack.Stack.Watch, for undo's marks. fn must be quick.
func (a *App) WatchLibrary(fn func(SavedLooksChange)) {
	a.libraryWatch.Store(&fn)
}

func (a *App) libraryChanged(c SavedLooksChange) {
	if fn := a.libraryWatch.Load(); fn != nil {
		(*fn)(c)
	}
}

// SetSavedLook makes one change to the library (LibraryChange): it is the
// one change the new UI's library commands make, and their undo. A saved
// version set or taken away, a pin set or cleared; a config look hidden
// by an older delete is shown again when a version is saved. The data
// gate is held (h), by the command, from its first read to its last mark.
//
// It changes the library and nothing else (decision 17). Every look on the
// house, in the previews and in a try-on owns the look it was given
// (stack.Layer.Base), so what plays doesn't follow the library: no house
// lock is taken, nothing is written to state.json, and the engine, the
// compositor and every pattern's state are left as they are. A look put
// on from now on is given the new version.
//
// The library it changes is presets.saved.yaml as Glowstack last read or
// wrote it (the published config), never the disk read again: a hand edit
// made since is not taken in, and the write refuses rather than write
// over it (decision 16). First everything that can fail: the new version
// checked, the new library made (config.WithSaved). Then a companion that
// goes first, through Keep at the deadline; then one Keep of
// presets.saved.yaml (the deadline, the comparison with what was read,
// the rename, the new library published in memory, the watch told and
// Commit called); then a companion that goes after, through Keep. All of
// it with the gate held, and every write compared with what was last
// read. A refusal at the saved file puts a companion that went first
// back, only if it is still what was written; one that can't be is left
// as it is and published as not known (Companion.Published), so nothing
// anyone wrote is lost and the next write that needs it waits for a
// reload.
//
// On success it returns told, which the caller runs once it has recorded
// the change as made (decision F5a.11): it records the change in the
// history, which tells the listeners; and note, what could not be done
// once the saved file was in place ("" for nothing), for the reply.
func (h Held) SetSavedLook(by journal.By, c LibraryChange) (told func(), note string, err error) {
	a := h.a
	if a.libraryBlocked != nil {
		return nil, "", a.libraryBlocked
	}
	id, s := c.ID, c.Look
	if !presetID.MatchString(id) {
		return nil, "", fmt.Errorf("%w: id %q: use letters, digits, '.', '_' and '-'", ErrBadPreset, id)
	}
	if a.opts.DataDir == "" {
		return nil, "", ErrNoDataDir
	}
	v := a.Current()
	read := v.Config.SavedPresetsRead
	f, err := v.Config.SavedFile()
	if err != nil {
		return nil, "", err
	}
	// What this replaces, read here, under the gate the write holds.
	was, err := savedLookIn(v.Config, id)
	if err != nil {
		return nil, "", err
	}
	i := slices.IndexFunc(f.Presets, func(q config.Preset) bool { return q.ID == id })
	if s.Preset != nil {
		p := *s.Preset
		p.ID, p.Pos, p.Saved = id, config.Pos{}, false
		if err := preset.CheckSpec(preset.Expand(p, nil), a.Effects, v.Palettes, v.Layout.Pitch, v.Engine.CheckMapping); err != nil {
			return nil, "", fmt.Errorf("%w %s: %v", ErrBadPreset, id, err)
		}
		if i >= 0 {
			f.Presets[i] = p
		} else {
			f.Presets = append(f.Presets, p)
		}
		f.Hidden = slices.DeleteFunc(f.Hidden, func(h string) bool { return h == id })
	} else if i >= 0 {
		f.Presets = slices.Delete(f.Presets, i, i+1)
	}
	if s.Pinned {
		if f.Pins == nil {
			f.Pins = map[string]bool{}
		}
		f.Pins[id] = true
	} else {
		delete(f.Pins, id)
	}
	data, err := config.EncodePresetsFile(f)
	if err != nil {
		return nil, "", err
	}
	// The library as it will be, read back as the loader reads it.
	saved, err := config.DecodePresetsFile(config.SavedPresetsFileName, data)
	if err != nil {
		return nil, "", err
	}
	next := v.Config.WithSaved(saved, data)
	warnings := a.checkPresets(View{Config: next, Layout: v.Layout, Mappings: v.Mappings, Palettes: v.Palettes, Engine: v.Engine})
	a.saveStep("staged")
	comp := c.Companion
	// What must hold whenever the saved file does goes first, at the
	// deadline, compared with what was read; a refusal refuses the change.
	var notes []string
	// sayAfter keeps what could not be done once a file was in place: said
	// in the reply with the change, and logged once the gate is let go.
	sayAfter := func(name string, after error) {
		if problem := h.warnDurability(name, after); problem != "" {
			notes = append(notes, problem)
		}
	}
	if comp != nil && comp.Before {
		after, err := h.Keep(comp.Name, comp.Read, comp.Data, c.Guard, func() { comp.Published(comp.Data, nil) }, nil)
		sayAfter(comp.Name, after)
		if err != nil {
			if errors.Is(err, ErrKeptChanged) {
				return nil, "", fmt.Errorf("%w: %s changed on disk since Glowstack read it, so it wasn't written over: reload the config to read it, then try again", ErrLibraryChanged, comp.Name)
			}
			return nil, "", err
		}
	}
	// And what puts it back, should the saved file then be refused: only
	// over what was just written, never over an edit made since.
	putBack := func() {
		if comp == nil || !comp.Before {
			return
		}
		back, err := h.Keep(comp.Name, comp.Data, comp.Back, nil, func() { comp.Published(comp.Back, nil) }, nil)
		switch {
		case err != nil:
			comp.Published(nil, fmt.Errorf("%s couldn't be put back after a look wasn't saved: %w", comp.Name, err))
			h.Later(func() { a.Log.Warn("putting back what goes with a look not saved", "file", comp.Name, "err", err) })
		case back != nil:
			// Put back, and so as it was; not known to survive a power cut.
			problem := strings.ReplaceAll(back.Error(), "\n", "; ")
			h.Later(func() {
				a.Log.Warn(comp.Name+" was put back after a look wasn't saved, but not all of it was kept safe", "problem", problem)
			})
		}
	}
	publish := func() {
		a.saveStep("renamed")
		a.mu.Lock()
		a.Config, a.presetWarnings = next, warnings
		a.mu.Unlock()
	}
	commit := func() {
		a.libraryChanged(SavedLooksChange{By: by, IDs: []string{id}})
		if c.Commit != nil {
			now := s
			if now.Preset != nil {
				p := *now.Preset
				p.ID, p.Pos, p.Saved = id, config.Pos{}, false
				now.Preset = &p
			}
			c.Commit(was, now)
		}
		a.saveStep("published")
	}
	problem, err := h.Keep(config.SavedPresetsFileName, read, data, c.Guard, publish, commit)
	switch {
	case errors.Is(err, ErrKeptChanged):
		putBack()
		return nil, "", fmt.Errorf("%w: %s changed on disk since Glowstack read it, so it wasn't written over: reload the config to read it, then try again", ErrLibraryChanged, config.SavedPresetsFileName)
	case err != nil:
		putBack()
		return nil, "", err
	}
	// The change is made. What follows is said, never a refusal.
	sayAfter(config.SavedPresetsFileName, problem)
	// What must lose something only once the saved file has goes after it,
	// compared with what was read like the rest.
	if comp != nil && !comp.Before {
		after, err := h.Keep(comp.Name, comp.Read, comp.Data, nil, func() { comp.Published(comp.Data, nil) }, nil)
		switch {
		case err != nil:
			comp.Published(nil, fmt.Errorf("%s wasn't written with the look: %w", comp.Name, err))
			notes = append(notes, comp.Name+" wasn't changed with it ("+err.Error()+")")
			h.Later(func() { a.Log.Warn("saved a look, but not what goes with it", "file", comp.Name, "err", err) })
		default:
			sayAfter(comp.Name, after)
		}
	}
	return func() {
		a.Journal.Record(journal.Entry{By: by, What: c.What, IDs: []string{id}, Text: c.Text})
	}, strings.Join(notes, "; "), nil
}

// ErrLibraryChanged: presets.saved.yaml changed on disk since Glowstack
// read it, so a library command didn't write over it.
var ErrLibraryChanged = errors.New("the library changed on disk")

func (a *App) saveStep(step string) {
	if hook := a.SaveStep.Load(); hook != nil {
		(*hook)(step)
	}
}

// Shown is l as the old interfaces (/api/v1, glowctl, the WLED devices,
// the live map) show it (decision 17): naming its saved look while the
// library's version of that look is the one the layer owns, and, once the
// library has moved away from it, as the old program showed a look it
// kept as it was: its pattern and settings written in, named as the
// look was. It is how a layer is shown, and changes nothing.
func (a *App) Shown(l stack.Layer) stack.Layer {
	if l.Preset == "" || l.Base == nil || l.Base.Preset != l.Preset {
		return l
	}
	if p, ok := a.Current().Config.Preset(l.Preset); ok && sameLook(*baseOf(*p), *l.Base) {
		return l
	}
	params := stack.MergeParams(l.Base.Params, l.Params)
	// As FreezePreset names a look it keeps: by the look's name, else its id.
	l.Effect, l.Params, l.Preset, l.Name, l.Base = l.Base.Effect, params, "", cmp.Or(l.Base.Name, l.Base.Preset), nil
	return l
}
