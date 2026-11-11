// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"maps"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
)

// Values kept in the data folder, each an undo item of its own, as a
// look's values are (decisions F5a.5, F5a.12, and the build's decision
// 18; E7.7). A place command sets values of the places overlay,
// controller.mark_off one mark. Each item has a footprint, the things its
// inverse depends on or could overwrite, and the sticky mark of
// marks.go: any change by another source to a thing it covers (a command
// of another screen, an undo, a hand edit read by a reload) marks it, and
// undo asks if and only if an item of its step is marked. Nothing here
// judges by value; a value is only compared to skip an inverse that is
// already as it was.
//
// The values, by key:
//
//	name/<place id>      the name given here, "" for none
//	group/<group id>     a group's places, nil for no group
//	order/<kind>/<place> where a place is among those it moves among (a
//	                     zone among the zones, a group among the groups,
//	                     a place among its zone's): the place it comes
//	                     just before, "" for last, orderGone for not
//	                     among them (a group deleted)
//	mark/<controller>    the "expected to be off" mark
//
// The things (footprints, and what a change touches; placesThings):
//
//	name:<id>               a place's name
//	group:<id>              a group's existence; group:<id>/* all of it,
//	                        group:<id>/name, group:<id>/places
//	order:zone, order:group, order:place/<zones>   each order
//	mark:<controller>       a mark
//
// Making or deleting a group touches group:<id>, all of it and the
// groups' order, so it marks every item on that id: a group deleted and
// made again is never taken for the one a step made, named or moved.

// valueItem is one value a step set.
type valueItem struct {
	key           string
	before, after any
	// things are its footprint (marks.go).
	things []string
	// at is when it was last set (valueClock): undo puts positions back
	// newest first.
	at uint64
	// text says what undoing it does ("Rename Rail back to Porch rail");
	// "" for a value another item of the step speaks for.
	text string
}

// orderGone is the position of a place not among its kind (a group
// deleted).
const orderGone = "\x00gone"

// orderKey is the key of a place's position among its kind.
func orderKey(kind, place string) string { return "order/" + kind + "/" + place }

// members are the places of a kind, as place ids, in their order under
// what this command has staged. self is one of them, to find a place's
// siblings. Places listed in the overlay's order come first in its order;
// the rest after them, in the site's order.
func (x *run) members(kind, self string) []string {
	s := x.site()
	p := x.overlay()
	var ids, list []string
	key := func(id string) string { return id }
	switch kind {
	case kindGroup:
		for _, g := range p.Groups {
			ids = append(ids, g.ID)
		}
		for _, g := range s.Groups {
			if g.Config {
				ids = append(ids, g.ID)
			}
		}
		list = p.Order.Groups
	case kindZone:
		zone := map[string]string{}
		for _, z := range s.Zones {
			ids = append(ids, z.Place)
			zone[z.Place] = z.ID
		}
		list, key = p.Order.Zones, func(id string) string { return zone[id] }
	default:
		ids, _ = siblingIDs(s, self)
		list = p.Order.Places
	}
	slices.SortStableFunc(ids, func(a, b string) int { return config.Rank(list, key(a)) - config.Rank(list, key(b)) })
	return ids
}

// setOrder lists a kind's places in order in the overlay, every one of
// them, so the order no longer depends on which were listed before.
func setOrder(p *config.Places, kind string, ids []string, s *Site) {
	keys := ids
	list := &p.Order.Places
	switch kind {
	case kindGroup:
		list = &p.Order.Groups
	case kindZone:
		list = &p.Order.Zones
		keys = make([]string, len(ids))
		for i, id := range ids {
			for _, z := range s.Zones {
				if z.Place == id {
					keys[i] = z.ID
				}
			}
		}
	}
	*list = append(slices.DeleteFunc(slices.Clone(*list), func(v string) bool { return slices.Contains(keys, v) }), keys...)
}

// overlay is the places overlay as this command has it: what it staged,
// else the current one.
func (x *run) overlay() config.Places {
	if x.places != nil {
		return *x.places
	}
	return x.u.app.Current().Config.Places
}

// valueOf is a value as this command finds it now.
func (x *run) valueOf(key string) any {
	kind, id, _ := strings.Cut(key, "/")
	switch kind {
	case "mark":
		return slices.Contains(x.overlay().ExpectedOff, id)
	case "name":
		return x.overlay().Names[id]
	case "group":
		if g := x.overlay().Group(id); g != nil {
			return slices.Clone(g.Places)
		}
		return []string(nil)
	case "order":
		kind, place, _ := strings.Cut(id, "/")
		m := x.members(kind, place)
		switch i := slices.Index(m, place); {
		case i < 0:
			return orderGone
		case i < len(m)-1:
			return m[i+1]
		}
		return ""
	}
	return nil
}

