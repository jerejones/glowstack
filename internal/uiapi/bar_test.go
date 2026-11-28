// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"maps"
	"testing"
)

// Decision 30: the command bar's try-on is one item ("b") per screen, set
// whole by tryon.bar, ordered as a whole by seq against the bar's own
// presses and the try-on's marks (decision 28). Each test sends requests
// whose seqs are fixed when they are made (sc.req), in the order it
// chooses, on the manual clock (d28's rig: looks a on porch, b on shed).

func onPlace(place string) map[string]any {
	return map[string]any{"targets": []string{place}, "except": []string{}}
}

func barLook(look, place string) map[string]any {
	return map[string]any{"look": look, "place": onPlace(place)}
}

var barNone = map[string]any{"none": true}

// barItem is the bar's look as the server holds it: its saved look (or quick light's name), its place, the seq of the
// press that wrote it, and its index among the try-on's items; "" and -1 when there is none.
func barItem(sc *screen, u *ui) (what string, seq uint64, at int) {
	t := u.sessions.get(sc.session.Session).try.Load()
	if t == nil {
		return "", 0, -1
	}
	for i, it := range t.load().items {
		if it.key == barKey {
			if !it.bar {
				panic("the bar's key on an item not marked the bar's")
			}
			name := it.layer.Preset
			if name == "" {
				name = it.layer.Name
			}
			return name + " on " + it.layer.Target, it.seq, i
		}
	}
	return "", 0, -1
}

func keys(sc *screen, u *ui) []string {
	t := u.sessions.get(sc.session.Session).try.Load()
	var out []string
	if t != nil {
		for _, it := range t.load().items {
			out = append(out, it.key)
		}
	}
	return out
}

func TestBarSetsItsOneLookBesideTheOthersAndNoneTakesOnlyIt(t *testing.T) {
	t.Parallel()
	r, u, sc, a, _ := d28(t)
	sc.do("tryon.change", "", colored(a, "#0000ff")).must(t) // a row's edit
	sc.do("tryon.add", "", map[string]any{"pattern": "solid"}).must(t)
	others := tried(sc, u)
	house := r.a.Stack.Version()

	set := sc.req("")
	reply := r.send("tryon.bar", set, barLook("warm-white", "porch")).must(t)
	if reply.Item != barKey || reply.Undo != nil || reply.Skipped || reply.Why != nil {
		t.Fatalf("the first set: %+v", reply)
	}
	what, seq, at := barItem(sc, u)
	if what != "warm-white on porch" || seq != set.Seq || at != 2 {
		t.Fatalf("appended after the others: %q seq %d at %d (pressed %d)", what, seq, at, set.Seq)
	}
	seed := u.sessions.get(sc.session.Session).try.Load().load().items[at].layer.Seed

	// The next reading replaces it in place; the same look keeps its seed.
	again := sc.req("")
	r.send("tryon.bar", again, barLook("warm-white", "shed")).must(t)
	what, seq, at = barItem(sc, u)
	if what != "warm-white on shed" || seq != again.Seq || at != 2 {
		t.Fatalf("replaced in place: %q seq %d at %d", what, seq, at)
	}
	if s := u.sessions.get(sc.session.Session).try.Load().load().items[at].layer.Seed; s != seed {
		t.Error("the same look took a new seed")
	}
	r.send("tryon.bar", sc.req(""), barLook("glitter", "shed")).must(t)
	if what, _, at = barItem(sc, u); what != "glitter on shed" || at != 2 {
		t.Fatalf("another look, the same place: %q at %d", what, at)
	}
	if got := tried(sc, u); got["e"+a] != others["e"+a] || got["t1"] != others["t1"] {
		t.Fatalf("the others changed: %v, were %v", got, others)
	}

	// None takes away the bar's look and nothing else.
	r.send("tryon.bar", sc.req(""), barNone).must(t)
	if got := tried(sc, u); !maps.Equal(got, others) {
		t.Fatalf("after none: %v, want %v", got, others)
	}
	if r.a.Stack.Version() != house {
		t.Error("the house changed")
	}
}

