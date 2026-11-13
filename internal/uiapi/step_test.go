// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// Decision 19: undo names the step the screen was showing. The reply says
// the newest step's id; a group's commands keep it; an undo naming a step
// that is no longer the newest is refused as changed and changes nothing;
// one with no step is refused; ids are never used twice.
func TestUndoNamesItsStep(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	a := r.screen("A")
	first := a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	if first.UndoStep == nil {
		t.Fatal("no undo_step in the reply")
	}
	s1 := *first.UndoStep
	inDrag := func(v float64) string {
		req := a.req("")
		req.Group = "drag"
		return *r.send("look.change", req, map[string]any{"look": id, "settings": map[string]any{"brightness": v}}).must(t).UndoStep
	}
	s2 := inDrag(0.5)
	if s2 == s1 || inDrag(0.4) != s2 {
		t.Fatalf("steps %s, %s: a new step has a new id, a drag keeps its own", s1, s2)
	}

	req := a.req("")
	r.send("undo", req, map[string]any{"step": ""}).refused(t, "bad_request")
	before := r.layer(id)
	stale := r.send("undo", a.req(""), map[string]any{"step": s1})
	stale.refused(t, "changed")
	if after := r.layer(id); after.Params["brightness"] != before.Params["brightness"] || after.Params["color"] != before.Params["color"] {
		t.Fatalf("a refused undo changed the look: %v → %v", before.Params, after.Params)
	}
	u := r.send("undo", a.req(""), map[string]any{"step": s2}).must(t)
	if u.UndoStep == nil || *u.UndoStep != s1 || r.layer(id).Params["brightness"] != nil {
		t.Fatalf("undo of %s: %+v, %v", s2, u, r.layer(id).Params)
	}
	r.send("undo", a.req(""), map[string]any{"step": s2}).refused(t, "changed") // gone: not used again
	u = r.send("undo", a.req(""), map[string]any{"step": s1}).must(t)
	if u.UndoStep != nil || r.layer(id).Params["color"] != "#ff0000" {
		t.Fatalf("undo of %s: %+v, %v", s1, u, r.layer(id).Params)
	}
	next := a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}}).must(t)
	if *next.UndoStep == s1 || *next.UndoStep == s2 {
		t.Errorf("a step id was used again: %s", *next.UndoStep)
	}
}
