// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"sort"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// Undo, held by test rather than case by case (decision F5a.12). Every
// sequence of commands from two or three screens (A, B, C) up to a small
// length, in sets that each fit a few seconds, with A's commands in one
// undo group and, when there are two or more, each its own step. Then A's
// undo without confirmation, a confirmed undo if it asked, and a second
// undo. After each:
//
//   - a refused undo changes nothing;
//   - safety: an undo that is done leaves every value another screen set
//     as it was before the undo or back to what one of them set, and never
//     takes off a look another screen changed;
//   - completeness: an undo that is done takes back each of A's own values
//     in the undone step that no one else touched since: refusing, or doing
//     nothing, cannot pass. A confirmed undo takes back all of them.
//
// What can be read is each look's presence, settings and place, and the
// dimmers; after each command, what changed in it is that command's.

// op is one command of a sequence: who sends it and what it is.
type op struct {
	who  string // "A", "B" or "C"
	what string
}

// undoSets are the sets of commands enumerated, each up to its depth (one
// less under the race detector, which makes each command about eight
// times slower). Each set runs on its own rig, side by side.
var undoSets = []struct {
	name  string
	ops   []op
	depth int
}{
	{"values", []op{{"A", "brightness"}, {"A", "color"}, {"A", "off"},
		{"B", "brightness"}, {"B", "color"}, {"B", "off"}}, 4},
	{"quick light", []op{{"A", "quick"}, {"A", "brightness"}, {"B", "quick brightness"}, {"B", "brightness"}, {"B", "off"}}, 4},
	{"restored", []op{{"A", "quick"}, {"A", "quick off"}, {"A", "quick brightness"}, {"B", "api undo"}, {"B", "quick brightness"}, {"B", "reorder"}}, 4},
	{"undo in between", []op{{"A", "quick"}, {"A", "quick off"}, {"A", "off"}, {"A", "undo"}, {"B", "churn"}, {"B", "api undo"}, {"B", "off"}}, 4},
	{"taken off again", []op{{"A", "brightness"}, {"A", "color"}, {"A", "off"}, {"A", "except"}, {"B", "api undo"}, {"B", "off"}}, 4},
	{"restored existing", []op{{"A", "color"}, {"A", "off"}, {"A", "brightness"}, {"B", "api undo"}, {"B", "color"}, {"B", "brightness"}}, 4},
	{"places", []op{{"A", "add"}, {"A", "except"}, {"A", "brightness"}, {"B", "brightness"}, {"B", "color"}, {"B", "off"}}, 3},
	{"dimmers", []op{{"A", "dimmer"}, {"A", "raise"}, {"A", "brightness"}, {"B", "dimmer"}, {"B", "brightness"}}, 4},
	{"settle", []op{{"A", "brightness"}, {"A", "color"}, {"A", "settle mine"}, {"A", "settle theirs"}, {"B", "brightness"}, {"B", "color"}}, 3},
	{"three", []op{{"A", "brightness"}, {"A", "color"}, {"A", "off"}, {"B", "brightness"}, {"C", "brightness"}, {"C", "color"}}, 3},
}

func TestUndoNeverSilentlyDiscardsAnotherScreensChange(t *testing.T) {
	var total, asked atomic.Int64
	start := time.Now()
	for _, set := range undoSets {
		t.Run(set.name, func(t *testing.T) {
			t.Parallel()
			w := newUndoWorld(t)
			var seqs [][]op
			var grow func(prefix []op)
			grow = func(prefix []op) {
				if slices.ContainsFunc(prefix, func(o op) bool { return o.who == "A" }) {
					seqs = append(seqs, slices.Clone(prefix))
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
					if !grouped && countOf(seq, "A") < 2 {
						continue // the same as grouped
					}
					total.Add(1)
					if failure, didAsk := w.run(seq, grouped); failure != "" {
						t.Fatalf("%s (A grouped: %v): %s", describeOps(seq), grouped, failure)
					} else if didAsk {
						asked.Add(1)
					}
				}
			}
		})
	}
	t.Cleanup(func() {
		t.Logf("%d sequences, %d asked first, in %v", total.Load(), asked.Load(), time.Since(start).Round(time.Millisecond))
	})
}

func countOf(seq []op, who string) int {
	n := 0
	for _, o := range seq {
		if o.who == who {
			n++
		}
	}
	return n
}

