// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
)

// Undo of places held by test, as TestUndoAgreesWithTheModel holds it for
// looks (the build's decision 18, item 8, and its addendum). The things:
// Porch's name; the group "third" (its existence, places and name); the
// groups' order; the zones' order; one zone's places' order. The sources:
// screens A, B and C; hand edits of places.yaml and edits of the config
// files, each read by a reload. Every sequence of a set's operations up to
// its length runs through real HTTP and through a reference model, and
// after every operation the two agree on the class of reply and on the
// places as displayed. A second oracle reads only the values each
// operation left displayed (who wrote what) and knows nothing of marks:
//
//   - no undo done without asking changes a value whose latest writer is
//     another source;
//   - after an undo done without asking, every value its step's commands
//     set, each order whole, is as it was before the step first set it.

// The model. An order displayed is the config's order with the overlay's
// list applied (those listed first, in its order); a step's order item is
// the overlay's list, whole, and undo puts it back (values.go). What is
// marked is what is displayed differently after an operation, compared
// whole, as placesThings compares it.

type pItem struct {
	key    string
	before any
	foot   map[string]bool
	marked bool
}

type pStep struct {
	group string
	items []*pItem
}

type pModel struct {
	names  map[string]string // given here: "porch", "group:third"
	third  []string          // group:third's places, nil for none
	made   []string          // the groups made here, as their records are ordered
	config []string          // the config's groups, in its order
	zones  []string          // the zones' places, in the config's order
	places []string          // the ordered zone's places, in the config's order
	listed map[string][]string
	steps  map[string][]*pStep // by screen
}

func displayed(base, listed []string) []string {
	out := slices.Clone(base)
	slices.SortStableFunc(out, func(a, b string) int { return config.Rank(listed, a) - config.Rank(listed, b) })
	return out
}

func (m *pModel) order(kind string) []string {
	switch kind {
	case "group":
		return displayed(slices.Concat(m.made, m.config), m.listed["group"])
	case "zone":
		return displayed(m.zones, m.listed["zone"])
	}
	return displayed(m.places, m.listed["place"])
}

func (m *pModel) value(key string) any {
	if k, ok := strings.CutPrefix(key, "order/"); ok {
		return slices.Clone(m.listed[k])
	}
	if key == "group/group:third" {
		return slices.Clone(m.third)
	}
	return m.names[strings.TrimPrefix(key, "name/")]
}

func (m *pModel) set(key string, v any) {
	if k, ok := strings.CutPrefix(key, "order/"); ok {
		m.listed[k] = slices.Clone(v.([]string))
		return
	}
	if key == "group/group:third" {
		was := m.third != nil
		m.third = slices.Clone(v.([]string))
		switch {
		case was && m.third == nil:
			m.made = slices.DeleteFunc(m.made, func(g string) bool { return g == "group:third" })
			m.listed["group"] = slices.DeleteFunc(m.listed["group"], func(g string) bool { return g == "group:third" })
		case !was && m.third != nil:
			m.made = append(m.made, "group:third")
		}
		return
	}
	m.names[strings.TrimPrefix(key, "name/")] = v.(string)
}

// shown is what is displayed, as things to compare.
func (m *pModel) shown() map[string]any {
	return map[string]any{"name:porch": m.names["porch"], "name:group:third": m.names["group:third"],
		"group:third": slices.Clone(m.third), "order:group": m.order("group"), "order:zone": m.order("zone"), "order:place": m.order("place"),
		"list:group": slices.Clone(m.listed["group"]), "list:zone": slices.Clone(m.listed["zone"]), "list:place": slices.Clone(m.listed["place"])}
}

// touchDiff marks, as who, every other screen's items whose footprints
// cover what is displayed differently than before.
func (m *pModel) touchDiff(who string, before map[string]any) {
	now := m.shown()
	var things []string
	for _, k := range []string{"name:porch", "name:group:third"} {
		if !sameValue(before[k], now[k]) {
			id := strings.TrimPrefix(k, "name:")
			things = append(things, "name:"+id, "group:"+id+"/name")
		}
	}
	a, b := before["group:third"].([]string), now["group:third"].([]string)
	switch {
	case (a == nil) != (b == nil):
		things = append(things, "group:group:third", "group:group:third/*", "order:group")
	case !slices.Equal(a, b):
		things = append(things, "group:group:third/places")
	}
	for _, k := range []string{"order:group", "order:zone", "order:place"} {
		if !sameValue(before[k], now[k]) {
			things = append(things, k)
		}
	}
	for screen, steps := range m.steps {
		if screen == who {
			continue
		}
		for _, st := range steps {
			for _, it := range st.items {
				for f := range it.foot {
					for _, c := range things {
						if covers(c, f) {
							it.marked = true
						}
					}
				}
			}
		}
	}
}

