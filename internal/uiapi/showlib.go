// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/preset"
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

// entryFrom is a show's entry as the write read it, under its lock.
func entryFrom(e app.SavedShowEntry) showEntry { return showEntry{show: e.Show, orig: e.Original} }

// showHash names a show as written (app.ShowHash).
func showHash(s config.Show) string { return app.ShowHash(s) }

// refusedAt is a show change's Check refusing, with what the person reads.
type refusedAt struct{ detail *ErrorDetail }

func (r refusedAt) Error() string { return r.detail.Text }

// showName is how a show is called.
func showName(s config.Show) string { return cmp.Or(s.Name, names.Humanize(s.ID)) }

// setShow makes the change c to the shows' entries (one show's, and
// c.More's), at the deadline or not at all, and records its inverse: one
// item for each show, named by names in order, in one step. The inverse
// is what the write itself replaced, read under the write's lock and
// handed back to Commit, which builds the undo items from it alone and
// registers them there (WP19 review 2, M2): nothing read before the lock
// goes into it. check, if set, says whether the change may be made,
// judged on the config as the write finds it; also, if set, is told the
// entries the write left, at the same point, for what the command
// changes beside the library (a save's drafts). It returns the ids
// written (a new show's as the write chose it).
func (x *run) setShow(c app.ShowChange, names []string, check func(*config.Config) *ErrorDetail, also func(now []app.SavedShowEntry)) ([]string, *ErrorDetail) {
	if check != nil {
		c.Check = func(cur *config.Config) error {
			if bad := check(cur); bad != nil {
				return refusedAt{bad}
			}
			return nil
		}
	}
	n := len(x.undo)
	var written []string
	x.did = didText(x.by, c.Text) // its step's words, before it registers
	c.Guard = x.guard
	c.Commit = func(was, now []app.SavedShowEntry) {
		for i := range now {
			written = append(written, now[i].ID)
			x.undo = append(x.undo, undoItem{show: &showItem{id: now[i].ID, name: names[i], before: entryFrom(was[i]), after: entryFrom(now[i])}})
		}
		if also != nil {
			also(now)
		}
		x.register()
	}
	told, err := x.held.SetSavedShow(x.by, c)
	if err != nil {
		x.undo = x.undo[:n]
		var r refusedAt
		if errors.As(err, &r) {
			return nil, r.detail
		}
		return nil, showRefusal(err)
	}
	if hook := x.u.hooks.afterShowWrite.Load(); hook != nil {
		(*hook)()
	}
	x.told = told
	return written, nil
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

// showBase is the id a new show named name is asked for. The write
// takes it, or the next free id from it, under its lock (app.ShowChange
// Create).
func showBase(name string) string {
	base := strings.Trim(idWord.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if base == "" {
		base = "show"
	}
	if len(base) > 40 {
		base = strings.Trim(base[:40], "-")
	}
	return base
}

// showSave is show.save: every show in the named show's closure, as
// this session has it, that this session has changed, kept in one write
// and one step of undo, or none (decision 32). It names each as the
// screen showed it, and is refused "changed" as a whole, keeping nothing
// and leaving every draft as it was, if the set, a draft, or the
// library's show moved: the library's versions are judged under the
// write's lock. A save is a checkpoint: each draft stays, its base now
// the version saved, so it reads as not changed, and the editor's undo
// list stays; the seq is each show's mark. Saved as new (Name), the named
// show's draft goes to the new id, and the old key's changes are gone.
func showSave(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowSave)
	u := x.u
	if c.Show == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which show to save (show): the one the editor was opened for."}
	}
	ed := x.s.editingOf()
	cfg := u.app.Current().Config
	lib := showsByID(cfg.ShowsInEffect())
	all := overlay(cfg, ed)
	root := effectID(c.Show)
	if _, ok := all[root]; !ok {
		if c.Show == newShow {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A new show needs a cue before it can be kept."}
		}
		return CommandReply{}, noShow(c.Show)
	}
	name := strings.TrimSpace(c.Name)
	create := name != ""
	switch {
	case len([]rune(name)) > maxLookName:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A show's name is at most %d characters.", maxLookName)}
	case c.Show == newShow && !create:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A new show needs a name to be kept."}
	}
	// What it keeps: the closure's shows with changes here, the named one
	// first; and that one too, when it is kept as a new show.
	var keys []string
	for _, sh := range effects.ShowClosure(all, root) {
		key := sh.ID
		if key == draftID {
			key = newShow
		}
		if st := ed.drafts[key]; (st != nil && unsaved(lib, st)) || (key == c.Show && create) {
			keys = append(keys, key)
		}
	}
	slices.SortStableFunc(keys, func(a, b string) int {
		switch {
		case a == c.Show:
			return -1
		case b == c.Show:
			return 1
		}
		return 0
	})
	// As the screen showed them.
	shown := map[string]ShowSaveShown{}
	for _, e := range c.Expect {
		if _, twice := shown[e.Show]; twice || e.Show == "" {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Name each show the save keeps once (expect), as the screen showed it."}
		}
		shown[e.Show] = e
	}
	if len(shown) != len(keys) {
		return CommandReply{}, &errShowsSaveChanged
	}
	specs := make([]config.Show, len(keys))
	names := make([]string, len(keys))
	for i, key := range keys {
		e, ok := shown[key]
		st := ed.drafts[key]
		var version string
		if st != nil {
			version, specs[i] = draftVersion(st), cloneShow(st.spec)
		} else {
			version, specs[i] = revision(lib, key), cloneShow(lib[key])
		}
		if !ok || e.Version != version {
			return CommandReply{}, &errShowsSaveChanged
		}
		if len(specs[i].Cues) == 0 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: showName(withID(specs[i], key)) + " needs a cue before it can be kept."}
		}
		names[i] = showName(withID(specs[i], key))
	}
	if len(keys) == 0 {
		// Nothing to write, and the save's mark all the same: a change of
		// the show pressed before it is skipped (decision 32, item 3;
		// WP19b review 1, M5).
		x.mark(showMark(c.Show))
		return CommandReply{IDs: []string{}, Look: c.Show, Item: c.Show, Skipped: true, Text: "There are no changes to save"}, nil
	}
	change := app.ShowChange{What: journal.SaveShow}
	var kept []LookRef
	for i, key := range keys {
		e := app.ShowEdit{ID: key, Show: &specs[i]}
		if key == c.Show && create {
			// A new show: the write chooses its id from the name, under its
			// lock, and never replaces one (WP19 review 3, M1).
			specs[i].Name, names[i] = name, name
			e.ID, e.Create = showBase(name), true
		} else {
			kept = append(kept, u.showKept(key)...)
		}
		specs[i].ID = e.ID
		if i == 0 {
			change.ID, change.Show, change.Create = e.ID, e.Show, e.Create
		} else {
			change.More = append(change.More, e)
		}
	}
	change.Text = fmt.Sprintf("%s saved %s", x.by.Name(), joinAnd(names))
	// The library's versions, judged under the write's lock: a save by
	// anyone else since the screen showed them refuses the whole save.
	check := func(cur *config.Config) *ErrorDetail {
		now := showsByID(cur.ShowsInEffect())
		for _, key := range keys {
			if shown[key].Saved != revision(now, key) {
				return &errShowsSaveChanged
			}
		}
		return nil
	}
	s := x.s
	// The drafts, checkpointed at the write's marking point: each now its
	// show as saved, a new show's moved to its new id.
	checkpoint := func(now []app.SavedShowEntry) {
		lib := showsByID(u.app.Current().Config.ShowsInEffect())
		// The undo list stays (a checkpoint); a save that writes is a
		// change, so the redo list goes (decision 35, item 8).
		next := ed.with("", nil, nil)
		next.steps, next.redos = slices.Clone(ed.steps), nil
		x.mark(showMark(c.Show)) // the named show, written or not
		for i, key := range keys {
			id := now[i].ID
			x.mark(showMark(key))
			st := ed.drafts[key]
			if st == nil {
				continue
			}
			saved := *st
			saved.key, saved.version, saved.base, saved.source = id, draftSerials.Add(1), revision(lib, id), "saved"
			saved.spec = cloneShow(specs[i])
			saved.spec.ID = id
			if _, ok := u.app.Current().Config.ConfigShow(id); ok {
				saved.source = "config"
			}
			delete(next.drafts, key)
			next.drafts[id] = &saved
			if id != key {
				// A save as new moves the steps to the new id; each keeps
				// its own (decision 35).
				for j := range next.steps {
					if next.steps[j].show == key {
						next.steps[j].show = id
					}
				}
				if r := s.rehearsal.Load(); r != nil && r.show == key {
					s.rehearsal.Store(r.moved(id))
				}
			}
		}
		// Every step of a show written is now older than its save.
		for j := range next.steps {
			if slices.ContainsFunc(now, func(e app.SavedShowEntry) bool { return e.ID == next.steps[j].show }) {
				next.steps[j].saved = true
			}
		}
		s.edit.Store(next)
	}
	ids, bad := x.setShow(change, names, check, checkpoint)
	if bad != nil {
		return CommandReply{}, bad
	}
	text := change.Text
	// Look (and Item) is the named show's id, written or not, its new id
	// when kept as a new show; IDs are the shows written (WP19b review 2,
	// S1).
	named := c.Show
	if create {
		named = ids[0] // written first
	}
	return CommandReply{IDs: ids, Look: named, Item: named, Kept: kept, Text: text + keptText(kept)}, nil
}

