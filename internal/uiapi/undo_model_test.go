// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Undo held by test (decision F5a.12; the build's decision 18). Every
// sequence of a set's operations up to its length runs through real HTTP
// (the command endpoint, /api/v1's bookmark and restore) and through a
// reference model of the rule, and after every operation the two agree
// on the class of reply and on the house. Each sequence also runs past a
// second oracle that knows nothing of marks, only the raw log of changes
// (every stack and dimmer event, who made it and what it set):
//
//   - no undo changes a value whose latest writer is another source
//     without a confirmation;
//   - after an undo done without asking, everything its step covers (each
//     value its commands set, and the looks' presence) is as it was before
//     the step's first command.
//
// Three sources (screens A and B, and /api/v1), a timer (a look's
// lifetime ending), two looks and A's quick lights, two values (color,
// brightness), a dimmer, A's commands grouped or each its own step, and
// confirmation.

// The reference model. A house is each look's presence and two values, the
// order of the looks on (each look keeps an order key, decision 18's
// addendum), and the porch dimmer. A screen's step is items, each with a
// footprint; any change by someone else to what a footprint covers marks
// the item. Undo asks if any item of the step is marked, otherwise (or
// confirmed) puts back each item's values, and the step goes.

type mLook struct {
	on            bool
	color, bright any
}

type mItem struct {
	look       int // -1: the dimmer
	putOn, off bool
	offLook    mLook          // the look as the step took it off
	key        stack.Key      // and its order key then
	before     map[string]any // each value the step set, as before it ("color", "bright"); the dimmer's is "level"
	foot       map[string]bool
	marked     bool
}

type mStep struct {
	group string
	items []*mItem
}

type model struct {
	looks      []mLook
	keys       []stack.Key // each look's order key
	gen        tKeys
	order      []int // the looks on, bottom first
	level      float64
	steps      map[string][]*mStep
	saved      []mLook // the API's bookmark; nil when there is none
	savedOrder []int
	savedKeys  []stack.Key
}

// off takes look k out of the order.
func (m *model) off(k int) {
	m.order = slices.DeleteFunc(m.order, func(x int) bool { return x == k })
}

// back puts look k back by its key: above every look on with a smaller
// key, below every one with a larger.
func (m *model) back(k int, key stack.Key) {
	m.keys[k] = key
	m.gen.saw(key)
	pos := len(m.order)
	for i, x := range m.order {
		if key.Less(m.keys[x]) {
			pos = i
			break
		}
	}
	m.order = slices.Insert(m.order, pos, k)
}

func (l *mLook) get(f string) any {
	if f == "color" {
		return l.color
	}
	return l.bright
}

func (l *mLook) set(f string, v any) {
	if f == "color" {
		l.color = v
	} else {
		l.bright = v
	}
}

// touch is a change by who: of look k's value f, of its presence (f ""),
// of the dimmer (k -1), or of the order (k -2). It marks every other
// screen's items it covers.
func (m *model) touch(who string, k int, f string) {
	for screen, steps := range m.steps {
		for _, st := range steps {
			for _, it := range st.items {
				covered := false
				switch {
				case k == -2:
					covered = it.foot["order"]
				case k == -1:
					covered = it.foot["dimmer"]
				case f == "":
					covered = it.foot[fmt.Sprint(k)] || it.foot[fmt.Sprint(k, "/*")]
				default:
					covered = it.foot[fmt.Sprint(k, "/", f)] || it.foot[fmt.Sprint(k, "/*")]
				}
				if screen != who && covered {
					it.marked = true
				}
			}
		}
	}
}

// add adds a command's item to who's steps: its own step, or its group's.
func (m *model) add(who, group string, it *mItem) {
	steps := m.steps[who]
	if i := slices.IndexFunc(steps, func(s *mStep) bool { return group != "" && s.group == group }); i >= 0 {
		st := steps[i]
		m.steps[who] = append(slices.Delete(steps, i, i+1), st)
		if j := slices.IndexFunc(st.items, func(x *mItem) bool { return x.look == it.look }); j >= 0 {
			x := st.items[j]
			maps.Copy(x.foot, it.foot)
			// The group keeps the earliest before of each thing: the
			// first take-off's snapshot and key; each value's first
			// before, or, if set after that take-off, its value then.
			if it.off && !x.off {
				x.off, x.offLook, x.key = true, it.offLook, it.key
			}
			for f, v := range it.before {
				if _, ok := x.before[f]; !ok {
					if x.off && x.look >= 0 {
						v = x.offLook.get(f)
					}
					x.before[f] = v
				}
			}
			return
		}
		st.items = append(st.items, it)
		return
	}
	m.steps[who] = append(steps, &mStep{group: group, items: []*mItem{it}})
}

func (m *model) change(who, group string, k int, f string, v any) string {
	l := &m.looks[k]
	if !l.on {
		return "refused"
	}
	if reflect.DeepEqual(l.get(f), v) {
		return "done"
	}
	it := &mItem{look: k, before: map[string]any{f: l.get(f)}, foot: map[string]bool{fmt.Sprint(k): true, fmt.Sprint(k, "/", f): true}}
	l.set(f, v)
	m.touch(who, k, f)
	m.add(who, group, it)
	return "done"
}