// foot is an item's footprint, as values.go's footprint says it.
func foot(key string, before, after any) map[string]bool {
	var things []string
	switch {
	case strings.HasPrefix(key, "order/"):
		things = []string{"order:" + strings.TrimPrefix(key, "order/")}
	case key == "group/group:third" && (before.([]string) == nil || after.([]string) == nil):
		things = []string{"group:group:third", "group:group:third/*", "order:group"}
	case key == "group/group:third":
		things = []string{"group:group:third", "group:group:third/places"}
	default:
		id := strings.TrimPrefix(key, "name/")
		things = []string{"name:" + id, "group:" + id + "/name"}
	}
	out := map[string]bool{}
	for _, t := range things {
		out[t] = true
	}
	return out
}

// record adds items to who's steps, its own step or its group's: an item
// the step has keeps its first before and gains the footprint.
func (m *pModel) record(who, group string, items []*pItem) {
	if len(items) == 0 {
		return
	}
	steps := m.steps[who]
	if i := slices.IndexFunc(steps, func(s *pStep) bool { return group != "" && s.group == group }); i >= 0 {
		st := steps[i]
		m.steps[who] = append(slices.Delete(steps, i, i+1), st)
		for _, it := range items {
			if j := slices.IndexFunc(st.items, func(x *pItem) bool { return x.key == it.key }); j >= 0 {
				maps.Copy(st.items[j].foot, it.foot)
			} else {
				st.items = append(st.items, it)
			}
		}
		return
	}
	m.steps[who] = append(steps, &pStep{group: group, items: items})
}

// command is who's command setting each key to its value, in order, as
// one change.
func (m *pModel) command(who, group string, kv ...any) {
	shown := m.shown()
	var items []*pItem
	for i := 0; i+1 < len(kv); i += 2 {
		key, v := kv[i].(string), kv[i+1]
		before := m.value(key)
		if sameValue(before, v) {
			continue
		}
		m.set(key, v)
		items = append(items, &pItem{key: key, before: before, foot: foot(key, before, v)})
	}
	m.touchDiff(who, shown)
	m.record(who, group, items)
}

// groupComes is the group third made (places) or deleted (nil) by who:
// its places, its name, and the overlay's list of groups it changes.
func (m *pModel) groupComes(who, group string, places []string, name string) {
	listed := m.value("order/group")
	shown := m.shown()
	var items []*pItem
	for _, kv := range [][2]any{{"group/group:third", places}, {"name/group:third", name}} {
		key, before := kv[0].(string), m.value(kv[0].(string))
		if !sameValue(before, kv[1]) {
			m.set(key, kv[1])
			items = append(items, &pItem{key: key, before: before, foot: foot(key, before, kv[1])})
		}
	}
	if now := m.value("order/group"); !sameValue(listed, now) {
		items = append(items, &pItem{key: "order/group", before: listed, foot: foot("order/group", listed, now)})
	}
	m.touchDiff(who, shown)
	m.record(who, group, items)
}

func (m *pModel) undo(who string, confirm bool) string {
	steps := m.steps[who]
	if len(steps) == 0 {
		return "nothing_to_undo"
	}
	st := steps[len(steps)-1]
	if !confirm && slices.ContainsFunc(st.items, func(it *pItem) bool { return it.marked }) {
		return "needs_confirm"
	}
	m.steps[who] = steps[:len(steps)-1]
	shown := m.shown()
	for _, it := range st.items { // the orders last
		if !strings.HasPrefix(it.key, "order/") {
			m.set(it.key, it.before)
		}
	}
	for _, it := range st.items {
		if strings.HasPrefix(it.key, "order/") {
			m.set(it.key, it.before)
		}
	}
	m.touchDiff(who, shown)
	return "done"
}

// The real side.

// pSite is what a world needs to know of its site.
type pSite struct {
	site   string
	first  []string // group:first's places
	second []string // group:second's places
	third  []string // group:third's places when made
	other  []string // group:third's places when changed
	scope  string   // a place of the zone whose places are ordered
}

