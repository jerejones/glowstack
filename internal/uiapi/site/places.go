// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package site

import (
	"cmp"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

// Places kept by the app (slice E7, decisions E7.1 to E7.6 in
// docs/architecture.md). The overlay (config.Places, the data folder's
// library.yaml's places) gives names, an order and groups over areas.yaml. Which
// lights a place is never changes here, so the stack, the outputs and
// the WLED devices are untouched; only the site document's words and
// order, and the sentences, follow it.

// GroupPrefix starts the id of a group made in the app. An area in the
// config may have such an id too: what a place is comes from the records
// (a group is one in the overlay's groups), never from the prefix, and a
// load refuses an overlay whose group has an id the config uses.
const GroupPrefix = "group:"

// rankZone, rankPlace and rankGroup are where an id comes in the
// overlay's order of its kind: its index, or past the end for one not
// listed, which then keeps the config's order.
func (g *placeGraph) rankZone(id string) int  { return config.Rank(g.cfg.Places.Order.Zones, id) }
func (g *placeGraph) rankPlace(id string) int { return config.Rank(g.cfg.Places.Order.Places, id) }
func (g *placeGraph) rankGroup(id string) int { return config.Rank(g.cfg.Places.Order.Groups, id) }

// sortPlaces puts the places list in the overlay's order, each kind among
// its own positions: a zone's place by its zone's rank, any other place by
// the places'. Everything stays first, and
// with no order given nothing moves.
func (g *placeGraph) sortPlaces(ps []wire.Place) {
	kinds := map[string][]int{}
	for i, p := range ps {
		switch {
		case p.Everything:
		case p.Zone != "":
			kinds["zone"] = append(kinds["zone"], i)
		default:
			kinds["place"] = append(kinds["place"], i)
		}
	}
	for kind, at := range kinds {
		sub := make([]wire.Place, len(at))
		for j, i := range at {
			sub[j] = ps[i]
		}
		slices.SortStableFunc(sub, func(x, y wire.Place) int {
			switch kind {
			case "zone":
				return cmp.Compare(g.rankZone(x.Zone), g.rankZone(y.Zone))
			}
			return cmp.Compare(g.rankPlace(x.ID), g.rankPlace(y.ID))
		})
		for j, i := range at {
			ps[i] = sub[j]
		}
	}
}

// given is the name given to id in the app, or "".
func (g *placeGraph) given(id string) string { return g.cfg.Places.Names[id] }

// configName is what a place is called without the overlay.
func (g *placeGraph) configName(a *areaInfo) string {
	if a == g.everything {
		return "Everything"
	}
	if z := g.zoneFor(a); z != nil {
		return app.ZoneNameFrom(z.cfg.ID, z.cfg.Device.Name)
	}
	return app.Humanize(a.id)
}

// place is the named place or zone place id, or nil.
func (g *placeGraph) place(id string) *areaInfo {
	if a := g.byID[id]; a != nil {
		return a
	}
	for _, z := range g.zs {
		if z.area.id == id {
			return z.area
		}
	}
	return nil
}

// appGroup is a group made in the app, as the layout has it now: the
// places that still exist, and their lights.
type appGroup struct {
	id     string
	places []string
	info   *areaInfo
}

// appGroups are the overlay's groups, each with what it lights. A place
// a reload removed is left out of its group; a group left with none is
// left out.
func (g *placeGraph) appGroups() []appGroup {
	var out []appGroup
	for _, grp := range g.cfg.Places.Groups {
		var ids []string
		var pixels []int32
		for _, id := range grp.Places {
			a := g.place(id)
			if a == nil || slices.Contains(ids, id) {
				continue
			}
			ids = append(ids, id)
			pixels = append(pixels, a.pixels...)
		}
		if len(ids) == 0 {
			continue
		}
		slices.Sort(pixels)
		pixels = slices.Compact(pixels)
		out = append(out, appGroup{id: grp.ID, places: ids, info: g.info(grp.ID, -1, pixels)})
	}
	slices.SortStableFunc(out, func(x, y appGroup) int { return cmp.Compare(g.rankGroup(x.id), g.rankGroup(y.id)) })
	return out
}

// groupName is a group's name: the one given it, else its id in words.
func (g *placeGraph) groupName(id string) string {
	if n := g.given(id); n != "" {
		return n
	}
	return app.Humanize(strings.TrimPrefix(id, GroupPrefix))
}

// groups are the groups: the app's first, in their order, then the
// config's. A config group is a named place, not Everything or a zone and
// not a column, whose strips are exactly those of two or more columns.
// newGroupAfter is the group a group made now would follow (FX6c, WT2),
// or "" for first: groups' own order, with a new id (in no order, so
// ranked last) after the groups made here and before the config's.
func (g *placeGraph) newGroupAfter(groups []wire.Group) string {
	const made = "\x00new"
	var seq []string
	for _, grp := range g.appGroups() {
		seq = append(seq, grp.id)
	}
	seq = append(seq, made)
	for _, x := range groups {
		if x.Config {
			seq = append(seq, x.ID)
		}
	}
	slices.SortStableFunc(seq, func(x, y string) int { return cmp.Compare(g.rankGroup(x), g.rankGroup(y)) })
	if i := slices.Index(seq, made); i > 0 {
		return seq[i-1]
	}
	return ""
}

func (g *placeGraph) groups(cols []wire.Column) []wire.Group {
	out := []wire.Group{}
	for _, grp := range g.appGroups() {
		out = append(out, wire.Group{ID: grp.id, Name: g.groupName(grp.id), Places: grp.places, Lights: len(grp.info.pixels),
			Spans: Spans(grp.info.pixels), Renamed: g.given(grp.id) != ""})
	}
	var config []wire.Group
	for _, a := range g.areas {
		if a == g.everything || g.zoneFor(a) != nil || !a.whole || len(a.per) == 0 {
			continue
		}
		if slices.ContainsFunc(cols, func(c wire.Column) bool { return c.Place == a.id }) {
			continue
		}
		var members []string
		covered := map[int]bool{}
		for _, c := range cols {
			if !Subset(c.Strips, a.stripList()) {
				continue
			}
			members = append(members, c.Place)
			for _, k := range c.Strips {
				covered[k] = true
			}
		}
		if len(members) < 2 || len(covered) != len(a.per) {
			continue
		}
		gr := wire.Group{ID: a.id, Name: g.name(a), Places: members, Config: true, Lights: len(a.pixels), Spans: Spans(a.pixels)}
		if g.given(a.id) != "" {
			gr.Renamed, gr.ConfigName = true, g.configName(a)
		}
		config = append(config, gr)
	}
	slices.SortStableFunc(config, func(x, y wire.Group) int { return cmp.Compare(g.rankGroup(x.ID), g.rankGroup(y.ID)) })
	out = append(out, config...)
	slices.SortStableFunc(out, func(x, y wire.Group) int { return cmp.Compare(g.rankGroup(x.ID), g.rankGroup(y.ID)) })
	return out
}

// fixedColumns are the overlay's columns that keep what the document
// promises (decision E7.3): a named place made of whole strips, holding
// no zone it touches whole, sharing no strip with one before it. The rest
// are left to the rule.
func (g *placeGraph) fixedColumns() []*areaInfo {
	var out []*areaInfo
	taken := map[int]bool{}
	for _, id := range g.cfg.Places.Columns {
		a := g.byID[id]
		if a == nil || !a.whole || len(a.per) == 0 || a == g.everything {
			continue
		}
		ok := true
		for _, z := range g.zs {
			if Overlaps(a.pixels, z.area.pixels) && Subset(z.area.stripList(), a.stripList()) {
				ok = false
			}
		}
		for k := range a.per {
			if taken[k] {
				ok = false
			}
		}
		if !ok {
			continue
		}
		for k := range a.per {
			taken[k] = true
		}
		out = append(out, a)
	}
	return out
}

// sortColumns puts columns in the overlay's order, then by first strip.
func (g *placeGraph) sortColumns(cols []wire.Column) {
	slices.SortStableFunc(cols, func(x, y wire.Column) int {
		return cmp.Or(cmp.Compare(g.rankPlace(x.Place), g.rankPlace(y.Place)), cmp.Compare(x.Strips[0], y.Strips[0]))
	})
}

// stripName is strip k's own name: the one given its own id here, else
// its id in words.
func (g *placeGraph) stripName(k int) string {
	id := g.runs[k].run.ID
	if n := g.given(layout.AreaRunPrefix + id); n != "" {
		return n
	}
	return app.RunName(id)
}

// numberSameNames numbers strips that share a name given here ("Rail 1",
// "Rail 2"), in the house's order, so each can be told apart.
func numberSameNames(strips []wire.Strip) {
	count, renamed := map[string]int{}, map[string]bool{}
	for _, s := range strips {
		count[strings.ToLower(s.Name)]++
		renamed[strings.ToLower(s.Name)] = renamed[strings.ToLower(s.Name)] || s.Renamed
	}
	seen := map[string]int{}
	for i := range strips {
		key := strings.ToLower(strips[i].Name)
		if count[key] > 1 && renamed[key] { // only a name given here: a config's own stays as it was
			seen[key]++
			strips[i].Name += " " + strconv.Itoa(seen[key])
		}
	}
}
