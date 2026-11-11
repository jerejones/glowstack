// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"regexp"
	"slices"
	"sync/atomic"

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
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	f, old, err := a.readSaved()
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
	res, err = a.writeSaved(by, f, old, preserve...)
	if err == nil {
		a.recordLibrary(by, journal.SaveLook, p.ID, p.Name)
	}
	return i < 0, res, err
}

// DeletePreset removes a preset from presets.saved.yaml and reloads. A
// configured preset with the same id, if any, takes effect again. Layers
// that named the preset and no longer validate are dropped (see
// ReloadResult.Dropped). With Library set, the ID is hidden even if configured,
// and running looks keep their expanded specification.
func (a *App) DeletePreset(by journal.By, id string, options ...PresetOptions) (*ReloadResult, error) {
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	f, old, err := a.readSaved()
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
		return a.recordDelete(by, id, f, old, id)
	}
	if i < 0 {
		if _, ok := a.Current().Config.Preset(id); ok {
			return nil, fmt.Errorf("preset %q: %w", id, ErrReadOnlyPreset)
		}
		return nil, fmt.Errorf("%w %q", ErrNoSavedPreset, id)
	}
	f.Presets = slices.Delete(f.Presets, i, i+1)
	return a.recordDelete(by, id, f, old)
}

// recordDelete writes f and records the deletion of preset id if the
// write and reload worked.
func (a *App) recordDelete(by journal.By, id string, f *config.PresetsFile, old []byte, preserve ...string) (*ReloadResult, error) {
	name := ""
	if p, ok := a.Current().Config.Preset(id); ok {
		name = p.Name
	}
	res, err := a.writeSaved(by, f, old, preserve...)
	if err == nil {
		a.recordLibrary(by, journal.DeleteLook, id, name)
	}
	return res, err
}

