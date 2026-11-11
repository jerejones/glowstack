// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"reflect"
	"slices"
	"strings"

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
//	order/zones          the zones' order (zone ids)
//	order/groups         the groups' order
//	order/places/<ids>   the order of one set of places that move among
//	                     each other (one zone's), <ids> the set
//	mark/<controller>    the "expected to be off" mark
//
// An order's value is the order of the ids in its set that are listed,
// so two sets are two values and setting one keeps the other.

// valueItem is one value a step set.
type valueItem struct {
	key string
	// scope is, for an order, the ids it orders.
	scope         []string
	before, after any
	contested     bool
	// text says what undoing it does ("Rename Rail back to Porch rail");
	// "" for a value another item of the step speaks for.
	text string
}

// orderKey is the key of an order's value, and its kind.
func orderKey(kind string, scope []string) string {
	switch kind {
	case kindZone:
		return "order/zones"
	case kindGroup:
		return "order/groups"
	}
	return "order/places/" + strings.Join(slices.Sorted(slices.Values(scope)), ",")
}

// overlay is the places overlay as this command has it: what it staged,
// else the current one.
func (x *run) overlay() config.Places {
	if x.places != nil {
		return *x.places
	}
	return x.u.app.Current().Config.Places
}

// orderList is the overlay's order list a key names.
func orderList(p *config.Places, key string) *[]string {
	switch {
	case key == "order/zones":
		return &p.Order.Zones
	case key == "order/groups":
		return &p.Order.Groups
	}
	return &p.Order.Places
}

// valueOf is a value as this command finds it now.
func (x *run) valueOf(key string, scope []string) any {
	kind, id, _ := strings.Cut(key, "/")
	switch kind {
	case "mark":
		if on, ok := x.marks[id]; ok {
			return on
		}
		return x.u.health.marked(id)
	case "name":
		return x.overlay().Names[id]
	case "group":
		if g := x.overlay().Group(id); g != nil {
			return slices.Clone(g.Places)
		}
		return []string(nil)
	case "order":
		p := x.overlay()
		var out []string
		for _, v := range *orderList(&p, key) {
			if slices.Contains(scope, v) {
				out = append(out, v)
			}
		}
		return out
	}
	return nil
}

// setValueOf stages a value, to be written inside the transaction.
func (x *run) setValueOf(key string, scope []string, v any) {
	kind, id, _ := strings.Cut(key, "/")
	if kind == "mark" {
		if x.marks == nil {
			x.marks = map[string]bool{}
		}
		x.marks[id] = v.(bool)
		return
	}
	p := x.overlay().Clone()
	switch kind {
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
		// The set's ids leave the list and come back in their new order at
		// its end: every other set keeps its own order (review 1, M3).
		list := orderList(&p, key)
		kept := slices.DeleteFunc(slices.Clone(*list), func(v string) bool { return slices.Contains(scope, v) })
		*list = append(kept, v.([]string)...)
		if len(*list) == 0 {
			*list = nil
		}
	}
	x.places = &p
	ids := []string{id}
	if kind == "order" {
		ids = scope
	}
	for _, i := range ids {
		if !slices.Contains(x.placesIDs, i) {
			x.placesIDs = append(x.placesIDs, i)
		}
	}
}

// change is a command setting one value: it stages it and records it
// for undo. It returns whether the value changed.
func (x *run) change(key string, scope []string, v any, text string) bool {
	before := x.valueOf(key, scope)
	if sameValue(before, v) {
		return false
	}
	x.setValueOf(key, scope, v)
	x.undo = append(x.undo, undoItem{value: &valueItem{key: key, scope: slices.Clone(scope), before: before, after: v, text: text}})
	return true
}

// sameValue compares two values, an empty list and none alike (a group
// always has places, so none is the only empty one).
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
	if strings.HasPrefix(v.key, "order/") && len(v.scope) > 0 {
		return v.scope[0]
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