var (
	pSmall = pSite{"fictional", []string{"shed", "porch"}, []string{"yard", "porch"}, []string{"shed", "yard"}, []string{"shed-north", "porch"}, "shed"}
	pLarge = pSite{"fictional-large", []string{"porch-rail", "tower"}, []string{"porch-posts", "tower"}, []string{"porch-hoops", "tower"}, []string{"porch-steps", "tower"}, "porch-rail"}
)

// pWorld is one rig and its three screens, on a copy of the site's
// config (operations edit it).
type pWorld struct {
	t       *testing.T
	r       *rig
	u       *ui
	s       pSite
	cfgDir  string
	areas   []byte // areas.yaml as the site has it
	screens map[string]*screen
	stamps  map[string]*Freshness
	stamped map[string]time.Time
	scope   []string // the ordered zone's places
}

func newPWorld(t *testing.T, s pSite) *pWorld {
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS(filepath.Join("../../examples", s.site, "config"))); err != nil {
		t.Fatal(err)
	}
	r := newRig(t, rigOptions{site: s.site, config: cfg})
	w := &pWorld{t: t, r: r, u: r.uiOf(), s: s, cfgDir: cfg, screens: map[string]*screen{}, stamps: map[string]*Freshness{}, stamped: map[string]time.Time{}}
	var err error
	if w.areas, err = os.ReadFile(filepath.Join(cfg, "areas.yaml")); err != nil {
		t.Fatal(err)
	}
	for _, who := range []string{"A", "B", "C"} {
		sc := r.screen(who)
		if err := sc.c.send(WatchMessage{Type: "watch", Topics: []string{}}); err != nil {
			t.Fatal(err)
		}
		w.screens[who] = sc
	}
	w.scope, _ = siblingIDs(r.site(), s.scope)
	return w
}

// base is the overlay every sequence starts from: two groups.
func (w *pWorld) base() config.Places {
	return config.Places{
		Names:  map[string]string{"group:first": "First", "group:second": "Second"},
		Groups: []config.PlaceGroup{{ID: "group:first", Places: w.s.first}, {ID: "group:second", Places: w.s.second}},
	}
}

func (w *pWorld) send(who, name string, fields map[string]any, group string, confirm bool) answer {
	sc := w.screens[who]
	if w.stamps[who] == nil || time.Since(w.stamped[who]) > 2*time.Second {
		w.stamps[who], w.stamped[who] = sc.stamp(), time.Now()
	}
	sc.seq++
	req := CommandRequest{Boot: sc.session.Boot, Session: sc.session.Session, Epoch: sc.epoch, Fresh: w.stamps[who], Seq: sc.seq, Group: group, Confirm: confirm}
	return w.r.send(name, req, fields)
}

// edit writes places.yaml by hand with fn applied to it, and reloads.
func (w *pWorld) edit(fn func(*config.Places)) {
	p := w.r.a.Current().Config.Places.Clone()
	fn(&p)
	data, err := config.EncodePlacesFile(p)
	if err != nil {
		w.t.Fatal(err)
	}
	if err := os.WriteFile(w.r.placesFile(), data, 0o644); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.r.a.Reload(); err != nil {
		w.t.Fatal(err)
	}
}

// swapAreas swaps two areas' entries in the config's areas.yaml, and
// reloads: the config files' own order changes.
func (w *pWorld) swapAreas(a, b string) {
	file, err := os.ReadFile(filepath.Join(w.cfgDir, "areas.yaml"))
	if err != nil {
		w.t.Fatal(err)
	}
	lines := strings.SplitAfter(string(file), "\n")
	entry := func(id string) (int, int) {
		start := slices.Index(lines, "  - id: "+id+"\n")
		end := start + 1
		for end < len(lines) && !strings.HasPrefix(lines[end], "  - id: ") && strings.HasPrefix(lines[end], "    ") {
			end++
		}
		return start, end
	}
	as, ae := entry(a)
	bs, be := entry(b)
	if as < 0 || bs < 0 {
		w.t.Fatalf("no areas %s, %s", a, b)
	}
	if as > bs {
		as, ae, bs, be = bs, be, as, ae
	}
	out := slices.Concat(lines[:as], lines[bs:be], lines[ae:bs], lines[as:ae], lines[be:])
	if err := os.WriteFile(filepath.Join(w.cfgDir, "areas.yaml"), []byte(strings.Join(out, "")), 0o644); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.r.a.Reload(); err != nil {
		w.t.Fatal(err)
	}
}

