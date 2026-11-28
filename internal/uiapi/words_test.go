// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"testing"
)

// E-words, rule 1: a step's label says what was done, in the design's
// form, worked out from its items. Each kind of step through its own
// command: its label and full form on the undo list; after the undo, the
// redo entry reads the same (an exact inverse); after the redo, the step
// back on the undo list reads the same again.

// labels is a screen's newest undo step's and redo entry's two forms, as
// its mine topic has them.
func (sc *screen) labels() (undo, undoFull, redo, redoFull string) {
	m := sc.r.uiOf().mine(sc.sess())
	s := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	return s(m.UndoLabel), s(m.UndoFull), s(m.RedoLabel), s(m.RedoFull)
}

func TestEveryKindOfStepIsSaidAsWhatWasDone(t *testing.T) {
	t.Parallel()
	type rig2 struct {
		r  *rig
		sc *screen
		id string
	}
	cases := []struct {
		kind        string
		prep        func(g *rig2)
		do          func(g *rig2)
		label, full string
	}{
		{"put on (a quick light)", nil, func(g *rig2) {
			g.sc.do("quick_light", "", map[string]any{"color": "white", "place": "porch"}).must(g.r.t)
		}, "White put on", "White put on Porch"},
		{"take off", func(g *rig2) { g.id = g.r.push("porch", "#ff0000") }, func(g *rig2) {
			g.sc.do("look.take_off", "", map[string]any{"look": g.id}).must(g.r.t)
		}, "Solid taken off", "Solid taken off Porch"},
		{"take off here", func(g *rig2) {
			g.id = g.r.push("porch", "#ff0000")
			g.r.screen("B").do("look.change", "", map[string]any{"look": g.id, "place": map[string]any{"targets": []string{"porch", "yard"}}}).must(g.r.t)
		}, func(g *rig2) {
			g.sc.do("look.take_off", "", map[string]any{"look": g.id, "place": "yard"}).must(g.r.t)
		}, "Solid taken off Yard", "Solid taken off Yard"},
		{"a setting with a word", func(g *rig2) { g.id = g.r.push("porch", "#ff0000") }, func(g *rig2) {
			g.sc.do("look.change", "", map[string]any{"look": g.id, "settings": map[string]any{"brightness": 0.7}}).must(g.r.t)
		}, "Solid changed: Brightness 70%", "Solid on Porch changed: Brightness 70%"},
		{"a setting with no word", func(g *rig2) { g.id = g.r.push("porch", "#ff0000") }, func(g *rig2) {
			g.sc.do("look.change", "", map[string]any{"look": g.id, "settings": map[string]any{"offset": "1 m"}}).must(g.r.t)
		}, "Solid changed", "Solid on Porch changed"},
		{"several settings", func(g *rig2) { g.id = g.r.push("porch", "#ff0000") }, func(g *rig2) {
			g.sc.do("look.change", "", map[string]any{"look": g.id, "settings": map[string]any{"brightness": 0.5, "color": "#0000ff"}}).must(g.r.t)
		}, "Solid changed", "Solid on Porch changed"},
		{"a place", func(g *rig2) { g.id = g.r.push("porch", "#ff0000") }, func(g *rig2) {
			g.sc.do("look.change", "", map[string]any{"look": g.id, "place": map[string]any{"targets": []string{"yard"}}}).must(g.r.t)
		}, "Solid moved", "Solid moved to Yard"},
		{"a dimmer", nil, func(g *rig2) {
			g.sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(g.r.t)
		}, "Porch set to 30%", "Porch set to 30%"},
		{"the whole house's dimmer", nil, func(g *rig2) {
			g.sc.do("dimmer.set", "", map[string]any{"zone": "", "level": 0.92}).must(g.r.t)
		}, "The whole house set to 92%", "The whole house set to 92%"},
		{"a timed look added", nil, func(g *rig2) {
			g.sc.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}).must(g.r.t)
		}, "Timed Aurora drift added", "Timed Aurora drift on Porch added"},
		{"a timed look switched off", func(g *rig2) {
			g.id = g.r.screen("B").do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}).must(g.r.t).IDs[0]
		}, func(g *rig2) {
			cur, _ := g.r.uiOf().published().doc.Find(g.id)
			g.sc.do("schedule.switch", "", map[string]any{"expect": cur.Rev(), "timed": g.id, "on": false}).must(g.r.t)
		}, "Timed Aurora drift off", "Timed Aurora drift on Porch off"},
		{"a timed look removed", func(g *rig2) {
			g.id = g.r.screen("B").do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}).must(g.r.t).IDs[0]
		}, func(g *rig2) {
			cur, _ := g.r.uiOf().published().doc.Find(g.id)
			g.sc.do("schedule.remove", "", map[string]any{"expect": cur.Rev(), "timed": g.id}).must(g.r.t)
		}, "Timed Aurora drift removed", "Timed Aurora drift on Porch removed"},
		{"the location", nil, func(g *rig2) {
			g.sc.do("schedule.locate", "", map[string]any{"location": map[string]any{"latitude": 50, "longitude": 4, "time_zone": "Europe/Amsterdam"}}).must(g.r.t)
		}, "Location changed", "Location changed"},
		{"a saved look renamed", nil, func(g *rig2) {
			g.sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(g.r.t)
		}, "Glitter renamed Sparkles", "Glitter renamed Sparkles"},
		{"a saved look made a favorite", nil, func(g *rig2) {
			g.sc.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": true}).must(g.r.t)
		}, "Glitter made a favorite", "Glitter made a favorite"},
		{"a saved look copied", nil, func(g *rig2) {
			g.sc.do("looks.duplicate", "", map[string]any{"look": "glitter", "name": "Glitter two"}).must(g.r.t)
		}, "Glitter two saved", "Glitter two saved"},
		{"a saved look saved from the house", func(g *rig2) { g.id = g.r.push("porch", "#ff0000") }, func(g *rig2) {
			g.sc.do("looks.save", "", map[string]any{"look": g.id, "name": "Kept red"}).must(g.r.t)
		}, "Kept red saved", "Kept red saved"},
		{"a saved look deleted", func(g *rig2) {
			g.id = g.r.push("porch", "#ff0000")
			g.id = g.r.screen("B").do("looks.save", "", map[string]any{"look": g.id, "name": "Kept red"}).must(g.r.t).Look
		}, func(g *rig2) {
			g.sc.do("looks.delete", "", map[string]any{"look": g.id}).must(g.r.t)
		}, "Kept red deleted", "Kept red deleted"},
		{"a place moved in the list", nil, func(g *rig2) {
			g.sc.do("place.move", "", map[string]any{"place": "yard", "before": "shed"}).must(g.r.t)
		}, "Yard moved in the list", "Yard moved in the list"},
		{"a travel moved in the list", nil, func(g *rig2) {
			g.sc.do("travel.move", "", map[string]any{"travel": "front-sweep", "before": ""}).must(g.r.t)
		}, "Front sweep moved in the list", "Front sweep moved in the list"},
		{"a place renamed", nil, func(g *rig2) {
			g.sc.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(g.r.t)
		}, "Yard renamed Garden", "Yard renamed Garden"},
		{"a group made", nil, func(g *rig2) {
			g.sc.do("place.group", "", map[string]any{"name": "Entrance", "places": []string{"porch", "yard"}}).must(g.r.t)
		}, "Group Entrance made", "Group Entrance made"},
		{"a travel renamed", nil, func(g *rig2) {
			g.sc.do("travel.rename", "", map[string]any{"travel": "front-sweep", "name": "Sweep"}).must(g.r.t)
		}, "Front sweep renamed Sweep", "Front sweep renamed Sweep"},
		{"a travel made", nil, func(g *rig2) {
			g.sc.do("travel.save", "", map[string]any{"name": "Moon spiral", "def": map[string]any{"kind": "radial", "center": "gate-w"}}).must(g.r.t)
		}, "Moon spiral made", "Moon spiral made"},
		{"a travel copied", nil, func(g *rig2) {
			g.sc.do("travel.duplicate", "", map[string]any{"travel": "front-sweep", "name": "Sweep two"}).must(g.r.t)
		}, "Sweep two copied from Front sweep", "Sweep two copied from Front sweep"},
		{"a travel's original restored", func(g *rig2) {
			sweep := siteTravel(g.r.site(), g.r.t, "front-sweep")
			def := sweep.Def
			def["origin"] = "gate-w"
			g.r.screen("B").yes("travel.save", "", map[string]any{"travel": "front-sweep", "def": def, "version": sweep.Version}).must(g.r.t)
		}, func(g *rig2) {
			g.sc.yes("travel.restore", "", map[string]any{"travel": "front-sweep", "version": siteTravel(g.r.site(), g.r.t, "front-sweep").Version}).must(g.r.t)
		}, "Front sweep's original restored", "Front sweep's original restored"},
		{"a place's other names", nil, func(g *rig2) {
			g.sc.do("place.also", "", map[string]any{"place": "yard", "also": []string{"Lawn"}}).must(g.r.t)
		}, "Yard's other names changed", "Yard's other names changed"},
		{"a show saved", func(g *rig2) {
			g.sc.do("show.set", "", g.sc.of("evening", map[string]any{"speed": 2.0})).must(g.r.t)
		}, func(g *rig2) { g.sc.do("show.save", "", g.sc.saving("evening", "")).must(g.r.t) }, "Evening saved", "Evening saved"},
	}
	for _, c := range cases {
		t.Run(c.kind, func(t *testing.T) {
			t.Parallel()
			r, _, sc := d32(t)
			g := &rig2{r: r, sc: sc}
			if c.prep != nil {
				c.prep(g)
			}
			c.do(g)
			if l, f, _, _ := sc.labels(); l != c.label || f != c.full {
				t.Fatalf("on the undo list: %q / %q, want %q / %q", l, f, c.label, c.full)
			}
			sc.do("undo", "", nil).must(t)
			if _, _, l, f := sc.labels(); l != c.label || f != c.full {
				t.Fatalf("on the redo list: %q / %q, want %q / %q", l, f, c.label, c.full)
			}
			sc.redo(nil).must(t)
			if l, f, _, _ := sc.labels(); l != c.label || f != c.full {
				t.Fatalf("back on the undo list after the redo: %q / %q, want %q / %q", l, f, c.label, c.full)
			}
			sc.do("undo", "", nil).must(t)
			if _, _, l, f := sc.labels(); l != c.label || f != c.full {
				t.Fatalf("on the redo list again after undoing the redo: %q / %q, want %q / %q", l, f, c.label, c.full)
			}
			for _, w := range []string{"Undo: ", "Undone: ", "Redo: ", "Redone: "} {
				if s := w + c.label; strings.Contains(s, "  ") || strings.HasSuffix(s, " ") {
					t.Errorf("%q reads badly", s)
				}
			}
		})
	}
}

