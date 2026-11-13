// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// R5. A sets brightness in group G; B sets brightness; A takes the look off
// in G. A's undo asks first and changes nothing; confirmed, it puts the
// look back with A's earlier value taken back. Without B in between, it
// puts it back without asking, and other values are kept.
func TestTakingOffInAGroupKeepsAConflict(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	a, b := r.screen("A"), r.screen("B")
	inG := func(group string, name string, fields map[string]any) {
		req := a.req("")
		req.Group = group
		r.send(name, req, fields).must(t)
	}
	inG("G", "look.change", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}})
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.8}}).must(t)
	inG("G", "look.take_off", map[string]any{"look": id})
	a.do("undo", "", nil).refused(t, "needs_confirm")
	if _, on := r.a.Stack.Get(id); on {
		t.Fatal("a refused undo put the look back")
	}
	req := a.req("")
	req.Confirm = true
	r.send("undo", req, nil).must(t)
	if p := r.layer(id).Params; p["brightness"] != nil || p["color"] != "#ff0000" {
		t.Errorf("confirmed: %v, want A's brightness taken back", p)
	}

	// No one in between: no question, and B's earlier color stays.
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}}).must(t)
	inG("H", "look.change", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}})
	inG("H", "look.take_off", map[string]any{"look": id})
	a.do("undo", "", nil).must(t)
	if p := r.layer(id).Params; p["brightness"] != nil || p["color"] != "#0000ff" {
		t.Errorf("unconflicted: %v, want no brightness and B's blue", p)
	}
}
