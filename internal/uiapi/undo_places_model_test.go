// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"os"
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
// looks (the build's decision 18, item 8). The things: Porch's name; the
// group "third" (its existence and places), its name; the groups' order;
// the zones' order. The sources: screens A, B and C, and a hand edit of
// places.yaml read by a reload. Every sequence of a set's operations up to
// its length runs through real HTTP and through a reference model, and
// after every operation the two agree on the class of reply and on the
// places. A second oracle reads only the values each operation left
// (which operation wrote what) and knows nothing of marks:
//
//   - no undo done without asking changes a value whose latest writer is
//     another source;
//   - after an undo done without asking, every value its step's commands
//     set is as it was before the step's first command set it.

// The model. Things and footprints are named as values.go names them;
// covers is marks.go's.

type pItem struct {
	key    string
	before any
	foot   map[string]bool
	at     int
	marked bool
}

type pStep struct {
	group string
	items []*pItem
}

type pModel struct {
	porch  string              // Porch's name given here
	third  []string            // group:third's places, nil for none
	tname  string              // group:third's name
	made   []string            // the groups there, as they were made
	listed []string            // the groups' order as places.yaml lists it
	zones  []string            // the zones' places, in order
	steps  map[string][]*pStep // by screen
	clock  int
}

// groups are the groups in order, as the overlay gives it: those listed
// in its order first, in that order, then the rest as they were made.
func (m *pModel) groups() []string {
	out := slices.Clone(m.made)
	slices.SortStableFunc(out, func(a, b string) int { return config.Rank(m.listed, a) - config.Rank(m.listed, b) })
	return out
}

func (m *pModel) value(key string) any {
	switch key {
	case "name/porch":
		return m.porch
	case "name/group:third":
		return m.tname
	case "group/group:third":
		return slices.Clone(m.third)
	case "order/zone":
		return slices.Clone(m.zones)
	}
	id := strings.TrimPrefix(key, "order/group/") // a group's position: the one after it
	g := m.groups()
	i := slices.Index(g, id)
	switch {
	case i < 0:
		return orderGone
	case i == len(g)-1:
		return ""
	}
	return g[i+1]
}

func (m *pModel) set(key string, v any) {
	switch key {
	case "name/porch":
		m.porch = v.(string)
	case "name/group:third":
		m.tname = v.(string)
	case "group/group:third":
		was := m.third != nil
		m.third = slices.Clone(v.([]string))
		switch {
		case was && m.third == nil:
			m.made = slices.DeleteFunc(m.made, func(g string) bool { return g == "group:third" })
		case !was && m.third != nil:
			m.made = append(m.made, "group:third")
		}
	case "order/zone":
		m.zones = slices.Clone(v.([]string))
	default:
		// As setValueOf: gone takes it out of the listed order; else it
		// moves before succ (or last) and every group is listed, in order.
		// A group that is not there has no position.
		id := strings.TrimPrefix(key, "order/group/")
		succ := v.(string)
		if succ == orderGone {
			m.listed = slices.DeleteFunc(m.listed, func(g string) bool { return g == id })
			return
		}
		if !slices.Contains(m.made, id) {
			return
		}
		rest := slices.DeleteFunc(m.groups(), func(g string) bool { return g == id })
		if slices.Contains(rest, succ) {
			rest = slices.Insert(rest, slices.Index(rest, succ), id)
		} else {
			rest = append(rest, id)
		}
		m.listed = append(slices.DeleteFunc(slices.Clone(m.listed), func(g string) bool { return slices.Contains(rest, g) }), rest...)
	}
}

// things are what a change of key touches, as placesThings says it.
func touches(key string, before, after any) []string {
	switch {
	case key == "name/porch":
		return []string{"name:porch", "group:porch/name"}
	case key == "name/group:third":
		return []string{"name:group:third", "group:group:third/name"}
	case key == "group/group:third":
		if before.([]string) == nil || after.([]string) == nil {
			return []string{"group:group:third", "group:group:third/*", "order:group"}
		}
		return []string{"group:group:third/places"}
	case key == "order/zone":
		return []string{"order:zone"}
	}
	return []string{"order:group"}
}

