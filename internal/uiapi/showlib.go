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
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/stack"
)

// Shows in the library (slice E9b; decision E9b.1 in docs/architecture.md):
// show.save keeps a screen's draft, show.restore gives a config show its
// original back, show.delete takes a show made here out, and show.put_on
// puts a saved show on the house. Each of the first three is one change
// to one show's entry in the data folder's shows.saved.yaml
// (app.SetSavedShow), made outside the house transaction as the library's
// commands are, its deadline checked at the write; its inverse is the
// entry as it was, which undo puts back. The config files are never
// written (decision O4): a config show changed here is the app's version
// in its place ("Changed here"), with the original's hash kept beside it,
// and has show.restore instead of a delete.
//
// None of them changes the lights. A show that is on owns its copy
// (stack.Layer.Show) and plays it until it is put on again.
//
// Undo asks first when anyone else has changed the show since (the
// build's decision 18): each item's footprint is "show:<id>", and every
// change of the shows in effect (a write of shows.saved.yaml by any
// screen, its undo included, and every reload that changed a show) marks
// the items it overlaps at its one marking point (app.WatchShows), with
// the shows' lock held. Nothing is compared.

// showEntry is one show's entry in shows.saved.yaml: its saved version
// (nil for none) and its original's hash.
type showEntry struct {
	show *config.Show
	orig string
}

// showItem is a change a step made to a show's entry.
type showItem struct {
	id            string
	name          string
	before, after showEntry
}

// showEntryOf is show id's entry now.
func showEntryOf(cfg *config.Config, id string) showEntry {
	var e showEntry
	if s, ok := cfg.SavedShow(id); ok {
		c := cloneShow(*s)
		c.Pos, c.Saved = config.Pos{}, false
		e.show = &c
	}
	e.orig = cfg.SavedShows.Originals[id]
	return e
}

