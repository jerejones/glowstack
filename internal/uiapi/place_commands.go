// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
)

// The place commands (slice E7): place.rename, place.move, place.group and
// place.ungroup. Each changes the places overlay (places.yaml) and nothing
// else: no light changes, the WLED devices keep their names and segments.
// The overlay is written after the house transaction commits, and the app
// reloads so every screen reads the new names at once (decision E7.2).

// maxPlaceName is the longest name a place takes, in characters.
const maxPlaceName = 40

// expand is ids with each group made in the app replaced by its places,
// in order: a command that puts a look on a group puts it on the group's
// places, so the look keeps them when the group changes (E7.4).
func (u *ui) expand(ids []string) []string {
	p := u.app.Current().Config.Places
	var out []string
	for _, id := range ids {
		if g := p.Group(id); g != nil && strings.HasPrefix(id, GroupPrefix) {
			out = append(out, g.Places...)
			continue
		}
		out = append(out, id)
	}
	return out
}

// placesItem is a change to the places overlay a step made: the ids it
// touched, and the overlay before and after.
type placesItem struct {
	ids           []string
	before, after config.Places
	text          string // what undoing it does: "Rename Rail back to Porch rail"
}

// touched is the part of p the item's ids name: their names and groups,
// and the order of those ids.
func (it *placesItem) touched(p config.Places) any {
	type part struct {
		Names  map[string]string
		Groups []config.PlaceGroup
		Order  [3][]string
	}
	var out part
	out.Names = map[string]string{}
	for _, id := range it.ids {
		if n, ok := p.Names[id]; ok {
			out.Names[id] = n
		}
		if g := p.Group(id); g != nil {
			out.Groups = append(out.Groups, *g)
		}
	}
	for k, list := range [3][]string{p.Order.Zones, p.Order.Places, p.Order.Groups} {
		for _, id := range list {
			if slices.Contains(it.ids, id) {
				out.Order[k] = append(out.Order[k], id)
			}
		}
	}
	return out
}

// restore is cur with the item's ids put back as before: their names,
// their groups, and the order as it was before.
func (it *placesItem) restore(cur config.Places) config.Places {
	out := cur.Clone()
	for _, id := range it.ids {
		if n, ok := it.before.Names[id]; ok {
			if out.Names == nil {
				out.Names = map[string]string{}
			}
			out.Names[id] = n
		} else {
			delete(out.Names, id)
		}
		was := it.before.Group(id)
		i := slices.IndexFunc(out.Groups, func(g config.PlaceGroup) bool { return g.ID == id })
		switch {
		case was != nil && i >= 0:
			out.Groups[i] = config.PlaceGroup{ID: id, Places: slices.Clone(was.Places)}
		case was != nil:
			out.Groups = append(out.Groups, config.PlaceGroup{ID: id, Places: slices.Clone(was.Places)})
		case i >= 0:
			out.Groups = slices.Delete(out.Groups, i, i+1)
		}
	}
	if !reflect.DeepEqual(it.before.Order, it.after.Order) {
		out.Order = it.before.Clone().Order
	}
	if len(out.Names) == 0 {
		out.Names = nil
	}
	return out
}

// stagePlaces makes next the overlay once the command commits, and records
// the step's inverse.
func (x *run) stagePlaces(ids []string, next config.Places, undoText, text string) {
	cur := x.u.app.Current().Config.Places
	x.places = &next
	x.placesText, x.placesIDs = text, ids
	x.undo = append(x.undo, undoItem{places: &placesItem{ids: ids, before: cur.Clone(), after: next.Clone(), text: undoText}})
}

// site is the site document now.
func (x *run) site() *Site { return x.u.gens.get(x.u.app).site }

// findPlace finds a place, a group or a strip's own place in the site
// document.
func findPlace(s *Site, id string) (*Place, *Group, *Strip) {
	for i := range s.Groups {
		if s.Groups[i].ID == id {
			g := &s.Groups[i]
			for j := range s.Places {
				if s.Places[j].ID == id {
					return &s.Places[j], g, nil
				}
			}
			return nil, g, nil
		}
	}
	for i := range s.Places {
		if s.Places[i].ID == id {
			return &s.Places[i], nil, nil
		}
	}
	for i := range s.Strips {
		if layout.AreaRunPrefix+s.Strips[i].ID == id || s.Strips[i].Place == id {
			return nil, nil, &s.Strips[i]
		}
	}
	return nil, nil, nil
}