func describeOps(seq []op) string {
	var parts []string
	for _, o := range seq {
		parts = append(parts, o.who+" "+o.what)
	}
	return strings.Join(parts, ", ")
}

// direct sends a command through ui.do, as the handler does, without HTTP.
type direct struct {
	t     *testing.T
	u     *ui
	sc    *screen
	fresh *Freshness
	at    time.Time
}

func (d *direct) send(name string, fields map[string]any, group string, confirm bool) (CommandReply, *ErrorDetail) {
	d.t.Helper()
	if d.fresh == nil || time.Since(d.at) > 2*time.Second {
		d.fresh, d.at = d.sc.stamp(), time.Now()
	}
	d.sc.seq++
	req := CommandRequest{Boot: d.sc.session.Boot, Session: d.sc.session.Session, Epoch: d.sc.epoch, Fresh: d.fresh,
		Seq: d.sc.seq, Group: group, Confirm: confirm}
	cmd := commandTable[name]
	args := cmd.args()
	raw, _ := json.Marshal(fields)
	if err := json.Unmarshal(raw, args); err != nil {
		d.t.Fatal(err)
	}
	reply, refused := d.u.do(name, cmd, req, args, "", journal.API, d.u.clock.ms())
	if refused != nil {
		return CommandReply{}, refused
	}
	var out CommandReply
	_ = json.Unmarshal(reply, &out)
	return out, nil
}

// undoWorld is one rig and its three screens.
type undoWorld struct {
	fresh   func() // run before each sequence (TestTheUndoOracleCatchesBrokenUndos)
	t       *testing.T
	r       *rig
	screens map[string]*direct
	a       *session
}

func newUndoWorld(t *testing.T) *undoWorld {
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	r.a.Stack.SetFades(stack.Fades{}) // looks taken off go at once
	w := &undoWorld{t: t, r: r, screens: map[string]*direct{}}
	for _, who := range []string{"A", "B", "C"} {
		d := &direct{t: t, u: u, sc: r.screen(who)}
		// No state to read: only pongs.
		if err := d.sc.c.send(WatchMessage{Type: "watch", Topics: []string{}}); err != nil {
			t.Fatal(err)
		}
		w.screens[who] = d
	}
	w.a = u.sessions.get(w.screens["A"].sc.session.Session)
	return w
}

// write is one value a command changed. ofA marks one that only takes
// back its writer's own earlier change (the API's undo of B's change): it
// leaves its writer nothing of its own to keep.
type write struct {
	who   string
	at    int // the command's place in the sequence
	key   string
	value any
	ofA   bool
}

// mine is another screen's own change: not A's, and not A's value put
// back.
func (wr write) mine() bool { return wr.who != "A" && !wr.ofA }

// lastOf is, for each screen other than A, its last write of key.
func lastOf(writes []write, key string) []write {
	last := map[string]write{}
	for _, wr := range writes {
		if wr.who != "A" && wr.key == key {
			last[wr.who] = wr
		}
	}
	var out []write
	for _, who := range []string{"B", "C"} {
		if wr, ok := last[who]; ok && !wr.ofA {
			out = append(out, wr)
		}
	}
	return out
}