// showHash names a show as written (its acts and name included), for the
// original kept of a config show changed here.
func showHash(s config.Show) string {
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

// showName is how a show is called.
func showName(s config.Show) string { return cmpOr(s.Name, names.Humanize(s.ID)) }

// setShow makes show id's entry e, at the deadline or not at all, and
// records its inverse.
func (x *run) setShow(id, name string, before, e showEntry, what journal.What, text string) *ErrorDetail {
	// The item goes in first: the write registers it at its marking
	// point, before its locks are let go (x.register).
	n := len(x.undo)
	x.undo = append(x.undo, undoItem{show: &showItem{id: id, name: name, before: before, after: e}})
	told, err := x.u.app.SetSavedShow(x.by, app.ShowChange{ID: id, Show: e.show, Original: e.orig, What: what, Text: text,
		Guard: x.guard, Commit: x.register})
	if err != nil {
		x.undo = x.undo[:n]
		return showRefusal(err)
	}
	if hook := afterShowWrite.Load(); hook != nil {
		(*hook)()
	}
	x.told = told
	return nil
}

// showRefusal is what a person reads for a show write that wasn't made.
func showRefusal(err error) *ErrorDetail {
	switch {
	case errors.Is(err, errTooLate):
		return &errLateAtChange
	case errors.Is(err, app.ErrNoDataDir):
		return &ErrorDetail{Code: "no_data", Text: "Glowstack was started without a data folder, so shows can't be kept.", Fix: "Start it with --data."}
	case errors.Is(err, app.ErrShowsChanged):
		return &ErrorDetail{Code: "shows_changed", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed.",
			Fix: "Reload the config to read " + config.SavedShowsFileName + " again, then try again."}
	case errors.Is(err, app.ErrShowsUnreadable):
		return &ErrorDetail{Code: "shows_unreadable", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed.",
			Fix: "Fix " + config.SavedShowsFileName + " in the data folder, then reload the config."}
	case errors.Is(err, app.ErrBadShow):
		return &ErrorDetail{Code: "bad_request", Text: "That show can't be kept: " + strings.TrimPrefix(err.Error(), app.ErrBadShow.Error()+": ") + "."}
	}
	return &ErrorDetail{Code: "not_saved", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed."}
}

// showKept are the looks on the house that play show id: a change to it
// leaves them as they were.
func (u *ui) showKept(id string) []LookRef {
	var out []LookRef
	for _, l := range u.app.Stack.List() {
		if l.Show != nil && l.Show.Effect == id {
			out = append(out, LookRef{ID: l.ID, Name: u.app.LookName(l), Place: u.app.PlaceName(l)})
		}
	}
	return out
}

// newShowID is an id made from name that no show, pattern or look has.
func (u *ui) newShowID(name string) string {
	base := strings.Trim(idWord.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if base == "" {
		base = "show"
	}
	if len(base) > 40 {
		base = strings.Trim(base[:40], "-")
	}
	cfg := u.app.Current().Config
	all := showsByID(cfg.ShowsInEffect())
	// Bounded: among one more candidate than there are shows, patterns
	// and looks, one is free.
	id := base
	for n := 2; n <= len(all)+len(cfg.Presets)+len(u.app.Effects.All())+2; n++ {
		_, show := all[id]
		_, pattern := u.app.Effects.Get(id)
		_, look := cfg.Preset(id)
		if !show && !pattern && !look {
			return id
		}
		id = base + "-" + strconv.Itoa(n)
	}
	return id
}

// showSave is show.save: the screen's draft kept in the library.
func showSave(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowSave)
	u := x.u
	d := x.s.draftOf()
	st := d.load()
	if st == nil {
		return CommandReply{}, &errNoDraft
	}
	if c.Expect == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which version of the show this is for (expect), as the screen showed it."}
	}
	if c.Expect != draftVersion(st) {
		return CommandReply{}, &errDraftChanged
	}
	if len(st.spec.Cues) == 0 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A show needs a cue before it can be kept."}
	}
	cfg := u.app.Current().Config
	spec := cloneShow(st.spec)
	id := st.from
	if name := strings.TrimSpace(c.Name); name != "" {
		if len([]rune(name)) > maxLookName {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A show's name is at most %d characters.", maxLookName)}
		}
		spec.Name, id = name, u.newShowID(name)
	} else if id == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A new show needs a name to be kept."}
	}
	spec.ID = id
	before := showEntryOf(cfg, id)
	next := showEntry{show: &spec, orig: before.orig}
	if orig, fromConfig := cfg.ConfigShow(id); fromConfig && before.show == nil {
		next.orig = showHash(*orig) // "Changed here" from now on
	}
	kept := u.showKept(id)
	text := fmt.Sprintf("%s saved %s", x.by.Name(), showName(spec))
	if bad := x.setShow(id, showName(spec), before, next, journal.SaveShow, text); bad != nil {
		return CommandReply{}, bad
	}
	// The draft is now that show's, as saved. Nothing after the write can
	// fail the command: this is a store of a value made here.
	all := showsByID(u.app.Current().Config.ShowsInEffect())
	saved := *st
	saved.from, saved.spec.ID, saved.opened = id, id, effects.ShowVersion(all, id)
	saved.source = "saved"
	if _, ok := cfg.ConfigShow(id); ok {
		saved.source = "config"
	}
	saved.layer.Effect = id
	if saved.layer.Show != nil {
		cp := *saved.layer.Show
		cp.Effect = id
		saved.layer.Show = &cp
	}
	if st.spec.ID != id {
		// Drawn under its new id from the next change; until then the
		// copy it draws is the same show.
		saved.layer = st.layer
	}
	saved.version = draftSerials.Add(1)
	d.state.Store(&saved)
	return CommandReply{IDs: []string{id}, Look: id, Kept: kept, Text: text + keptText(kept)}, nil
}

// showLib is show id as the library has it, or a refusal.
func (x *run) showLib(id string) (*config.Config, config.Show, *ErrorDetail) {
	cfg := x.u.app.Current().Config
	s, ok := showsByID(cfg.ShowsInEffect())[id]
	if !ok {
		return nil, config.Show{}, &ErrorDetail{Code: "not_found", Text: "There is no show " + id + " in the library."}
	}
	return cfg, s, nil
}

// showRestore is show.restore: a config show changed here gets its
// original back. What is on keeps playing as it was given.
func showRestore(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowID)
	cfg, s, bad := x.showLib(c.Show)
	if bad != nil {
		return CommandReply{}, bad
	}
	orig, fromConfig := cfg.ConfigShow(c.Show)
	before := showEntryOf(cfg, c.Show)
	if !fromConfig || before.show == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_changed", Text: showName(s) + " hasn't been changed here, so there is no original to restore."}
	}
	kept := x.u.showKept(c.Show)
	text := fmt.Sprintf("%s restored the original %s", x.by.Name(), showName(*orig))
	if bad := x.setShow(c.Show, showName(s), before, showEntry{}, journal.SaveShow, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Show}, Look: c.Show, Kept: kept, Text: text + keptText(kept)}, nil
}