func (m *model) takeOff(who, group string, k int) string {
	if !m.looks[k].on {
		return "refused"
	}
	it := &mItem{look: k, off: true, offLook: m.looks[k], key: m.keys[k], before: map[string]any{},
		foot: map[string]bool{fmt.Sprint(k): true, fmt.Sprint(k, "/*"): true, "order": true}}
	m.off(k)
	m.looks[k].on = false
	m.touch(who, k, "")
	m.add(who, group, it)
	return "done"
}

func (m *model) dimmer(who, group string, v float64) string {
	if m.level != v {
		m.add(who, group, &mItem{look: -1, before: map[string]any{"level": m.level}, foot: map[string]bool{"dimmer": true}})
		m.level = v
		m.touch(who, -1, "")
	}
	return "done"
}

func (m *model) quick(who, group string, l mLook) string {
	m.looks = append(m.looks, l)
	m.keys = append(m.keys, m.gen.above())
	k := len(m.looks) - 1
	m.order = append(m.order, k)
	m.touch(who, k, "")
	m.add(who, group, &mItem{look: k, putOn: true, before: map[string]any{}, foot: map[string]bool{fmt.Sprint(k): true, fmt.Sprint(k, "/*"): true}})
	return "done"
}

func (m *model) undo(who string, confirm bool) string {
	steps := m.steps[who]
	if len(steps) == 0 {
		return "nothing_to_undo"
	}
	st := steps[len(steps)-1]
	if !confirm && slices.ContainsFunc(st.items, func(it *mItem) bool { return it.marked }) {
		return "needs_confirm"
	}
	m.steps[who] = steps[:len(steps)-1]
	for _, it := range st.items {
		if it.look < 0 {
			if v := it.before["level"].(float64); m.level != v {
				m.level = v
				m.touch(who, -1, "")
			}
			continue
		}
		l := &m.looks[it.look]
		switch {
		case it.putOn:
			if l.on {
				l.on = false
				m.off(it.look)
				m.touch(who, it.look, "")
			}
		case it.off && !l.on:
			m.back(it.look, it.key)
			*l = it.offLook
			for f, v := range it.before {
				l.set(f, v)
			}
			m.touch(who, it.look, "")
		case l.on:
			for f, v := range it.before {
				if !reflect.DeepEqual(l.get(f), v) {
					l.set(f, v)
					m.touch(who, it.look, f)
				}
			}
		}
	}
	return "done"
}

// restore is the API's undo to its bookmark: the looks on, their values
// and their order as they were then. A look on now keeps its key; one put
// back has its key from then; any out of order get new keys, and a look
// that stayed on and got one was moved.
func (m *model) restore() string {
	if m.saved == nil {
		return "refused"
	}
	wasOn := map[int]bool{}
	for _, k := range m.order {
		wasOn[k] = true
	}
	for k := range m.looks {
		was, to := m.looks[k], mLook{}
		if k < len(m.saved) {
			to = m.saved[k]
		}
		switch {
		case was.on != to.on:
			m.looks[k].on = to.on
			if to.on {
				m.looks[k] = to
			}
			m.touch("API", k, "")
		case to.on:
			for _, f := range []string{"color", "bright"} {
				if !reflect.DeepEqual(was.get(f), to.get(f)) {
					m.looks[k].set(f, to.get(f))
					m.touch("API", k, f)
				}
			}
		}
	}
	m.order = slices.Clone(m.savedOrder)
	for _, k := range m.order {
		if !wasOn[k] {
			m.keys[k] = m.savedKeys[k]
		}
	}
	// The longest run of keys in order stays; the others are given keys
	// between their neighbors'.
	ks := make([]stack.Key, len(m.order))
	for i, k := range m.order {
		ks[i] = m.keys[k]
	}
	moved := false
	for i, ch := range m.gen.rekey(ks) {
		m.keys[m.order[i]] = ks[i]
		moved = moved || ch && wasOn[m.order[i]]
	}
	if moved {
		m.touch("API", -2, "")
	}
	m.saved = nil
	return "done"
}

// The real side.

// mop is one operation of a sequence: "A color L1", "B bright L2", "A off
// Q2", "A quick", "A dim", "A undo", "A undo!" (confirmed), "A undo
// stale" (naming a step the screen was shown before, not its newest),
// "API mark",
// "API restore", "timer expire" (L2's lifetime ends). A last word "@g"
// puts the command in group g.
type mop string

func (o mop) parts() (who, what, look string) {
	f := strings.Fields(strings.Split(string(o), " @")[0])
	who, what = f[0], f[1]
	if len(f) > 2 {
		look = f[2]
	}
	return
}

// groupOf is operation i's undo group: its own "@g", or A's one group
// when grouped, or a group of its own.
func groupOf(seq []mop, i int, grouped bool) string {
	who, what, _ := seq[i].parts()
	switch {
	case strings.Contains(string(seq[i]), " @"):
		return strings.Split(string(seq[i]), " @")[1]
	case who != "A" || what == "undo" || what == "undo!":
		return ""
	case grouped:
		return "G"
	}
	return fmt.Sprint("A", i)
}