// errShowsSaveChanged refuses a save whose shows are not as the screen showed
// them (decision 19): nothing is kept, and every draft stays as it was.
var errShowsSaveChanged = ErrorDetail{Code: "changed", Text: "The shows changed since this screen showed them, so nothing was saved.",
	Fix: "Look at them again, and press again if you still want to save."}

// showLib is show id as the library has it, or a refusal.
func (x *run) showLib(id string) (*config.Config, config.Show, *ErrorDetail) {
	cfg := x.u.app.Current().Config
	s, ok := showsByID(cfg.ShowsInEffect())[id]
	if !ok {
		return nil, config.Show{}, &ErrorDetail{Code: "not_found", Text: "There is no show " + id + " in the library."}
	}
	return cfg, s, nil
}

// showWords are show id's name and, for a config show, its original's,
// as the library has them now: for the sentences only. Whether the
// change may be made is judged by the write, under its lock.
func (x *run) showWords(id string) (name, original string) {
	cfg := x.u.app.Current().Config
	name, original = names.Humanize(id), names.Humanize(id)
	if s, ok := showsByID(cfg.ShowsInEffect())[id]; ok {
		name = showName(s)
	}
	if o, ok := cfg.ConfigShow(id); ok {
		original = showName(*o)
	}
	return name, original
}