// nameTaken is the place, group or zone other than self already called
// name, whatever the capitals, or "".
func nameTaken(s *Site, self, name string) string {
	if strings.EqualFold(name, "Everything") {
		return "Everything"
	}
	for _, p := range s.Places {
		if p.ID != self && strings.EqualFold(p.Name, name) {
			return p.Name
		}
	}
	for _, g := range s.Groups {
		if g.ID != self && strings.EqualFold(g.Name, name) {
			return g.Name
		}
	}
	for _, z := range s.Zones {
		if z.Place != self && strings.EqualFold(z.Name, name) {
			return z.Name
		}
	}
	return ""
}

// checkName refuses a name a place cannot take: empty, too long, or
// another place's.
func checkName(s *Site, self, name string, strip bool) *ErrorDetail {
	if name == "" {
		return &ErrorDetail{Code: "bad_name", Text: "A name needs at least one character."}
	}
	if utf8.RuneCountInString(name) > maxPlaceName {
		return &ErrorDetail{Code: "bad_name", Text: fmt.Sprintf("A name is at most %d characters.", maxPlaceName)}
	}
	if strip {
		return nil // strips may share a name; they are numbered
	}
	if other := nameTaken(s, self, name); other != "" {
		return &ErrorDetail{Code: "name_taken", Text: "Another place is called " + other + ".", Fix: "Choose another name."}
	}
	return nil
}

// placeRename is place.rename: a place, a zone, a group or a strip takes a
// name; with no name, the config's again.
func placeRename(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*PlaceRename)
	s := x.site()
	p, g, st := findPlace(s, c.Place)
	if p == nil && g == nil && st == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no place " + c.Place + "."}
	}
	id, old, configName := c.Place, "", ""
	switch {
	case st != nil:
		id, old, configName = layout.AreaRunPrefix+st.ID, st.Name, names.Run(st.ID)
	case g != nil:
		old, configName = g.Name, cmpOr(g.ConfigName, g.Name)
	default:
		old, configName = p.Name, cmpOr(p.ConfigName, p.Name)
	}
	if strings.HasPrefix(id, GroupPrefix) {
		configName = "" // a group made here has no name but its own
	}
	if p != nil && p.Everything {
		return CommandReply{}, &ErrorDetail{Code: "not_renamed", Text: "Everything is always called Everything."}
	}
	name := strings.TrimSpace(c.Name)
	cur := x.u.app.Current().Config.Places
	next := cur.Clone()
	if next.Names == nil {
		next.Names = map[string]string{}
	}
	if name == "" {
		if _, ok := cur.Names[id]; !ok || strings.HasPrefix(id, GroupPrefix) {
			return CommandReply{}, &ErrorDetail{Code: "not_renamed", Text: old + " already has the config's name."}
		}
		delete(next.Names, id)
	} else {
		if bad := checkName(s, id, name, st != nil); bad != nil {
			return CommandReply{}, bad
		}
		if name == old {
			return CommandReply{IDs: []string{id}, Text: old + " is already called that."}, nil
		}
		next.Names[id] = name
		if name == configName {
			delete(next.Names, id) // its config name again
		}
	}
	if len(next.Names) == 0 {
		next.Names = nil
	}
	text := fmt.Sprintf("%s renamed %s to %s", x.by.Name(), old, cmpOr(name, "its name in the config files"))
	x.stagePlaces([]string{id}, next, "Rename "+cmpOr(name, "it")+" back to "+old, text)
	return CommandReply{IDs: []string{id}, Text: text}, nil
}

// Kinds of place that move among their own (place.move).
const (
	kindZone  = "zone"
	kindPlace = "place"
	kindGroup = "group"
)

// siblings are the places a place moves among (the design's Places page),
// as place ids, in their order now, and their kind: a zone among the
// zones, a group among the groups, a place among the other places of its
// zone. Everything, a strip and a part of a strip do not move.
func siblings(s *Site, id string) (string, []string, *ErrorDetail) {
	out, bad := siblingIDs(s, id)
	p, g, _ := findPlace(s, id)
	switch {
	case bad != nil:
		return "", nil, bad
	case g != nil:
		return kindGroup, out, nil
	case p.Zone != "":
		return kindZone, out, nil
	}
	return kindPlace, out, nil
}

