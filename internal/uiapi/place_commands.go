// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// The place commands (slice E7): place.rename, place.move, place.group and
// place.ungroup. Each changes the places overlay (library.yaml's places) and nothing
// else: no light changes, the WLED devices keep their names and segments.
// The overlay is written at the house transaction's commit, as one
// replace of library.yaml's places, and swapped into the config with no reload
// (decision E7.2).

// maxPlaceName is the longest name a place takes, in characters.
const maxPlaceName = 40

// expand is ids with each group made in the app replaced by its places,
// in order: a command that puts a look on a group puts it on the group's
// places, so the look keeps them when the group changes (E7.4).
func (u *ui) expand(ids []string) []string {
	v := u.app.Current()
	p := v.Config.Places
	var out []string
	for _, id := range ids {
		// An id the layout knows is the config's, whatever the overlay
		// says (review 1, M2): it is never sent to other lights.
		if _, area := v.Layout.Area(id); area {
			out = append(out, id)
			continue
		}
		if g := p.Group(id); g != nil { // a group made here (the load refuses one with a config id)
			out = append(out, g.Places...)
			continue
		}
		out = append(out, id)
	}
	return out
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

// shownChanged is the refusal of a command naming what a screen showed of
// a place, a group or an order, when that is not what is here now
// (decision 19; WP18 review 1, M2).
func shownChanged(what string) *ErrorDetail {
	return &ErrorDetail{Code: "changed", Text: what + " changed on another screen since this screen showed it, so nothing was changed.",
		Fix: "Look at it again, and do it again if you still want it."}
}

// groupShown says whether a group is as a screen showed it.
func groupShown(g *Group, e *ShownGroup) bool {
	return e == nil || (g.Name == e.Name && slices.Equal(g.Places, e.Places))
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
		id, old, configName = layout.AreaRunPrefix+st.ID, st.Name, app.RunName(st.ID)
	case g != nil:
		old, configName = g.Name, cmp.Or(g.ConfigName, g.Name)
	default:
		old, configName = p.Name, cmp.Or(p.ConfigName, p.Name)
	}
	if x.overlay().Group(id) != nil {
		configName = "" // a group made here has no name but its own
	}
	if p != nil && p.Everything {
		return CommandReply{}, &ErrorDetail{Code: "not_renamed", Text: "Everything is always called Everything."}
	}
	if c.Expect != nil && *c.Expect != old {
		return CommandReply{}, shownChanged(old)
	}
	name := strings.TrimSpace(c.Name)
	value := name
	if name == "" {
		if _, ok := x.overlay().Names[id]; !ok || x.overlay().Group(id) != nil {
			return CommandReply{}, &ErrorDetail{Code: "not_renamed", Text: old + " already has the config's name."}
		}
	} else {
		if bad := checkName(s, id, name, st != nil); bad != nil {
			return CommandReply{}, bad
		}
		if name == old {
			return CommandReply{IDs: []string{id}, Text: old + " is already called that.", Wrote: &Wrote{Name: old, Places: true}}, nil
		}
		if name == configName {
			value = "" // its config name again
		}
	}
	text := fmt.Sprintf("%s renamed %s to %s", x.by.Name(), old, cmp.Or(name, "its name in the config files"))
	x.change("name/"+id, value, "Rename "+cmp.Or(name, "it")+" back to "+old)
	x.placesText = text
	return CommandReply{IDs: []string{id}, Text: text, Wrote: &Wrote{Name: cmp.Or(name, configName), Places: true}}, nil
}

// placeAlso is place.also: a place's other names, set whole (WP18, after
// FX1). A strip's own place and Everything have none here; a group may.
func placeAlso(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*PlaceAlso)
	s := x.site()
	p, g, st := findPlace(s, c.Place)
	switch {
	case p == nil && g == nil && st == nil:
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no place " + c.Place + "."}
	case st != nil && p == nil && g == nil:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A strip is found by its own name; other names are for places."}
	case p != nil && p.Everything:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Everything is always found as Everything."}
	}
	now, _ := x.valueOf("also/" + c.Place).([]string)
	if c.Expect != nil && !sameValue(c.Expect, now) {
		return CommandReply{}, shownChanged("The other names of " + x.u.app.PlaceWord(c.Place))
	}
	var names []string
	for _, raw := range c.Also {
		n := strings.TrimSpace(raw)
		if n == "" {
			return CommandReply{}, &ErrorDetail{Code: "bad_name", Text: "An other name needs at least one character."}
		}
		if utf8.RuneCountInString(n) > maxPlaceName {
			return CommandReply{}, &ErrorDetail{Code: "bad_name", Text: fmt.Sprintf("An other name is at most %d characters.", maxPlaceName)}
		}
		if slices.ContainsFunc(names, func(m string) bool { return strings.EqualFold(m, n) }) {
			return CommandReply{}, &ErrorDetail{Code: "bad_name", Text: n + " is in the list twice."}
		}
		if other := nameTaken(s, "", n); other != "" {
			return CommandReply{}, &ErrorDetail{Code: "name_taken", Text: "A place is called " + other + ", so it can't be another name.", Fix: "Choose another name."}
		}
		names = append(names, n)
	}
	word := x.u.app.PlaceWord(c.Place)
	wrote := &Wrote{Also: append([]string{}, names...), Places: true}
	if !x.change("also/"+c.Place, names, "Give "+word+" its other names back") {
		return CommandReply{IDs: []string{c.Place}, Text: word + "'s other names are already those.", Wrote: wrote}, nil
	}
	text := fmt.Sprintf("%s changed the other names of %s", x.by.Name(), word)
	if len(names) == 0 {
		text = fmt.Sprintf("%s took away the other names of %s", x.by.Name(), word)
	}
	x.placesText = text
	return CommandReply{IDs: []string{c.Place}, Text: text, Wrote: wrote}, nil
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
	case p.Zone != "": // a zone moves among the zones, even one that is everything
		var out []string
		for _, z := range s.Zones {
			out = append(out, z.Place)
		}
		return out, nil
	case p.Everything:
		return nil, &ErrorDetail{Code: "not_moved", Text: "Everything is always first."}
	case len(p.Partial) > 0:
		return nil, &ErrorDetail{Code: "not_moved", Text: "A part of a strip is listed after its zone's columns."}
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
	if c.Expect != nil && !slices.Equal(c.Expect, sib) {
		return CommandReply{}, shownChanged("The order of " + x.u.app.PlaceWord(c.Place) + "'s list")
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
	name := x.u.app.PlaceWord(c.Place)
	where := "last"
	if c.Before != "" {
		where = "before " + x.u.app.PlaceWord(c.Before)
	}
	text := fmt.Sprintf("%s moved %s %s", x.by.Name(), name, where)
	key := x.orderKey(kind, c.Place)
	x.change(key, x.listedAfter(key, kind, order), "Move "+name+" back")
	x.movedIs(key, c.Place)
	x.placesText = text
	return CommandReply{IDs: []string{c.Place}, Text: text}, nil
}

