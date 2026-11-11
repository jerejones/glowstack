// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/stack"
)

// order is the stack's live looks, bottom first.
func (r *rig) order() []string {
	var ids []string
	for _, l := range r.a.Stack.Snapshot() {
		ids = append(ids, l.ID)
	}
	return ids
}

// R14. A group of take-offs undone puts the stack back exactly as it was,
// order included: either order of taking off, three looks, a look left on
// between them, and a change of a look in the group before its take-off.
func TestUndoingTakeOffsKeepsTheOrder(t *testing.T) {
	for _, c := range []struct {
		name string
		on   int   // looks put on, bottom first
		off  []int // A's group, by position
		edit int   // -1, or a look A changes in the group first
	}{
		{"bottom first", 2, []int{0, 1}, -1},
		{"top first", 2, []int{1, 0}, -1},
		{"three", 3, []int{0, 2, 1}, -1},
		{"one left between", 3, []int{0, 2}, -1},
		{"changed first", 3, []int{1, 0, 2}, 1},
		{"bottom first, then an edit of the next", 3, []int{0, 1}, 1},
	} {
		r := newRig(t, rigOptions{})
		r.a.Stack.SetFades(stack.Fades{})
		var ids []string
		for range c.on {
			ids = append(ids, r.push("porch", "#ff0000"))
		}
		before := r.order()
		a := r.screen("A")
		inG := func(name string, fields map[string]any) {
			req := a.req("")
			req.Group = "G"
			r.send(name, req, fields).must(t)
		}
		if c.edit >= 0 {
			inG("look.change", map[string]any{"look": ids[c.edit], "settings": map[string]any{"brightness": 0.5}})
		}
		for _, n := range c.off {
			inG("look.take_off", map[string]any{"look": ids[n]})
		}
		a.do("undo", "", nil).must(t)
		if got := r.order(); !slices.Equal(got, before) {
			t.Errorf("%s: after the undo %v, before the step %v", c.name, got, before)
		}
	}
}
