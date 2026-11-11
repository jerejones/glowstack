// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// churn puts n other looks on and takes them off, through the stack.
//
// R12 was a bound: the stack kept off looks' presence for the last 8,192
// changes, so an undo after more lost its look. That record is gone
// (undo now reads marks, which other activity sets only on what an undo
// step covers), and nothing in the stack or the undo counts other
// activity, so a few changes take every path many would: 8,193 of them
// reached nothing in undo, stack or uiapi that three do not, only the
// background work of the seconds they took (the hub's rereads, power and
// health samples).
func churn(t *testing.T, r *rig, n int) {
	t.Helper()
	for range n {
		l, err := r.a.Stack.Push(journal.API, stack.Layer{Target: "shed", Effect: "solid"})
		if err != nil {
			t.Fatal(err)
		}
		_ = r.a.Stack.Remove(journal.API, l.ID)
	}
}

// R12. However much else goes on and off between A's take-off and its
// undo, the undo is A's to make: it puts the look back without asking.
// After the same activity, a later take-off by B is still told apart:
// asked about, naming B, and confirmed, put back.
func TestUndoOutlivesOtherActivity(t *testing.T) {
	t.Parallel()
	for _, bTakesOffAgain := range []bool{false, true} {
		r := newRig(t, rigOptions{})
		r.a.Stack.SetFades(stack.Fades{})
		id := r.push("porch", "#ff0000")
		a, b := r.screen("A"), r.screen("B")
		var mark struct{ ID string }
		r.do("PUT", r.url+"/api/v1/undo", nil, &mark)
		a.do("look.take_off", "", map[string]any{"look": id}).must(t)
		if bTakesOffAgain {
			r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark.ID}, nil)
			b.do("look.take_off", "", map[string]any{"look": id}).must(t)
		}
		churn(t, r, 3)
		if !bTakesOffAgain {
			a.do("undo", "", nil).must(t)
			if _, on := r.a.Stack.Get(id); !on {
				t.Error("A's own take-off was not undone after other activity")
			}
			continue
		}
		ask := a.do("undo", "", nil)
		ask.refused(t, "needs_confirm")
		if !strings.Contains(ask.err.Text, "B took Solid off") {
			t.Errorf("asked %q", ask.err.Text)
		}
		req := a.req("")
		req.Confirm = true
		r.send("undo", req, nil).must(t)
		if _, on := r.a.Stack.Get(id); !on {
			t.Error("the confirmed undo did not put the look back")
		}
	}
}

// S7. A puts a look on, takes it off, undoes the take-off, then undoes the
// put-on: its own undo is its own, so nothing is asked and the look goes.
// B's own undo putting A's look back is someone else's: A is asked.
func TestOwnUndoIsNotSomeoneElse(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	q := a.do("quick_light", "", map[string]any{"place": "porch", "color": "white"}).must(t).IDs[0]
	a.do("look.take_off", "", map[string]any{"look": q}).must(t)
	a.do("undo", "", nil).must(t)
	if _, on := r.a.Stack.Get(q); !on {
		t.Fatal("the take-off was not undone")
	}
	a.do("undo", "", nil).must(t)
	if _, on := r.a.Stack.Get(q); on {
		t.Error("the put-on was not undone")
	}

	q = a.do("quick_light", "", map[string]any{"place": "porch", "color": "white"}).must(t).IDs[0]
	b.do("look.take_off", "", map[string]any{"look": q}).must(t)
	b.do("undo", "", nil).must(t)
	ask := a.do("undo", "", nil)
	ask.refused(t, "needs_confirm")
	if !strings.Contains(ask.err.Text, "B took White off and B put White back on") {
		t.Errorf("asked %q", ask.err.Text)
	}
}