// noShow refuses a change to a show the library doesn't have.
func noShow(id string) *ErrorDetail {
	return &ErrorDetail{Code: "not_found", Text: "There is no show " + id + " in the library."}
}

// showRestore is show.restore: a config show changed here gets its
// original back. What is on keeps playing as it was given.
func showRestore(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowID)
	name, original := x.showWords(c.Show)
	check := func(cur *config.Config) *ErrorDetail {
		if _, ok := showsByID(cur.ShowsInEffect())[c.Show]; !ok {
			return noShow(c.Show)
		}
		_, fromConfig := cur.ConfigShow(c.Show)
		_, changed := cur.SavedShow(c.Show)
		if !fromConfig || !changed {
			return &ErrorDetail{Code: "not_changed", Text: name + " hasn't been changed here, so there is no original to restore."}
		}
		return nil
	}
	kept := x.u.showKept(c.Show)
	text := fmt.Sprintf("%s restored the original %s", x.by.Name(), original)
	if _, bad := x.setShow(app.ShowChange{ID: c.Show, What: journal.SaveShow, Text: text}, []string{name}, check, nil); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{c.Show}, Look: c.Show, Kept: kept, Text: text + keptText(kept)}, nil
}

// showDelete is show.delete: a show made here leaves the library. One
// from the config files can't be deleted here; one inside another show
// can't be either (the write refuses it). What is on keeps playing as it
// was given.
func showDelete(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ShowID)
	name, _ := x.showWords(c.Show)
	check := func(cur *config.Config) *ErrorDetail {
		if _, ok := showsByID(cur.ShowsInEffect())[c.Show]; !ok {
			return noShow(c.Show)
		}
		if _, fromConfig := cur.ConfigShow(c.Show); fromConfig {
			e := &ErrorDetail{Code: "config_show", Text: name + " comes from the config files, so it can't be deleted here."}
			if _, changed := cur.SavedShow(c.Show); changed {
				e.Fix = "Restore the original to undo the changes made here."
			}
			return e
		}
		return nil
	}
	kept := x.u.showKept(c.Show)
	text := fmt.Sprintf("%s deleted %s", x.by.Name(), name)
	if _, bad := x.setShow(app.ShowChange{ID: c.Show, What: journal.DeleteShow, Text: text}, []string{name}, check, nil); bad != nil {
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
	if x.s != nil {
		// Never a show whose closure, as this screen has it, has changes
		// not kept here: what would go on is not what the screen shows.
		ed, lib := x.s.editingOf(), showsByID(cfg.ShowsInEffect())
		var changed []string
		for _, inner := range effects.ShowClosure(overlay(cfg, ed), c.Show) {
			if st := ed.drafts[inner.ID]; st != nil && unsaved(lib, st) {
				changed = append(changed, showName(withID(st.spec, inner.ID)))
			}
		}
		if len(changed) > 0 {
			return CommandReply{}, &ErrorDetail{Code: "unsaved", Text: joinAnd(changed) + " " + map[bool]string{true: "has", false: "have"}[len(changed) == 1] +
				" changes not kept on this screen, so nothing was put on.", Fix: "Save the changes first, or throw them away."}
		}
		// And what this screen draws for it is the version named: never a
		// version it doesn't rehearse (ShowView.Drawn).
		if effects.ShowVersion(overlay(cfg, ed), c.Show) != c.Expect {
			return CommandReply{}, &ErrorDetail{Code: "unsaved", Text: "This screen draws " + showName(s) + " differently from the version named, so nothing was put on.",
				Fix: "Look at it again, and press again if you still want it."}
		}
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
	w := x.words()
	undone := x.by.Name() + " " + w.verb + ": " + names.LowerFirst(text)
	if hook := x.u.hooks.beforeShowUndoWrite.Load(); hook != nil {
		(*hook)()
	}
	// Its marks are judged inside the write, with the shows' locks held,
	// where every change of the shows marks them (WP19 review 1, R3).
	var ask *ErrorDetail
	check := func(*config.Config) error {
		if by := x.u.marks.setBy(step); len(by) > 0 && !x.confirm {
			var said []string
			for _, t := range by {
				said = append(said, x.u.sayTouch(t))
			}
			if x.redoing {
				ask = redoAsks(said, text)
				return errAsked
			}
			ask = &ErrorDetail{Code: "needs_confirm",
				Text: "Since your change, " + joinAnd(uniq(said)) + ". Undo puts it back as it was before your change.",
				Fix:  text + " anyway?"}
			return errAsked
		}
		return nil
	}
	x.consume()
	// Each entry exactly as it was before the step (Exact), in one write,
	// and no new item: the step is consumed (x.after). What the write
	// replaced is the step that takes it back (decision 33), built at its
	// marking point.
	change := app.ShowChange{What: journal.SaveShow, Text: undone, Guard: x.guard, Check: check,
		Commit: func(was, now []app.SavedShowEntry) {
			inv := make([]undoItem, len(now))
			for i := range now {
				inv[i] = undoItem{show: &showItem{id: now[i].ID, name: step.items[i].show.name, before: entryFrom(was[i]), after: entryFrom(now[i])}}
			}
			x.inverse(step, text, inv)
			x.register()
		}}
	var ids []string
	for i, item := range step.items {
		it := item.show
		ids = append(ids, it.id)
		if i == 0 {
			change.ID, change.Show, change.Exact, change.Original = it.id, it.before.show, true, it.before.orig
			continue
		}
		change.More = append(change.More, app.ShowEdit{ID: it.id, Show: it.before.show, Exact: true, Original: it.before.orig})
	}
	told, err := x.held.SetSavedShow(x.by, change)
	if ask != nil || err != nil {
		x.unconsume()
		x.pushUndo, x.pushRedo = nil, nil
	}
	switch {
	case ask != nil:
		return CommandReply{}, ask
	case errors.Is(err, errTooLate):
		return CommandReply{}, &errLateAtChange
	case err != nil:
		return CommandReply{}, &ErrorDetail{Code: "cannot_" + strings.ToLower(w.button), Text: "That can't be " + w.done + " (" + err.Error() + "), so nothing changed."}
	}
	x.told = told
	return CommandReply{IDs: ids, Text: undone}, nil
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
		u.marks.reloadedThings(touch{by: c.By, what: "reloaded"}, "show:")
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
		ls := LibraryShow{ID: s.ID, Name: showName(s), Source: preset.SourceConfig, Version: effects.ShowVersion(all, s.ID),
			Loop: s.Loop, Hold: s.Holds(), Acts: len(s.Acts), Cues: len(s.Cues), Contains: []string{}, In: []string{}}
		if orig, fromConfig := cfg.ConfigShow(s.ID); !fromConfig {
			ls.Source = preset.SourceSaved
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
		out[i] = cmp.Or(c.Name, c.Effect)
	}
	return out
}
