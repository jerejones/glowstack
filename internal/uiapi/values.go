// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"reflect"
	"slices"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/config"
)

// Values kept in the data folder, undone value by value as F5a undoes a
// look's (decisions F5a.5, F5a.12; E7.7). A place command sets values of
// the places overlay, controller.mark_off one mark, and each value is an
// undo item of its own: as it was before the step, as the step left it,
// and whether another hand set it between two of the group's commands.
// Undo takes back only the values its step set, asks first where another
// screen set one since, and leaves every other value as it is.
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
// An order's value is one place's position (orderValue): the place it
// comes just before, and the order of the rest of its kind. Setting it
// moves that place and no other. Undo asks first unless the place is
// where the step left it and the rest of its kind is as the step left it
// (none moved, came or went since), so putting it back never disturbs
// another screen's order (WP12 review 2, M3).

// valueItem is one value a step set.
type valueItem struct {
	key           string
	before, after any
	// at is when it was last set (valueClock): undo puts positions back
	// newest first.
	at        uint64
	contested bool
	// text says what undoing it does ("Rename Rail back to Porch rail");
	// "" for a value another item of the step speaks for.
	text string
}

// orderGone is the position of a place not among its kind (a group
// deleted).
const orderGone = "\x00gone"

// orderValue is a place's position among its kind: the place it comes
// just before ("" for last, orderGone for not there), and the order of
// the others.
type orderValue struct {
	Succ string
	Rest []string
}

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
		v := groupValue{Rev: x.groupRev(id)}
		if g := x.overlay().Group(id); g != nil {
			v.Places = slices.Clone(g.Places)
		}
		return v
	case "order":
		kind, place, _ := strings.Cut(id, "/")
		m := x.members(kind, place)
		i := slices.Index(m, place)
		v := orderValue{Rest: slices.DeleteFunc(slices.Clone(m), func(v string) bool { return v == place })}
		switch {
		case i < 0:
			v.Succ = orderGone
		case i < len(m)-1:
			v.Succ = m[i+1]
		}
		return v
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
		places := v.(groupValue).Places
		i := slices.IndexFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == id })
		if (i >= 0) != (places != nil) {
			x.groupFlips = append(x.groupFlips, id) // it comes or goes: a new lifetime
		}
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
		m := slices.DeleteFunc(x.members(okind, place), func(v string) bool { return v == place })
		switch succ := v.(orderValue).Succ; {
		case succ == orderGone:
			p.Order.Groups = slices.DeleteFunc(p.Order.Groups, func(v string) bool { return v == place })
		case slices.Contains(m, succ):
			m = slices.Insert(m, slices.Index(m, succ), place)
		default:
			m = append(m, place)
		}
		if v.(orderValue).Succ != orderGone {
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
// for undo. It returns whether the value changed.
func (x *run) change(key string, v any, text string) bool {
	before := x.valueOf(key)
	if places, ok := v.([]string); ok && strings.HasPrefix(key, "group/") {
		// A command gives a group's places; its value is those and the
		// presence revision the change leaves it with.
		was := before.(groupValue)
		g := groupValue{Places: places, Rev: was.Rev}
		if (was.Places != nil) != (places != nil) {
			g.Rev = x.u.groups.next(len(x.groupFlips) + 1)
		}
		v = g
	}
	if sameValue(before, v) {
		return false
	}
	x.setValueOf(key, v)
	x.undo = append(x.undo, undoItem{value: &valueItem{key: key, before: before, after: v, text: text, at: valueClock.Add(1)}})
	return true
}

// groupRev is a group id's presence revision as this command leaves it:
// the one its last staged coming or going will have, else the one now.
func (x *run) groupRev(id string) uint64 {
	for i := len(x.groupFlips) - 1; i >= 0; i-- {
		if x.groupFlips[i] == id {
			return x.u.groups.next(i + 1)
		}
	}
	return x.u.groups.now(id)
}

// valueClock orders the values commands set, for undo.
var valueClock atomic.Uint64

// recordValue records, for undo, a value the command's staging already
// set as a side effect (a new group's place among the groups).
func (x *run) recordValue(key string, before, after any, text string) {
	if !sameValue(before, after) {
		x.undo = append(x.undo, undoItem{value: &valueItem{key: key, before: before, after: after, text: text, at: valueClock.Add(1)}})
	}
}

// sameValue compares two values, an empty list and none alike (a group
// always has places, so none is the only empty one).
func sameValue(a, b any) bool {
	if x, ok := a.(groupValue); ok {
		y, ok := b.(groupValue)
		return ok && x.Rev == y.Rev && (x.Places == nil) == (y.Places == nil) && slices.Equal(x.Places, y.Places)
	}
	if x, ok := a.(orderValue); ok {
		y, ok := b.(orderValue)
		return ok && x.Succ == y.Succ && slices.Equal(x.Rest, y.Rest)
	}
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

// valueConflict says, for undo's question, that another hand set a value
// since this screen's step.
func (u *ui) valueConflict(v *valueItem) string {
	kind, id, _ := strings.Cut(v.key, "/")
	switch kind {
	case "mark":
		return "the mark on " + u.controllerName(id) + " was changed"
	case "name":
		return u.app.PlaceWord(id) + " was renamed"
	case "group":
		return "the group " + u.app.PlaceWord(id) + " was changed"
	}
	return "the order was changed"
}