var (
	mColors = map[string]string{"A": "#00ff00", "B": "#0000ff"}
	mBright = map[string]float64{"A": 0.5, "B": 0.8}
	mLevels = map[string]float64{"A": 0.3, "B": 0}
)

// event is one entry of the raw log: who set what (look k's "on",
// "color" or "bright", or the dimmer, k -1) to what, during operation at.
type event struct {
	at    int
	who   string
	k     int
	thing string
	value any
}

// modelWorld is one rig, its two screens, and the raw log.
type modelWorld struct {
	t       *testing.T
	r       *rig
	u       *ui
	screens map[string]*screen
	stamps  map[string]*Freshness
	stamped map[string]time.Time
	who     map[string]string // a screen's public tag (journal.By.Session) → "A", "B"
	noModel bool              // the model's judgement off: the oracle alone

	replies []string            // the sequence's so far, for the oracle
	seen    map[string][]string // by screen, every undo step id it was shown

	mu       sync.Mutex
	ids      map[string]int // look id → index
	log      []event
	at       int
	orders   [][]int // the stack's order after each operation (0: before any)
	unmapped string  // a screen's change the log could not name
}

func newModelWorld(t *testing.T) *modelWorld {
	r := newRig(t, rigOptions{})
	r.a.Stack.SetFades(stack.Fades{})
	w := &modelWorld{t: t, r: r, u: r.uiOf(), screens: map[string]*screen{}, stamps: map[string]*Freshness{}, stamped: map[string]time.Time{}, who: map[string]string{}}
	for _, who := range []string{"A", "B"} {
		sc := r.screen(who)
		if err := sc.c.send(WatchMessage{Type: "watch", Topics: []string{}}); err != nil {
			t.Fatal(err)
		}
		w.screens[who] = sc
		w.who[w.u.sessions.byOf(w.u.sessions.get(sc.session.Session)).Session] = who
	}
	r.a.Stack.OnEvent(w.stackEvent)
	r.a.OnBrightness(func(ev app.BrightnessEvent) {
		if ev.Zone == "porch" {
			w.note(ev.By, -1, "level", ev.To)
		}
	})
	return w
}

func (w *modelWorld) name(by journal.By) string {
	switch by.Kind {
	case journal.KindScreen:
		who, ok := w.who[by.Session]
		if !ok {
			w.unmapped = fmt.Sprintf("a change by screen %q, not A or B", by.Session)
		}
		return who
	case journal.KindAPI:
		return "API"
	}
	return string(by.Kind)
}

func (w *modelWorld) note(by journal.By, k int, thing string, v any) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.log = append(w.log, event{at: w.at, who: w.name(by), k: k, thing: thing, value: v})
}

func (w *modelWorld) stackEvent(ev stack.Event) {
	w.mu.Lock()
	if ev.What == journal.PutOn && ev.By.Kind == journal.KindScreen {
		for _, l := range ev.Layers { // a quick light: the next look
			if _, ok := w.ids[l.ID]; !ok {
				w.ids[l.ID] = len(w.ids)
			}
		}
	}
	ids := maps.Clone(w.ids)
	w.mu.Unlock()
	for i, l := range ev.Layers {
		k, ok := ids[l.ID]
		if !ok {
			continue
		}
		now := mLookOf(l, true)
		if i < len(ev.Was) && ev.Was[i].ID != "" {
			was := mLookOf(ev.Was[i], true)
			for _, f := range []string{"color", "bright"} {
				if !reflect.DeepEqual(was.get(f), now.get(f)) {
					w.note(ev.By, k, f, now.get(f))
				}
			}
			continue
		}
		w.note(ev.By, k, "on", true)
		w.note(ev.By, k, "color", now.color)
		w.note(ev.By, k, "bright", now.bright)
	}
	for _, l := range ev.Off {
		if k, ok := ids[l.ID]; ok {
			w.note(ev.By, k, "on", false)
		}
	}
}

func mLookOf(l stack.Layer, on bool) mLook {
	return mLook{on: on, color: l.Params["color"], bright: l.Params["brightness"]}
}

// send is a command from a screen through HTTP, stamped as a press made
// now (a stamp is reused for up to 2 s, as a page's would be).
func (w *modelWorld) send(who, name string, fields map[string]any, group string, confirm bool) answer {
	sc := w.screens[who]
	if w.stamps[who] == nil || time.Since(w.stamped[who]) > 2*time.Second {
		w.stamps[who], w.stamped[who] = sc.stamp(), time.Now()
	}
	sc.seq++
	req := CommandRequest{Boot: sc.session.Boot, Session: sc.session.Session, Epoch: sc.epoch, Fresh: w.stamps[who], Seq: sc.seq, Group: group, Confirm: confirm}
	return w.r.send(name, req, fields)
}

// saw notes the undo step the screen was last told, after each of its
// operations.
func (w *modelWorld) saw(who string) {
	sc := w.screens[who]
	if sc == nil {
		return
	}
	w.r.shownMu.Lock()
	id := w.r.shown[sc.session.Session]
	w.r.shownMu.Unlock()
	if id != "" && !slices.Contains(w.seen[who], id) {
		w.seen[who] = append(w.seen[who], id)
	}
}