// A redo that is not exactly its step says what it will apply (decision
// 33, addendum), in the same form: A sets 30%, B 70%, A's confirmed undo
// replaces B's 70%, and the redo is "Porch set to 70%". Applied, the step
// back on the undo list is what the redo did.
func TestAnInexactRedoIsSaidAsWhatItApplies(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(t)
	b.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.7}).must(t)
	u := a.do("undo", "", map[string]any{"confirm": true}).must(t)
	if u.RedoLabel == nil || *u.RedoLabel != "Porch set to 70%" || u.RedoFull == nil || *u.RedoFull != "Porch set to 70%" {
		t.Fatalf("the reply's redo: %v / %v", u.RedoLabel, u.RedoFull)
	}
	if _, _, l, _ := a.labels(); l != "Porch set to 70%" {
		t.Fatalf("the mine topic's redo: %q", l)
	}
	d := a.redo(nil).must(t)
	if d.UndoLabel == nil || *d.UndoLabel != "Porch set to 70%" {
		t.Fatalf("after the redo, Undo: %v", d.UndoLabel)
	}
}

// Several parts in one step: looks of one kind said together, past two by
// their count, and past one kind the first and how many more; the full
// form names at most three.
func TestSeveralPartsAreSaidTogether(t *testing.T) {
	t.Parallel()
	on := func(look, where string) saidPart {
		return saidPart{verb: "put on", look: look, where: where, label: look + " put on", full: look + " put on " + where}
	}
	off := func(look, where string) saidPart {
		return saidPart{verb: "taken off", look: look, where: where, label: look + " taken off", full: look + " taken off " + where}
	}
	set := saidPart{label: "Porch set to 30%", full: "Porch set to 30%"}
	for _, c := range []struct {
		parts       []saidPart
		label, full string
	}{
		{[]saidPart{on("Red comet", "Porch")}, "Red comet put on", "Red comet put on Porch"},
		{[]saidPart{on("Red comet", "Porch"), on("Warm white", "Yard")}, "Red comet and Warm white put on", "Red comet on Porch and Warm white on Yard put on"},
		{[]saidPart{on("A", "Porch"), on("B", "Porch"), on("C", "Yard")}, "3 looks put on", "A on Porch, B on Porch and C on Yard put on"},
		{[]saidPart{on("A", "Porch"), on("B", "Yard"), off("C", "Shed")}, "2 looks put on and 1 more change", "A on Porch and B on Yard put on and C taken off Shed"},
		{[]saidPart{set, off("C", "Shed")}, "C taken off and 1 more change", "C taken off Shed and Porch set to 30%"},
		{nil, "A change that is already as it was", "A change that is already as it was"},
	} {
		if l, f := joinParts(c.parts); l != c.label || f != c.full {
			t.Errorf("%d parts: %q / %q, want %q / %q", len(c.parts), l, f, c.label, c.full)
		}
	}
}

