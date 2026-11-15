// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/stack"
)

// The mine topic (plan 3.2, "State"): what is private to one screen, sent
// to it alone. The hub builds it for each screen with a socket when the
// house, the dimmers or the library change, and when that screen's own
// try-on or undo does (decision F5b.3).

// undoView is what the mine topic shows of a screen's undo: what its
// button would say, and the newest step's looks with their marks, to see
// whether another hand has touched one since (decision F5a.12). It is a
// copy, made by a command under its session's lock (session.cmd), so the
// hub reads it without that lock; the marks are read under their own.
type undoView struct {
	text, step *string
	// redo and redoStep are what its Redo would put back, and the entry's
	// id (decision 33).
	redo, redoStep *string
	// labels are the newest step's and redo entry's label and full form
	// (E-words, rule 1).
	undoLabel, undoFull, redoLabel, redoFull *string
	looks                                    []undoLook
	// of is what the newest step is about, when it is one saved path.
	of *UndoOf
}

// undoLook is a look the newest step changed, as the step left it, and
// its item's mark.
type undoLook struct {
	id    string
	after stack.Layer
	mark  *itemMark
	// version names the conflict this item would be (conflictVersion).
	version string
}

// publishUndo copies the session's undo for its mine topic. The session's
// lock (session.cmd) is held: it is called by its commands, in do.
func (u *ui) publishUndo(s *session) {
	v := &undoView{}
	v.text, v.step = u.stepsText(s.steps)
	v.redo, v.redoStep = u.redoText(s.redos)
	v.undoLabel, v.undoFull = u.labelsOf(s.steps, sideDone)
	v.redoLabel, v.redoFull = u.labelsOf(s.redos, sideToRedo)
	if step := s.lastStep(); step != nil {
		v.of = undoOf(step)
		for _, it := range step.items {
			if it.dimmer == nil && it.after != nil && it.mark != nil {
				v.looks = append(v.looks, undoLook{id: it.look, after: *it.after, mark: it.mark, version: conflictVersion(step.id, it)})
			}
		}
	}
	s.undo.Store(v)
}

// undoOf is what a step is about when its changes to saved paths are to
// one path: its id, its name as it was (its own name if renamed, else the
// name made from its id), and whether the step deleted it (its definition
// went from saved to gone). nil when the step touches no path, or several.
func undoOf(step *undoStep) *UndoOf {
	var of *UndoOf
	for _, it := range step.items {
		v := it.value
		if v == nil || !strings.HasPrefix(v.key, "travel/") {
			continue
		}
		id := strings.TrimPrefix(v.key, "travel/")
		if of != nil && of.ID != id {
			return nil
		}
		before, _ := v.before.(travelDef)
		after, _ := v.after.(travelDef)
		of = &UndoOf{Kind: "travel", ID: id, Name: names.Humanize(id), Deleted: after.Gone && !before.Gone}
	}
	if of == nil {
		return nil
	}
	for _, it := range step.items {
		if v := it.value; v != nil && v.key == "tname/"+of.ID {
			if n, ok := v.before.(string); ok && n != "" {
				of.Name = n
			}
		}
	}
	return of
}

// mine is a screen's own topic now.
func (u *ui) mine(s *session) Mine {
	var m Mine
	// The versions before what they cover is read: a change between the
	// two makes the version shown older, never newer, than what is shown,
	// so a press naming it is refused, never wrong.
	houseV, dimmersV, gen := u.app.Stack.Version(), u.app.LevelsVersion(), u.app.Current().Gen
	house := u.app.Stack.List()
	if v := s.undo.Load(); v != nil {
		m.Undo, m.UndoStep = v.text, v.step
		m.Redo, m.RedoStep = v.redo, v.redoStep
		m.UndoLabel, m.UndoFull, m.RedoLabel, m.RedoFull = v.undoLabel, v.undoFull, v.redoLabel, v.redoFull
		m.Conflict = u.conflict(v, house)
		m.UndoOf = v.of
	}
	m.Editing = u.editingTopic(s)
	m.Rehearsal = u.rehearsalTopic(s)
	m.Paths = pathsTopic(s)
	if t := s.try.Load(); t.has() {
		m.TryOn = u.tryOnTopic(s, t, house, func(st *tryState) string { return tryVersion(st, houseV, dimmersV, gen) })
	}
	return m
}