// stale is a step id the screen was shown that is not the one it shows
// now (the newest such), or "0", which no step ever has.
func (w *modelWorld) stale(who string) string {
	sc := w.screens[who]
	w.r.shownMu.Lock()
	now := w.r.shown[sc.session.Session]
	w.r.shownMu.Unlock()
	for i := len(w.seen[who]) - 1; i >= 0; i-- {
		if w.seen[who][i] != now {
			return w.seen[who][i]
		}
	}
	return "0"
}

// class is a reply as the model says it: done, or the refusal's code;
// any other refusal of a look that is not on is "refused".
func class(a answer) string {
	switch {
	case a.status == 200:
		return "done"
	case a.err.Code == "needs_confirm" || a.err.Code == "nothing_to_undo" || a.err.Code == "changed":
		return a.err.Code
	}
	return "refused"
}

// run runs one sequence from a fresh house, with the model beside it. It
// says what failed, if anything, and each operation's reply.
func (w *modelWorld) run(seq []mop, grouped bool) (failure string, replies []string) {
	r, u := w.r, w.u
	u.commands.Lock()
	for _, sc := range w.screens {
		ss := u.sessions.get(sc.session.Session)
		off, _ := changedMarks(ss.steps, nil)
		_ = u.marks.commit(nil, 0, off, nil)
		ss.steps = nil
	}
	u.commands.Unlock()
	r.a.Stack.Clear(journal.API)
	l1, _ := r.a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "solid", Params: map[string]any{"color": "#ff0000"}})
	l2, _ := r.a.Stack.Push(journal.API, stack.Layer{Target: "yard", Effect: "solid", Params: map[string]any{"color": "#111111"}, Lifetime: stack.Lifetime{For: units.Duration(time.Hour)}})
	_ = r.a.SetZoneBrightness(journal.API, "porch", 1)
	ids := []string{l1.ID, l2.ID}
	w.mu.Lock()
	w.ids, w.log, w.at, w.unmapped = map[string]int{l1.ID: 0, l2.ID: 1}, nil, 0, ""
	w.orders = [][]int{{0, 1}}
	w.mu.Unlock()
	m := &model{looks: []mLook{mLookOf(l1, true), mLookOf(l2, true)}, keys: []stack.Key{l1.Key, l2.Key}, gen: tKeys{top: l2.Key.Pos, serial: l2.Key.Serial},
		order: []int{0, 1}, level: 1, steps: map[string][]*mStep{}}
	w.seen = map[string][]string{}
	w.r.shownMu.Lock()
	for _, sc := range w.screens {
		delete(w.r.shown, sc.session.Session) // the steps were cleared
	}
	w.r.shownMu.Unlock()
	mark := ""

	read := func() (out []mLook, order []int, level float64) {
		for _, id := range ids {
			l, on := r.a.Stack.Get(id)
			out = append(out, mLookOf(l, on))
		}
		order = []int{}
		for _, l := range r.a.Stack.Snapshot() {
			if k := slices.Index(ids, l.ID); k >= 0 {
				order = append(order, k)
			}
		}
		return out, order, r.level("porch")
	}
	for i, o := range seq {
		w.mu.Lock()
		w.at = i + 1
		w.mu.Unlock()
		who, what, name := o.parts()
		group := groupOf(seq, i, grouped)
		k := map[string]int{"L1": 0, "L2": 1, "Q": len(ids) - 1, "Q1": 2, "Q2": 3}[name]
		if name != "" && k >= len(ids) || strings.HasPrefix(name, "Q") && k < 2 {
			replies = append(replies, "")
			w.mu.Lock()
			w.orders = append(w.orders, w.orders[len(w.orders)-1])
			w.mu.Unlock()
			continue // no such quick light yet
		}
		var got, want string
		switch what {
		case "color", "bright":
			v := any(mColors[who])
			settings := map[string]any{"color": v}
			if what == "bright" {
				v = mBright[who]
				settings = map[string]any{"brightness": v}
			}
			got = class(w.send(who, "look.change", map[string]any{"look": ids[k], "settings": settings}, group, false))
			want = m.change(who, group, k, what, v)
		case "off":
			got = class(w.send(who, "look.take_off", map[string]any{"look": ids[k]}, group, false))
			want = m.takeOff(who, group, k)
		case "dim":
			got = class(w.send(who, "dimmer.set", map[string]any{"zone": "porch", "level": mLevels[who]}, group, false))
			want = m.dimmer(who, group, mLevels[who])
		case "quick":
			a := w.send(who, "quick_light", map[string]any{"place": "porch", "color": "white"}, group, false)
			got = class(a)
			if got == "done" {
				l, _ := r.a.Stack.Get(a.reply.IDs[0])
				w.mu.Lock()
				k := w.ids[l.ID]
				w.mu.Unlock()
				if k != len(ids) {
					w.t.Fatalf("quick light %s logged as look %d, not %d", l.ID, k, len(ids))
				}
				ids = append(ids, l.ID)
				want = m.quick(who, group, mLookOf(l, true))
			}
		case "undo", "undo!":
			if name == "stale" {
				got = class(w.send(who, "undo", map[string]any{"step": w.stale(who)}, "", false))
				want = "changed"
				if len(m.steps[who]) == 0 {
					want = "nothing_to_undo"
				}
				break
			}
			got = class(w.send(who, "undo", nil, "", what == "undo!"))
			want = m.undo(who, what == "undo!")
		case "mark":
			var p struct{ ID string }
			r.do("PUT", r.url+"/api/v1/undo", nil, &p)
			mark, got, want = p.ID, "done", "done"
			m.saved, m.savedOrder, m.savedKeys = slices.Clone(m.looks), slices.Clone(m.order), slices.Clone(m.keys)
		case "restore":
			if r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark}, nil) == 200 {
				got = "done"
			} else {
				got = "refused"
			}
			mark = ""
			want = m.restore()
		case "expire":
			r.a.Stack.Frame(r.a.Clock.Now().Add(2*time.Hour), nil)
			got, want = "done", "done"
			if m.looks[1].on {
				m.looks[1].on = false
				m.off(1)
				m.touch("timer", 1, "")
			}
		default:
			w.t.Fatalf("unknown operation %q", o)
		}
		w.saw(who)
		replies = append(replies, got)
		house, order, level := read()
		w.mu.Lock()
		w.orders = append(w.orders, order)
		w.mu.Unlock()
		if !w.noModel {
			if got != want {
				return fmt.Sprintf("after %s: %s, the model says %s", o, got, want), replies
			}
			for n := range house {
				if !sameMLook(house[n], m.looks[n]) {
					return fmt.Sprintf("after %s: look %d is %+v, the model says %+v", o, n, house[n], m.looks[n]), replies
				}
			}
			if !slices.Equal(order, m.order) {
				return fmt.Sprintf("after %s: the order is %v, the model says %v", o, order, m.order), replies
			}
			if level != m.level {
				return fmt.Sprintf("after %s: the dimmer is %v, the model says %v", o, level, m.level), replies
			}
		}
		w.replies = replies
		if f := w.oracle(seq, i, grouped, got); f != "" {
			return fmt.Sprintf("after %s: %s", o, f), replies
		}
	}
	// Exactly the retained items' marks are registered (S10).
	if reg, held := w.u.registered(), w.u.held(); reg != held {
		return fmt.Sprintf("at the end: %d marks registered, %d items held", reg, held), replies
	}
	return "", replies
}