// read is the places as displayed, in the model's terms.
func (w *pWorld) read() map[string]any {
	s := w.r.site()
	p := w.r.a.Current().Config.Places
	out := map[string]any{"name:porch": p.Names["porch"], "name:group:third": p.Names["group:third"], "group:third": []string(nil)}
	var groups, zones, places []string
	for _, g := range s.Groups {
		groups = append(groups, g.ID)
		if g.ID == "group:third" {
			out["group:third"] = slices.Clone(g.Places)
		}
	}
	for _, z := range s.Zones {
		zones = append(zones, z.Place)
	}
	for _, pl := range s.Places {
		if slices.Contains(w.scope, pl.ID) {
			places = append(places, pl.ID)
		}
	}
	out["order:group"], out["order:zone"], out["order:place"] = groups, zones, places
	// The overlay's own lists: what a step's order item is.
	out["list:group"] = slices.Clone(p.Order.Groups)
	var listedZones []string // by the zones' places, as the model names them
	for _, id := range p.Order.Zones {
		if i := slices.IndexFunc(s.Zones, func(z Zone) bool { return z.ID == id }); i >= 0 {
			listedZones = append(listedZones, s.Zones[i].Place)
		}
	}
	out["list:zone"] = listedZones
	out["list:place"] = slices.DeleteFunc(slices.Clone(p.Order.Places), func(id string) bool { return !slices.Contains(w.scope, id) })
	return out
}

func sameRead(a, b map[string]any) bool {
	for k := range a {
		if !sameValue(a[k], b[k]) {
			return false
		}
	}
	return true
}

// The operations, each "<who> <what>" with who A, B, C, hand or config:
//
//	name                  Porch is named for who
//	rename third          the group third is named for who ("Third A")
//	rename third A        the group third is named "Third A" (A's name)
//	make, delete          the group third is made (last) or deleted
//	places                third's places change
//	<g> first, <g> last   a group made here (first, second, third) moves
//	<id> before <id2>     any group moves before another
//	zone <p> first|last   a zone (by its place) moves
//	place <p> first|last  a place moves among its zone's
//	hand name, hand delete, hand reorder, hand swap groups, hand list first
//	                      places.yaml edited by hand (Porch's name; third
//	                      deleted; third's record put first; the config's
//	                      groups loft-and-ridge and shed-gables swapped in
//	                      the listed order; the listed order only First),
//	                      then reloaded
//	config swap groups, config swap places
//	                      the config files' own order changed (those two
//	                      groups' areas; porch-rail and porch-steps), then
//	                      reloaded
//	undo, undo!           (confirmed)
//
// A last word "@g" puts the command in group g.
type pop string

func (o pop) parts() (who, what string) {
	f := strings.Fields(strings.Split(string(o), " @")[0])
	return f[0], strings.Join(f[1:], " ")
}

func pGroupOf(seq []pop, i int, grouped bool) string {
	who, what := seq[i].parts()
	switch {
	case strings.Contains(string(seq[i]), " @"):
		return strings.Split(string(seq[i]), " @")[1]
	case who != "A" || strings.HasPrefix(what, "undo"):
		return ""
	case grouped:
		return "G"
	}
	return fmt.Sprint("A", i)
}

// pWrite is a value an operation left changed: who, at which operation.
type pWrite struct {
	at    int
	who   string
	key   string
	value any
}

// moved is list with id put before before, or last.
func moved(list []string, id, before string) []string {
	out := slices.DeleteFunc(slices.Clone(list), func(x string) bool { return x == id })
	if i := slices.Index(out, before); before != "" && i >= 0 {
		return slices.Insert(out, i, id)
	}
	return append(out, id)
}

