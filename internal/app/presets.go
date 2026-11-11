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
	"io/fs"
	"maps"
	"regexp"
	"slices"
	"sync/atomic"
	"time"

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
	// Freeze keeps the looks on the house and in previews that show ID
	// showing it as it was (FreezePreset), so the change never alters the
	// lights; without it they follow it (a new name).
	Freeze bool
	// What and Text are the history's entry for it.
	What journal.What
	Text string
	// Guard, if set, is the last check before the change is made (a
	// command's deadline). A refusal makes nothing.
	Guard func() error
	// Also are other data-folder files written with it (the UI's
	// library.json), in place just after presets.saved.yaml.
	Also map[string][]byte
}

// SetSavedLook makes one change to the library (LibraryChange): it is the
// one change the new UI's library commands make, and their undo. A saved
// version set or taken away, a pin set or cleared; a config look hidden
// by an older delete is shown again when a version is saved.
//
// Everything that reads a file, waits or can fail is done first: the
// saved file read, the new version checked, the whole reload built from
// the new file without using it, and the new files staged beside the old
// (written, synced, closed). Then Guard is checked, with the library's
// lock held. Then only the change is left: one rename puts
// presets.saved.yaml in place (the moment the change is made), the Also
// files follow, and the reload is put in use, which reads nothing and
// cannot fail. Until that rename nothing has changed, and a refusal, a
// failed check or a failed write leave nothing behind for a later reload
// to find. A rename that is in place but whose folder could not be synced
// (storage.ErrNotDurable) is a change made: it is published and logged.
//
// On success it returns told, which the caller runs once it has recorded
// the change as made (decision F5a.11): it tells the listeners (the
// history, the hub, the WLED devices, the reload's own), puts the kept
// looks on disk as kept, and spends the record. Until it runs, a stop is
// still safe: the record keeps the looks at the next start.
func (a *App) SetSavedLook(by journal.By, c LibraryChange) (res *ReloadResult, told func(), err error) {
	id, s := c.ID, c.Look
	if !presetID.MatchString(id) {
		return nil, nil, fmt.Errorf("%w: id %q: use letters, digits, '.', '_' and '-'", ErrBadPreset, id)
	}
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	f, _, err := a.readSaved()
	if err != nil {
		return nil, nil, err
	}
	v := a.Current()
	i := slices.IndexFunc(f.Presets, func(q config.Preset) bool { return q.ID == id })
	if s.Preset != nil {
		p := *s.Preset
		p.ID, p.Pos, p.Saved = id, config.Pos{}, false
		if err := preset.CheckSpec(preset.Expand(p, nil), a.Effects, v.Palettes, v.Layout.Pitch, v.Engine.CheckMapping); err != nil {
			return nil, nil, fmt.Errorf("%w %s: %v", ErrBadPreset, id, err)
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
		return nil, nil, err
	}
	a.reloadMu.Lock()
	defer a.reloadMu.Unlock()
	prepared, err := a.prepareReload(map[string][]byte{config.SavedPresetsFileName: data})
	if err != nil {
		return nil, nil, err
	}
	staged, err := storage.Stage(a.Store, config.SavedPresetsFileName, data)
	if err != nil {
		return nil, nil, err
	}
	defer staged.Discard()
	var also []storage.Staged
	for _, name := range slices.Sorted(maps.Keys(c.Also)) {
		st, err := storage.Stage(a.Store, name, c.Also[name])
		if err != nil {
			return nil, nil, err
		}
		defer st.Discard()
		also = append(also, st)
	}
	old := v.Config
	// The looks on the house that show the look as it is now are kept so
	// across a restart at any moment: a record of them, and of the look
	// as it is, is on disk before the change is (pendingFile), and a
	// start finishes keeping them before anything plays (recoverLibrary).
	var pending *pendingSave
	for range 3 {
		if c.Freeze {
			if pending, err = a.recordPending(id, old, data); err != nil {
				return nil, nil, err
			}
		}
		saveStep("recorded")
		res, notify, retry, err := a.decide(by, c, id, data, staged, also, prepared, pending)
		if retry {
			continue // a look showing it went on as the record was written
		}
		if err != nil {
			a.clearPending(pending)
			return nil, nil, err
		}
		saveStep("decided")
		pend := pending
		return res, func() {
			notify()
			a.Journal.Record(journal.Entry{By: by, What: c.What, IDs: []string{id}, Text: c.Text})
			if pend != nil {
				// The kept looks are on disk as kept; the record is spent.
				if err := a.Stack.Save(a.Store); err != nil {
					a.Log.Warn("saving the stack after a look was saved", "err", err)
				} else {
					saveStep("kept")
					a.clearPending(pend)
				}
			}
		}, nil
	}
	a.clearPending(pending)
	return nil, nil, errors.New("looks showing it kept going on as it was saved; try again")
}

// decide makes the library change, or not, as one decision under the
// locks every writer of the house and the previews takes: the guard, then
// the rename, then the looks that show the look kept as they are and the
// new config put in use, with nothing else between. retry is set, and
// nothing is changed, when a look that shows it is on that the record of
// kept looks (pending) doesn't have.
func (a *App) decide(by journal.By, c LibraryChange, id string, data []byte, staged storage.Staged, also []storage.Staged,
	prepared *preparedReload, pending *pendingSave) (res *ReloadResult, told func(), retry bool, err error) {
	old := a.Current()
	house, preview := a.Stack.Begin(), a.Preview.Begin()
	done := false
	defer func() {
		if !done {
			preview.Abort()
			house.Abort()
		}
	}()
	if c.Freeze {
		for _, l := range house.List() {
			if l.Preset == id && !pending.has(l) {
				return nil, nil, true, nil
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
			return nil, nil, false, err
		}
		a.Log.Warn("saved a look, but the write reported an error", "file", config.SavedPresetsFileName, "err", err)
	}
	saveStep("renamed")
	for _, st := range also {
		if err := st.Commit(nil); err != nil {
			a.Log.Warn("saved a look, but not what goes with it", "err", err)
		}
	}
	if c.Freeze {
		name := id
		if p, ok := old.Config.Preset(id); ok && p.Name != "" {
			name = p.Name
		}
		match := func(l *stack.Layer) bool { return l.Preset == id }
		expand := func(l *stack.Layer) (string, map[string]any, string, bool) {
			effect, params, err := old.Engine.Expand(l)
			return effect, params, name, err == nil
		}
		house.Freeze(by, match, expand)
		preview.Freeze(by, match, expand)
	}
	res = prepared.swap()
	saveStep("swapped")
	done = true
	notifyPreview, _ := preview.Commit(nil)
	notifyHouse, _ := house.Commit(nil)
	return res, func() {
		notifyHouse()
		notifyPreview()
		prepared.settle(by, old, res)
	}, false, nil
}

// pendingFile is the data folder's record of a library change about to
// be made that keeps looks on the house as they are (pendingSave).
const pendingFile = "library.pending.json"

// pendingSave is a library change that keeps the looks showing a look as
// they are, recorded before the change is made: the look, the saved file
// it makes (by its hash), the look as it was, and the looks on the house
// that showed it. If Glowstack stops at any moment after the change is
// made and before the looks kept are on disk as kept, the next start
// keeps them (recoverLibrary), so nothing on the house ever depends on
// the change having happened.
type pendingSave struct {
	Look   string         `json:"look"`
	After  string         `json:"after"`
	Old    config.Preset  `json:"old"`
	Layers []pendingLayer `json:"layers"`
}

type pendingLayer struct {
	ID      string    `json:"id"`
	Created time.Time `json:"created"`
}

// has reports whether the record has l (a nil one has none).
func (p *pendingSave) has(l stack.Layer) bool {
	if p == nil {
		return false
	}
	return slices.ContainsFunc(p.Layers, func(x pendingLayer) bool { return x.ID == l.ID && x.Created.Equal(l.Created) })
}

func fileHash(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// recordPending writes, durably, the record of the change to id that
// makes the saved file data, with the looks on the house that show id now
// (nil when none does). old is the config before the change.
func (a *App) recordPending(id string, old *config.Config, data []byte) (*pendingSave, error) {
	p := &pendingSave{Look: id, After: fileHash(data)}
	if q, ok := old.Preset(id); ok {
		p.Old = *q
		p.Old.Pos = config.Pos{}
	}
	for _, l := range a.Stack.List() {
		if l.Preset == id {
			p.Layers = append(p.Layers, pendingLayer{ID: l.ID, Created: l.Created})
		}
	}
	if len(p.Layers) == 0 {
		return nil, nil
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	if err := a.Store.Write(pendingFile, append(raw, '\n')); err != nil {
		return nil, err
	}
	return p, nil
}

// clearPending forgets a record that is spent, or whose change was not
// made.
func (a *App) clearPending(p *pendingSave) {
	if p == nil {
		return
	}
	if err := a.Store.Write(pendingFile, []byte("{}\n")); err != nil {
		a.Log.Warn("clearing "+pendingFile, "err", err)
	}
}

// recoverLibrary finishes a library change that Glowstack stopped in the
// middle of, before the stack is restored and anything plays: if the
// change was made (the saved file is the one recorded), the looks it
// recorded are kept in state.json as they were, the look written into
// each; if it wasn't, there is nothing to do. Either way the record goes.
func (a *App) recoverLibrary() error {
	raw, err := a.Store.Read(pendingFile)
	if err != nil {
		return nil // none
	}
	var p pendingSave
	if json.Unmarshal(raw, &p) != nil || p.Look == "" {
		return nil
	}
	saved, err := a.Store.Read(config.SavedPresetsFileName)
	if err == nil && fileHash(saved) == p.After {
		s := a.Config.Settings
		tmp := stack.New(a.Clock, stack.Fades{In: time.Duration(*s.Fade.In), Out: time.Duration(*s.Fade.Out)})
		tmp.Validate = a.Stack.Validate
		if _, err := tmp.Load(a.Store); err != nil {
			return err
		}
		name := cmpName(p.Old.Name, p.Look)
		tx := tmp.Begin()
		kept := tx.Freeze(journal.Start, func(l *stack.Layer) bool { return l.Preset == p.Look && p.has(*l) },
			func(l *stack.Layer) (string, map[string]any, string, bool) {
				params := maps.Clone(p.Old.Params)
				if params == nil {
					params = map[string]any{}
				}
				maps.Copy(params, l.Params)
				return p.Old.Effect, params, name, p.Old.Effect != ""
			})
		if _, err := tx.Commit(nil); err != nil {
			return err
		}
		if len(kept) > 0 {
			if err := tmp.Save(a.Store); err != nil {
				return err
			}
			a.Log.Info("kept looks on the house as they were, after a look was saved as Glowstack stopped", "look", p.Look, "looks", len(kept))
		}
	}
	return a.Store.Write(pendingFile, []byte("{}\n"))
}

// SaveStep, when set (tests), is told each step of SetSavedLook as it is
// passed: "recorded" (the record of kept looks is on disk), "renamed" (the
// saved file is in place), "swapped" (the new config is in use, the house
// locks still held), "decided" (they are let go), "kept" (the kept looks
// are on disk as kept). A test stops Glowstack there by copying its data
// folder.
var SaveStep atomic.Pointer[func(step string)]

func saveStep(step string) {
	if hook := SaveStep.Load(); hook != nil {
		(*hook)(step)
	}
}