// readSaved reads presets.saved.yaml. old is its content, nil if there's
// no file yet.
func (a *App) readSaved() (f *config.PresetsFile, old []byte, err error) {
	if a.opts.DataDir == "" {
		return nil, nil, ErrNoDataDir
	}
	old, err = a.Store.Read(config.SavedPresetsFileName)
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

// writeSaved writes f and reloads, putting old back if the reload fails.
func (a *App) writeSaved(by journal.By, f *config.PresetsFile, old []byte, preserve ...string) (*ReloadResult, error) {
	data, err := config.EncodePresetsFile(f)
	if err != nil {
		return nil, err
	}
	return a.writeConfig(by, config.SavedPresetsFileName, data, old, preserve...)
}

// PinPreset stores a shared library preference without changing a preset.
func (a *App) PinPreset(by journal.By, id string, pinned bool) (*ReloadResult, error) {
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	if _, ok := a.Current().Config.Preset(id); !ok {
		return nil, fmt.Errorf("%w %q", ErrNoSavedPreset, id)
	}
	f, old, err := a.readSaved()
	if err != nil {
		return nil, err
	}
	if f.Pins == nil {
		f.Pins = map[string]bool{}
	}
	f.Pins[id] = pinned
	res, err := a.writeSaved(by, f, old)
	if err == nil {
		name := ""
		if p, ok := res.Config.Preset(id); ok {
			name = p.Name
		}
		what := journal.PinLook
		if !pinned {
			what = journal.UnpinLook
		}
		a.recordLibrary(by, what, id, name)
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

// SavedLookOf reads what presets.saved.yaml holds for id.
func (a *App) SavedLookOf(id string) (SavedLook, error) {
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	f, _, err := a.readSaved()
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
	// Before and After are other data-folder files written with it (the
	// UI's library.json), put in place just before presets.saved.yaml and
	// just after it: a file that must hold something whenever the saved
	// file does (an original's hash for a look changed here) goes before,
	// one that must lose something only once the saved file has (the hash
	// of a look restored) after. They are staged with it, and a stop
	// between the renames leaves each as safe as it can be.
	Before, After map[string][]byte
}

// SetSavedLook makes one change to the library (LibraryChange): it is the
// one change the new UI's library commands make, and their undo. A saved
// version set or taken away, a pin set or cleared; a config look hidden
// by an older delete is shown again when a version is saved.
//
// It changes the library and nothing else (decision 17). Every look on the
// house, in the previews and in a try-on owns the look it was given
// (stack.Layer.Base), so what plays doesn't follow the library: no house
// lock is taken, nothing is written to state.json, and the engine, the
// compositor and every pattern's state are left as they are. A look put
// on from now on is given the new version.
//
// First everything that reads a file, waits or can fail: the saved file
// read and the new version checked under the library's lock, the new
// library made (config.WithSaved), the files staged beside the old ones
// (written, synced, closed). Then Guard, checked by the commit just
// before one rename puts presets.saved.yaml in place, the moment the
// change is made; then the Also files; then the new library put in use
// in memory. A refusal, a failed check or a failed write leave nothing
// behind. A rename that is in place but reports an error (storage.Landed)
// is a change made, and is published.
//
// On success it returns told, which the caller runs once it has recorded
// the change as made (decision F5a.11): it records the change in the
// history, which tells the listeners.
func (a *App) SetSavedLook(by journal.By, c LibraryChange) (told func(), err error) {
	if a.libraryBlocked != nil {
		return nil, a.libraryBlocked
	}
	id, s := c.ID, c.Look
	if !presetID.MatchString(id) {
		return nil, fmt.Errorf("%w: id %q: use letters, digits, '.', '_' and '-'", ErrBadPreset, id)
	}
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	f, _, err := a.readSaved()
	if err != nil {
		return nil, err
	}
	v := a.Current()
	i := slices.IndexFunc(f.Presets, func(q config.Preset) bool { return q.ID == id })
	if s.Preset != nil {
		p := *s.Preset
		p.ID, p.Pos, p.Saved = id, config.Pos{}, false
		if err := preset.CheckSpec(preset.Expand(p, nil), a.Effects, v.Palettes, v.Layout.Pitch, v.Engine.CheckMapping); err != nil {
			return nil, fmt.Errorf("%w %s: %v", ErrBadPreset, id, err)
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
		return nil, err
	}
	// The library as it will be, read back as the loader reads it.
	saved, err := config.DecodePresetsFile(config.SavedPresetsFileName, data)
	if err != nil {
		return nil, err
	}
	a.reloadMu.Lock()
	defer a.reloadMu.Unlock()
	next := v.Config.WithSaved(saved)
	warnings := a.checkPresets(View{Config: next, Layout: v.Layout, Mappings: v.Mappings, Palettes: v.Palettes, Engine: v.Engine})
	staged, err := storage.Stage(a.Store, config.SavedPresetsFileName, data)
	if err != nil {
		return nil, err
	}
	defer staged.Discard()
	stage := func(files map[string][]byte) ([]storage.Staged, error) {
		var out []storage.Staged
		for _, name := range slices.Sorted(maps.Keys(files)) {
			st, err := storage.Stage(a.Store, name, files[name])
			if err != nil {
				return nil, err
			}
			out = append(out, st)
		}
		return out, nil
	}
	before, err := stage(c.Before)
	for _, st := range before {
		defer st.Discard()
	}
	if err != nil {
		return nil, err
	}
	// And what puts them back as they are, should the change be refused at
	// its own rename after they are in place.
	was := map[string][]byte{}
	for name := range c.Before {
		was[name], _ = a.Store.Read(name) // none reads back as empty
	}
	undoBefore, err := stage(was)
	for _, st := range undoBefore {
		defer st.Discard()
	}
	if err != nil {
		return nil, err
	}
	after, err := stage(c.After)
	for _, st := range after {
		defer st.Discard()
	}
	if err != nil {
		return nil, err
	}
	saveStep("staged")
	// What must hold whenever the saved file does goes first, at the
	// deadline; a failure to put it in place refuses the change.
	if len(before) > 0 && c.Guard != nil {
		if err := c.Guard(); err != nil {
			return nil, err
		}
	}
	for _, st := range before {
		if err := st.Commit(nil); err != nil {
			return nil, fmt.Errorf("writing what goes with the look: %w", err)
		}
	}
	putBack := func() {
		for _, st := range undoBefore {
			if err := st.Commit(nil); err != nil {
				a.Log.Warn("putting back what goes with a look not saved", "err", err)
			}
		}
	}
	// The guard is checked by the commit, just before the rename.
	var refused error
	guard := func() error {
		if c.Guard != nil {
			refused = c.Guard()
		}
		return refused
	}
	if err := staged.Commit(guard); err != nil {
		if refused != nil || !storage.Landed(a.Store, config.SavedPresetsFileName, data, err) {
			putBack()
			return nil, err
		}
		a.Log.Warn("saved a look, but the write reported an error", "file", config.SavedPresetsFileName, "err", err)
	}
	saveStep("renamed")
	for _, st := range after {
		if err := st.Commit(nil); err != nil {
			a.Log.Warn("saved a look, but not what goes with it", "err", err)
		}
	}
	a.mu.Lock()
	a.Config, a.presetWarnings = next, warnings
	a.mu.Unlock()
	saveStep("published")
	return func() {
		a.Journal.Record(journal.Entry{By: by, What: c.What, IDs: []string{id}, Text: c.Text})
	}, nil
}

// SaveStep, when set (tests), is told each step of SetSavedLook as it is
// passed: "staged" (everything is ready; nothing has changed), "renamed"
// (the saved file is in place), "published" (the new library is in use).
// A test stops Glowstack there by copying its data folder.
var SaveStep atomic.Pointer[func(step string)]

func saveStep(step string) {
	if hook := SaveStep.Load(); hook != nil {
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
	params := maps.Clone(l.Base.Params)
	if params == nil {
		params = map[string]any{}
	}
	maps.Copy(params, l.Params)
	// As FreezePreset names a look it keeps: by the look's name, else its id.
	l.Effect, l.Params, l.Preset, l.Name, l.Base = l.Base.Effect, params, "", cmp.Or(l.Base.Name, l.Base.Preset), nil
	return l
}
