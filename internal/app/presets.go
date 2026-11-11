// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/preset"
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

// SetSavedLook makes presets.saved.yaml hold exactly s for id, as one
// write and reload, and records it in the history as what, with text. It
// is the one change the new UI's library commands make (and their undo):
// a saved version set or taken away, a pin set or cleared. A config look
// hidden by an older delete is shown again when a version is saved. With
// freeze, the looks on the house and in previews that show id keep
// showing it as it was (App.FreezePreset), so the change never alters the
// lights; without, they follow it (a new name). Nothing is written when
// the new version doesn't check out, or when guard (nil for none) refuses:
// it is checked with the library's lock held, after the file is read and
// the new version checked, just before the write, so a change that
// waited too long for any of that is not made.
func (a *App) SetSavedLook(by journal.By, id string, s SavedLook, freeze bool, what journal.What, text string, guard func() error) (*ReloadResult, error) {
	if !presetID.MatchString(id) {
		return nil, fmt.Errorf("%w: id %q: use letters, digits, '.', '_' and '-'", ErrBadPreset, id)
	}
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	f, old, err := a.readSaved()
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
	var keep []string
	if freeze {
		keep = []string{id}
	}
	if guard != nil {
		if err := guard(); err != nil {
			return nil, err
		}
	}
	res, err := a.writeSaved(by, f, old, keep...)
	if err == nil {
		a.Journal.Record(journal.Entry{By: by, What: what, IDs: []string{id}, Text: text})
	}
	return res, err
}