// A controller's mark, said from its value (a step only a controller that
// is not answering can make, so read here from its item).
func TestAControllersMarkIsSaid(t *testing.T) {
	t.Parallel()
	r, _, _ := d32(t)
	u := r.uiOf()
	name := u.controllerName("awning")
	it := &valueItem{key: "mark/awning", before: false, after: true, text: "Take the mark off " + name}
	if p, _ := u.valuePart(it, sideDone, nil); p.label != name+" marked as expected off" {
		t.Errorf("marked: %q", p.label)
	}
	if p, _ := u.valuePart(it, sideToRedo, nil); p.label != name+" no longer marked as expected off" {
		t.Errorf("its inverse: %q", p.label)
	}
}

// Examples of long labels, with names at their limits (a look or show 60
// characters, a place, group or travel 40): two looks put on together,
// 132 characters; a saved look renamed, 129; a setting with a travel's
// name for its value, 117. They are examples, not a bound: a palette's
// name, which the config does not bound, can be a setting's value, and no
// name is ever cut on the server (E-words review 1, S2).
func TestLongLabelsWithNamesAtTheirLimits(t *testing.T) {
	t.Parallel()
	look := strings.Repeat("l", maxLookName)
	place := strings.Repeat("p", maxPlaceName)
	two, _ := joinParts([]saidPart{
		{verb: "put on", look: look, where: place, label: look + " put on", full: look + " put on " + place},
		{verb: "put on", look: look, where: place, label: look + " put on", full: look + " put on " + place},
	})
	if len(two) != 132 {
		t.Errorf("two looks put on: %d characters", len(two))
	}
	if n := len(look + " renamed " + look); n != 129 {
		t.Errorf("a rename: %d", n)
	}
	if n := len(look + " changed: " + settingLabel("mapping") + " " + strings.Repeat("t", maxTravelName)); n != 117 {
		t.Errorf("a setting with a travel: %d", n)
	}
}