// run runs one sequence from the base overlay and the site's config, with
// the model beside it.
func (w *pWorld) run(seq []pop, grouped bool) (string, []string) {
	r, u := w.r, w.u
	u.commands.Lock()
	for _, sc := range w.screens {
		u.sessions.get(sc.session.Session).steps = nil
	}
	u.commands.Unlock()
	r.shownMu.Lock()
	for _, sc := range w.screens {
		delete(r.shown, sc.session.Session)
	}
	r.shownMu.Unlock()
	if now, _ := os.ReadFile(filepath.Join(w.cfgDir, "areas.yaml")); string(now) != string(w.areas) {
		if err := os.WriteFile(filepath.Join(w.cfgDir, "areas.yaml"), w.areas, 0o644); err != nil {
			w.t.Fatal(err)
		}
		if _, err := r.a.Reload(); err != nil {
			w.t.Fatal(err)
		}
	}
	// The base overlay, written as a command writes it.
	unlock := r.a.LockData()
	notify, err := r.a.Change(nil, func(h *app.House) error {
		h.SetPlaces(w.base(), nil, journal.API, "reset", nil)
		return nil
	})
	unlock()
	if err != nil {
		w.t.Fatal(err)
	}
	notify()
	start := w.read()
	var made, cfg []string
	for _, g := range start["order:group"].([]string) {
		if strings.HasPrefix(g, GroupPrefix) {
			made = append(made, g)
		} else {
			cfg = append(cfg, g)
		}
	}
	m := &pModel{names: map[string]string{}, made: made, config: cfg, zones: slices.Clone(start["order:zone"].([]string)),
		places: slices.Clone(start["order:place"].([]string)), listed: map[string][]string{}, steps: map[string][]*pStep{}}
	var log []pWrite
	var replies []string
	skip := func() { replies = append(replies, "") }
	for i, o := range seq {
		who, what := o.parts()
		if who == "hand" || who == "config" {
			what = who + " " + what
		}
		group := pGroupOf(seq, i, grouped)
		before := w.read()
		third := m.third != nil
		var got, want string
		f := strings.Fields(what)
		switch {
		case what == "name":
			got = class(w.send(who, "place.rename", map[string]any{"place": "porch", "name": "Porch " + who}, group, false))
			m.command(who, group, "name/porch", "Porch "+who)
			want = "done"
		case f[0] == "rename":
			if !third {
				skip()
				continue
			}
			name := "Third " + who
			if len(f) == 3 {
				name = "Third " + f[2]
			}
			got = class(w.send(who, "place.rename", map[string]any{"place": "group:third", "name": name}, group, false))
			want = "done"
			m.command(who, group, "name/group:third", name)
		case what == "make":
			if third {
				skip()
				continue
			}
			got = class(w.send(who, "place.group", map[string]any{"name": "Third", "places": w.s.third}, group, false))
			m.groupComes(who, group, w.s.third, "Third")
			want = "done"
		case what == "delete":
			if !third {
				skip()
				continue
			}
			got = class(w.send(who, "place.ungroup", map[string]any{"place": "group:third"}, group, false))
			m.groupComes(who, group, nil, "")
			want = "done"
		case what == "places":
			if !third {
				skip()
				continue
			}
			got = class(w.send(who, "place.group", map[string]any{"place": "group:third", "places": w.s.other}, group, false))
			m.command(who, group, "group/group:third", w.s.other)
			want = "done"
		case f[0] == "zone" || f[0] == "place":
			kind := f[0]
			list := m.order(kind)
			id, beforeID := f[1], list[0]
			to := moved(list, id, beforeID)
			if f[2] == "last" {
				to, beforeID = moved(list, id, ""), ""
			}
			if id == beforeID || slices.Equal(to, list) {
				skip()
				continue
			}
			got = class(w.send(who, "place.move", map[string]any{"place": id, "before": beforeID}, group, false))
			m.command(who, group, "order/"+kind, to) // a move lists the kind whole
			want = "done"
		case len(f) == 3 && f[1] == "before", len(f) == 2 && (f[1] == "first" || f[1] == "last"):
			g := m.order("group")
			id, beforeID := "group:"+f[0], g[0]
			switch {
			case f[1] == "before":
				id, beforeID = f[0], f[2]
			case f[1] == "last":
				beforeID = ""
			}
			to := moved(g, id, beforeID)
			if !slices.Contains(g, id) || id == beforeID || slices.Equal(to, g) {
				skip()
				continue
			}
			got = class(w.send(who, "place.move", map[string]any{"place": id, "before": beforeID}, group, false))
			m.command(who, group, "order/group", to)
			want = "done"
		case what == "hand name":
			w.edit(func(p *config.Places) {
				if p.Names == nil {
					p.Names = map[string]string{}
				}
				p.Names["porch"] = "By hand"
			})
			got, want = "done", "done"
			m.byHand(func() { m.names["porch"] = "By hand" })
		case what == "hand delete":
			if !third {
				skip()
				continue
			}
			w.edit(func(p *config.Places) {
				p.Groups = slices.DeleteFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == "group:third" })
				delete(p.Names, "group:third")
				p.Order.Groups = slices.DeleteFunc(p.Order.Groups, func(g string) bool { return g == "group:third" })
			})
			got, want = "done", "done"
			m.byHand(func() { m.set("group/group:third", []string(nil)); m.names["group:third"] = "" })
		case what == "hand reorder": // third's record put first, the listed order as it is
			if !third || m.made[0] == "group:third" {
				skip()
				continue
			}
			w.edit(func(p *config.Places) {
				i := slices.IndexFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == "group:third" })
				g := p.Groups[i]
				p.Groups = slices.Insert(slices.Delete(p.Groups, i, i+1), 0, g)
			})
			got, want = "done", "done"
			m.byHand(func() { m.made = moved(m.made, "group:third", m.made[0]) })
		case what == "hand swap groups": // the listed order: the groups as shown, loft-and-ridge before shed-gables
			to := moved(m.order("group"), "loft-and-ridge", "shed-gables")
			w.edit(func(p *config.Places) { p.Order.Groups = to })
			got, want = "done", "done"
			m.byHand(func() { m.listed["group"] = to })
		case what == "hand list first":
			w.edit(func(p *config.Places) { p.Order.Groups = []string{"group:first"} })
			got, want = "done", "done"
			m.byHand(func() { m.listed["group"] = []string{"group:first"} })
		case what == "config swap groups":
			w.swapAreas("shed-gables", "loft-and-ridge")
			got, want = "done", "done"
			m.byHand(func() {
				a, b := slices.Index(m.config, "shed-gables"), slices.Index(m.config, "loft-and-ridge")
				m.config[a], m.config[b] = m.config[b], m.config[a]
			})
		case what == "config swap places":
			w.swapAreas("porch-rail", "porch-steps")
			got, want = "done", "done"
			m.byHand(func() {
				a, b := slices.Index(m.places, "porch-rail"), slices.Index(m.places, "porch-steps")
				m.places[a], m.places[b] = m.places[b], m.places[a]
			})
		case strings.HasPrefix(what, "undo"):
			got = class(w.send(who, "undo", nil, "", what == "undo!"))
			want = m.undo(who, what == "undo!")
		default:
			w.t.Fatalf("unknown operation %q", o)
		}
		replies = append(replies, got)
		if got != want {
			return fmt.Sprintf("after %s: %s, the model says %s", o, got, want), replies
		}
		now := w.read()
		if !sameRead(now, m.shown()) {
			return fmt.Sprintf("after %s: the places are %v, the model says %v", o, now, m.shown()), replies
		}
		for _, k := range slices.Sorted(maps.Keys(now)) {
			if !sameValue(now[k], before[k]) {
				log = append(log, pWrite{at: i, who: who, key: k, value: now[k]})
			}
		}
		if f := pOracle(seq, i, grouped, replies, log, start, before, now); f != "" {
			return fmt.Sprintf("after %s: %s", o, f), replies
		}
	}
	return "", replies
}