// The crossings: a press older than the bar's last press or than a mark arrives after it and changes nothing.
func TestBarOlderPressesArrivingLateChangeNothing(t *testing.T) {
	t.Parallel()
	t.Run("set 5 then set 4", func(t *testing.T) {
		t.Parallel()
		r, u, sc, _, _ := d28(t)
		older, newer := sc.req(""), sc.req("")
		r.send("tryon.bar", newer, barLook("glitter", "shed")).must(t)
		late := r.send("tryon.bar", older, barLook("warm-white", "porch")).must(t)
		if !late.Skipped {
			t.Errorf("the older set: %+v, want skipped", late)
		}
		if what, seq, _ := barItem(sc, u); what != "glitter on shed" || seq != newer.Seq {
			t.Fatalf("the newer stands: %q seq %d", what, seq)
		}
	})
	t.Run("none 6 then set 5", func(t *testing.T) {
		t.Parallel()
		r, u, sc, _, _ := d28(t)
		r.send("tryon.bar", sc.req(""), barLook("glitter", "shed")).must(t)
		set, none := sc.req(""), sc.req("")
		r.send("tryon.bar", none, barNone).must(t)
		if late := r.send("tryon.bar", set, barLook("warm-white", "porch")).must(t); !late.Skipped {
			t.Errorf("the set pressed before the close: %+v", late)
		}
		if what, _, _ := barItem(sc, u); what != "" {
			t.Fatalf("brought back after the close: %q", what)
		}
	})
	t.Run("none on an empty slot, then an older set", func(t *testing.T) {
		t.Parallel()
		r, u, sc, _, _ := d28(t)
		set, none := sc.req(""), sc.req("")
		r.send("tryon.bar", none, barNone).must(t)
		r.send("tryon.bar", set, barLook("warm-white", "porch")).must(t)
		if got := keys(sc, u); len(got) != 0 {
			t.Fatalf("made after a close it was pressed before: %v", got)
		}
	})
	t.Run("a drop of the bar's look, then an older set", func(t *testing.T) {
		t.Parallel()
		r, u, sc, _, _ := d28(t)
		r.send("tryon.add", sc.req(""), map[string]any{"pattern": "solid"}).must(t)
		r.send("tryon.bar", sc.req(""), barLook("glitter", "shed")).must(t)
		set, drop := sc.req(""), sc.req("")
		r.send("tryon.drop", drop, map[string]any{"item": barKey}).must(t)
		r.send("tryon.bar", set, barLook("warm-white", "porch")).must(t)
		if got := keys(sc, u); len(got) != 1 || got[0] != "t1" {
			t.Fatalf("after the drop: %v", got)
		}
	})
	for _, end := range []string{"a Discard", "a Put on", "a replacing start"} {
		t.Run("a set pressed before "+end, func(t *testing.T) {
			t.Parallel()
			r, u, sc, _, _ := d28(t)
			sc.watchMine("mine")
			made := r.send("tryon.add", sc.req(""), map[string]any{"pattern": "solid"}).must(t)
			set, ending := sc.req(""), sc.req("")
			switch end {
			case "a Discard":
				r.send("tryon.clear", ending, nil).must(t)
			case "a Put on":
				m := sc.mineAt(made.V, "the try-on", func(m *Mine) bool { return m.TryOn != nil })
				r.send("tryon.put_on", ending, map[string]any{"expect": m.TryOn.Version}).must(t)
			case "a replacing start":
				r.send("tryon.start", ending, map[string]any{"look": "warm-white"}).must(t)
			}
			was := keys(sc, u)
			if late := r.send("tryon.bar", set, barLook("warm-white", "porch")).must(t); !late.Skipped {
				t.Errorf("%s: the older set %+v, want skipped", end, late)
			}
			if got := keys(sc, u); len(got) != len(was) {
				t.Fatalf("%s: the try-on was %v, is %v", end, was, got)
			}
		})
	}
	t.Run("a set pressed after a Discard makes it again", func(t *testing.T) {
		t.Parallel()
		r, u, sc, _, _ := d28(t)
		r.send("tryon.clear", sc.req(""), nil).must(t)
		r.send("tryon.bar", sc.req(""), barLook("warm-white", "porch")).must(t)
		if what, _, _ := barItem(sc, u); what != "warm-white on porch" {
			t.Fatalf("after: %q", what)
		}
	})
}