// sameMLook compares two looks as a person sees them: an off look's
// values are not seen.
func sameMLook(a, b mLook) bool {
	return a.on == b.on && (!a.on || reflect.DeepEqual(a, b))
}

// oracle judges operation i, if it is an undo that was done, from the raw
// log alone: who set what, by each source's own identity, and the order
// of the looks after each operation. It knows nothing of marks, steps or
// inverses as production keeps them: which commands the undone step holds
// is worked out from the log (a screen's commands that changed something,
// A's in one group when grouped; a done undo takes the newest step).
//
// After every undo done, confirmed or not, the whole house must be the one
// the oracle works out: as it was just before the undo, except for what
// the step changed. A look the step put on is off; a look it took off is
// on, with what it held when taken off (or, if someone put it back, as
// they did), and in its place by the order key rule (a key given when a
// look is first put on, above every key before; kept when it goes off and
// comes back; a new one only for a look whose place breaks the keys'
// order); each value the step set is as before the step first set it, on
// a look that is on; the dimmer is as before the step first set it.
// Everything else is as it was: every other look's presence and values,
// and the order of what stays.
//
// An undo done without being confirmed must also change no value whose
// latest writer is someone else, take off no look holding a value someone
// else set, and leave every look the step touched on or off as before it.
func (w *modelWorld) oracle(seq []mop, i int, grouped bool, got string) string {
	who, what, _ := seq[i].parts()
	w.mu.Lock()
	log, orders, unmapped := slices.Clone(w.log), slices.Clone(w.orders), w.unmapped
	w.mu.Unlock()
	if unmapped != "" {
		return "the log: " + unmapped
	}
	if what != "undo" && what != "undo!" || got != "done" {
		return ""
	}
	confirmed := what == "undo!"
	u := i + 1 // the undo's place in the log
	changed := func(at int) bool { return slices.ContainsFunc(log, func(e event) bool { return e.at == at }) }
	// The screen's steps, as lists of operations, and their groups.
	var steps [][]int
	var groups []string
	for j := range i {
		jw, jwhat, _ := seq[j].parts()
		if jw != who || !changed(j+1) && (jwhat != "undo" && jwhat != "undo!" || w.replies[j] != "done") {
			continue
		}
		if jwhat == "undo" || jwhat == "undo!" {
			if len(steps) > 0 {
				steps, groups = steps[:len(steps)-1], groups[:len(groups)-1]
			}
			continue
		}
		g := groupOf(seq, j, grouped)
		if n := slices.Index(groups, g); g != "" && n >= 0 {
			st := append(steps[n], j+1)
			steps = append(slices.Delete(steps, n, n+1), st)
			groups = append(slices.Delete(groups, n, n+1), g)
			continue
		}
		steps, groups = append(steps, []int{j + 1}), append(groups, g)
	}
	if len(steps) == 0 {
		return "an undo was done with nothing to undo"
	}
	step := steps[len(steps)-1]
	inStep := func(at int) bool { return slices.Contains(step, at) }

	type thing struct {
		k     int
		thing string
	}
	initial := map[thing]any{{0, "on"}: true, {0, "color"}: "#ff0000", {0, "bright"}: nil, {1, "on"}: true, {1, "color"}: "#111111", {1, "bright"}: nil, {-1, "level"}: 1.0}
	// The house just before log entry n (all of the operations before
	// at, when n is the first entry of at), and who wrote each thing last.
	upTo := func(n int) (map[thing]any, map[thing]string) {
		val, by := maps.Clone(initial), map[thing]string{}
		for _, e := range log[:n] {
			val[thing{e.k, e.thing}], by[thing{e.k, e.thing}] = e.value, e.who
		}
		return val, by
	}
	firstOf := func(at int) int { // the first entry of operation at, or the end
		for n, e := range log {
			if e.at >= at {
				return n
			}
		}
		return len(log)
	}
	on := func(v any) bool { return v == true }
	start, end := firstOf(u), firstOf(u+1)
	before, by := upTo(start)
	now, _ := upTo(end)
	looks := 0
	for t := range now {
		looks = max(looks, t.k+1)
	}

	// Unasked: no value whose latest writer is someone else changed, nor
	// a look holding one taken off.
	if !confirmed {
		for _, e := range log[start:end] {
			t := thing{e.k, e.thing}
			if !reflect.DeepEqual(before[t], e.value) && by[t] != "" && by[t] != who {
				return fmt.Sprintf("undo, unasked, changed %v (last set by %s) to %v", t, by[t], e.value)
			}
			if e.thing == "on" && e.value == false {
				for _, f := range []string{"color", "bright"} {
					if b := by[thing{e.k, f}]; b != "" && b != who {
						return fmt.Sprintf("undo, unasked, took look %d off, with its %s set by %s", e.k, f, b)
					}
				}
			}
		}
	}

	// The house the undo must leave.
	want := maps.Clone(before)
	type lookStep struct {
		first      int  // the step's first entry on the look
		offFirst   int  // its first take-off, -1 for none
		wasOn      bool // on before the step first touched it
		fieldFirst map[string]int
	}
	touched := map[int]*lookStep{}
	levelFirst := -1
	for n, e := range log[:start] {
		if !inStep(e.at) {
			continue
		}
		if e.k < 0 {
			if levelFirst < 0 {
				levelFirst = n
			}
			continue
		}
		ls := touched[e.k]
		if ls == nil {
			was, _ := upTo(n)
			ls = &lookStep{first: n, offFirst: -1, wasOn: on(was[thing{e.k, "on"}]), fieldFirst: map[string]int{}}
			touched[e.k] = ls
		}
		switch {
		case e.thing == "on" && e.value == false:
			if ls.offFirst < 0 {
				ls.offFirst = n
			}
		case e.thing != "on":
			if _, ok := ls.fieldFirst[e.thing]; !ok {
				ls.fieldFirst[e.thing] = n
			}
		}
	}
	// N11. Unasked, no other source wrote, after the step touched it, to
	// what the step's inverse covers: the dimmer once the step set it; a
	// look's presence once the step touched the look; all of a look once
	// the step put it on or took it off; a value once the step set it.
	if !confirmed {
		for n, e := range log[:start] {
			if e.who == who || inStep(e.at) {
				continue
			}
			ls := touched[e.k]
			hit := e.k < 0 && levelFirst >= 0 && n > levelFirst
			if ls != nil && n > ls.first {
				f, set := ls.fieldFirst[e.thing]
				whole := !ls.wasOn || ls.offFirst >= 0 && n > ls.offFirst
				hit = e.thing == "on" || whole || set && n > f
			}
			if hit {
				return fmt.Sprintf("undo, unasked, though %s set %v of look %d after the step touched it", e.who, e.thing, e.k)
			}
		}
	}
	if levelFirst >= 0 {
		was, _ := upTo(levelFirst)
		want[thing{-1, "level"}] = was[thing{-1, "level"}]
	}
	var putBack []int
	for k, ls := range touched {
		o := thing{k, "on"}
		switch {
		case !ls.wasOn:
			want[o] = false // the step put it on
		case ls.offFirst >= 0 && !on(before[o]):
			// Back on, as it was when the step first took it off, with the
			// step's values put back.
			held, _ := upTo(ls.offFirst)
			want[o] = true
			for _, f := range []string{"color", "bright"} {
				want[thing{k, f}] = held[thing{k, f}]
			}
			putBack = append(putBack, k)
		}
		if on(want[o]) && ls.wasOn {
			for f, n := range ls.fieldFirst {
				if ls.offFirst >= 0 && ls.offFirst < n {
					n = ls.offFirst // first set after the step took it off: as it was then
				}
				was, _ := upTo(n)
				want[thing{k, f}] = was[thing{k, f}]
			}
		}
	}
	for k := range looks {
		o := thing{k, "on"}
		if on(want[o]) != on(now[o]) {
			return fmt.Sprintf("undo left look %d on %v, the log says %v", k, on(now[o]), on(want[o]))
		}
		if !on(want[o]) {
			continue
		}
		for _, f := range []string{"color", "bright"} {
			if t := (thing{k, f}); !reflect.DeepEqual(want[t], now[t]) {
				return fmt.Sprintf("undo left look %d's %s %v, the log says %v", k, f, now[t], want[t])
			}
		}
	}
	if t := (thing{-1, "level"}); want[t] != now[t] {
		return fmt.Sprintf("undo left the dimmer at %v, the log says %v", now[t], want[t])
	}

	// The order: keys from the order seen after each operation before the
	// undo, then what stays, with the looks put back by key.
	var gen tKeys
	keys := map[int]stack.Key{0: gen.above(), 1: gen.above()}
	for a := 1; a < u; a++ {
		cur := orders[a]
		for _, k := range cur {
			if _, ok := keys[k]; !ok {
				keys[k] = gen.above()
			}
		}
		ks := make([]stack.Key, len(cur))
		for x, k := range cur {
			ks[x] = keys[k]
		}
		gen.rekey(ks)
		for x, k := range cur {
			keys[k] = ks[x]
		}
	}
	wantOrder := slices.DeleteFunc(slices.Clone(orders[u-1]), func(k int) bool { return !on(want[thing{k, "on"}]) })
	for _, k := range putBack {
		pos := len(wantOrder)
		for x, j := range wantOrder {
			if keys[k].Less(keys[j]) {
				pos = x
				break
			}
		}
		wantOrder = slices.Insert(wantOrder, pos, k)
	}
	if !slices.Equal(orders[u], wantOrder) {
		return fmt.Sprintf("undo left the looks in the order %v, the log says %v", orders[u], wantOrder)
	}

	// Unasked: every look the step touched is on or off as before it.
	if !confirmed {
		for k, ls := range touched {
			if on(now[thing{k, "on"}]) != ls.wasOn {
				return fmt.Sprintf("undo, unasked, left look %d on %v, not %v as before the step", k, on(now[thing{k, "on"}]), ls.wasOn)
			}
		}
	}
	return ""
}

