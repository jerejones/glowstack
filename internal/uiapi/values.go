// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"reflect"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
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
//	order/zone, order/group, order/place/<zones>
//	                     an order: the overlay's list for the zones, the
//	                     groups, or one zone's places, whole (a move lists
//	                     every place of its kind). A step keeps the list as
//	                     it was before its first change of it; undo puts
//	                     that list back whole, so a group of moves undone
//	                     leaves what is displayed exactly as it was before
//	                     the step, as a look's order key does for the
//	                     stack (decision 18, addendum; WP12 review 6, M1),
//	                     and what the config orders and the list does not
//	                     shows as the config has it then (review 7).
//	mark/<controller>    the "expected to be off" mark
//	travel/<id>          a travel's definition kept here (travel.go):
//	                     its fields, none, or deleted
//	tname/<id>           the name given a travel here, "" for none
//	order/travel         the travels' order, whole
//
// A reload marks every one of these items of every screen, whatever it
// changed (watchPlaces).
//
// The things (footprints, and what a change touches; touches):
//
//	name:<id>               a place's name
//	group:<id>              a group's existence; group:<id>/* all of it,
//	                        group:<id>/name, group:<id>/places
//	order:zone, order:group, order:place/<zones>   each order
//	mark:<controller>       a mark
//	travel:<id>             a travel's existence; travel:<id>/* all of it,
//	                        travel:<id>/def, travel:<id>/name
//	order:travel            the travels' order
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
	// text says what undoing it does ("Rename Rail back to Porch rail");
	// "" for a value another item of the step speaks for.
	text string
	// moved, for an order, is the place or travel the command moved: what
	// its label names ("Yard moved in the list"; E-words, rule 1), since
	// an order the overlay did not list before has no before to compare.
	moved string
	// made, for a travel the command made, says how when not simply made
	// ("copied from Front sweep"): what its label says of it.
	made string
}

// movedIs records, for the order the command just changed, what it moved.
func (x *run) movedIs(key, id string) {
	for i := len(x.undo) - 1; i >= 0; i-- {
		if v := x.undo[i].value; v != nil && v.key == key {
			v.moved = id
			return
		}
	}
}

// orderKey is the key of the order a place moves in: the zones', the
// groups', or the places' of its zone.
func (x *run) orderKey(kind, place string) string {
	switch kind {
	case kindZone:
		return "order/zone"
	case kindGroup:
		return "order/group"
	}
	return "order/" + strings.TrimPrefix(x.u.orderThing(x.site(), kindPlace, place), "order:")
}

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
	if isTravelKey(key) {
		return x.travelValue(kind, id)
	}
	switch kind {
	case "mark":
		return slices.Contains(x.overlay().ExpectedOff, id)
	case "name":
		return x.overlay().Names[id]
	case "also":
		return slices.Clone(x.overlay().Also[id])
	case "group":
		if g := x.overlay().Group(id); g != nil {
			return slices.Clone(g.Places)
		}
		return []string(nil)
	case "order":
		return x.rawOrder(key, x.overlay())
	}
	return nil
}

// rawOrder is an order as the overlay lists it, for one key: the zones'
// list, the groups', or the entries of the places' list that are this
// zone's places. It is what a step changes and what its inverse puts
// back, so what the config files order and the overlay does not list
// shows through as the config has it.
func (x *run) rawOrder(key string, p config.Places) []string {
	switch key {
	case "order/zone":
		return slices.Clone(p.Order.Zones)
	case "order/group":
		return slices.Clone(p.Order.Groups)
	}
	scope := "order:" + strings.TrimPrefix(key, "order/")
	s := x.site()
	var out []string
	for _, id := range p.Order.Places {
		if x.u.orderThing(s, kindPlace, id) == scope {
			out = append(out, id)
		}
	}
	return out
}

// listedAfter is the overlay's list for an order key once a kind's
// places are put in the order given (as a move lists them).
func (x *run) listedAfter(key, kind string, order []string) []string {
	p := x.overlay().Clone()
	setOrder(&p, kind, order, x.site())
	return x.rawOrder(key, p)
}