// placeGroup is place.group: a new group of places, or a group made here
// given new places or a new name.
func placeGroup(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*PlaceGroupSet)
	s := x.site()
	id, name := c.Group, strings.TrimSpace(c.Name)
	if id != "" {
		_, g, _ := findPlace(s, id)
		if g == nil {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no group " + id + "."}
		}
		if g.Config {
			return CommandReply{}, &ErrorDetail{Code: "from_config", Text: "It comes from the config files, so its places are changed there."}
		}
		if !groupShown(g, c.Expect) {
			return CommandReply{}, shownChanged(g.Name)
		}
		name = cmp.Or(name, g.Name)
	}
	if bad := checkName(s, id, name, false); bad != nil {
		return CommandReply{}, bad
	}
	places, bad := x.groupPlaces(s, id, c.Places)
	if bad != nil {
		return CommandReply{}, bad
	}
	verb, undo := "changed the group", "Change "+name+" back"
	made := id == ""
	if made {
		id, verb, undo = x.newGroupID(name), "made the group", "Delete the group "+name
	}
	order := x.valueOf("order/group")
	changed := x.change("group/"+id, places, undo)
	if made {
		// The groups' order is a value it set (it adds the group, last),
		// so its footprint covers that order: undoing the making asks
		// first if another screen moved a group since (marks.go).
		x.recordValue("order/group", order, x.valueOf("order/group"), "")
	}
	wrote := &Wrote{Group: &WroteGroup{Name: name, Places: append([]string{}, places...)}, Places: true}
	if x.change("name/"+id, name, cmpIf(!changed, undo)) || changed {
		words := make([]string, len(places))
		for i, p := range places {
			words[i] = x.u.app.PlaceWord(p)
		}
		x.placesText = fmt.Sprintf("%s %s %s: %s", x.by.Name(), verb, name, strings.Join(words, ", "))
		return CommandReply{IDs: []string{id}, Text: x.placesText, Wrote: wrote}, nil
	}
	return CommandReply{IDs: []string{id}, Text: name + " is already that.", Wrote: wrote}, nil
}

// cmpIf is s when ok, else "".
func cmpIf(ok bool, s string) string {
	if ok {
		return s
	}
	return ""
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
	same := site.Spans(lights)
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

// newGroupID is an id for a new group named name that nothing has: not
// a group or a name here, and not anything the layout knows (an area, a
// strip's or a controller's own id), so a group never takes the meaning
// of something the config defines (review 1, M2).
func (x *run) newGroupID(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case b.Len() > 0 && !strings.HasSuffix(b.String(), "-"):
			b.WriteByte('-')
		}
	}
	p, l := x.overlay(), x.u.app.Current().Layout
	taken := func(id string) bool {
		_, area := l.Area(id)
		return p.Group(id) != nil || p.Names[id] != "" || area
	}
	base := GroupPrefix + cmp.Or(strings.Trim(b.String(), "-"), "group")
	id := base
	for n := 2; taken(id); n++ {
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
	if !groupShown(g, c.Expect) {
		return CommandReply{}, shownChanged(g.Name)
	}
	order := x.valueOf("order/group") // with the group where it was
	x.change("group/"+c.Group, []string(nil), "Bring back the group "+g.Name)
	x.change("name/"+c.Group, "", "")
	x.recordValue("order/group", order, x.valueOf("order/group"), "")
	x.placesText = fmt.Sprintf("%s deleted the group %s", x.by.Name(), g.Name)
	return CommandReply{IDs: []string{c.Group}, Text: x.placesText}, nil
}
