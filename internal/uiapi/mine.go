// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
)

// The mine topic (plan 3.2, "State"): what is private to one screen, sent
// to it alone. The hub builds it for each screen with a socket when the
// house, the dimmers or the library change, and when that screen's own
// try-on or undo does (decision F5b.3).

// undoView is what the mine topic shows of a screen's undo: what its
// button would say, and the newest step's looks, to see whether another
// hand changed one since. It is a copy, made under the command lock, so
// the hub reads it without that lock.
type undoView struct {
	text  *string
	looks []undoLook
}

// undoLook is a look the newest step changed, as the step left it.
type undoLook struct {
	id    string
	name  string
	at    time.Time // when the step last changed it
	after stack.Layer
}

// publishUndo copies the session's undo for its mine topic. The command
// lock is held.
func (u *ui) publishUndo(s *session) {
	v := &undoView{text: u.undoText(s)}
	if step := s.lastStep(); step != nil {
		for _, it := range step.items {
			if it.dimmer == nil && it.after != nil {
				v.looks = append(v.looks, undoLook{id: it.look, name: u.app.LookName(*it.after), at: it.after.ChangedAt, after: *it.after})
			}
		}
	}
	s.undo.Store(v)
}

// mine is a screen's own topic now.
func (u *ui) mine(s *session) Mine {
	var m Mine
	house := u.app.Stack.List()
	if v := s.undo.Load(); v != nil {
		m.Undo = v.text
		m.Conflict = u.conflict(s, v, house)
	}
	if t := s.try.Load(); t.has() {
		m.TryOn = u.tryOnTopic(s, t, house)
	}
	return m
}

// conflict is a look this screen's newest step changed that another hand
// changed since, the latest such; nil when there is none.
func (u *ui) conflict(s *session, v *undoView, house []stack.Layer) *Conflict {
	mine := u.sessions.byOf(s)
	var out *Conflict
	for _, l := range v.looks {
		i := slices.IndexFunc(house, func(h stack.Layer) bool { return h.ID == l.id })
		if i < 0 {
			continue
		}
		cur := house[i]
		if cur.ChangedBy.IsZero() || cur.ChangedBy.Is(mine) || !cur.ChangedAt.After(l.at) || sameLook(cur, l.after) {
			continue
		}
		if out == nil || cur.ChangedAt.After(out.At) {
			out = &Conflict{Look: cur.ID, Name: u.app.LookName(cur), By: u.sessions.source(cur.ChangedBy), At: cur.ChangedAt}
		}
	}
	return out
}

// tryOnTopic is the mine topic's try-on.
func (u *ui) tryOnTopic(s *session, t *tryOn, house []stack.Layer) *TryOn {
	looks := t.looks(house, tryBy(s))
	v := u.app.Current()
	site := u.gens.get(u.app).site
	out := &TryOn{Looks: []TryOnLook{}, Dark: []RaisedDimmer{}, Also: []LookRef{}, Over: []LookRef{}}
	t.mu.Lock()
	items := slices.Clone(t.items)
	t.mu.Unlock()
	byKey := map[string]tryLook{}
	for _, l := range looks {
		byKey[l.key] = l
	}
	for _, it := range items {
		tl := TryOnLook{Item: it.key, Edit: it.edit, Gone: it.gone, Settings: map[string]any{}}
		if it.life != nil {
			life := *it.life
			tl.Lifetime = &life
		}
		l, ok := byKey[it.key]
		if !ok {
			// A change to a look that left the house: named as it was last
			// tried.
			if was, ok := t.stack.Get(it.key); ok {
				tl.Name, tl.Look, tl.Pattern = u.app.LookName(was), was.Preset, was.Effect
			}
			out.Looks = append(out.Looks, tl)
			continue
		}
		f := u.lookFacts(v, site, l.layer)
		tl.Name, tl.Look, tl.Pattern, tl.Place, tl.Brightness = u.app.LookName(l.layer), l.layer.Preset, f.pattern, f.where, f.brightness
		if l.layer.Params != nil {
			tl.Settings = l.layer.Params
		}
		out.Looks = append(out.Looks, tl)
	}
	lights, edits, _, ok := u.tryOnLights(s, house)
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
	if u.tries.tooMany(s) {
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