// setValueOf stages a value, to be written inside the transaction.
func (x *run) setValueOf(key string, v any) {
	kind, id, _ := strings.Cut(key, "/")
	p := x.overlay().Clone()
	switch kind {
	case "mark":
		p.ExpectedOff = slices.DeleteFunc(p.ExpectedOff, func(c string) bool { return c == id })
		if v.(bool) {
			p.ExpectedOff = append(p.ExpectedOff, id)
			slices.Sort(p.ExpectedOff)
		}
		if len(p.ExpectedOff) == 0 {
			p.ExpectedOff = nil
		}
	case "name":
		if n := v.(string); n != "" {
			if p.Names == nil {
				p.Names = map[string]string{}
			}
			p.Names[id] = n
		} else {
			delete(p.Names, id)
		}
		if len(p.Names) == 0 {
			p.Names = nil
		}
	case "group":
		places := v.([]string)
		i := slices.IndexFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == id })
		switch {
		case places == nil && i >= 0:
			p.Groups = slices.Delete(p.Groups, i, i+1)
		case places != nil && i >= 0:
			p.Groups[i].Places = slices.Clone(places)
		case places != nil:
			p.Groups = append(p.Groups, config.PlaceGroup{ID: id, Places: slices.Clone(places)})
		}
	case "order":
		// Only this place moves: out of its kind's order, and back in just
		// before the place it was before, or last. The rest keep theirs.
		okind, place, _ := strings.Cut(id, "/")
		all := x.members(okind, place)
		if okind == kindGroup && v.(string) != orderGone && !slices.Contains(all, place) {
			break // a group that is not there has no position to put back
		}
		m := slices.DeleteFunc(all, func(v string) bool { return v == place })
		switch succ := v.(string); {
		case succ == orderGone:
			p.Order.Groups = slices.DeleteFunc(p.Order.Groups, func(v string) bool { return v == place })
		case slices.Contains(m, succ):
			m = slices.Insert(m, slices.Index(m, succ), place)
		default:
			m = append(m, place)
		}
		if v.(string) != orderGone {
			setOrder(&p, okind, m, x.site())
		}
		id = place
	}
	x.places = &p
	ids := []string{id}
	for _, i := range ids {
		if !slices.Contains(x.placesIDs, i) {
			x.placesIDs = append(x.placesIDs, i)
		}
	}
}

// change is a command setting one value: it stages it and records it
// for undo, with its footprint. It returns whether the value changed.
func (x *run) change(key string, v any, text string) bool {
	before := x.valueOf(key)
	if sameValue(before, v) {
		return false
	}
	x.setValueOf(key, v)
	x.recordValue(key, before, v, text)
	return true
}

// valueClock orders the values commands set, for undo.
var valueClock atomic.Uint64

// recordValue records, for undo, a value the command set (by change, or
// as a side effect of its staging: a new group's place among the groups).
func (x *run) recordValue(key string, before, after any, text string) {
	if !sameValue(before, after) {
		x.undo = append(x.undo, undoItem{value: &valueItem{key: key, before: before, after: after, text: text,
			things: x.footprint(key, before, after), at: valueClock.Add(1)}})
	}
}

// footprint is the things a value's inverse depends on or could
// overwrite.
func (x *run) footprint(key string, before, after any) []string {
	kind, id, _ := strings.Cut(key, "/")
	switch kind {
	case "name":
		return []string{"name:" + id, "group:" + id + "/name"}
	case "group":
		if before.([]string) == nil || after.([]string) == nil {
			// Making or deleting: undoing it removes or brings back the
			// group and everything of it.
			return []string{"group:" + id, "group:" + id + "/*", "order:group"}
		}
		return []string{"group:" + id, "group:" + id + "/places"}
	case "order":
		okind, place, _ := strings.Cut(id, "/")
		things := []string{x.u.orderThing(x.site(), okind, place)}
		if okind == kindGroup {
			things = append(things, "group:"+place)
		}
		return things
	case "mark":
		return []string{"mark:" + id}
	}
	return nil
}