func siblingIDs(s *Site, id string) ([]string, *ErrorDetail) {
	p, g, st := findPlace(s, id)
	switch {
	case g != nil:
		var out []string
		for _, x := range s.Groups {
			out = append(out, x.ID)
		}
		return out, nil
	case st != nil || p == nil:
		return nil, &ErrorDetail{Code: "not_moved", Text: "A strip's order is the config's.", Fix: "Move the place it is in."}
	case p.Everything:
		return nil, &ErrorDetail{Code: "not_moved", Text: "Everything is always first."}
	case len(p.Partial) > 0:
		return nil, &ErrorDetail{Code: "not_moved", Text: "A part of a strip is listed after its zone's columns."}
	case p.Zone != "":
		var out []string
		for _, z := range s.Zones {
			out = append(out, z.Place)
		}
		return out, nil
	}
	var out []string
	for _, q := range s.Places {
		if !q.Everything && q.Zone == "" && len(q.Partial) == 0 && slices.Equal(q.Zones, p.Zones) &&
			!slices.ContainsFunc(s.Groups, func(g Group) bool { return g.ID == q.ID }) {
			out = append(out, q.ID)
		}
	}
	return out, nil
}

// placeMove is place.move: a place goes before another of its kind, or
// last.
func placeMove(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*PlaceMove)
	s := x.site()
	kind, sib, bad := siblings(s, c.Place)
	if bad != nil {
		return CommandReply{}, bad
	}
	if c.Before == c.Place {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A place can't go before itself."}
	}
	if c.Before != "" && !slices.Contains(sib, c.Before) {
		return CommandReply{}, &ErrorDetail{Code: "not_moved", Text: x.u.app.PlaceWord(c.Place) + " can only move among places of its own kind, and " +
			x.u.app.PlaceWord(c.Before) + " isn't one.", Fix: "Move it within its own list."}
	}
	order := slices.DeleteFunc(slices.Clone(sib), func(id string) bool { return id == c.Place })
	at := len(order)
	if c.Before != "" {
		at = slices.Index(order, c.Before)
	}
	order = slices.Insert(order, at, c.Place)
	if slices.Equal(order, sib) {
		return CommandReply{IDs: []string{c.Place}, Text: x.u.app.PlaceWord(c.Place) + " is already there."}, nil
	}
	cur := x.u.app.Current().Config.Places
	next := cur.Clone()
	// The order is kept by kind; a zone by its zone's id.
	keys := order
	list := &next.Order.Places
	switch kind {
	case kindGroup:
		list = &next.Order.Groups
	case kindZone:
		list = &next.Order.Zones
		keys = make([]string, len(order))
		for i, id := range order {
			for _, z := range s.Zones {
				if z.Place == id {
					keys[i] = z.ID
				}
			}
		}
	}
	*list = keys
	name := x.u.app.PlaceWord(c.Place)
	where := "last"
	if c.Before != "" {
		where = "before " + x.u.app.PlaceWord(c.Before)
	}
	text := fmt.Sprintf("%s moved %s %s", x.by.Name(), name, where)
	x.stagePlaces(slices.Concat(sib, keys), next, "Move "+name+" back", text)
	return CommandReply{IDs: []string{c.Place}, Text: text}, nil
}

// placeGroup is place.group: a new group of places, or a group made here
// given new places or a new name.
func placeGroup(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*PlaceGroupSet)
	s := x.site()
	cur := x.u.app.Current().Config.Places
	next := cur.Clone()
	id, name := c.Group, strings.TrimSpace(c.Name)
	if id != "" {
		_, g, _ := findPlace(s, id)
		if g == nil {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no group " + id + "."}
		}
		if g.Config {
			return CommandReply{}, &ErrorDetail{Code: "from_config", Text: "It comes from the config files, so its places are changed there."}
		}
		name = cmpOr(name, g.Name)
	}
	if bad := checkName(s, id, name, false); bad != nil {
		return CommandReply{}, bad
	}
	places, bad := x.groupPlaces(s, id, c.Places)
	if bad != nil {
		return CommandReply{}, bad
	}
	verb := "changed the group"
	if id == "" {
		id, verb = newGroupID(cur, name), "made the group"
		next.Groups = append(next.Groups, config.PlaceGroup{ID: id, Places: places})
	} else {
		i := slices.IndexFunc(next.Groups, func(g config.PlaceGroup) bool { return g.ID == id })
		if slices.Equal(next.Groups[i].Places, places) && cur.Names[id] == name {
			return CommandReply{IDs: []string{id}, Text: name + " is already that."}, nil
		}
		next.Groups[i].Places = places
	}
	if next.Names == nil {
		next.Names = map[string]string{}
	}
	next.Names[id] = name
	words := make([]string, len(places))
	for i, p := range places {
		words[i] = x.u.app.PlaceWord(p)
	}
	text := fmt.Sprintf("%s %s %s: %s", x.by.Name(), verb, name, strings.Join(words, ", "))
	undo := "Change " + name + " back"
	if verb == "made the group" {
		undo = "Delete the group " + name
	}
	x.stagePlaces([]string{id}, next, undo, text)
	return CommandReply{IDs: []string{id}, Text: text}, nil
}