// showDelete is show.delete: a show made here leaves the library. One
// from the config files can't be deleted here; one inside another show
// can't be either. What is on keeps playing as it was given.
func showDelete(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowID)
	cfg, s, bad := x.showLib(c.Show)
	if bad != nil {
		return CommandReply{}, bad
	}
	name := showName(s)
	if _, fromConfig := cfg.ConfigShow(c.Show); fromConfig {
		e := &ErrorDetail{Code: "config_show", Text: name + " comes from the config files, so it can't be deleted here."}
		if showEntryOf(cfg, c.Show).show != nil {
			e.Fix = "Restore the original to undo the changes made here."
		}
		return CommandReply{}, e
	}
	kept := x.u.showKept(c.Show)
	text := fmt.Sprintf("%s deleted %s", x.by.Name(), name)
	if bad := x.setShow(c.Show, name, showEntryOf(cfg, c.Show), showEntry{}, journal.DeleteShow, text); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Show}, Look: c.Show, Kept: kept, Text: text + keptText(kept)}, nil
}

// errShowChanged refuses a put on naming a version of the show other than
// the library's (decision 19).
var errShowChanged = ErrorDetail{Code: "changed", Text: "The show changed since this screen showed it, so nothing was put on.",
	Fix: "Look at it again, and press again if you still want it."}

// showPutOn is show.put_on: the saved show on the house, on top, as one
// step for undo.
func showPutOn(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowPutOn)
	u := x.u
	if c.Expect == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which version of the show this is for (expect), as the screen showed it."}
	}
	cfg, s, bad := x.showLib(c.Show)
	if bad != nil {
		return CommandReply{}, bad
	}
	cp := u.app.ShowCopy(cfg, c.Show)
	if cp == nil || cp.Version != c.Expect {
		return CommandReply{}, &errShowChanged
	}
	if def, ok := u.app.Effects.Get(c.Show); !ok || def.Version != cp.Version {
		return CommandReply{}, &ErrorDetail{Code: "unplayable", Text: showName(s) + " can't be played as it is.", Fix: "Open it and look at what it says."}
	}
	l := stack.Layer{Owner: ownerOf(x.by), Effect: c.Show, Target: u.gens.get(u.app).site.Everything, Show: cp, Seed: rand.Uint64() | 1}
	if c.Place != nil {
		set := &PlaceSet{Targets: u.expand(c.Place.Targets), Except: u.expand(c.Place.Except)}
		if len(set.Targets) == 0 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A show needs a place to be on."}
		}
		l.SetPlace(set.Targets, set.Except)
	}
	put, err := x.h.Stack.Push(x.by, l)
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	x.undo = append(x.undo, putOn(put))
	return CommandReply{IDs: []string{put.ID}, Text: u.app.StackText(x.by, journal.PutOn, put)}, nil
}

// showUndoStep takes back a step of show changes: the show's entry put
// back as it was. It asks first when anyone else has changed the show
// since (its item's mark), and never compares.
func showUndoStep(x *run, step *undoStep, text string) (CommandReply, *ErrorDetail) {
	it := step.items[0].show
	undone := x.by.Name() + " undid: " + lowerFirst(text)
	if hook := beforeShowUndoWrite.Load(); hook != nil {
		(*hook)()
	}
	// Its marks are judged inside the write, with the shows' locks held,
	// where every change of the shows marks them (WP19 review 1, R3).
	var ask *ErrorDetail
	check := func() error {
		if by := setBy(step); len(by) > 0 && !x.confirm {
			var said []string
			for _, t := range by {
				said = append(said, x.u.sayTouch(t))
			}
			ask = &ErrorDetail{Code: "needs_confirm",
				Text: "Since your change, " + joinAnd(uniq(said)) + ". Undo puts it back as it was before your change.",
				Fix:  text + " anyway?"}
			return errAsked
		}
		return nil
	}
	x.after = func(st []*undoStep) []*undoStep { return st[:len(st)-1] }
	told, err := x.u.app.SetSavedShow(x.by, app.ShowChange{ID: it.id, Show: it.before.show, Original: it.before.orig,
		What: journal.SaveShow, Text: undone, Guard: x.guard, Check: check, Commit: x.register})
	switch {
	case ask != nil:
		x.after = nil
		return CommandReply{}, ask
	case errors.Is(err, errTooLate):
		x.after = nil
		return CommandReply{}, &errLateAtChange
	case err != nil:
		x.after = nil
		return CommandReply{}, &ErrorDetail{Code: "cannot_undo", Text: "That can't be taken back (" + err.Error() + "), so nothing changed."}
	}
	x.told = told
	return CommandReply{IDs: []string{it.id}, Text: undone}, nil
}

