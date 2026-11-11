// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"testing"
)

// R11. A takes a look off (after changing its color, or not); the API's
// undo puts it back; B takes it off. A's undo asks first, changes
// nothing; confirmed, it leaves B's take-off standing and is done.
func TestUndoLeavesALaterTakeOff(t *testing.T) {
	for _, colorFirst := range []bool{false, true} {
		r := newRig(t, rigOptions{})
		id := r.push("porch", "#ff0000")
		a, b := r.screen("A"), r.screen("B")
		inG := func(name string, fields map[string]any) {
			req := a.req("")
			req.Group = "G"
			r.send(name, req, fields).must(t)
		}
		if colorFirst {
			inG("look.change", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}})
		}
		var mark struct{ ID string }
		r.do("PUT", r.url+"/api/v1/undo", nil, &mark)
		inG("look.take_off", map[string]any{"look": id})
		r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark.ID}, nil)
		b.do("look.take_off", "", map[string]any{"look": id}).must(t)

		ask := a.do("undo", "", nil)
		ask.refused(t, "needs_confirm")
		if _, on := r.a.Stack.Get(id); on || !strings.Contains(ask.err.Text, "B took Solid off") {
			t.Fatalf("color first %v: asked %q, look on %v", colorFirst, ask.err.Text, on)
		}
		req := a.req("")
		req.Confirm = true
		done := r.send("undo", req, nil).must(t)
		if _, on := r.a.Stack.Get(id); on || !strings.Contains(done.Text, "taken off again since, so it was left off") {
			t.Errorf("color first %v: confirmed: %q, look on %v", colorFirst, done.Text, on)
		}
		a.do("undo", "", nil).refused(t, "nothing_to_undo")
	}
}

// R11's two sequences, through the enumeration's model: the minimal one
// and the review's mixed one, grouped and not.
func TestUndoTakenOffAgainSequences(t *testing.T) {
	w := newUndoWorld(t)
	for _, seq := range [][]op{
		{{"A", "off"}, {"B", "api undo"}, {"B", "off"}},
		{{"A", "brightness"}, {"A", "except"}, {"B", "api undo"}, {"B", "off"}},
	} {
		for _, grouped := range []bool{true, false} {
			if f, _ := w.run(seq, grouped); f != "" {
				t.Errorf("%s (grouped %v): %s", describeOps(seq), grouped, f)
			}
		}
	}
}
