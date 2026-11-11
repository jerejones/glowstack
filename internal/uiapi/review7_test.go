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
// After the same activity, a genuine later take-off by B is still told
// apart: asked about, and confirmed, left off.
func TestUndoOutlivesOtherActivity(t *testing.T) {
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
		churn(t, r, 8193)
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
		if _, on := r.a.Stack.Get(id); on {
			t.Error("B's later take-off was undone")
		}
	}
}

// An off look's presence revision is kept exactly while an undo step
// refers to it: one no step refers to is let go.
func TestPresenceIsKeptWhileAStepRefersToIt(t *testing.T) {
	r := newRig(t, rigOptions{})
	r.a.Stack.SetFades(stack.Fades{})
	mine, theirs := r.push("porch", "#ff0000"), r.push("shed", "#00ff00")
	a := r.screen("A")
	a.do("look.take_off", "", map[string]any{"look": mine}).must(t)
	_ = r.a.Stack.Remove(journal.API, theirs)
	a.do("quick_light", "", map[string]any{"place": "yard", "color": "white"}).must(t) // looks at the steps again
	churn(t, r, 3)
	if r.a.Stack.Presence(mine) == 0 || r.a.Stack.Presence(theirs) != 0 {
		t.Errorf("presence kept: mine %d (a step refers to it), theirs %d (none does)", r.a.Stack.Presence(mine), r.a.Stack.Presence(theirs))
	}
	a.do("undo", "", nil).must(t) // the quick light
	a.do("undo", "", nil).must(t) // mine, back on
	a.do("look.take_off", "", map[string]any{"look": mine}).must(t)
	a.do("undo", "", nil).must(t)
}

// S7. A puts a look on, takes it off, undoes the take-off, then undoes the
// put-on: its own undo is its own, so nothing is asked and the look goes.
// B's own undo putting A's look back is someone else's: A is asked.
func TestOwnUndoIsNotSomeoneElse(t *testing.T) {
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
	if !strings.Contains(ask.err.Text, "B put White back on") {
		t.Errorf("asked %q", ask.err.Text)
	}
}