// run runs one sequence from a fresh house, and judges A's undos. It says
// what failed, if anything, and whether the first undo asked first.
func (w *undoWorld) run(seq []op, grouped bool) (failure string, asked bool) {
	r, u := w.r, w.r.uiOf()
	if w.fresh != nil {
		w.fresh()
	}
	// A fresh house: M under L on the porch, the dimmers at 100%, nobody's
	// undo.
	r.a.Stack.Clear(journal.API)
	_, _ = r.a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "solid", Params: map[string]any{"color": "#111111"}})
	l, _ := r.a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "solid", Params: map[string]any{"color": "#ff0000"}})
	_ = r.a.SetZoneBrightness(journal.API, "porch", 1)
	_ = r.a.SetZoneBrightness(journal.API, "front", 1)
	_ = r.a.SetMaster(journal.API, 1)
	u.commands.Lock()
	for _, d := range w.screens {
		u.sessions.get(d.sc.session.Session).steps = nil
	}
	u.commands.Unlock()

	looks := []string{l.ID} // L, then A's quick lights
	seen := map[string]stack.Layer{}
	read := func() map[string]any {
		out := map[string]any{"house": r.level("")}
		out["zone porch"] = r.level("porch")
		out["zone everything"] = r.level("front")
		for i, id := range looks {
			name := "L"
			if i > 0 {
				name = "Q" + id
			}
			cur, on := r.a.Stack.Get(id)
			if on {
				seen[id] = cur
			} else {
				cur = seen[id] // an off look is read as it went off: undo puts it back so
			}
			out[name+" on"] = on
			out[name+" brightness"] = cur.Params["brightness"]
			out[name+" color"] = cur.Params["color"]
			out[name+" place"] = fmt.Sprint(cur.Areas(), cur.Except)
		}
		return out
	}
	var writes []write
	var steps [][]int // A's undo steps, oldest first: the commands in each
	snapshots := []([]stack.Layer){r.a.Stack.Snapshot()}
	state := read()
	initial := state
	a := w.screens["A"]
	undos := len(seq)
	// record keeps an undo's own changes, once it is judged, as A's, in no
	// step.
	undoAt := -1 // the place in the sequence of an undo made in it; -1 after it
	record := func(before, after map[string]any) {
		at := undoAt
		if at < 0 {
			undos++
			at = undos
		}
		for k, v := range after {
			if !reflect.DeepEqual(v, before[k]) {
				writes = append(writes, write{who: "A", at: at, key: k, value: v})
			}
		}
	}
	undo := func(confirm bool) (map[string]any, map[string]any, *ErrorDetail, string) {
		before, house := read(), r.snapshot()
		_, refused := a.send("undo", nil, "", confirm)
		after := read()
		if refused != nil && (!sameSnapshot(house, r.snapshot()) || !reflect.DeepEqual(before, after)) {
			return before, after, refused, fmt.Sprintf("undo refused (%s) but changed the house: %v → %v", refused.Code, before, after)
		}
		return before, after, refused, ""
	}
	newest := func() []int {
		if len(steps) == 0 {
			return nil
		}
		return steps[len(steps)-1]
	}
	// The model's own view of A's steps: a step whose values were all
	// given up (keep theirs) is gone.
	live := func(step []int) bool {
		return slices.ContainsFunc(writes, func(wr write) bool { return wr.who == "A" && wr.at >= 0 && slices.Contains(step, wr.at) })
	}
	// Each undo is judged on what it answers: a refusal must be one the
	// model expects, and every undo done (first, confirmed, second) must be
	// safe and complete.
	judge := func(label string) (string, bool) {
		steps = slices.DeleteFunc(steps, func(st []int) bool { return !live(st) })
		undone := newest()
		before, after, refused, failure := undo(false)
		if failure != "" {
			return label + ": " + failure, false
		}
		switch {
		case refused == nil:
			if undone == nil {
				return label + ": it was done with nothing of A's to undo", false
			}
			if f := safe(writes, undone, before, after); f != "" {
				return label + ": " + f, false
			}
			if f := kept(writes, undone, before, after); f != "" {
				return label + ": " + f, false
			}
			if f := complete(initial, writes, undone, before, after, false); f != "" {
				return label + ": " + f, false
			}
			record(before, after)
		case refused.Code == "needs_confirm":
			if undone == nil {
				return label + ": it asked with nothing of A's to undo", false
			}
			if !otherSince(writes, undone) {
				return label + ": it asked, though no one else changed what its step takes back", false
			}
			_, after2, refused2, failure := undo(true)
			if failure != "" {
				return label + ", confirmed: " + failure, true
			}
			if refused2 != nil {
				return label + ": confirmed, it was refused: " + refused2.Text, true
			}
			if f := kept(writes, undone, before, after2); f != "" {
				return label + ", confirmed: " + f, true
			}
			if f := complete(initial, writes, undone, before, after2, true); f != "" {
				return label + ", confirmed: " + f, true
			}
			record(before, after2)
			asked = true
		case refused.Code == "nothing_to_undo":
			if undone != nil {
				return label + ": it said there was nothing to undo, with A's step there", false
			}
			return "", false
		default:
			return fmt.Sprintf("%s: refused (%s: %s)", label, refused.Code, refused.Text), false
		}
		if len(steps) > 0 {
			steps = steps[:len(steps)-1]
		}
		return "", refused != nil
	}
	for i, o := range seq {
		d := w.screens[o.who]
		group := ""
		if o.who == "A" {
			group = "G"
			if !grouped {
				group = fmt.Sprintf("A%d", i)
			}
		}
		q := ""
		if len(looks) > 1 {
			q = looks[len(looks)-1]
		}
		var reply CommandReply
		var refused *ErrorDetail
		look := func(fields map[string]any) { reply, refused = d.send("look.change", fields, group, false) }
		switch o.what {
		case "brightness":
			look(map[string]any{"look": l.ID, "settings": map[string]any{"brightness": map[string]float64{"A": 0.5, "B": 0.8, "C": 0.6}[o.who]}})
		case "color":
			look(map[string]any{"look": l.ID, "settings": map[string]any{"color": map[string]string{"A": "#00ff00", "B": "#0000ff", "C": "#ffff00"}[o.who]}})
		case "add":
			look(map[string]any{"look": l.ID, "add": "yard"})
		case "except":
			reply, refused = d.send("look.take_off", map[string]any{"look": l.ID, "place": "porch"}, group, false)
		case "off":
			reply, refused = d.send("look.take_off", map[string]any{"look": l.ID}, group, false)
		case "quick":
			if reply, refused = d.send("quick_light", map[string]any{"place": "porch", "color": "dark"}, group, false); refused == nil {
				looks = append(looks, reply.IDs[0])
			}
		case "quick brightness":
			if q != "" {
				look(map[string]any{"look": q, "settings": map[string]any{"brightness": map[string]float64{"A": 0.45, "B": 0.4}[o.who]}})
			}
		case "quick off":
			if q != "" {
				reply, refused = d.send("look.take_off", map[string]any{"look": q}, group, false)
			}
		case "dimmer":
			reply, refused = d.send("dimmer.set", map[string]any{"zone": "porch", "level": map[string]float64{"A": 0.3, "B": 0}[o.who]}, group, false)
		case "raise":
			reply, refused = d.send("dimmer.raise", map[string]any{"look": l.ID}, group, false)
		case "settle mine", "settle theirs":
			reply, refused = d.send("conflict.settle", map[string]any{"look": l.ID, "keep": strings.TrimPrefix(o.what, "settle ")}, group, false)
		case "reorder":
			snap := r.a.Stack.Snapshot()
			slices.Reverse(snap)
			r.a.Stack.Reinstate(journal.API, snap)
		case "undo": // A's own undo, in the middle of the sequence
			undoAt = i
			f, didAsk := judge("an undo in the sequence")
			undoAt = -1
			if f != "" {
				return f, didAsk
			}
			asked = asked || didAsk
			state = read()
			snapshots = append(snapshots, r.a.Stack.Snapshot())
			continue
		case "churn": // other looks on and off: everything a bounded store would forget
			for range 3 {
				if x, err := r.a.Stack.Push(journal.API, stack.Layer{Target: "shed", Effect: "solid"}); err == nil {
					_ = r.a.Stack.Remove(journal.API, x.ID)
				}
			}
		case "api undo": // the API's own undo of the change before this one
			if len(snapshots) > 1 {
				r.a.Stack.Reinstate(journal.API, snapshots[len(snapshots)-2])
			}
		}
		_ = reply
		next := read()
		changed := false
		for k, v := range next {
			if reflect.DeepEqual(v, state[k]) {
				continue
			}
			changed = true
			// The API's undo of B's own change only takes B's change back:
			// B keeps nothing of its own by it. Undoing someone else's
			// change is B's own decision.
			ofA := o.what == "api undo" && i > 0 && seq[i-1].who != "A"
			writes = append(writes, write{who: o.who, at: i, key: k, value: v, ofA: ofA})
		}
		if o.what == "api undo" {
			// The API's undo rewrites every look it puts back as it was:
			// it touches them, whether or not a value read here changed.
			for _, id := range looks {
				name := "L"
				if id != l.ID {
					name = "Q" + id
				}
				writes = append(writes, write{who: o.who, at: i, key: name + " touched"})
			}
		}
		if o.who == "A" && o.what == "settle theirs" && refused == nil {
			// Keeping theirs takes the look out of A's undo: A's earlier
			// values on it are no longer A's to take back.
			for j := range writes {
				if writes[j].who == "A" && strings.HasPrefix(writes[j].key, "L ") {
					writes[j].at = -1
				}
			}
		}
		if o.who == "A" && refused == nil && changed {
			if grouped && len(steps) > 0 {
				steps[0] = append(steps[0], i)
			} else {
				steps = append(steps, []int{i})
			}
		}
		state = next
		snapshots = append(snapshots, r.a.Stack.Snapshot())
	}

	if f, didAsk := judge("the undo"); f != "" {
		return f, didAsk
	} else if didAsk {
		asked = true
	}
	if f, _ := judge("the second undo"); f != "" {
		return f, asked
	}
	return "", asked
}