// E-words review 1, M1 (the reviewer's schedule): an order's redo, when the
// confirmed undo replaced another hand's order, never names the original
// command's subject. Four travels made here, Alpha to Delta. A moves Alpha
// last; B moves Alpha back before Bravo, then Bravo last; A's confirmed
// undo puts the four back. Here the order was not listed before A's move,
// so what the redo puts back cannot be read as one move: it says the
// order changed, never "Alpha", in each direction.
func TestAnOrdersRedoNeverNamesWhatItDoesNotMove(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	for _, name := range []string{"Alpha", "Bravo", "Charlie", "Delta"} {
		b.do("travel.save", "", map[string]any{"name": name, "def": map[string]any{"kind": "axis", "angle": "90 deg"}}).must(t)
	}
	a.do("travel.move", "", map[string]any{"travel": "alpha", "before": ""}).must(t)
	b.do("travel.move", "", map[string]any{"travel": "alpha", "before": "bravo"}).must(t)
	b.do("travel.move", "", map[string]any{"travel": "bravo", "before": ""}).must(t)
	a.do("undo", "", map[string]any{"confirm": true}).must(t)
	if _, _, l, _ := a.labels(); l != "The order changed" {
		t.Fatalf("Redo: %q", l)
	}
	a.redo(nil).must(t)
	if l, _, _, _ := a.labels(); l != "The order changed" {
		t.Fatalf("Undo after the redo: %q", l)
	}
	a.do("undo", "", nil).must(t)
	if _, _, l, _ := a.labels(); l != "The order changed" {
		t.Fatalf("Redo again: %q", l)
	}
}

