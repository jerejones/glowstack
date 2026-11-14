// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/stack"
)

// The library's commands (plan 3.2, the library family; decision F5c.1 in
// docs/architecture.md): looks.save, rename, duplicate, delete, favorite
// and restore. Each one is a change to one look's entry in the data
// folder's presets.saved.yaml (app.SetSavedLook), so each one's inverse
// is the entry as it was, which undo puts back. The config files are
// never written (decision O4): changing a look from them saves the app's
// version in its place ("Changed here", LibraryLook.Shadows), with the
// original's hash kept beside it in libraryFile, so the library can say
// when the original changed underneath. A look from the config files has
// no delete; "Changed here" has looks.restore instead. Nothing here
// changes the lights: a look on the house that shows a look saved over,
// deleted or restored keeps showing it as it was (app.FreezePreset).
//
// These commands write files the app keeps, so they run outside the house
// transaction, with the data gate held from their first read to their
// last mark (the build's decision 25): what a command reads of the
// library is what was last published, and nothing else can change it
// before its write. Each item's footprint is "library:<id>", marked at
// the write's one marking point (app.WatchLibrary) by every write of
// presets.saved.yaml (another screen's, its undo, /api/v1's, glowctl's,
// the WLED devices') and by every reload: undo asks if its item is
// marked, and compares nothing (the build's decision 18).

// libraryFile is the data folder's file of what the app keeps about its
// library beyond presets.saved.yaml, which the old program reads and
// whose schema stays as it is.
const libraryFile = "library.json"

// library is libraryFile as published: for each config look changed
// here, the hash of its original as it was when first changed. It is a
// kept file like any other (the build's decision 25): read at the start
// and at each reload under the data gate, published whole (never changed
// in place), and written with the library's change, compared with the
// bytes last read (app.Companion).
type library struct {
	cur atomic.Pointer[libraryDoc]
}

// libraryDoc is libraryFile as read or written: the hashes, the bytes they
// were read from (nil: there is no file), and why it does not load, or
// why Glowstack no longer knows what it holds (nil when it does). A file
// that does not load says nothing of the originals, is kept as it is, and
// is not written over until it is fixed and the config reloaded.
type libraryDoc struct {
	originals map[string]string
	read      []byte
	err       error
}

// libraryFileDoc is libraryFile's content.
type libraryFileDoc struct {
	Schema    int               `json:"schema"`
	Originals map[string]string `json:"originals"`
}

// decodeLibrary reads libraryFile's content.
func decodeLibrary(b []byte) (map[string]string, error) {
	var f libraryFileDoc
	if err := json.Unmarshal(b, &f); err != nil {
		return nil, err
	}
	if f.Schema != 1 {
		return nil, fmt.Errorf("schema %d, want 1", f.Schema)
	}
	if f.Originals == nil {
		f.Originals = map[string]string{}
	}
	return f.Originals, nil
}

// encodeLibrary is libraryFile's content for originals.
func encodeLibrary(originals map[string]string) []byte {
	b, _ := json.MarshalIndent(libraryFileDoc{Schema: 1, Originals: originals}, "", "  ")
	return append(b, '\n')
}

// load reads libraryFile with the data gate held and publishes it: a
// missing one is empty; one that can't be read or does not load is
// published with its error.
func (l *library) load(h app.Held) {
	doc := &libraryDoc{originals: map[string]string{}}
	b, err := h.Read(libraryFile)
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		doc.read, doc.err = []byte{}, err
	default:
		doc.read = b
		if o, err := decodeLibrary(b); err != nil {
			doc.err = err
		} else {
			doc.originals = o
		}
	}
	l.cur.Store(doc)
}

// now is the published document.
func (l *library) now() *libraryDoc {
	if d := l.cur.Load(); d != nil {
		return d
	}
	return &libraryDoc{originals: map[string]string{}}
}

// original is the hash kept for id ("" for none).
func (l *library) original(id string) string { return l.now().originals[id] }