// byHand is a change by the files' source (a hand edit or the config):
// it marks what it changes displayed.
func (m *pModel) byHand(fn func()) {
	shown := m.shown()
	fn()
	m.touchDiff("files", shown)
}

// pOracle judges operation i, if it is an undo done without asking, from
// the log of displayed values alone: who wrote what, at which operation.
// Each order is one value, compared whole.
func pOracle(seq []pop, i int, grouped bool, replies []string, log []pWrite, start, before, now map[string]any) string {
	who, what := seq[i].parts()
	if what != "undo" || replies[i] != "done" {
		return ""
	}
	// The screen's steps, from the log: its commands that changed
	// something, grouped; a done undo takes the newest.
	var steps [][]int
	var groups []string
	for j := range i {
		jw, jwhat := seq[j].parts()
		changed := slices.ContainsFunc(log, func(e pWrite) bool { return e.at == j })
		undo := strings.HasPrefix(jwhat, "undo")
		if jw != who || !changed && (!undo || replies[j] != "done") {
			continue
		}
		if undo {
			if len(steps) > 0 {
				steps, groups = steps[:len(steps)-1], groups[:len(groups)-1]
			}
			continue
		}
		g := pGroupOf(seq, j, grouped)
		if n := slices.Index(groups, g); g != "" && n >= 0 {
			st := append(steps[n], j)
			steps = append(slices.Delete(steps, n, n+1), st)
			groups = append(slices.Delete(groups, n, n+1), g)
			continue
		}
		steps, groups = append(steps, []int{j}), append(groups, g)
	}
	if len(steps) == 0 {
		return ""
	}
	step := steps[len(steps)-1]
	// The latest writer of each value before the undo.
	latest := map[string]string{}
	for _, e := range log {
		if e.at < i {
			latest[e.key] = e.who
		}
	}
	for _, e := range log {
		// What is displayed: the lists are judged below. A group's deletion
		// takes its id from a list another source wrote, and nothing shown
		// changes but the group.
		if e.at == i && latest[e.key] != "" && latest[e.key] != who && !strings.HasPrefix(e.key, "list:") {
			return fmt.Sprintf("undo, unasked, changed %s (last set by %s): %v → %v", e.key, latest[e.key], before[e.key], now[e.key])
		}
	}
	// Each value the step set, each order whole, is as before the step
	// first set it. What a step sets of an order is the overlay's list
	// ("list:"); the order displayed is the config's with that list applied,
	// so a change the config made meanwhile (one nothing displayed, so
	// nothing marked) shows through once the list is put back.
	valueAt := func(key string, at int) any {
		v := start[key]
		for _, e := range log {
			if e.key == key && e.at < at {
				v = e.value
			}
		}
		return v
	}
	firstAt := map[string]int{}
	for _, e := range log {
		if slices.Contains(step, e.at) && !strings.HasPrefix(e.key, "order:") {
			if _, ok := firstAt[e.key]; !ok {
				firstAt[e.key] = e.at
			}
		}
	}
	for key, at := range firstAt {
		if want := valueAt(key, at); !sameValue(now[key], want) {
			return fmt.Sprintf("undo, unasked, left %s as %v, not %v as before the step", key, now[key], want)
		}
	}
	return ""
}