// The same with the order listed before A's move (B moved Delta first):
// the two orders show the one move the redo makes (Bravo and Charlie swap), and it says
// so; applied, its undo says so; undone again, the redo says so again.
func TestAnOrdersRedoNamesWhatItMoves(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	for _, name := range []string{"Alpha", "Bravo", "Charlie", "Delta"} {
		b.do("travel.save", "", map[string]any{"name": name, "def": map[string]any{"kind": "axis", "angle": "90 deg"}}).must(t)
	}
	b.do("travel.move", "", map[string]any{"travel": "delta", "before": "alpha"}).must(t)
	a.do("travel.move", "", map[string]any{"travel": "alpha", "before": ""}).must(t)
	b.do("travel.move", "", map[string]any{"travel": "alpha", "before": "bravo"}).must(t)
	b.do("travel.move", "", map[string]any{"travel": "bravo", "before": ""}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
	a.do("undo", "", map[string]any{"confirm": true}).must(t)
	// The redo swaps Bravo and Charlie: either one's move says it truly.
	one := func(l string) bool { return l == "Bravo moved in the list" || l == "Charlie moved in the list" }
	if _, _, l, f := a.labels(); !one(l) || f != l {
		t.Fatalf("Redo: %q / %q, want Bravo's or Charlie's move", l, f)
	}
	a.redo(nil).must(t)
	if l, _, _, _ := a.labels(); !one(l) {
		t.Fatalf("Undo after the redo: %q", l)
	}
	a.do("undo", "", nil).must(t)
	if _, _, l, _ := a.labels(); !one(l) {
		t.Fatalf("Redo again: %q", l)
	}
}

// The reviewer's second schedule: what the redo puts back is no single
// move (B moved two travels), so it says only that the order changed.
func TestAnOrdersRedoOfMoreThanOneMoveSaysTheOrderChanged(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	for _, name := range []string{"Alpha", "Bravo", "Charlie", "Delta"} {
		b.do("travel.save", "", map[string]any{"name": name, "def": map[string]any{"kind": "axis", "angle": "90 deg"}}).must(t)
	}
	a.do("travel.move", "", map[string]any{"travel": "alpha", "before": ""}).must(t)
	b.do("travel.move", "", map[string]any{"travel": "bravo", "before": ""}).must(t)
	a.do("undo", "", map[string]any{"confirm": true}).must(t)
	if _, _, l, _ := a.labels(); l != "The order changed" {
		t.Fatalf("Redo: %q, want The order changed", l)
	}
}

// Grouped moves (a drag of one list moving two places): the step says
// what the two orders show, never only the first thing moved.
func TestGroupedMovesAreSaidFromTheOrders(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	for _, m := range []map[string]any{{"place": "yard", "before": "shed"}, {"place": "shed", "before": "yard"}} {
		req := a.req("")
		req.Group = "drag"
		r.send("place.move", req, m).must(t)
	}
	if l, _, _, _ := a.labels(); l != "The order changed" {
		t.Fatalf("Undo: %q, want The order changed (two places moved)", l)
	}
}