// safe checks an undo that was done. A value someone else set last is as
// it was. A value A set last is not taken back past a change someone else
// made to it after A's first change of it in the undone step. No look
// another screen changed is taken off.
func safe(writes []write, undone []int, before, after map[string]any) string {
	inStep := map[int]bool{}
	for _, i := range undone {
		inStep[i] = true
	}
	last := map[string]write{}
	first := map[string]int{}
	for _, wr := range writes {
		last[wr.key] = wr
		if _, ok := first[wr.key]; !ok && wr.who == "A" && inStep[wr.at] {
			first[wr.key] = wr.at
		}
	}
	for _, k := range slices.Sorted(mapKeys(last)) {
		if reflect.DeepEqual(after[k], before[k]) {
			continue
		}
		if wr := last[k]; wr.mine() {
			return fmt.Sprintf("it did not ask and changed %s, which %s set last: %v → %v", k, wr.who, before[k], after[k])
		}
		// Past a change someone else made that A then wrote over: that is
		// what undo must ask about (unless it lands on their value).
		f, ok := first[k]
		if !ok {
			continue
		}
		for _, other := range lastOf(writes, k) {
			if other.at <= f {
				continue
			}
			overwritten := slices.ContainsFunc(writes, func(wr write) bool { return wr.who == "A" && wr.key == k && wr.at > other.at })
			if overwritten && !reflect.DeepEqual(after[k], other.value) {
				return fmt.Sprintf("it did not ask and took %s back past %s's change: %v → %v", k, other.who, before[k], after[k])
			}
		}
	}
	for _, k := range slices.Sorted(mapKeys(last)) {
		look, field, _ := strings.Cut(k, " ")
		// A change of another screen's still standing (not written over by
		// A since) on a look undo took off.
		standing := slices.ContainsFunc(lastOf(writes, k), func(wr write) bool {
			return !slices.ContainsFunc(writes, func(a write) bool { return a.who == "A" && a.key == k && a.at > wr.at })
		})
		if field != "on" && field != "touched" && before[look+" on"] == true && after[look+" on"] == false && standing {
			return fmt.Sprintf("it did not ask and took %s off, which another screen changed (%s)", look, k)
		}
	}
	return ""
}