var pSets = []struct {
	name  string
	site  pSite
	ops   []pop
	depth int
}{
	{"groups", pSmall, []pop{"A first last", "A second last", "A make", "A third first", "B delete", "C make", "B third first", "hand reorder"}, 3},
	{"names", pSmall, []pop{"A name", "A rename third", "A make", "B rename third", "C make", "B delete", "hand name", "C rename third A"}, 3},
	{"orders", pSmall, []pop{"A zone porch first", "A place yard first", "A place shed first", "B place yard first", "B zone everything first", "A make", "hand delete", "A delete"}, 3},
	// Review 7: the config's own order, and the overlay's list partial or
	// whole, changed by hand, by the config files and by another screen.
	{"config", pLarge, []pop{"A make", "A place porch-posts first", "B loft-and-ridge before shed-gables", "hand swap groups", "config swap groups", "config swap places"}, 2},
}

var pTail = []pop{"A undo", "A undo!", "A undo"}

func TestUndoOfPlacesAgreesWithTheModel(t *testing.T) {
	var total, asked atomic.Int64
	start := time.Now()
	for _, set := range pSets {
		t.Run(set.name, func(t *testing.T) {
			t.Parallel()
			w := newPWorld(t, set.site)
			var seqs [][]pop
			var grow func(prefix []pop)
			grow = func(prefix []pop) {
				if len(prefix) > 0 {
					seqs = append(seqs, append(slices.Clone(prefix), pTail...))
				}
				if len(prefix) == set.depth-raceShorter {
					return
				}
				for _, o := range set.ops {
					grow(append(prefix, o))
				}
			}
			grow(nil)
			for _, seq := range seqs {
				for _, grouped := range []bool{true, false} {
					if !grouped && strings.Count(fmt.Sprint(seq), "A ") == len(pTail) {
						continue
					}
					total.Add(1)
					f, replies := w.run(seq, grouped)
					if f != "" {
						t.Fatalf("%s (A grouped: %v): %s", describeP(seq), grouped, f)
					}
					if slices.Contains(replies, "needs_confirm") {
						asked.Add(1)
					}
				}
			}
		})
	}
	t.Cleanup(func() {
		t.Logf("%d sequences, %d asked, in %v", total.Load(), asked.Load(), time.Since(start).Round(time.Millisecond))
	})
}

func describeP(seq []pop) string {
	var parts []string
	for _, o := range seq {
		parts = append(parts, string(o))
	}
	return strings.Join(parts, ", ")
}