// published is app.Companion.Published for a write made from was: what
// the file holds now, or that it is no longer known, with the hashes as
// they were before the write.
func (l *library) published(was *libraryDoc, data []byte, err error) {
	if err != nil {
		l.cur.Store(&libraryDoc{originals: was.originals, read: was.read, err: err})
		return
	}
	o, derr := decodeLibrary(data)
	if derr != nil {
		o = map[string]string{}
	}
	l.cur.Store(&libraryDoc{originals: o, read: data, err: derr})
}

// companion is libraryFile's write that goes with id's entry becoming
// hash ("" forgets it): nil when it would change nothing, a refusal when
// the file does not load.
func (l *library) companion(id, hash string) (*app.Companion, *ErrorDetail) {
	cur := l.now()
	if cur.originals[id] == hash {
		return nil, nil
	}
	if cur.err != nil {
		return nil, &ErrorDetail{Code: "library_unreadable", Text: "That couldn't be saved (" + libraryFile + ": " + cur.err.Error() + "), so nothing changed.",
			Fix: "Fix " + libraryFile + " in the data folder if it needs it, then reload the config."}
	}
	next := maps.Clone(cur.originals)
	if hash == "" {
		delete(next, id)
	} else {
		next[id] = hash
	}
	back := cur.read
	if back == nil {
		back = encodeLibrary(cur.originals)
	}
	// A hash kept goes in before the saved file changes, so it is there
	// whenever the saved entry is; one forgotten goes only after.
	return &app.Companion{Name: libraryFile, Read: cur.read, Data: encodeLibrary(next), Back: back, Before: hash != "",
		Published: func(data []byte, err error) { l.published(cur, data, err) }}, nil
}