// errAsked is an undo's Check refusing: it asks first.
var errAsked = errors.New("undo asks first")

// showText says what undoing a show change does.
func showText(it *showItem) string {
	switch {
	case it.before.show == nil && it.after.show != nil && it.after.orig == "":
		return "Take " + it.name + " out of the shows"
	case it.before.show != nil && it.after.show == nil && it.before.orig == "":
		return "Bring " + it.name + " back to the shows"
	case it.before.show == nil:
		return "Put the original " + it.name + " back"
	}
	return "Put " + it.name + " back as it was"
}

// watchShows is app.App.WatchShows: every change of the shows in effect
// marks the items on those shows.
func (u *ui) watchShows(c app.ShowsChange) {
	if c.Reload {
		// A reload is a source: every item on a show is marked, whatever
		// it changed, compared with nothing (WP19 review 1, R2).
		u.marks.reloadedShows(touch{by: c.By, what: "reloaded"})
		return
	}
	things := make([]string, 0, len(c.IDs))
	for _, id := range c.IDs {
		things = append(things, "show:"+id)
	}
	what := "show"
	if c.Reload {
		what = "reloaded"
	}
	u.marks.touched(touch{by: c.By, what: what, words: joinAnd(c.IDs)}, things)
}

// libraryShows is the library topic's shows.
func (u *ui) libraryShows(cfg *config.Config) []LibraryShow {
	shows := cfg.ShowsInEffect()
	all := showsByID(shows)
	in := map[string][]string{}
	for _, s := range shows {
		for _, inner := range effects.ShowClosure(all, s.ID) {
			if inner.ID != s.ID {
				in[inner.ID] = append(in[inner.ID], s.ID)
			}
		}
	}
	out := make([]LibraryShow, 0, len(shows))
	for _, s := range shows {
		ls := LibraryShow{ID: s.ID, Name: showName(s), Source: api.SourceConfig, Version: effects.ShowVersion(all, s.ID),
			Loop: s.Loop, Hold: s.Holds(), Acts: len(s.Acts), Cues: len(s.Cues), Contains: []string{}, In: []string{}}
		if orig, fromConfig := cfg.ConfigShow(s.ID); !fromConfig {
			ls.Source = api.SourceSaved
		} else if s.Saved {
			ls.Shadows = true
			kept := cfg.SavedShows.Originals[s.ID]
			ls.OriginalChanged = kept != "" && kept != showHash(*orig)
		}
		for _, inner := range effects.ShowClosure(all, s.ID) {
			if inner.ID != s.ID {
				ls.Contains = append(ls.Contains, inner.ID)
			}
		}
		if in[s.ID] != nil {
			ls.In = slices.Sorted(slices.Values(in[s.ID]))
		}
		if def, ok := u.app.Effects.Get(s.ID); !ok || def.Version != ls.Version {
			ls.Problem = "It can't be played as it is."
		} else if v, err := u.showValues(def.ID); err == nil {
			_, length := effects.ShowTime(v, cueNames(s), 0)
			if !math.IsInf(length, 1) {
				ls.Length = length
			}
		}
		out = append(out, ls)
	}
	return out
}

// cueNames are a show's top-level cues' names, as its parameters have them.
func cueNames(s config.Show) []string {
	out := make([]string, len(s.Cues))
	for i, c := range s.Cues {
		out[i] = cmpOr(c.Name, c.Effect)
	}
	return out
}

// afterShowWrite and beforeShowUndoWrite, when set (tests), are called the
// moment after a show command's write returns, and the moment before an
// undo of a show change asks for its write: a test makes a reload there,
// as another source would.
var afterShowWrite, beforeShowUndoWrite atomic.Pointer[func()]