// foot is an item's footprint, as values.go's footprint says it.
func foot(key string, before, after any) map[string]bool {
	out := map[string]bool{}
	var things []string
	switch {
	case strings.HasPrefix(key, "name/"):
		id := strings.TrimPrefix(key, "name/")
		things = []string{"name:" + id, "group:" + id + "/name"}
	case key == "group/group:third":
		if before.([]string) == nil || after.([]string) == nil {
			things = []string{"group:group:third", "group:group:third/*", "order:group"}
		} else {
			things = []string{"group:group:third", "group:group:third/places"}
		}
	case key == "order/zone":
		things = []string{"order:zone"}
	default:
		things = []string{"order:group", "group:" + strings.TrimPrefix(key, "order/group/")}
	}
	for _, t := range things {
		out[t] = true
	}
	return out
}

// write sets key to v as who, marking every other screen's items it
// touches. It reports whether anything changed.
func (m *pModel) write(who, key string, v any) bool {
	before := m.value(key)
	if sameValue(before, v) {
		return false
	}
	m.set(key, v)
	m.touch(who, touches(key, before, v))
	return true
}

func (m *pModel) touch(who string, things []string) {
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

// record adds an item to who's steps, its own step or its group's.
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
				st.items[j].at = it.at
			} else {
				st.items = append(st.items, it)
			}
		}
		return
	}
	m.steps[who] = append(steps, &pStep{group: group, items: items})
}

// command is who's command setting each key to its value, in order.
func (m *pModel) command(who, group string, kv ...any) {
	var items []*pItem
	for i := 0; i+1 < len(kv); i += 2 {
		key, v := kv[i].(string), kv[i+1]
		before := m.value(key)
		if m.write(who, key, v) {
			m.clock++
			items = append(items, &pItem{key: key, before: before, foot: foot(key, before, v), at: m.clock})
		}
	}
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
	var positions []*pItem
	for _, it := range st.items {
		if strings.HasPrefix(it.key, "order/group/") {
			positions = append(positions, it)
			continue
		}
		m.write(who, it.key, it.before)
	}
	slices.SortFunc(positions, func(a, b *pItem) int { return b.at - a.at })
	for _, it := range positions {
		m.write(who, it.key, it.before)
	}
	return "done"
}

// The real side.

// pWorld is one rig and its three screens.
type pWorld struct {
	t       *testing.T
	r       *rig
	u       *ui
	screens map[string]*screen
	stamps  map[string]*Freshness
	stamped map[string]time.Time
}

// placesBase is the overlay every sequence starts from: two groups.
const placesBase = `schema: 1
names: {"group:first": First, "group:second": Second}
groups:
  - id: group:first
    places: [shed, porch]
  - id: group:second
    places: [yard, porch]
`