// The cap counts the bar's look only when it is not there yet.
func TestBarTheCapOnInsertNotOnReplace(t *testing.T) {
	t.Parallel()
	r, u, sc, _, _ := d28(t)
	for range maxTryLooks - 1 {
		sc.do("tryon.add", "", map[string]any{"pattern": "solid"}).must(t)
	}
	r.send("tryon.bar", sc.req(""), barLook("warm-white", "porch")).must(t) // the twelfth
	if what, _, _ := barItem(sc, u); what == "" {
		t.Fatal("the bar's look at eleven others")
	}
	r.send("tryon.bar", sc.req(""), barLook("glitter", "shed")).must(t)
	if what, _, _ := barItem(sc, u); what != "glitter on shed" {
		t.Fatalf("replaced at the cap: %q", what)
	}
	// Full without it: answered done with why, nothing staged, its seq kept.
	r.send("tryon.bar", sc.req(""), barNone).must(t)
	sc.do("tryon.add", "", map[string]any{"pattern": "solid"}).must(t)
	full, older := sc.req(""), sc.req("")
	older.Seq, full.Seq = full.Seq, older.Seq
	reply := r.send("tryon.bar", full, barLook("warm-white", "porch")).must(t)
	if reply.Why == nil || reply.Why.Code != "too_many" || reply.Item != "" {
		t.Fatalf("at the cap: %+v", reply)
	}
	if late := r.send("tryon.bar", older, barLook("glitter", "shed")).must(t); !late.Skipped {
		t.Errorf("an older set after the refused one: %+v", late)
	}
	if len(keys(sc, u)) != maxTryLooks {
		t.Fatalf("the try-on: %v", keys(sc, u))
	}
}

// A reading that cannot be tried on takes the bar's look away, says why and keeps the order; a malformed one changes
// nothing and records nothing.
func TestBarWhatCannotBeTriedOn(t *testing.T) {
	t.Parallel()
	r, u, sc, _, _ := d28(t)
	r.send("tryon.bar", sc.req(""), barLook("warm-white", "porch")).must(t)
	gone := r.send("tryon.bar", sc.req(""), barLook("no-such-look", "porch")).must(t)
	if gone.Why == nil || gone.Why.Code != "not_found" || gone.Item != "" {
		t.Fatalf("a look that is gone: %+v", gone)
	}
	if what, _, _ := barItem(sc, u); what != "" {
		t.Fatalf("an older picture under the newer reading: %q", what)
	}
	nowhere := r.send("tryon.bar", sc.req(""), barLook("warm-white", "no-such-place")).must(t)
	if nowhere.Why == nil || nowhere.Why.Code != "not_found" {
		t.Fatalf("a place that is not one: %+v", nowhere)
	}
	r.send("tryon.bar", sc.req(""), barLook("warm-white", "porch")).must(t)
	older, bad := sc.req(""), sc.req("")
	r.send("tryon.bar", bad, map[string]any{"look": "warm-white", "quick": "white"}).refused(t, "bad_request")
	r.send("tryon.bar", bad, map[string]any{"quick": "purple"}).refused(t, "bad_request")
	if what, _, _ := barItem(sc, u); what != "warm-white on porch" {
		t.Fatalf("a malformed press changed it: %q", what)
	}
	// It recorded no order: an older press still applies.
	if late := r.send("tryon.bar", older, barLook("glitter", "shed")).must(t); late.Skipped {
		t.Fatal("the malformed press kept an order")
	}
}

// A quick light is tried on as the look quick_light puts on, and goes on by Put on as one step with a row's edit, in
// the stack's order: the edit in place, the new look on top.
func TestBarAQuickLightAndAnEditGoOnAsOneStep(t *testing.T) {
	t.Parallel()
	r, u, sc, a, _ := d28(t)
	sc.watchMine("mine")
	sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
	set := r.send("tryon.bar", sc.req(""), map[string]any{"quick": "white", "place": onPlace("porch"), "lifetime": map[string]any{"for": "10 min"}}).must(t)
	if what, _, _ := barItem(sc, u); what != "White on porch" {
		t.Fatalf("the quick light tried on: %q", what)
	}
	m := sc.mineAt(set.V, "the bar's look", func(m *Mine) bool {
		return m.TryOn != nil && len(m.TryOn.Looks) == 2 && m.TryOn.Looks[1].Bar && m.TryOn.Looks[1].Seq != 0
	})
	steps := len(sc.do("tryon.put_on", "", map[string]any{"expect": m.TryOn.Version}).must(t).IDs)
	if steps != 2 {
		t.Fatalf("Put on changed %d looks", steps)
	}
	list := r.a.Stack.List()
	top := list[0]
	if top.Name != "White" || top.Effect != "solid" || top.Params["color"] != "#ffffff" || top.Lifetime.For.Seconds() != 600 {
		t.Fatalf("on top: %+v", top)
	}
	if l, _ := r.a.Stack.Get(a); l.Params["color"] != "#0000ff" {
		t.Errorf("the edit: %v", l.Params["color"])
	}
	// One step for Undo takes both back.
	sc.do("undo", "", map[string]any{"step": *sc.do("tryon.clear", "", nil).must(t).UndoStep}).must(t)
	if l, _ := r.a.Stack.Get(a); l.Params["color"] != "#ff0000" {
		t.Errorf("after one Undo the edit is %v", l.Params["color"])
	}
	if _, ok := r.a.Stack.Get(top.ID); ok {
		t.Error("after one Undo White is still on")
	}
}

