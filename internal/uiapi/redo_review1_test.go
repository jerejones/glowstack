// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"strings"
	"testing"
)

// E-redo review 1. A redo says what it will apply, from the inverse it
// holds (decision 33, addendum): where it is offered (redo on the
// wire), asked about (needs_confirm) and reported as applied.

// redoSaid is what a screen's redo is offered as, in its last reply and
// its mine topic, which agree; "" for none.
func redoSaid(t *testing.T, sc *screen, reply CommandReply) string {
	t.Helper()
	var said string
	if reply.Redo != nil {
		said = *reply.Redo
	}
	if m := sc.r.uiOf().mine(sc.sess()); (m.Redo == nil) != (said == "") || (m.Redo != nil && *m.Redo != said) {
		t.Fatalf("the reply offers redo %q, the mine topic %v", said, m.Redo)
	}
	return said
}

// M1: A sets 30%, B 70%, A's undo (asked, confirmed) restores 100% and
// keeps the 70% it replaced. The redo is offered as 70%, applied as 70%,
// and says so; never the 30% A's own command set.
func TestARedoSaysTheLevelItWillSet(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(t)
	b.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.7}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
	u := a.do("undo", "", map[string]any{"confirm": true}).must(t)
	if got := redoSaid(t, a, u); got != "Set Porch to 70%" {
		t.Fatalf("redo offered as %q, want Set Porch to 70%%", got)
	}
	d := a.redo(nil).must(t)
	if d.Text != "Phone 1 redid: set Porch to 70%" {
		t.Fatalf("redo said %q", d.Text)
	}
	if r.level("porch") != 0.7 {
		t.Fatalf("redo set %v, want the 0.7 the undo replaced", r.level("porch"))
	}
}

// A look's setting: A sets green, B blue, A's confirmed undo puts the red
// back over B's blue. The redo puts B's blue back, and says blue.
func TestARedoSaysTheSettingItWillSet(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	id := r.push("porch", "#ff0000")
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}}).must(t)
	u := a.do("undo", "", map[string]any{"confirm": true}).must(t)
	const want = "Change Solid on Porch to color #0000ff"
	if got := redoSaid(t, a, u); got != want {
		t.Fatalf("redo offered as %q, want %q", got, want)
	}
	if d := a.redo(nil).must(t); d.Text != "Phone 1 redid: "+lowerFirst(want) {
		t.Fatalf("redo said %q", d.Text)
	}
	if l, _ := r.a.Stack.Get(id); l.Params["color"] != "#0000ff" {
		t.Fatalf("redo set %v", l.Params["color"])
	}
}

// A look's place: A moves it to Yard, B to Shed, A's confirmed undo puts
// it back on Porch. The redo moves it to Shed, and says Shed.
func TestARedoSaysThePlaceItWillMoveTo(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	id := r.push("porch", "#ff0000")
	a.do("look.change", "", map[string]any{"look": id, "place": map[string]any{"targets": []string{"yard"}}}).must(t)
	b.do("look.change", "", map[string]any{"look": id, "place": map[string]any{"targets": []string{"shed"}}}).must(t)
	u := a.do("undo", "", map[string]any{"confirm": true}).must(t)
	const want = "Move Solid to Shed"
	if got := redoSaid(t, a, u); got != want {
		t.Fatalf("redo offered as %q, want %q", got, want)
	}
	if d := a.redo(nil).must(t); d.Text != "Phone 1 redid: "+lowerFirst(want) {
		t.Fatalf("redo said %q", d.Text)
	}
	if l, _ := r.a.Stack.Get(id); !slices.Equal(l.Areas(), []string{"shed"}) {
		t.Fatalf("redo put it on %v", l.Areas())
	}
}

// Where the inverse is what the command did, the redo says it as the
// command did; and the ask, when someone changes it after the undo, says
// what the redo would put back, from its values.
func TestARedoOfExactlyTheStepSaysTheCommandsWords(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(t)
	u := a.do("undo", "", nil).must(t)
	if got := redoSaid(t, a, u); got != "Set Porch to 30%" {
		t.Fatalf("redo offered as %q", got)
	}
	b.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.5}).must(t)
	asked := a.redo(nil)
	asked.refused(t, "needs_confirm")
	if want := "Since your undo, B set Porch to 50%. Redo puts back what you undid (set Porch to 30%) over that."; asked.err.Text != want {
		t.Fatalf("asked %q, want %q", asked.err.Text, want)
	}
	a.redo(map[string]any{"confirm": true}).must(t)
	if r.level("porch") != 0.3 {
		t.Fatalf("redo set %v", r.level("porch"))
	}
}

// A setting changed by this screen alone: its redo is exactly the step, so
// it says it as look.change did.
func TestARedoOfExactlyASettingSaysTheCommandsWords(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	did := a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	u := a.do("undo", "", nil).must(t)
	if got, want := redoSaid(t, a, u), upperFirst(strings.TrimPrefix(did.Text, "Phone 1 ")); got != want {
		t.Fatalf("redo offered as %q, want the command's %q", got, want)
	}
}
