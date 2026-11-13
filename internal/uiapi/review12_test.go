// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/stack"
)

// R17 (review 12). A takes a look off in group G; the old API restores
// its bookmark, putting it back; A changes its brightness in G; B takes it
// off. A's undo asks; confirmed, the group's take-off is still in its
// step: the look goes back on, as it was before the group (its color,
// no brightness of A's), with its id, in its place, and the step is used
// up. (On 395ce8a4 the edit dropped the take-off: "Nothing was changed
// back", the look left off, the step gone.)
func TestAGroupKeepsItsTakeOffAfterARestore(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	r.a.Stack.SetFades(stack.Fades{})
	under := r.push("porch", "#ffffff")
	id := r.push("porch", "#ff0000")
	over := r.push("porch", "#0000ff")
	before := r.order()
	a, b := r.screen("A"), r.screen("B")
	inG := func(name string, fields map[string]any) {
		req := a.req("")
		req.Group = "G"
		r.send(name, req, fields).must(t)
	}
	var mark struct{ ID string }
	r.do("PUT", r.url+"/api/v1/undo", nil, &mark)
	inG("look.take_off", map[string]any{"look": id})
	r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark.ID}, nil)
	inG("look.change", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}})
	b.do("look.take_off", "", map[string]any{"look": id}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
	if _, on := r.a.Stack.Get(id); on {
		t.Fatal("a refused undo put the look back")
	}
	req := a.req("")
	req.Confirm = true
	done := r.send("undo", req, nil).must(t)
	l, on := r.a.Stack.Get(id)
	if !on || l.Params["color"] != "#ff0000" || l.Params["brightness"] != nil {
		t.Fatalf("after the confirmed undo (%q): on %v, %v", done.Text, on, l.Params)
	}
	if got := r.order(); !slices.Equal(got, before) {
		t.Errorf("order %v, before the group %v (%s under, %s over)", got, before, under, over)
	}
	if done.UndoStep != nil {
		t.Errorf("the step is still there: %v", *done.UndoStep)
	}
	a.do("undo", "", nil).refused(t, "nothing_to_undo")
}