// Another screen's bar is its own.
func TestBarASecondScreenIsUntouched(t *testing.T) {
	t.Parallel()
	r, u, sc, _, _ := d28(t)
	other := r.screen("other")
	other.do("tryon.add", "", map[string]any{"pattern": "solid"}).must(t)
	r.send("tryon.bar", sc.req(""), barLook("warm-white", "porch")).must(t)
	r.send("tryon.bar", sc.req(""), barNone).must(t)
	if got := keys(other, u); len(got) != 1 || got[0] != "t1" {
		t.Fatalf("the other screen's try-on: %v", got)
	}
	if what, _, _ := barItem(other, u); what != "" {
		t.Fatal("a bar look on the other screen")
	}
}

// Review 1, M1, as crossings: a Put on names the version shown, so one pressed before the bar's look was replaced is
// refused, and nothing goes on.
func TestBarAPutOnPressedBeforeAReplacementIsRefused(t *testing.T) {
	t.Parallel()
	r, _, sc, _, _ := d28(t)
	sc.watchMine("mine")
	shown := r.send("tryon.bar", sc.req(""), barLook("warm-white", "porch")).must(t)
	m := sc.mineAt(shown.V, "the bar's look", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	put, replace := sc.req(""), sc.req("")
	r.send("tryon.bar", replace, barLook("glitter", "shed")).must(t)
	house := r.a.Stack.Version()
	r.send("tryon.put_on", put, map[string]any{"expect": m.TryOn.Version}).refused(t, "changed")
	if r.a.Stack.Version() != house {
		t.Fatal("something went on")
	}
	// And a replacing start pressed by another of this screen's hands, then a Put on naming the bar's version: refused.
	m = sc.mineAt(0, "the replacement", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Look == "glitter" })
	r.send("tryon.start", sc.req(""), map[string]any{"look": "warm-white"}).must(t)
	r.send("tryon.put_on", sc.req(""), map[string]any{"expect": m.TryOn.Version}).refused(t, "changed")
	if r.a.Stack.Version() != house {
		t.Fatal("the start's look went on")
	}
}

// What the server does if the crossing the marks do not cover is forced (WP8 review 5): a Discard pressed, then a
// bar set pressed while it is unanswered, the set arriving first. The older clear removes the newer set's look, and
// a Put on of the version shown before is refused, so nothing unseen goes on. One screen does not produce this
// crossing: the bar's sets are under the one hold (app/lock.ts; studio/useBarTry.ts and its table), so no set is
// sent while an end of the screen's is unanswered, and the reading goes once after it (WP10 review 2, M2).
func TestBarAnOlderClearArrivingAfterANewerSetRemovesItAndNothingCanGoOn(t *testing.T) {
	t.Parallel()
	r, u, sc, _, _ := d28(t)
	sc.watchMine("mine")
	clear, set := sc.req(""), sc.req("")
	made := r.send("tryon.bar", set, barLook("warm-white", "porch")).must(t)
	m := sc.mineAt(made.V, "the bar's look", func(m *Mine) bool {
		return m.TryOn != nil && len(m.TryOn.Looks) == 1 && m.TryOn.Looks[0].Seq == set.Seq
	})
	r.send("tryon.clear", clear, nil).must(t)
	if what, _, _ := barItem(sc, u); what != "" {
		t.Fatalf("the older clear left %q", what)
	}
	after := sc.mineAt(0, "the clear", func(m *Mine) bool { return m.TryOn == nil || len(m.TryOn.Looks) == 0 })
	if after.TryOn != nil {
		for _, l := range after.TryOn.Looks {
			if l.Bar && l.Seq == set.Seq {
				t.Fatal("the slot still says it was written by the newest press")
			}
		}
	}
	house := r.a.Stack.Version()
	r.send("tryon.put_on", sc.req(""), map[string]any{"expect": m.TryOn.Version}).refused(t, "changed")
	if r.a.Stack.Version() != house {
		t.Fatal("something went on")
	}
}