// presetHash names a look's definition: its name, pattern and settings.
func presetHash(p config.Preset) string {
	b, _ := json.Marshal(struct {
		N, E string
		P    map[string]any
	}{p.Name, p.Effect, p.Params})
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// configOriginal is the look id as the config files have it.
func configOriginal(cfg *config.Config, id string) (config.Preset, bool) {
	for _, p := range cfg.Presets {
		if p.ID == id && !p.Saved {
			return p, true
		}
	}
	return config.Preset{}, false
}

// libState is one look's entry in the library as a command finds or
// leaves it: its saved version and pin, and its original's hash.
type libState struct {
	saved  *config.Preset
	pinned bool
	orig   string
}

// libItem is a library change a step made: the look's entry before and
// after.
type libItem struct {
	id            string
	before, after libState
}

// libNow is the look id's entry as last published: read with the data
// gate held, it is what a write would replace.
func (u *ui) libNow(id string) (libState, error) {
	s, err := u.app.SavedLookOf(id)
	if err != nil {
		return libState{}, err
	}
	return libState{saved: s.Preset, pinned: s.Pinned, orig: u.lib.original(id)}, nil
}

// errNoData refuses a library command on a server with no data folder.
var errNoData = ErrorDetail{Code: "no_data", Text: "Glowstack was started without a data folder, so looks can't be kept.",
	Fix: "Start it with --data."}

// libSet makes the look's entry s, at the deadline or not at all, and
// records its inverse: the entry the write replaced, as the write hands it
// back, with the gate held (before, read by the command under the same
// gate, only words what the command says). The looks on the house are
// left as they are: each owns the look it was given (decision 17).
func (x *run) libSet(id string, _, s libState, what journal.What, text string) *ErrorDetail {
	n := len(x.undo)
	commit := func(was libState) {
		x.undo = append(x.undo, undoItem{lib: &libItem{id: id, before: was, after: s}})
		x.register()
	}
	if err := x.u.libChange(x, id, s, what, text, commit); err != nil {
		x.undo = x.undo[:n]
		var bad refusedAt
		if errors.As(err, &bad) {
			return bad.detail
		}
		if errors.Is(err, errTooLate) {
			return &errLateAtChange
		}
		if errors.Is(err, app.ErrNoDataDir) {
			return &errNoData
		}
		if errors.Is(err, app.ErrLibraryChanged) {
			return &ErrorDetail{Code: "library_changed", Text: "That couldn't be saved (" + strings.TrimPrefix(err.Error(), app.ErrLibraryChanged.Error()+": ") + "), so nothing changed.",
				Fix: "Reload the config to read " + config.SavedPresetsFileName + " again, then try again."}
		}
		return &ErrorDetail{Code: "bad_request", Text: "That look can't be kept: " + err.Error() + "."}
	}
	return nil
}

// libChange makes the look id's entry s, with libraryFile written with
// it, at the command's deadline or not at all (app.SetSavedLook), under
// the data gate the command holds. commit is given the entry the write
// replaced, read under the gate, once the change is published, and
// registers the command's undo items there. What it tells the listeners
// is left to the command (x.told), which runs it once the command is
// recorded as done.
func (u *ui) libChange(x *run, id string, s libState, what journal.What, text string, commit func(was libState)) error {
	comp, bad := u.lib.companion(id, s.orig)
	if bad != nil {
		return refusedAt{bad}
	}
	// The original's hash as it was before this change, read under the gate.
	orig := u.lib.original(id)
	change := app.LibraryChange{ID: id, Look: app.SavedLook{Preset: s.saved, Pinned: s.pinned}, What: what, Text: text, Guard: x.guard,
		Companion: comp,
		Commit: func(was, _ app.SavedLook) {
			commit(libState{saved: was.Preset, pinned: was.Pinned, orig: orig})
		}}
	told, note, err := x.held.SetSavedLook(x.by, change)
	if err == nil {
		x.told, x.savedNote = told, note
	}
	return err
}

// libLook is the look id in the library now, and its entry: false when
// there is no such look.
func (x *run) libLook(id string) (config.Preset, libState, *ErrorDetail) {
	p, ok := x.u.app.Current().Config.Preset(id)
	if !ok {
		return config.Preset{}, libState{}, &ErrorDetail{Code: "not_found", Text: "There is no look " + id + " in the library."}
	}
	st, err := x.u.libNow(id)
	if errors.Is(err, app.ErrNoDataDir) {
		return config.Preset{}, libState{}, &errNoData
	}
	if err != nil {
		return config.Preset{}, libState{}, &ErrorDetail{Code: "bad_request", Text: err.Error()}
	}
	return *p, st, nil
}

// changedHere is st with p as the saved version, keeping the original's
// hash the first time a config look is changed here.
func (x *run) changedHere(id string, st libState, p config.Preset) libState {
	out := st
	p.ID, p.Saved = id, false
	out.saved = &p
	if orig, ok := configOriginal(x.u.app.Current().Config, id); ok && st.saved == nil {
		out.orig = presetHash(orig)
	}
	return out
}

// kept are the looks on the house that show the saved look id: a change
// to it leaves them as they were.
func (u *ui) kept(id string) []LookRef {
	var out []LookRef
	for _, l := range u.app.Stack.List() {
		if l.Preset == id {
			out = append(out, LookRef{ID: l.ID, Name: u.app.LookName(l), Place: u.app.PlaceName(l)})
		}
	}
	return out
}

// keptText says that the looks on the house keep the old version.
func keptText(kept []LookRef) string {
	if len(kept) == 0 {
		return ""
	}
	var on []string
	for _, k := range kept {
		on = append(on, k.Place)
	}
	return ". It stays as it was on " + joinAnd(uniq(on)) + " until it is put on again"
}

// errSaveChanged refuses a save of a try-on that changed after the screen showed it.
var errSaveChanged = ErrorDetail{Code: "changed", Text: "The try-on changed since this screen showed it, so nothing was saved.",
	Fix: "Look at it again, and save again if you still want it."}

// looksSave is looks.save.
func looksSave(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LooksSave)
	u := x.u
	var from stack.Layer
	switch {
	case (c.Item == "") == (c.Look == ""):
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Save a look of this screen's try-on (item) or one on the house (look)."}
	case c.Item != "":
		t := x.s.try.Load()
		if !t.has() {
			return CommandReply{}, &errNoTryOn
		}
		st := t.load()
		i := st.find(c.Item)
		if i < 0 {
			return CommandReply{}, &errNoItem
		}
		// What the screen showed (decision 19): the try-on's own counter, which every change to it moves.
		// The rest of the version (the house, the dimmers, the config) does not change what an item saves.
		if c.Expect != "" {
			own, _, _ := strings.Cut(c.Expect, ".")
			if own != fmt.Sprintf("t%d", st.version) {
				return CommandReply{}, &errSaveChanged
			}
		}
		from = st.items[i].layer
	default:
		l, ok := u.app.Stack.Get(c.Look)
		if !ok {
			return CommandReply{}, &errGone
		}
		from = l
	}
	effect, params, err := u.app.Current().Engine.Expand(&from)
	if err != nil {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "That look can't be kept: " + err.Error() + "."}
	}
	name := strings.TrimSpace(c.Name)
	id := c.Replace
	var st libState
	var kept []LookRef
	if id != "" {
		p, s, bad := x.libLook(id)
		if bad != nil {
			return CommandReply{}, bad
		}
		st = s
		if name == "" {
			name = p.Name
		}
		kept = u.kept(id)
	} else {
		if name == "" {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A new look needs a name."}
		}
		if len([]rune(name)) > maxLookName {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A look's name is at most %d characters.", maxLookName)}
		}
		id = u.newLookID(name)
		var bad *ErrorDetail
		if _, st, bad = x.libLookOrNone(id); bad != nil {
			return CommandReply{}, bad
		}
	}
	next := x.changedHere(id, st, config.Preset{Name: name, Effect: effect, Params: params})
	text := fmt.Sprintf("%s saved %s", x.by.Name(), name)
	if bad := x.libSet(id, st, next, journal.SaveLook, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{id}, Look: id, Kept: kept, Text: text + keptText(kept)}, nil
}