// orderThing is the order a place moves in: the zones', the groups', or
// the places' of one zone (by the zones the place is in, as siblings are).
func (u *ui) orderThing(s *Site, kind, place string) string {
	switch kind {
	case kindZone:
		return "order:zone"
	case kindGroup:
		return "order:group"
	}
	for _, p := range s.Places {
		if p.ID == place {
			return "order:place/" + strings.Join(p.Zones, ",")
		}
	}
	return "order:place/"
}

// sameValue compares two values, an empty list and none alike (a group
// always has places, so none is the only empty one). It only skips an
// inverse that is already as it was; it never judges a conflict.
func sameValue(a, b any) bool {
	if x, ok := a.([]string); ok {
		if y, ok := b.([]string); ok && len(x) == 0 && len(y) == 0 {
			return true
		}
	}
	return reflect.DeepEqual(a, b)
}

// valueID is the id a reply names for a value: the place, group or
// controller it is about.
func valueID(v *valueItem) string {
	_, id, _ := strings.Cut(v.key, "/")
	if rest, ok := strings.CutPrefix(v.key, "order/"); ok {
		_, id, _ = strings.Cut(rest, "/")
	}
	return id
}

// watchPlaces is app.App.WatchPlaces: every change of the places overlay,
// by a command, an undo or a hand edit read by a reload, marks the items
// of other screens whose footprints cover what changed.
func (u *ui) watchPlaces(by journal.By, was, now config.Places) {
	things, words := u.placesThings(was, now)
	if len(things) > 0 {
		u.marks.touched(touch{by: by, what: "places", words: words}, things)
	}
}

// placesThings are the things that differ between two overlays, and what
// to say of them.
func (u *ui) placesThings(was, now config.Places) ([]string, string) {
	var things []string
	said := map[string]bool{}
	say := func(s string) { said[s] = true }
	ids := func(a, b map[string]string) []string {
		out := slices.Collect(maps.Keys(a))
		for k := range b {
			out = append(out, k)
		}
		slices.Sort(out)
		return slices.Compact(out)
	}
	for _, id := range ids(was.Names, now.Names) {
		if was.Names[id] != now.Names[id] {
			things = append(things, "name:"+id, "group:"+id+"/name")
			say("renamed " + u.app.PlaceWord(id))
		}
	}
	groups := map[string]bool{}
	for _, g := range append(slices.Clone(was.Groups), now.Groups...) {
		groups[g.ID] = true
	}
	for _, id := range slices.Sorted(maps.Keys(groups)) {
		a, b := was.Group(id), now.Group(id)
		switch {
		case (a == nil) != (b == nil):
			things = append(things, "group:"+id, "group:"+id+"/*", "order:group")
			if b == nil {
				say("deleted a group")
			} else {
				say("made a group")
			}
		case a != nil && !slices.Equal(a.Places, b.Places):
			things = append(things, "group:"+id+"/places")
			say("changed a group")
		}
	}
	if !slices.Equal(was.Order.Zones, now.Order.Zones) {
		things = append(things, "order:zone")
		say("moved a zone")
	}
	if !slices.Equal(was.Order.Groups, now.Order.Groups) {
		things = append(things, "order:group")
		say("moved a group")
	}
	if !slices.Equal(was.Order.Places, now.Order.Places) {
		// By the order each zone's places are in: a move in one zone is
		// not a move in another.
		s := u.gens.get(u.app).site
		in := func(list []string, scope string) []string {
			var out []string
			for _, id := range list {
				if u.orderThing(s, kindPlace, id) == scope {
					out = append(out, id)
				}
			}
			return out
		}
		scopes := map[string]bool{}
		for _, id := range append(slices.Clone(was.Order.Places), now.Order.Places...) {
			scopes[u.orderThing(s, kindPlace, id)] = true
		}
		for _, scope := range slices.Sorted(maps.Keys(scopes)) {
			if !slices.Equal(in(was.Order.Places, scope), in(now.Order.Places, scope)) {
				things = append(things, scope)
				say("moved a place")
			}
		}
	}
	marks := map[string]bool{}
	for _, c := range was.ExpectedOff {
		marks[c] = !marks[c]
	}
	for _, c := range now.ExpectedOff {
		marks[c] = !marks[c]
	}
	for _, c := range slices.Sorted(maps.Keys(marks)) {
		if marks[c] {
			things = append(things, "mark:"+c)
			say("changed the mark on " + u.controllerName(c))
		}
	}
	return things, joinAnd(slices.Sorted(maps.Keys(said)))
}