// setValueOf stages a value, to be written inside the transaction.
func (x *run) setValueOf(key string, v any) {
	defer x.touches(key, x.valueOf(key), v)
	kind, id, _ := strings.Cut(key, "/")
	if isTravelKey(key) {
		x.setTravelValue(kind, id, v)
		return
	}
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
	case "also":
		if names := v.([]string); len(names) > 0 {
			if p.Also == nil {
				p.Also = map[string][]string{}
			}
			p.Also[id] = slices.Clone(names)
		} else {
			delete(p.Also, id)
		}
		if len(p.Also) == 0 {
			p.Also = nil
		}
	case "group":
		places := v.([]string)
		i := slices.IndexFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == id })
		switch {
		case places == nil && i >= 0:
			p.Groups = slices.Delete(p.Groups, i, i+1)
			p.Order.Groups = slices.DeleteFunc(p.Order.Groups, func(g string) bool { return g == id })
		case places != nil && i >= 0:
			p.Groups[i].Places = slices.Clone(places)
		case places != nil:
			p.Groups = append(p.Groups, config.PlaceGroup{ID: id, Places: slices.Clone(places)})
		}
	case "order":
		// The overlay's list for this order, as it was: what the config
		// orders and the list does not shows as the config has it.
		list := v.([]string)
		switch key {
		case "order/zone":
			p.Order.Zones = slices.Clone(list)
		case "order/group":
			p.Order.Groups = slices.Clone(list)
		default:
			scope := "order:" + strings.TrimPrefix(key, "order/")
			s := x.site()
			p.Order.Places = append(slices.DeleteFunc(slices.Clone(p.Order.Places), func(id string) bool {
				return x.u.orderThing(s, kindPlace, id) == scope
			}), list...)
		}
		for _, l := range []*[]string{&p.Order.Zones, &p.Order.Groups, &p.Order.Places} {
			if len(*l) == 0 {
				*l = nil
			}
		}
		x.places = &p
		for _, i := range list {
			if !slices.Contains(x.placesIDs, i) {
				x.placesIDs = append(x.placesIDs, i)
			}
		}
		return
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

// recordValue records, for undo, a value the command set (by change, or
// as a side effect of its staging: a new group's place among the groups).
func (x *run) recordValue(key string, before, after any, text string) {
	if !sameValue(before, after) {
		x.undo = append(x.undo, undoItem{value: &valueItem{key: key, before: before, after: after, text: text,
			things: x.footprint(key, before, after)}})
	}
}

// footprint is the things a value's inverse depends on or could
// overwrite.
func (x *run) footprint(key string, before, after any) []string {
	kind, id, _ := strings.Cut(key, "/")
	if isTravelKey(key) {
		return travelThings(kind, id, before, after)
	}
	switch kind {
	case "name":
		return []string{"name:" + id, "group:" + id + "/name"}
	case "also":
		return []string{"also:" + id}
	case "group":
		if before.([]string) == nil || after.([]string) == nil {
			// Making or deleting: undoing it removes or brings back the
			// group and everything of it.
			return []string{"group:" + id, "group:" + id + "/*", "order:group"}
		}
		return []string{"group:" + id, "group:" + id + "/places"}
	case "order":
		return []string{"order:" + id}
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
	if x, ok := a.(travelDef); ok {
		y, ok := b.(travelDef)
		return ok && x.Gone == y.Gone && x.version() == y.version()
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

// watchPlaces is app.App.WatchPlaces. A command's write (a command of a
// screen, or an undo) marks the items of other screens whose footprints
// cover the things it staged (touches). A reload marks every places item
// of every screen, whatever it changed, nothing included: what a person
// sees is the config's places with the overlay applied, and nothing
// compares the two sides (the build's decision 18; WP12 review 8).
func (u *ui) watchPlaces(c app.PlacesChange) {
	if c.Reload {
		u.marks.reloaded(touch{by: c.By, what: "reloaded"})
		return
	}
	if len(c.Things) > 0 {
		u.marks.touched(touch{by: c.By, what: "places", words: c.Words}, c.Things)
	}
}

// touches notes, for the watch, what staging a value changes: the things
// and, in words, what was done.
func (x *run) touches(key string, before, after any) {
	if sameValue(before, after) {
		return
	}
	kind, id, _ := strings.Cut(key, "/")
	var things []string
	var said string
	switch {
	case isTravelKey(key):
		things, said = travelThings(kind, id, before, after), x.travelSaid(kind, id, before, after)
		kind = ""
	}
	switch kind {
	case "name":
		things, said = []string{"name:" + id, "group:" + id + "/name"}, "renamed "+x.u.app.PlaceWord(id)
	case "also":
		things, said = []string{"also:" + id}, "changed the other names of "+x.u.app.PlaceWord(id)
	case "group":
		switch {
		case after.([]string) == nil:
			things, said = []string{"group:" + id, "group:" + id + "/*", "order:group"}, "deleted a group"
		case before.([]string) == nil:
			things, said = []string{"group:" + id, "group:" + id + "/*", "order:group"}, "made a group"
		default:
			things, said = []string{"group:" + id + "/places"}, "changed a group"
		}
	case "order":
		things, said = []string{"order:" + id}, "changed an order"
	case "mark":
		things, said = []string{"mark:" + id}, "changed the mark on "+x.u.controllerName(id)
	}
	for _, t := range things {
		if !slices.Contains(x.placesThings, t) {
			x.placesThings = append(x.placesThings, t)
		}
	}
	if !slices.Contains(x.placesSaid, said) {
		x.placesSaid = append(x.placesSaid, said)
	}
}