// libLookOrNone is libLook for an id that may not be in the library yet.
func (x *run) libLookOrNone(id string) (config.Preset, libState, *ErrorDetail) {
	if _, ok := x.u.app.Current().Config.Preset(id); ok {
		return x.libLook(id)
	}
	st, err := x.u.libNow(id)
	if errors.Is(err, app.ErrNoDataDir) {
		return config.Preset{}, libState{}, &errNoData
	}
	return config.Preset{}, st, nil
}

// maxLookName is the longest name a look is given here.
const maxLookName = 60

var idWord = regexp.MustCompile(`[^a-z0-9]+`)

// newLookID is an id made from name that no look has.
func (u *ui) newLookID(name string) string {
	base := strings.Trim(idWord.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if base == "" {
		base = "look"
	}
	if len(base) > 40 {
		base = strings.Trim(base[:40], "-")
	}
	cfg := u.app.Current().Config
	// Bounded: among one more candidate than there are looks, one is free.
	id := base
	for n := 2; n <= len(cfg.Presets)+2; n++ {
		if _, taken := cfg.Preset(id); !taken {
			return id
		}
		id = base + "-" + strconv.Itoa(n)
	}
	return id
}

// looksRename is looks.rename. A look on the house that shows it is then
// named so too: nothing it shows changes.
func looksRename(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LooksRename)
	name := strings.TrimSpace(c.Name)
	if name == "" || len([]rune(name)) > maxLookName {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A look's name is 1 to %d characters.", maxLookName)}
	}
	p, st, bad := x.libLook(c.Look)
	if bad != nil {
		return CommandReply{}, bad
	}
	old := cmpOr(p.Name, names.Humanize(p.ID))
	p.Name = name
	text := fmt.Sprintf("%s renamed %s %s", x.by.Name(), old, name)
	if bad := x.libSet(c.Look, st, x.changedHere(c.Look, st, p), journal.SaveLook, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Look}, Look: c.Look, Text: text}, nil
}