// otherSince reports whether anyone but A changed a look or dimmer the
// step changed, after the step's first command: the only cause undo has
// to ask.
func otherSince(writes []write, undone []int) bool {
	first := slices.Min(undone)
	things := map[string]bool{}
	for _, wr := range writes {
		if wr.who == "A" && slices.Contains(undone, wr.at) {
			look, _, _ := strings.Cut(wr.key, " ")
			things[look] = true
		}
	}
	return slices.ContainsFunc(writes, func(wr write) bool {
		look, _, _ := strings.Cut(wr.key, " ")
		return wr.who != "A" && wr.at > first && things[look]
	})
}

// kept checks an undo that was done, confirmed or not, changed nothing
// but the inverses of its own step: the values A set in the step, and
// everything of a look whose presence A changed in it. Confirmation lets
// undo overwrite another screen's value among those; never anything else.
func kept(writes []write, undone []int, before, after map[string]any) string {
	inStep := map[int]bool{}
	for _, i := range undone {
		inStep[i] = true
	}
	mine := map[string]bool{}
	for _, wr := range writes {
		if wr.who == "A" && inStep[wr.at] {
			mine[wr.key] = true
		}
	}
	for _, k := range slices.Sorted(mapKeys(after)) {
		look, _, _ := strings.Cut(k, " ")
		if mine[k] || mine[look+" on"] || reflect.DeepEqual(after[k], before[k]) {
			continue
		}
		return fmt.Sprintf("it changed %s, which is not in its step: %v → %v", k, before[k], after[k])
	}
	return ""
}