// conflict is a look this screen's newest step changed that another hand
// has touched since (its item's mark is set), the first such; nil when
// there is none.
func (u *ui) conflict(v *undoView, house []stack.Layer) *Conflict {
	for _, l := range v.looks {
		markMu.Lock()
		set, by := l.mark.set, slices.Clone(l.mark.by)
		markMu.Unlock()
		if !set || len(by) == 0 {
			continue
		}
		look := l.after
		if i := slices.IndexFunc(house, func(h stack.Layer) bool { return h.ID == l.id }); i >= 0 {
			look = house[i]
		}
		return &Conflict{Look: l.id, Name: u.app.LookName(look), By: u.sessions.source(by[0].by), At: look.ChangedAt, Version: l.version}
	}
	return nil
}

// tryOnTopic is the mine topic's try-on.
func (u *ui) tryOnTopic(s *session, t *tryOn, house []stack.Layer, version func(*tryState) string) *TryOn {
	// One whole value, never changed once made: read without a lock.
	st := u.view(t, house)
	// Private facts, from one published view with the private engine in
	// it: lookFacts' Pixels, Expand and Mapping never touch the house's
	// engine's caches (E-private review 1, S1).
	v := u.privCurrent()
	site := u.gens.get(u.app).site
	out := &TryOn{Version: version(st), Looks: []TryOnLook{}, Dark: []RaisedDimmer{}, Also: []LookRef{}, Over: []LookRef{}}
	for _, it := range st.items {
		l := it.layer
		f := u.lookFacts(v, site, l)
		tl := TryOnLook{Item: it.key, Edit: it.edit, Gone: it.gone, Bar: it.bar, Seq: it.seq, Name: u.app.LookName(l), Look: l.Preset,
			Pattern: f.pattern, Place: f.where, Brightness: f.brightness, Settings: map[string]any{}}
		if l.Params != nil {
			tl.Settings = l.Params
		}
		// What its settings screens show and convert with, as for a look that is on (topics.go).
		tl.Values = f.values
		if tl.Values == nil {
			tl.Values = tl.Settings
		}
		// The travel it moves along: the one it names, else its place's; "" while it carries one not saved (an
		// inline mapping in its settings, which the studio's handles draw from).
		if f.travel != "custom" {
			tl.Travel = f.travel
		}
		if L, err := v.Engine.Inspect(&l); err == nil && L != nil {
			tl.Pitch = L.Pitch
			st := lookdesc.ReadSeeThrough(L.Def, L.Params, L.Common)
			tl.SeeThrough = &SeeThrough{Mode: st.Mode, Amount: st.Amount, Gaps: st.Gaps}
		}
		if it.life != nil {
			life := *it.life
			tl.Lifetime = &life
		}
		if it.life != nil && it.life.Until != nil {
			tl.Ends = u.wallEnd(*it.life.Until, u.app.Clock.Now(), it.life.Asked)
		}
		tl.Sets = []string{}
		if it.edit != "" {
			for k, on := range it.set {
				if on {
					tl.Sets = append(tl.Sets, k)
				}
			}
			slices.Sort(tl.Sets)
		}
		out.Looks = append(out.Looks, tl)
	}
	lights, edits, _, ok := u.tryOnLights(v.Engine, st)
	if ok {
		r := u.raiseFor(liveView{u.app}, lights, edits...)
		for _, ch := range r.changes {
			out.Dark = append(out.Dark, RaisedDimmer{Zone: ch.Zone, Name: u.dimmerName(ch.Zone), From: 0, To: ch.Level})
		}
		for _, l := range r.also {
			out.Also = append(out.Also, LookRef{ID: l.ID, Name: u.app.LookName(l), Place: u.app.PlaceName(l)})
		}
		out.Over = u.over(v, house, lights, edits)
	}
	if u.tries.tooMany(s) && u.tries.wantOf(s) == "" {
		out.TooMany = tooManyTryOns
	}
	return out
}

// over are the looks on the house, top first, that share a light with
// lights, leaving out the looks the try-on changes.
func (u *ui) over(v app.View, house []stack.Layer, lights []int32, edits []string) []LookRef {
	out := []LookRef{}
	for _, l := range house {
		if slices.Contains(edits, l.ID) {
			continue
		}
		pix, err := v.Engine.Pixels(&l)
		if err != nil {
			continue
		}
		if overlap(pix, lights) {
			out = append(out, LookRef{ID: l.ID, Name: u.app.LookName(l), Place: u.app.PlaceName(l)})
		}
	}
	return out
}

// overlap reports whether two sorted lists of lights share one.
func overlap(a, b []int32) bool {
	for i, j := 0, 0; i < len(a) && j < len(b); {
		switch {
		case a[i] == b[j]:
			return true
		case a[i] < b[j]:
			i++
		default:
			j++
		}
	}
	return false
}