// modelSets are the alphabets enumerated, each every sequence up to its
// length (one less under the race detector), on its own rig, side by
// side. Every sequence ends with A's undo, confirmed if it asks, and
// another undo.
var modelSets = []struct {
	name  string
	ops   []mop
	depth int
}{
	{"values", []mop{"A color L1", "A bright L1", "A off L1", "A undo stale", "B color L1", "B bright L1", "B off L1", "B undo"}, 4},
	{"two looks", []mop{"A color L1", "A off L2", "B color L2", "B off L1", "A undo", "B undo!", "timer expire"}, 4},
	{"old api", []mop{"A color L1", "A off L1", "API mark", "API restore", "B bright L1", "timer expire", "A undo"}, 4},
	{"quick lights", []mop{"A quick", "A bright Q", "A off Q", "A undo", "B off Q", "B undo", "API mark", "API restore"}, 4},
	{"order", []mop{"A off L1", "A off L2", "A quick", "A off Q", "B off L1", "B off L2", "B undo", "API mark", "API restore"}, 4},
	{"dimmer", []mop{"A dim", "A bright L1", "B dim", "B undo", "A undo", "A undo!", "B color L1"}, 4},
	{"everything", []mop{"A color L1", "A bright L2", "A off L1", "A dim", "A quick", "A undo", "A undo!",
		"B color L1", "B bright L2", "B off L2", "B dim", "B undo", "B undo stale", "API mark", "API restore", "timer expire"}, 3},
}