// looksDuplicate is looks.duplicate.
func looksDuplicate(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LooksDuplicate)
	p, _, bad := x.libLook(c.Look)
	if bad != nil {
		return CommandReply{}, bad
	}
	name := strings.TrimSpace(c.Name)
	if name == "" {
		name = cmpOr(p.Name, names.Humanize(p.ID)) + " copy"
	}
	if len([]rune(name)) > maxLookName {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A look's name is at most %d characters.", maxLookName)}
	}
	id := x.u.newLookID(name)
	_, st, bad := x.libLookOrNone(id)
	if bad != nil {
		return CommandReply{}, bad
	}
	dup := config.Preset{ID: id, Name: name, Effect: p.Effect, Params: p.Params}
	next := st
	next.saved = &dup
	text := fmt.Sprintf("%s made %s, a copy of %s", x.by.Name(), name, cmpOr(p.Name, names.Humanize(p.ID)))
	if bad := x.libSet(id, st, next, journal.SaveLook, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{id}, Look: id, Text: text}, nil
}

// looksDelete is looks.delete: a saved look. One from the config files
// can't be deleted here; one changed here can be restored instead.
// Deleting a look doesn't take it off the house.
func looksDelete(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LookID)
	p, st, bad := x.libLook(c.Look)
	if bad != nil {
		return CommandReply{}, bad
	}
	name := cmpOr(p.Name, names.Humanize(p.ID))
	if _, fromConfig := configOriginal(x.u.app.Current().Config, c.Look); fromConfig {
		if st.saved != nil {
			return CommandReply{}, &ErrorDetail{Code: "config_look", Text: name + " comes from the config files, so it can't be deleted here.",
				Fix: "Restore the original to undo the changes made here."}
		}
		return CommandReply{}, &ErrorDetail{Code: "config_look", Text: name + " comes from the config files, so it can't be deleted here."}
	}
	kept := x.u.kept(c.Look)
	text := fmt.Sprintf("%s deleted %s", x.by.Name(), name)
	if bad := x.libSet(c.Look, st, libState{}, journal.DeleteLook, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Look}, Look: c.Look, Kept: kept, Text: text + keptText(kept)}, nil
}

// looksFavorite is looks.favorite.
func looksFavorite(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LooksFavorite)
	p, st, bad := x.libLook(c.Look)
	if bad != nil {
		return CommandReply{}, bad
	}
	name := cmpOr(p.Name, names.Humanize(p.ID))
	if st.pinned == c.Favorite {
		return CommandReply{IDs: []string{c.Look}, Look: c.Look, Text: name + " was already so"}, nil
	}
	next := st
	next.pinned = c.Favorite
	what, text := journal.PinLook, fmt.Sprintf("%s made %s a favorite", x.by.Name(), name)
	if !c.Favorite {
		what, text = journal.UnpinLook, fmt.Sprintf("%s took %s out of the favorites", x.by.Name(), name)
	}
	if bad := x.libSet(c.Look, st, next, what, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Look}, Look: c.Look, Text: text}, nil
}

// looksRestore is looks.restore: a config look changed here gets its
// original back. Looks on the house keep showing it as it was.
func looksRestore(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LookID)
	p, st, bad := x.libLook(c.Look)
	if bad != nil {
		return CommandReply{}, bad
	}
	orig, fromConfig := configOriginal(x.u.app.Current().Config, c.Look)
	if !fromConfig || st.saved == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_changed", Text: cmpOr(p.Name, names.Humanize(p.ID)) + " hasn't been changed here, so there is no original to restore."}
	}
	kept := x.u.kept(c.Look)
	text := fmt.Sprintf("%s restored the original %s", x.by.Name(), cmpOr(orig.Name, names.Humanize(orig.ID)))
	if bad := x.libSet(c.Look, st, libState{pinned: st.pinned}, journal.SaveLook, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Look}, Look: c.Look, Kept: kept, Text: text + keptText(kept)}, nil
}