// The reviewers' undo cases for places (WP12 reviews 1 to 7), as named
// sequences through the same runner: HTTP, the model and the oracle, each
// grouped and not, with the last reply each must end on.
func TestUndoOfPlacesCounterexamples(t *testing.T) {
	cases := []struct {
		name string
		site pSite
		seq  []pop
		end  string
	}{
		// Review 1, M4: A orders the zones, B a zone's places.
		{"r1 M4", pSmall, []pop{"A zone porch first", "B place yard first", "A undo"}, "done"},
		// Review 2, M3: another screen moves the groups after A's move.
		{"r2 M3", pSmall, []pop{"C make", "A third first", "B first last", "A undo"}, "needs_confirm"},
		// Review 3, M3: undoing a making after another screen moved it.
		{"r3 M3", pSmall, []pop{"A make", "B third first", "A undo"}, "needs_confirm"},
		// Review 4, M2: the group deleted and made again by others.
		{"r4 M2", pSmall, []pop{"A make", "B delete", "C make", "A undo"}, "needs_confirm"},
		// Review 5, M1: A renames a group; it is deleted, made again, and
		// the new one given A's name; and the same with a move.
		{"r5 M1 name", pSmall, []pop{"B make", "A rename third", "B delete", "C make", "C rename third A", "A undo"}, "needs_confirm"},
		{"r5 M1 move", pSmall, []pop{"B make", "A third first", "B delete", "C make", "C third first", "A undo"}, "needs_confirm"},
		// Review 6, M1: A's own moves in one step, undone, leave the order
		// as it was: the groups; the zones and a zone's places on the large
		// site.
		{"r6 M1", pSmall, []pop{"C make", "A first last @s", "A second last @s", "A first last @s", "A undo"}, "done"},
		{"r6 M1 zones", pLarge, []pop{"B name", "C make", "C rename third", "A zone shed last @s", "A zone tower last @s", "A zone shed last @s", "A undo"}, "done"},
		{"r6 M1 places", pLarge, []pop{"A place porch-rail last @s", "A place porch-steps last @s", "A place porch-rail last @s", "A undo"}, "done"},
		// Review 6, M2: the groups' records reordered by hand.
		{"r6 M2", pSmall, []pop{"A make", "hand reorder", "A undo"}, "needs_confirm"},
		// Review 7, M1: the config's groups reordered in the listed order by
		// hand (with no listed order, and with one listing only First), or
		// by another screen; refused, then confirmed. And the config files
		// reordering the groups, or a zone's places, themselves.
		{"r7 M1", pLarge, []pop{"A make", "hand swap groups", "A undo"}, "needs_confirm"},
		{"r7 M1 confirmed", pLarge, []pop{"A make", "hand swap groups", "A undo", "A undo!"}, "done"},
		{"r7 M1 partial", pLarge, []pop{"hand list first", "A make", "hand swap groups", "A undo"}, "needs_confirm"},
		{"r7 M1 screen", pLarge, []pop{"A make", "B loft-and-ridge before shed-gables", "A undo"}, "needs_confirm"},
		{"r7 config groups", pLarge, []pop{"A make", "config swap groups", "A undo"}, "needs_confirm"},
		{"r7 config places", pLarge, []pop{"A zone shed last", "config swap places", "A undo"}, "done"},
		{"r7 config places moved", pLarge, []pop{"A place porch-posts first", "config swap places", "A undo"}, "done"},
		// A hand edit is a source; one's own changes never mark one's own.
		{"hand", pSmall, []pop{"A name", "hand name", "A undo"}, "needs_confirm"},
		{"hand delete", pSmall, []pop{"A make", "hand delete", "A undo"}, "needs_confirm"},
		{"own", pSmall, []pop{"A make", "A third first", "A undo"}, "done"},
	}
	worlds := map[string]*pWorld{}
	for _, c := range cases {
		w := worlds[c.site.site]
		if w == nil {
			w = newPWorld(t, c.site)
			worlds[c.site.site] = w
		}
		for _, grouped := range []bool{true, false} {
			f, replies := w.run(c.seq, grouped)
			if f != "" {
				t.Fatalf("%s (grouped %v): %s", c.name, grouped, f)
			}
			if got := replies[len(replies)-1]; got != c.end {
				t.Errorf("%s (grouped %v): the last reply is %s, want %s (%v)", c.name, grouped, got, c.end, replies)
			}
		}
	}
}
