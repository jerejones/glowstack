// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// Undo never silently discards another screen's change (decision F5a.12),
// held by test rather than case by case: every sequence of up to five
// commands from two screens, A and B, on one look L (and the quick light Q
// A may put on, and the porch's dimmer), with A's commands in one undo
// group or each its own step, then A's undo without confirmation. Either
// the undo asks first and nothing changes, or every value B set is left as
// it was before the undo or put back to what B set.

// step is one command of a sequence.
type step struct {
	name string
	a    bool // A's; B's otherwise
}

// The kinds of command, in two sets that never touch each other's values:
// on the look (and A's quick light), up to four in a row (6,000 or so
// sequences); on the dimmer, with a look's value beside it, up to five.
// Every sequence with at least one of A's is tried, with A's commands in
// one group and, when there are two or more, each its own step. Under the
// race detector, which makes each command about eight times slower, the
// sequences are one shorter (raceShorter).
var undoSets = []struct {
	steps []step
	max   int
}{
	{[]step{{"brightness", true}, {"color", true}, {"off", true}, {"quick", true},
		{"brightness", false}, {"off", false}, {"reorder", false}, {"quick brightness", false}}, 4},
	{[]step{{"dimmer", true}, {"brightness", true}, {"dimmer", false}, {"brightness", false}}, 5},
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

func TestUndoNeverSilentlyDiscardsAnotherScreensChange(t *testing.T) {
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	r.a.Stack.SetFades(stack.Fades{}) // looks taken off go at once
	a := &direct{t: t, u: u, sc: r.screen("A")}
	b := &direct{t: t, u: u, sc: r.screen("B")}
	sa := u.sessions.get(a.sc.session.Session)
	for _, d := range []*direct{a, b} { // no state messages to read: only pongs
		if err := d.sc.c.send(WatchMessage{Type: "watch", Topics: []string{}}); err != nil {
			t.Fatal(err)
		}
	}

	var seqs [][]step
	for _, set := range undoSets {
		var grow func(prefix []step)
		grow = func(prefix []step) {
			if len(prefix) > 0 && slices.ContainsFunc(prefix, func(s step) bool { return s.a }) {
				seqs = append(seqs, slices.Clone(prefix))
			}
			if len(prefix) == set.max-raceShorter {
				return
			}
			for _, s := range set.steps {
				grow(append(prefix, s))
			}
		}
		grow(nil)
	}
	start := time.Now()
	tried, asked := 0, 0
	for _, seq := range seqs {
		for _, grouped := range []bool{true, false} {
			if !grouped && countA(seq) < 2 {
				continue // the same as grouped
			}
			tried++
			if failure, ok := runUndoSequence(t, r, a, b, sa, seq, grouped); !ok {
				t.Fatalf("%s (A grouped: %v): %s", describe(seq), grouped, failure)
			} else if failure == "asked" {
				asked++
			}
		}
	}
	t.Logf("%d sequences, %d asked first, in %v", tried, asked, time.Since(start).Round(time.Millisecond))
}

func countA(seq []step) int {
	n := 0
	for _, s := range seq {
		if s.a {
			n++
		}
	}
	return n
}

func describe(seq []step) string {
	var parts []string
	for _, s := range seq {
		who := "B"
		if s.a {
			who = "A"
		}
		parts = append(parts, who+" "+s.name)
	}
	return strings.Join(parts, ", ")
}

// runUndoSequence runs one sequence from a fresh house and judges A's undo.
// It returns "asked" when the undo asked first, and false with what went
// wrong when the property fails.
func runUndoSequence(t *testing.T, r *rig, a, b *direct, sa *session, seq []step, grouped bool) (string, bool) {
	t.Helper()
	// A fresh house: M under L on the porch, the porch at 100%, no undo.
	r.a.Stack.Clear(journal.API)
	m, _ := r.a.Stack.Push(journal.API, stack.Layer{Target: "everything", Effect: "solid", Params: map[string]any{"color": "#111111"}})
	l, _ := r.a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "solid", Params: map[string]any{"color": "#ff0000"}})
	_ = r.a.SetZoneBrightness(journal.API, "porch", 1)
	a.u.commands.Lock()
	sa.steps = nil
	a.u.commands.Unlock()
	q := ""                  // the newest quick light A put on
	var qs []string          // every one, in order
	bSet := map[string]any{} // what B set last, by value
	// seen is each look's settings the last time it was on, so a look that
	// is off is read as it went off (undo puts it back so).
	seen := map[string]map[string]any{}
	note := func() {
		for _, id := range append([]string{l.ID}, qs...) {
			if cur, on := r.a.Stack.Get(id); on {
				seen[id] = cur.Params
			}
		}
	}
	for i, s := range seq {
		d, group := b, ""
		if s.a {
			d = a
			if grouped {
				group = "G"
			} else {
				group = fmt.Sprintf("solo-%d", i)
			}
		}
		var reply CommandReply
		var refused *ErrorDetail
		switch s.name {
		case "brightness":
			v := 0.5
			if !s.a {
				v = 0.8
			}
			reply, refused = d.send("look.change", map[string]any{"look": l.ID, "settings": map[string]any{"brightness": v}}, group, false)
			if refused == nil && !s.a {
				bSet["L brightness"] = v
			}
		case "color":
			v := "#00ff00"
			if !s.a {
				v = "#0000ff"
			}
			reply, refused = d.send("look.change", map[string]any{"look": l.ID, "settings": map[string]any{"color": v}}, group, false)
			if refused == nil && !s.a {
				bSet["L color"] = v
			}
		case "off":
			reply, refused = d.send("look.take_off", map[string]any{"look": l.ID}, group, false)
			if refused == nil && !s.a {
				bSet["L on"] = false
			}
		case "dimmer":
			v := 0.3
			if !s.a {
				v = 0.7
			}
			reply, refused = d.send("dimmer.set", map[string]any{"zone": "porch", "level": v}, group, false)
			if refused == nil && !s.a {
				bSet["porch"] = v
			}
		case "quick":
			reply, refused = d.send("quick_light", map[string]any{"place": "porch", "color": "dark"}, group, false)
			if refused == nil {
				q = reply.IDs[0]
				qs = append(qs, q)
			}
		case "quick brightness":
			if q == "" {
				continue
			}
			if _, refused = d.send("look.change", map[string]any{"look": q, "settings": map[string]any{"brightness": 0.4}}, group, false); refused == nil {
				bSet["Q"+q+" brightness"] = 0.4
			}
		case "reorder":
			snap := r.a.Stack.Snapshot()
			slices.Reverse(snap)
			r.a.Stack.Reinstate(journal.API, snap)
		}
		_ = refused
		note()
	}
	_ = m
	read := func() map[string]any {
		out := map[string]any{"porch": r.level("porch")}
		looks := []struct{ name, id string }{{"L", l.ID}}
		for _, id := range qs {
			looks = append(looks, struct{ name, id string }{"Q" + id, id})
		}
		for _, look := range looks {
			cur, on := r.a.Stack.Get(look.id)
			out[look.name+" on"] = on
			p := seen[look.id]
			if on {
				p = cur.Params
			}
			out[look.name+" brightness"] = p["brightness"]
			out[look.name+" color"] = p["color"]
		}
		return out
	}
	before, house := read(), r.snapshot()
	_, refused := a.send("undo", nil, "", false)
	after := read()
	if refused != nil {
		if !sameSnapshot(house, r.snapshot()) || !reflect.DeepEqual(before, after) {
			return fmt.Sprintf("undo refused (%s) but changed the house: %v → %v", refused.Code, before, after), false
		}
		if refused.Code == "needs_confirm" {
			return "asked", true
		}
		return "", true
	}
	for k, bv := range bSet {
		if reflect.DeepEqual(after[k], before[k]) || reflect.DeepEqual(after[k], bv) {
			continue
		}
		return fmt.Sprintf("undo did not ask and changed %s, which B set to %v: %v → %v", k, bv, before[k], after[k]), false
	}
	// A value B set on a look also goes if the look goes.
	for k := range bSet {
		look, _, _ := strings.Cut(k, " ")
		if k != look+" on" && before[look+" on"] == true && after[look+" on"] == false {
			return fmt.Sprintf("undo did not ask and took %s off, which B changed (%s)", look, k), false
		}
	}
	return "", true
}
