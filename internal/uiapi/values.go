// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"maps"
	"reflect"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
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
	// text says what undoing it does ("Rename Rail back to Porch rail");
	// "" for a value another item of the step speaks for.
	text string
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

// watchPlaces is app.App.WatchPlaces: every change of what places are,
// how they are named and grouped and in what order (by a command, an
// undo, or a hand edit of places.yaml or the config files read by a
// reload) marks the items of other screens whose footprints cover what
// changed. The two sides are compared as displayed: each from its own
// config and overlay (WP12 review 7).
func (u *ui) watchPlaces(by journal.By, was, now app.View) {
	nowSite := u.gens.get(u.app).site // now is current
	wasSite := nowSite
	if was.Layout != now.Layout || was.Config.Dir != now.Config.Dir || !sameConfigPlaces(was.Config, now.Config) {
		wasSite = buildSite(was, u.app.Effects)
	}
	things, words := u.placesThings(u.placesView(was.Config, wasSite), u.placesView(now.Config, nowSite))
	if len(things) > 0 {
		u.marks.touched(touch{by: by, what: "places", words: words}, things)
	}
}

// sameConfigPlaces reports whether two configs define the same places in
// the same order (areas and zones), so one site serves both views.
func sameConfigPlaces(a, b *config.Config) bool {
	if len(a.Areas) != len(b.Areas) || len(a.Zones) != len(b.Zones) {
		return false
	}
	for i := range a.Areas {
		if a.Areas[i].ID != b.Areas[i].ID {
			return false
		}
	}
	for i := range a.Zones {
		if a.Zones[i].ID != b.Zones[i].ID || a.Zones[i].Area != b.Zones[i].Area {
			return false
		}
	}
	return true
}

// placesView is an overlay as whole values: each place's name, each
// group's places, each order as the sequence a screen sees (the zones',
// the groups', each zone's places'), and the marks. Two overlays differ
// in a thing exactly when their views do, whatever in the file made the
// difference (the order of the groups' records counts for the groups'
// order).
type placesView struct {
	names  map[string]string
	groups map[string][]string
	orders map[string][]string // by thing: order:zone, order:group, order:place/<zones>
	marks  map[string]bool
}

func (u *ui) placesView(cfg *config.Config, s *Site) placesView {
	p := cfg.Places
	v := placesView{names: map[string]string{}, groups: map[string][]string{}, orders: map[string][]string{}, marks: map[string]bool{}}
	// The names displayed: the config's, or the one given here.
	configName := func(name, given string, renamed bool) string {
		if renamed {
			return given
		}
		return name
	}
	for _, pl := range s.Places {
		v.names[pl.ID] = configName(pl.Name, pl.ConfigName, pl.Renamed)
	}
	for _, g := range s.Groups {
		if g.Config {
			v.names[g.ID] = configName(g.Name, g.ConfigName, g.Renamed)
			v.groups[g.ID] = slices.Clone(g.Places)
		}
	}
	for id, n := range p.Names {
		v.names[id] = n
	}
	for _, g := range p.Groups {
		v.groups[g.ID] = slices.Clone(g.Places)
	}
	for _, c := range p.ExpectedOff {
		v.marks[c] = true
	}
	sorted := func(ids []string, list []string) []string {
		out := slices.Clone(ids)
		slices.SortStableFunc(out, func(a, b string) int { return config.Rank(list, a) - config.Rank(list, b) })
		return out
	}
	areaAt := map[string]int{}
	for i, a := range cfg.Areas {
		areaAt[a.ID] = i
	}
	// The zones: the config's order, then the overlay's.
	var zones []string
	for _, z := range cfg.Zones {
		zones = append(zones, z.ID)
	}
	v.orders["order:zone"] = sorted(zones, p.Order.Zones)
	// The groups: made here, in the records' order, then the config's in
	// the order its areas have (never as a site sorted them); then the
	// overlay's order.
	var groups, fromConfig []string
	for _, g := range p.Groups {
		groups = append(groups, g.ID)
	}
	for _, g := range s.Groups {
		if g.Config {
			fromConfig = append(fromConfig, g.ID)
		}
	}
	slices.SortStableFunc(fromConfig, func(a, b string) int { return areaAt[a] - areaAt[b] })
	v.orders["order:group"] = sorted(append(groups, fromConfig...), p.Order.Groups)
	// Each zone's places: the config's order, then the overlay's.
	byScope := map[string][]string{}
	for _, a := range cfg.Areas {
		if _, bad := siblingIDs(s, a.ID); bad != nil {
			continue
		}
		if pl, _, _ := findPlace(s, a.ID); pl == nil || pl.Zone != "" || pl.Everything {
			continue
		}
		scope := u.orderThing(s, kindPlace, a.ID)
		byScope[scope] = append(byScope[scope], a.ID)
	}
	for scope, ids := range byScope {
		v.orders[scope] = sorted(ids, p.Order.Places)
	}
	return v
}

// placesThings are the things that differ between two overlays, compared
// as whole values (placesView), and what to say of them.
func (u *ui) placesThings(a, b placesView) ([]string, string) {
	var things []string
	said := map[string]bool{}
	keys := func(x, y map[string][]string) []string {
		out := slices.Collect(maps.Keys(x))
		for k := range y {
			out = append(out, k)
		}
		slices.Sort(out)
		return slices.Compact(out)
	}
	names := slices.Collect(maps.Keys(a.names))
	for k := range b.names {
		names = append(names, k)
	}
	slices.Sort(names)
	for _, id := range slices.Compact(names) {
		if a.names[id] != b.names[id] {
			things = append(things, "name:"+id, "group:"+id+"/name")
			said["renamed "+u.app.PlaceWord(id)] = true
		}
	}
	for _, id := range keys(a.groups, b.groups) {
		x, inA := a.groups[id]
		y, inB := b.groups[id]
		switch {
		case inA != inB:
			things = append(things, "group:"+id, "group:"+id+"/*", "order:group")
			if inB {
				said["made a group"] = true
			} else {
				said["deleted a group"] = true
			}
		case !slices.Equal(x, y):
			things = append(things, "group:"+id+"/places")
			said["changed a group"] = true
		}
	}
	for _, thing := range keys(a.orders, b.orders) {
		if !slices.Equal(a.orders[thing], b.orders[thing]) {
			things = append(things, thing)
			said["changed an order"] = true
		}
	}
	marks := slices.Collect(maps.Keys(a.marks))
	for c := range b.marks {
		marks = append(marks, c)
	}
	slices.Sort(marks)
	for _, c := range slices.Compact(marks) {
		if a.marks[c] != b.marks[c] {
			things = append(things, "mark:"+c)
			said["changed the mark on "+u.controllerName(c)] = true
		}
	}
	return things, joinAnd(slices.Sorted(maps.Keys(said)))
}
