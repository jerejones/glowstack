// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/stack"
)

// R16 (review 11), through HTTP. A takes off two looks; the old API puts
// one of the others on again (on top) and restores a bookmark, which
// gives it a new key at the position an absent look's key holds; A's
// confirmed undo puts its looks back by their keys. Every key is distinct
// and the order follows them, and B taking off either look of the
// would-be collision and undoing at once leaves the order as it was. (On
// e2105c51 the two looks had one key, and B's undo swapped them.)
func TestAReorderNeverGivesAnAbsentLooksKey(t *testing.T) {
	t.Parallel()
	for _, bTakes := range []int{1, 2} { // look 2 (moved) or 3 (put back)
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		r := newRig(t, rigOptions{manual: true, clock: clk})
		r.a.Stack.SetFades(stack.Fades{})
		var ids []string
		for i, c := range []string{"#ffffff", "#0000ff", "#ff0000"} {
			ids = append(ids, r.push("porch", c))
			_ = i
		}
		for range 3 {
			ids = append(ids, r.push("yard", "#00ff00"))
		}
		a, b := r.screen("A"), r.screen("B")
		for _, n := range []int{2, 3} {
			req := a.req("")
			req.Group = "G"
			r.send("look.take_off", req, map[string]any{"look": ids[n]}).must(t)
		}
		var mark struct{ ID string }
		r.do("PUT", r.url+"/api/v1/undo", nil, &mark)
		if code := r.do("DELETE", r.url+"/api/v1/layers/"+ids[1], nil, nil); code/100 != 2 {
			t.Fatalf("delete: %d", code)
		}
		r.a.Stack.Frame(clk.Now(), nil) // the next frame drops what was taken off
		if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"id": ids[1], "target": "porch", "effect": "solid", "params": map[string]any{"color": "#0000ff"}}, nil); code/100 != 2 {
			t.Fatalf("the id was not free to put on again: %d", code)
		}
		if code := r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark.ID}, nil); code != 200 {
			t.Fatalf("restore: %d", code)
		}
		a.do("undo", "", nil).refused(t, "needs_confirm") // the API reordered while A's looks were off
		req := a.req("")
		req.Confirm = true
		r.send("undo", req, nil).must(t)
		before := r.order()
		keys := r.a.Stack.List() // top first
		slices.Reverse(keys)
		for i := 1; i < len(keys); i++ {
			if !keys[i-1].Key.Less(keys[i].Key) {
				var said []string
				for _, l := range keys {
					said = append(said, l.ID+"="+l.Key.String())
				}
				t.Fatalf("keys out of order after A's confirmed undo: %v", said)
			}
		}
		for i := range keys {
			for j := range i {
				if !keys[i].Key.Less(keys[j].Key) && !keys[j].Key.Less(keys[i].Key) {
					t.Fatalf("looks %s and %s share key %v", keys[i].ID, keys[j].ID, keys[i].Key)
				}
			}
		}
		b.do("look.take_off", "", map[string]any{"look": ids[bTakes]}).must(t)
		b.do("undo", "", nil).must(t)
		if got := r.order(); !slices.Equal(got, before) {
			t.Errorf("B took off and put back %s: %v, before %v", ids[bTakes], got, before)
		}
	}
}