// groupPlaces checks a group's places (the design's three reasons Save is
// disabled): two places or more, counting a zone as its places, and not
// exactly the lights of Everything, a zone, another place or another
// group.
func (x *run) groupPlaces(s *Site, self string, ids []string) ([]string, *ErrorDetail) {
	var out []string
	var lights []int32
	count := 0
	for _, id := range ids {
		if slices.Contains(out, id) {
			continue
		}
		p, g, _ := findPlace(s, id)
		if p == nil || g != nil || p.Everything {
			return nil, &ErrorDetail{Code: "bad_place", Text: "A group is made of places and zones; " + x.u.app.PlaceWord(id) + " isn't one."}
		}
		out = append(out, id)
		n := 1
		if p.Zone != "" {
			for _, z := range s.Zones {
				if z.ID == p.Zone {
					n = max(1, len(z.Columns))
				}
			}
		}
		count += n
		for _, sp := range p.Spans {
			for i := sp[0]; i <= sp[1]; i++ {
				lights = append(lights, i)
			}
		}
	}
	if count < 2 {
		return nil, &ErrorDetail{Code: "too_few", Text: "A group needs two places or more."}
	}
	slices.Sort(lights)
	lights = slices.Compact(lights)
	same := spans(lights)
	for _, p := range s.Places {
		if p.ID != self && reflect.DeepEqual(p.Spans, same) {
			return nil, &ErrorDetail{Code: "already_a_place", Text: "That is all of " + p.Name + ", which is already a place."}
		}
	}
	for _, g := range s.Groups {
		if g.ID != self && reflect.DeepEqual(g.Spans, same) {
			return nil, &ErrorDetail{Code: "already_a_place", Text: "That is all of " + g.Name + ", which is already a group."}
		}
	}
	return out, nil
}

// newGroupID is an id for a new group named name, not yet used.
func newGroupID(p config.Places, name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case b.Len() > 0 && !strings.HasSuffix(b.String(), "-"):
			b.WriteByte('-')
		}
	}
	base := GroupPrefix + cmpOr(strings.Trim(b.String(), "-"), "group")
	id := base
	for n := 2; p.Group(id) != nil || p.Names[id] != ""; n++ {
		id = base + "-" + strconv.Itoa(n)
	}
	return id
}

// placeUngroup is place.ungroup: a group made here is deleted. Looks that
// are on keep the places they are on.
func placeUngroup(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*PlaceUngroup)
	_, g, _ := findPlace(x.site(), c.Group)
	if g == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no group " + c.Group + "."}
	}
	if g.Config {
		return CommandReply{}, &ErrorDetail{Code: "from_config", Text: "It comes from the config files, so it is deleted there."}
	}
	cur := x.u.app.Current().Config.Places
	next := cur.Clone()
	next.Groups = slices.DeleteFunc(next.Groups, func(gr config.PlaceGroup) bool { return gr.ID == c.Group })
	delete(next.Names, c.Group)
	next.Order.Groups = slices.DeleteFunc(next.Order.Groups, func(id string) bool { return id == c.Group })
	if len(next.Names) == 0 {
		next.Names = nil
	}
	text := fmt.Sprintf("%s deleted the group %s", x.by.Name(), g.Name)
	x.stagePlaces([]string{c.Group}, next, "Bring back the group "+g.Name, text)
	return CommandReply{IDs: []string{c.Group}, Text: text}, nil
}

// undoPlaces stages the inverse of a places item for undo: it judges
// whether someone else changed what the step touched (a conflict) and
// returns the overlay to write.
func (u *ui) undoPlaces(it *placesItem, cur config.Places) (next config.Places, changed, conflict bool) {
	if reflect.DeepEqual(it.touched(cur), it.touched(it.before)) {
		return cur, false, false
	}
	conflict = !reflect.DeepEqual(it.touched(cur), it.touched(it.after))
	return it.restore(cur), true, conflict
}