func newPWorld(t *testing.T) *pWorld {
	r := newRig(t, rigOptions{})
	w := &pWorld{t: t, r: r, u: r.uiOf(), screens: map[string]*screen{}, stamps: map[string]*Freshness{}, stamped: map[string]time.Time{}}
	for _, who := range []string{"A", "B", "C"} {
		sc := r.screen(who)
		if err := sc.c.send(WatchMessage{Type: "watch", Topics: []string{}}); err != nil {
			t.Fatal(err)
		}
		w.screens[who] = sc
	}
	return w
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

// read is the places as the app has them, in the model's terms.
func (w *pWorld) read() map[string]any {
	s := w.r.site()
	p := w.r.a.Current().Config.Places
	out := map[string]any{"name/porch": p.Names["porch"], "name/group:third": p.Names["group:third"], "group/group:third": []string(nil)}
	var groups, zones []string
	for _, g := range s.Groups {
		groups = append(groups, g.ID)
		if g.ID == "group:third" {
			out["group/group:third"] = slices.Clone(g.Places)
		}
	}
	for _, z := range s.Zones {
		zones = append(zones, z.Place)
	}
	out["order/group"], out["order/zone"] = groups, zones
	return out
}

func (m *pModel) read() map[string]any {
	return map[string]any{"name/porch": m.porch, "name/group:third": m.tname, "group/group:third": slices.Clone(m.third),
		"order/group": m.groups(), "order/zone": slices.Clone(m.zones)}
}

func sameRead(a, b map[string]any) bool {
	for k := range a {
		if !sameValue(a[k], b[k]) {
			return false
		}
	}
	return true
}

// The operations: "A name" (Porch is named for A), "A make" (A makes the
// group third of the shed and the yard), "A delete" (A deletes it), "A
// third first" (moves it before the first group), "A second last", "A
// zone" (A: the porch zone first; B: the front zone first), "A places"
// (third's places become the shed and the porch's north face), "hand
// name" and "hand delete" (places.yaml edited by hand, then reloaded),
// "A undo", "A undo!" (confirmed). A last word "@g" puts the command in
// group g.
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

// run runs one sequence from the base overlay, with the model beside it.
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
	// The base overlay, written as a command writes it (a reload is only
	// for a hand edit).
	base, err := config.DecodePlacesFile([]byte(placesBase))
	if err != nil {
		w.t.Fatal(err)
	}
	unlock := r.a.LockData()
	notify, err := r.a.Change(nil, func(h *app.House) error {
		h.SetPlaces(base.Places, nil, journal.API, "reset", nil)
		return nil
	})
	unlock()
	if err != nil {
		w.t.Fatal(err)
	}
	notify()
	start := w.read()
	m := &pModel{made: start["order/group"].([]string), zones: start["order/zone"].([]string), steps: map[string][]*pStep{}}
	var log []pWrite
	var replies []string
	for i, o := range seq {
		who, what := o.parts()
		if who == "hand" {
			what = "hand " + what
		}
		group := pGroupOf(seq, i, grouped)
		before := w.read()
		third := m.third != nil
		var got, want string
		first := m.groups()[0]
		switch what {
		case "name":
			got = class(w.send(who, "place.rename", map[string]any{"place": "porch", "name": "Porch " + who}, group, false))
			m.command(who, group, "name/porch", "Porch "+who)
			want = "done"
		case "make":
			if third {
				replies = append(replies, "")
				continue
			}
			got = class(w.send(who, "place.group", map[string]any{"name": "Third", "places": []string{"shed", "yard"}}, group, false))
			// Its places, its name, then its position (last).
			m.command(who, group, "group/group:third", []string{"shed", "yard"}, "name/group:third", "Third")
			m.recordPosition(who, group)
			want = "done"
		case "delete":
			if !third {
				replies = append(replies, "")
				continue
			}
			got = class(w.send(who, "place.ungroup", map[string]any{"place": "group:third"}, group, false))
			m.command(who, group, "order/group/group:third", orderGone, "group/group:third", []string(nil), "name/group:third", "")
			want = "done"
		case "places":
			if !third {
				replies = append(replies, "")
				continue
			}
			got = class(w.send(who, "place.group", map[string]any{"place": "group:third", "places": []string{"shed-north", "porch"}}, group, false))
			m.command(who, group, "group/group:third", []string{"shed-north", "porch"})
			want = "done"
		case "first first", "second first", "third first", "first last", "second last", "third last":
			name, where, _ := strings.Cut(what, " ")
			id, beforeID := "group:"+name, first
			if where == "last" {
				beforeID = ""
			}
			if g := m.groups(); where == "last" && g[len(g)-1] == id {
				replies = append(replies, "") // already there
				continue
			}
			if !slices.Contains(m.made, id) || id == beforeID {
				replies = append(replies, "")
				continue
			}
			got = class(w.send(who, "place.move", map[string]any{"place": id, "before": beforeID}, group, false))
			succ := beforeID
			m.command(who, group, "order/group/"+id, succ)
			want = "done"
		case "zone":
			zones := []string{"porch", "everything"}
			move := map[string]any{"place": "porch", "before": "everything"}
			if who == "B" {
				zones, move = []string{"everything", "porch"}, map[string]any{"place": "everything", "before": "porch"}
			}
			got = class(w.send(who, "place.move", move, group, false))
			m.command(who, group, "order/zone", zones)
			want = "done"
		case "hand name":
			w.edit(func(p *config.Places) {
				if p.Names == nil {
					p.Names = map[string]string{}
				}
				p.Names["porch"] = "By hand"
			})
			got, want = "done", "done"
			m.write("hand", "name/porch", "By hand")
		case "hand delete":
			if !third {
				replies = append(replies, "")
				continue
			}
			w.edit(func(p *config.Places) {
				p.Groups = slices.DeleteFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == "group:third" })
				delete(p.Names, "group:third")
				p.Order.Groups = slices.DeleteFunc(p.Order.Groups, func(g string) bool { return g == "group:third" })
			})
			got, want = "done", "done"
			m.write("hand", "order/group/group:third", orderGone)
			m.write("hand", "group/group:third", []string(nil))
			m.write("hand", "name/group:third", "")
		case "undo", "undo!":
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
		if !sameRead(now, m.read()) {
			return fmt.Sprintf("after %s: the places are %v, the model says %v", o, now, m.read()), replies
		}
		for _, k := range slices.Sorted(maps.Keys(now)) {
			if !sameValue(now[k], before[k]) {
				log = append(log, pWrite{at: i, who: who, key: k, value: now[k]})
			}
		}
		if f := pOracle(seq, i, grouped, replies, log, before, now); f != "" {
			return fmt.Sprintf("after %s: %s", o, f), replies
		}
	}
	return "", replies
}