// libraryUndo takes back a step of library changes: the look's entry put
// back as it was, under the data gate the command holds. When anyone else
// has changed it since (its item is marked), it asks first
// (needs_confirm), as undo does on the house, and compares nothing. Looks
// on the house keep showing what they show.
func libraryUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	step := x.s.lastStep()
	// The step the screen showed, as undo on the house judges it
	// (decision 19).
	switch want := a.(*Undo).Step; {
	case want == "":
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Undo must say which step it means (step: the undo_step this screen was showing)."}
	case step.id != want:
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "What Undo would take back changed before your press arrived, so nothing was undone.",
			Fix: "Check what Undo says now."}
	}
	text := x.u.stepText(step)
	if step.items[0].show != nil {
		return showUndoStep(x, step, text)
	}
	// Its marks, judged here, under the gate every change of the library
	// is made and marked under: none can come between this and the write.
	if by := setBy(step); len(by) > 0 && !x.confirm {
		var said []string
		for _, t := range by {
			said = append(said, x.u.sayTouch(t))
		}
		return CommandReply{}, &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(uniq(said)) + ". Undo puts it back as it was before your change.",
			Fix:  text + " anyway?"}
	}
	// A library step is one command's one entry (libSet), so undoing it is
	// one change, made whole or not at all; it makes no new item, and its
	// step is consumed (x.after), registered at the write.
	it := step.items[0].lib
	x.after = func(st []*undoStep) []*undoStep { return st[:len(st)-1] }
	if err := x.u.libChange(x, it.id, it.before, journal.SaveLook, x.by.Name()+" undid: "+lowerFirst(x.u.itemText(step.items[0])), func(libState) { x.register() }); err != nil {
		x.after = nil
		if errors.Is(err, errTooLate) {
			return CommandReply{}, &errLateAtChange
		}
		return CommandReply{}, &ErrorDetail{Code: "cannot_undo", Text: "That can't be taken back (" + err.Error() + "), so nothing changed."}
	}
	ids := []string{it.id}
	return CommandReply{IDs: ids, Text: x.by.Name() + " undid: " + lowerFirst(text)}, nil
}

// watchLibrary is app.App.WatchLibrary: every change of presets.saved.yaml
// marks the items on those looks; a reload marks every item on a look,
// whatever it changed, compared with nothing (as for places and shows).
func (u *ui) watchLibrary(c app.SavedLooksChange) {
	if c.Reload {
		u.marks.reloadedThings(touch{by: c.By, what: "reloaded"}, "library:")
		return
	}
	things := make([]string, 0, len(c.IDs))
	var words []string
	for _, id := range c.IDs {
		things = append(things, "library:"+id)
		words = append(words, u.app.LookName(stack.Layer{Preset: id}))
	}
	u.marks.touched(touch{by: c.By, what: "library", words: joinAnd(words)}, things)
}

// libName is the look a library change is about, by name.
func libName(it *libItem) string {
	for _, s := range []libState{it.after, it.before} {
		if s.saved != nil && s.saved.Name != "" {
			return s.saved.Name
		}
	}
	return names.Humanize(it.id)
}

// sameSaved reports whether two saved entries are the same look, as values:
// a favorite's star changes nothing else, however the entry is held (FX1,
// D31: its undo says so, not "Put … back as it was").
func sameSaved(a, b *config.Preset) bool {
	if a == nil || b == nil {
		return a == b
	}
	return reflect.DeepEqual(*a, *b)
}

// libText says what undoing a library change does.
func libText(it *libItem) string {
	name := libName(it)
	switch {
	case it.before.saved == nil && it.after.saved != nil && it.before.orig == "" && it.after.orig == "":
		return "Take " + name + " out of the looks"
	case it.before.saved != nil && it.after.saved == nil && it.after.orig == "" && it.before.orig == "":
		return "Bring " + name + " back to the looks"
	case it.before.pinned != it.after.pinned && sameSaved(it.before.saved, it.after.saved) && it.before.orig == it.after.orig:
		if it.before.pinned {
			return "Make " + name + " a favorite again"
		}
		return "Take " + name + " out of the favorites"
	case it.before.saved == nil:
		return "Put the original " + name + " back"
	}
	if it.after.saved != nil && it.before.saved.Name != it.after.saved.Name {
		return "Name " + it.after.saved.Name + " " + it.before.saved.Name + " again"
	}
	return "Put " + name + " back as it was"
}