var modelTail = []mop{"A undo", "A undo!", "A undo"}

func TestUndoAgreesWithTheModel(t *testing.T) {
	var total, asked atomic.Int64
	start := time.Now()
	for _, set := range modelSets {
		t.Run(set.name, func(t *testing.T) {
			t.Parallel()
			w := newModelWorld(t)
			var seqs [][]mop
			var grow func(prefix []mop)
			grow = func(prefix []mop) {
				if len(prefix) > 0 {
					seqs = append(seqs, append(slices.Clone(prefix), modelTail...))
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
					if !grouped && strings.Count(fmt.Sprint(seq), "A ") == len(modelTail) {
						continue // no command of A's: the same either way
					}
					total.Add(1)
					f, replies := w.run(seq, grouped)
					if f != "" {
						t.Fatalf("%s (A grouped: %v): %s", describe(seq), grouped, f)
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

func describe(seq []mop) string {
	var parts []string
	for _, o := range seq {
		parts = append(parts, string(o))
	}
	return strings.Join(parts, ", ")
}

// The reviewers' counterexamples, as named sequences through the same
// runner (HTTP, the model and the log's oracle). Each is run grouped and
// not, and checked for what it must answer at the end.
func TestUndoCounterexamples(t *testing.T) {
	w := newModelWorld(t)
	for _, c := range []struct {
		name string
		seq  []mop
	}{
		// Review 1, M3: a drag of A's, B's color in between; A's undo asks.
		{"M3", []mop{"A bright L1", "B color L1", "A bright L1", "A undo"}},
		// Review 2, R2: a later edit hid a field conflict.
		{"R2", []mop{"A color L1", "B color L1", "A bright L1", "A undo"}},
		// Review 3, R5: a take-off in a group hid an earlier field conflict.
		{"R5", []mop{"A color L1", "B color L1", "A off L1", "A undo"}},
		// Review 3: A, B, A on one value in one group.
		{"R5b", []mop{"A bright L1", "B bright L1", "A bright L1", "A undo"}},
		// Review 4, R7: a look put back by the API, then edited in the group.
		{"R7", []mop{"API mark", "A off L1", "API restore", "A bright L1", "A undo"}},
		// Review 4, R8: a dimmer between A's changes.
		{"R8", []mop{"A dim", "B dim", "A dim", "A undo"}},
		// Review 4: undoing A's put-on took off a look the API had put back.
		{"R4 put back", []mop{"API mark", "A quick", "A off Q", "API restore", "A undo"}},
		// Review 5, R10: the API puts back a look A changed and took off.
		{"R10", []mop{"A color L1", "API mark", "A off L1", "API restore", "A undo"}},
		{"R10 B", []mop{"A color L1", "API mark", "A off L1", "API restore", "B color L1", "A undo"}},
		// Review 6, R11: a later take-off by B after the API put it back.
		{"R11", []mop{"API mark", "A off L1", "API restore", "B off L1", "A undo"}},
		{"R11 mixed", []mop{"A bright L1", "API mark", "A off L1", "API restore", "B off L1", "A undo"}},
		// Review 7, S7: one's own undo is one's own; B's undo is not.
		{"S7", []mop{"A quick", "A off Q", "A undo", "A undo"}},
		{"S7 B", []mop{"A quick", "B off Q", "B undo", "A undo"}},
		// Review 8, R13: an own take-off and undo after B's restoration.
		{"R13", []mop{"A quick", "B off Q", "B undo", "A undo", "A off Q", "A undo", "A undo"}},
		{"R13 api", []mop{"API mark", "A quick", "A off Q", "API restore", "A undo", "A undo", "A quick", "A off Q1", "A undo", "A undo"}},
		// Review 8, S8: two looks taken off in one group, undone, then each
		// put-on undone: none of it is anyone else's.
		{"S8", []mop{"A quick", "A quick", "A off Q2 @g", "A off Q1 @g", "A undo", "A undo", "A undo"}},
		// Decision 19: an undo naming a step that is no longer the newest
		// is refused as changed and changes nothing; the newest is then
		// undone, and the stale one in its turn.
		{"step", []mop{"A color L1", "A bright L1 @b", "A undo stale", "A undo", "A undo stale", "A undo"}},
		// Review 9, R14: take-offs undone in the order that rebuilds the
		// stack; and two the oracle found: a look beneath taken off by B,
		// and taken off and put back by B in the middle of A's group.
		{"R14", []mop{"A off L1 @g", "A off L2 @g", "A undo"}},
		{"R14 top first", []mop{"A off L2 @g", "A off L1 @g", "A undo"}},
		{"R14 beneath gone", []mop{"A quick", "A off L2", "B off L1", "A undo"}},
		{"R14 beneath back", []mop{"A quick @g", "B off L1", "A off L2 @g", "B undo", "A undo"}},
		// Review 10, N10: two screens' take-offs undone in either order.
		{"N10", []mop{"A off L1", "B off L2", "A undo", "B undo"}},
		{"N10 B first", []mop{"A off L1", "B off L2", "B undo", "A undo"}},
		// Review 12, R17: a group's take-off, the API's restore, the
		// group's edit, B's take-off: confirmed, the look is put back as
		// before the group.
		{"R17", []mop{"API mark", "A off L1 @g", "API restore", "A bright L1 @g", "B off L1", "A undo", "A undo!"}},
		// Review 9: put on and taken off in one group, put back by the API,
		// confirmed: taken off, as before the step.
		{"put on, off, restored", []mop{"A quick @g", "API mark", "A off Q @g", "API restore", "A undo", "A undo!"}},
		// Expiry: a lifetime ending touches what A took off and put back.
		{"expiry", []mop{"A off L2", "A undo", "timer expire", "A undo"}},
	} {
		for _, grouped := range []bool{true, false} {
			if f, _ := w.run(c.seq, grouped); f != "" {
				t.Errorf("%s (A grouped: %v): %s", c.name, grouped, f)
			}
		}
	}
	// What R13 and S8 must answer, besides agreeing with the model: R13's
	// last undo asks (B's take-off and undo marked the put-on for good),
	// and confirmed takes only the put-on back; S8 never asks.
	_, got := w.run([]mop{"A quick", "B off Q", "B undo", "A undo", "A off Q", "A undo", "A undo", "A undo!"}, false)
	if want := []string{"done", "done", "done", "needs_confirm", "done", "done", "needs_confirm", "done"}; !slices.Equal(got, want) {
		t.Errorf("R13: %v, want %v", got, want)
	}
	_, got = w.run([]mop{"A quick", "A quick", "A off Q2 @g", "A off Q1 @g", "A undo", "A undo", "A undo"}, false)
	if want := []string{"done", "done", "done", "done", "done", "done", "done"}; !slices.Equal(got, want) {
		t.Errorf("S8: %v, want %v", got, want)
	}
}