// recordPosition records a new group's position as its making does: as a
// value it set (from not there to last), touching nothing more.
func (m *pModel) recordPosition(who, group string) {
	m.clock++
	key := "order/group/group:third"
	m.record(who, group, []*pItem{{key: key, before: orderGone, foot: foot(key, orderGone, ""), at: m.clock}})
}

// pOracle judges operation i, if it is an undo done without asking, from
// the log of values alone: who wrote what, at which operation.
func pOracle(seq []pop, i int, grouped bool, replies []string, log []pWrite, before, now map[string]any) string {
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
		if e.at == i && latest[e.key] != "" && latest[e.key] != who {
			return fmt.Sprintf("undo, unasked, changed %s (last set by %s): %v → %v", e.key, latest[e.key], before[e.key], now[e.key])
		}
	}
	// Each value the step set is as before the step first set it.
	valueAt := func(key string, at int) any {
		var v any = nil
		found := false
		for _, e := range log {
			if e.key == key && e.at < at {
				v, found = e.value, true
			}
		}
		if !found {
			return nil
		}
		return v
	}
	firstAt := map[string]int{}
	for _, e := range log {
		if slices.Contains(step, e.at) {
			if _, ok := firstAt[e.key]; !ok {
				firstAt[e.key] = e.at
			}
		}
	}
	for key, at := range firstAt {
		want := valueAt(key, at)
		if want == nil {
			want = initialValue(key)
		}
		if !sameValue(now[key], want) {
			return fmt.Sprintf("undo, unasked, left %s as %v, not %v as before the step", key, now[key], want)
		}
	}
	return ""
}

// initialValue is a value as every sequence starts.
func initialValue(key string) any {
	switch key {
	case "name/porch", "name/group:third":
		return ""
	case "group/group:third":
		return []string(nil)
	case "order/group":
		return []string{"group:first", "group:second"}
	}
	return []string{"everything", "porch"}
}

var pSets = []struct {
	name  string
	ops   []pop
	depth int
}{
	{"groups", []pop{"A make", "A third first", "A delete", "B delete", "B make", "C third first", "B second last", "A undo"}, 3},
	{"names", []pop{"A name", "A make", "B name", "hand name", "C make", "B delete", "A places", "C places"}, 3},
	{"kinds", []pop{"A zone", "A second last", "A name", "B zone", "B second last", "hand delete", "A make"}, 3},
}

var pTail = []pop{"A undo", "A undo!", "A undo"}

func TestUndoOfPlacesAgreesWithTheModel(t *testing.T) {
	var total, asked atomic.Int64
	start := time.Now()
	for _, set := range pSets {
		t.Run(set.name, func(t *testing.T) {
			t.Parallel()
			w := newPWorld(t)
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

// The reviewers' undo cases for places (WP12 reviews 1 to 5), as named
// sequences through the same runner: HTTP, the model and the oracle.
func TestUndoOfPlacesCounterexamples(t *testing.T) {
	w := newPWorld(t)
	for _, c := range []struct {
		name string
		seq  []pop
		end  string // the last reply wanted
	}{
		// Review 1, M4: A moves the zones, B the groups; A's undo is its own.
		{"r1 M4", []pop{"A zone", "B second last", "A undo"}, "done"},
		// Review 2, M3: B makes a group and moves another before A's undo of
		// its own move.
		{"r2 M3", []pop{"C make", "A third first", "B first last", "A undo"}, "needs_confirm"},
		// Review 3, M3: undoing a making after another screen moved it.
		{"r3 M3", []pop{"A make", "B third first", "A undo"}, "needs_confirm"},
		// Review 4, M2: the group deleted and made again by others.
		{"r4 M2", []pop{"A make", "B delete", "C make", "A undo"}, "needs_confirm"},
		// Review 5, M1: a name or a move of a group made again.
		{"r5 M1 name", []pop{"B make", "A places", "B delete", "C make", "A undo"}, "needs_confirm"},
		{"r5 M1 move", []pop{"B make", "A third first", "B delete", "C make", "C third first", "A undo"}, "needs_confirm"},
		// A hand edit is a source: it marks what it changed.
		{"hand", []pop{"A name", "hand name", "A undo"}, "needs_confirm"},
		{"hand delete", []pop{"A make", "hand delete", "A undo"}, "needs_confirm"},
		// A screen's own changes never mark its own items.
		{"own", []pop{"A make", "A third first", "A undo"}, "done"},
	} {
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