// complete checks that an undo that was done took back A's own values in
// the undone step: each value A set there is back to what it was before
// A's first change of it, unless (when not confirmed) someone else set it
// since, or someone else took its look off, or the look is off after.
func complete(initial map[string]any, writes []write, undone []int, before, after map[string]any, confirmed bool) string {
	inStep := map[int]bool{}
	for _, i := range undone {
		inStep[i] = true
	}
	first := map[string]int{} // A's first change of each value in the step
	prior := map[string]any{}
	values := map[string]any{} // the value just before each write
	for k, v := range initial {
		values[k] = v
	}
	for _, wr := range writes {
		if wr.who == "A" && inStep[wr.at] {
			if _, ok := first[wr.key]; !ok {
				first[wr.key] = wr.at
				prior[wr.key] = values[wr.key]
			}
		}
		values[wr.key] = wr.value
	}
	for _, k := range slices.Sorted(mapKeys(first)) {
		look, field, _ := strings.Cut(k, " ")
		touched := func(key string) bool {
			return slices.ContainsFunc(writes, func(wr write) bool { return wr.mine() && wr.key == key && wr.at > first[k] })
		}
		// Someone else took the look off or put it back: that is the one
		// inverse they did; the look's values are still A's to take back.
		// The values of a look that is off after are gone with it.
		if field == "on" && touched(k) {
			continue
		}
		// A look A put on in the step brings its values with it: someone
		// else putting it back brought them back.
		if p, putOn := prior[look+" on"]; field != "on" && field != "" && touched(look+" on") && putOn && p != true {
			continue
		}
		if field != "on" && field != "" && after[look+" on"] == false {
			continue
		}
		if !confirmed && touched(k) {
			continue
		}
		want, isOn := prior[k], field == "on"
		if want == nil && isOn {
			want = false // a quick light not yet put on
		}
		if !reflect.DeepEqual(after[k], want) {
			return fmt.Sprintf("A's %s was not taken back: %v before the undo, %v after, wanted %v", k, before[k], after[k], want)
		}
	}
	return ""
}

func mapKeys[V any](m map[string]V) func(func(string) bool) {
	return func(yield func(string) bool) {
		keys := make([]string, 0, len(m))
		for k := range m {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if !yield(k) {
				return
			}
		}
	}
}

// The oracle itself: an undo that is broken in a way the oracle must see
// makes the enumeration fail. Each broken undo replaces the real one in
// the command table while a short enumeration runs.
func TestTheUndoOracleCatchesBrokenUndos(t *testing.T) {
	real := commandTable["undo"]
	defer func() { commandTable["undo"] = real }()
	calls := 0
	broken := []struct {
		name  string
		run   func(x *run, a any) (CommandReply, *ErrorDetail)
		fresh func()
		by    string // what the oracle says when it sees it, if one check must
	}{
		{"always nothing to undo", func(*run, any) (CommandReply, *ErrorDetail) {
			return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing of this screen's to undo."}
		}, nil, ""},
		{"a confirmed undo changes another value too", func(x *run, a any) (CommandReply, *ErrorDetail) {
			out, refused := real.run(x, a)
			if refused == nil && x.confirm {
				for _, l := range x.h.Stack.List() {
					_, _, _ = x.h.Stack.Edit(x.by, l.ID, func(l *stack.Layer) { l.Params["brightness"] = 0.123 })
				}
			}
			return out, refused
		}, nil, "which is not in its step"},
		{"the second undo does nothing", func(x *run, a any) (CommandReply, *ErrorDetail) {
			calls++
			if calls == 1 {
				return real.run(x, a)
			}
			x.noUndo = true
			return CommandReply{Text: "undid"}, nil
		}, func() { calls = 0 }, ""},
	}
	ops := []op{{"A", "brightness"}, {"A", "color"}, {"B", "brightness"}, {"B", "color"}}
	for _, b := range broken {
		commandTable["undo"] = command{args: real.args, run: b.run, screen: true}
		w := newUndoWorld(t)
		w.fresh = b.fresh
		caught := ""
		for _, x := range ops {
			for _, y := range ops {
				for _, z := range ops {
					for _, grouped := range []bool{false, true} {
						if f, _ := w.run([]op{x, y, z}, grouped); f != "" && caught == "" && strings.Contains(f, b.by) {
							caught = describeOps([]op{x, y, z}) + ": " + f
						}
					}
				}
			}
		}
		commandTable["undo"] = real
		if caught == "" {
			t.Errorf("%s: the enumeration did not see it", b.name)
		} else {
			t.Logf("%s: caught at %s", b.name, caught)
		}
	}
}
