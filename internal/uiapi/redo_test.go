// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
)

// Decision 33: a redo is an ordinary step of the screen that undid. Each
// test runs on the manual clock with real commands through HTTP.

// redoTop is the screen's newest redo entry's id, as its mine topic would
// say it; "" for none.
func (sc *screen) redoTop() string {
	s := sc.sess()
	s.cmd.Lock()
	defer s.cmd.Unlock()
	if n := len(s.redos); n > 0 {
		return s.redos[n-1].id
	}
	return ""
}

// redo sends redo naming the screen's newest redo entry.
func (sc *screen) redo(fields map[string]any) answer {
	sc.r.t.Helper()
	out := map[string]any{"step": sc.redoTop()}
	for k, v := range fields {
		out[k] = v
	}
	return sc.do("redo", "", out)
}

// fp is a reading of something a step changes, to compare.
func fp(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// houseFP is the house: each look's id, what it shows and where, and the
// dimmers.
func houseFP(t *testing.T, r *rig) string {
	type look struct {
		ID, Effect, Preset string
		Params             map[string]any
		Targets, Except    []string
	}
	var looks []look
	for _, l := range r.a.Stack.List() {
		looks = append(looks, look{l.ID, l.Effect, l.Preset, l.Params, l.Targets, l.Except})
	}
	return fp(t, struct {
		Looks  []look
		Levels any
	}{looks, r.a.Brightness()})
}

// Every kind of step: done, undone, redone, undone again. The redo leaves
// what the step left; the undo after it leaves what was before the step,
// and Undo then offers the step again.
func TestRedoRestoresEveryKindOfStep(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		prep func(r *rig, sc *screen) string // returns a look id when it puts one on
		do   func(r *rig, sc *screen, id string)
		read func(t *testing.T, r *rig) string
	}{
		{"a look's settings", func(r *rig, sc *screen) string { return r.push("porch", "#ff0000") },
			func(r *rig, sc *screen, id string) {
				sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(r.t)
			}, houseFP},
		{"a look put on", nil, func(r *rig, sc *screen, _ string) {
			sc.do("quick_light", "", map[string]any{"color": "white", "place": "porch"}).must(r.t)
		}, houseFP},
		{"a look taken off", func(r *rig, sc *screen) string { return r.push("porch", "#ff0000") },
			func(r *rig, sc *screen, id string) { sc.do("look.take_off", "", map[string]any{"look": id}).must(r.t) }, houseFP},
		// The middle of three: houseFP lists the looks in their order, so
		// each step's look goes back between the same two (its order key).
		{"a look's order", func(r *rig, sc *screen) string {
			r.push("porch", "#ff0000")
			id := r.push("porch", "#00ff00")
			r.push("porch", "#0000ff")
			return id
		}, func(r *rig, sc *screen, id string) { sc.do("look.take_off", "", map[string]any{"look": id}).must(r.t) }, houseFP},
		{"a dimmer", nil, func(r *rig, sc *screen, _ string) {
			sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(r.t)
		}, houseFP},
		{"the library", nil, func(r *rig, sc *screen, _ string) {
			sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(r.t)
		}, func(t *testing.T, r *rig) string { p, _ := r.a.Current().Config.Preset("glitter"); return fp(t, p) }},
		{"a place", nil, func(r *rig, sc *screen, _ string) {
			sc.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(r.t)
		}, func(t *testing.T, r *rig) string { return r.a.PlaceWord("yard") }},
		{"a travel", nil, func(r *rig, sc *screen, _ string) {
			sc.do("travel.rename", "", map[string]any{"travel": "front-sweep", "name": "Sweep"}).must(r.t)
		}, func(t *testing.T, r *rig) string { return siteTravel(r.site(), t, "front-sweep").Name }},
		// WP16: a path moved on Travel paths (this screen's draft) and saved, ending the draft.
		{"a moved path's save", nil, func(r *rig, sc *screen, _ string) {
			t := siteTravel(r.site(), r.t, "front-sweep")
			def := t.Def
			def["origin"] = "gate-w"
			r.send("travel.draft", sc.req(""), map[string]any{"travel": "front-sweep", "def": def, "version": t.Version}).must(r.t)
			sc.yes("travel.save", "", map[string]any{"travel": "front-sweep", "def": def, "version": t.Version, "ends": "front-sweep"}).must(r.t)
		}, func(t *testing.T, r *rig) string { return fp(t, siteTravel(r.site(), t, "front-sweep").Def) }},
		{"the schedule", nil, func(r *rig, sc *screen, _ string) {
			sc.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}).must(r.t)
		}, func(t *testing.T, r *rig) string { return fp(t, r.uiOf().published().doc.Entries) }},
		{"the location", nil, func(r *rig, sc *screen, _ string) {
			sc.do("schedule.locate", "", map[string]any{"location": map[string]any{"latitude": 50, "longitude": 4, "time_zone": "Europe/Amsterdam"}}).must(r.t)
		}, func(t *testing.T, r *rig) string { return fp(t, r.uiOf().published().doc.Location) }},
		{"a show's save", func(r *rig, sc *screen) string {
			sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(r.t)
			return ""
		}, func(r *rig, sc *screen, _ string) { sc.do("show.save", "", sc.saving("evening", "")).must(r.t) },
			func(t *testing.T, r *rig) string {
				s, ok := r.a.Current().Config.SavedShow("evening")
				if !ok {
					return "none"
				}
				return fp(t, s) // the whole show, as kept
			}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
			sc := r.screen("A")
			id := ""
			if c.prep != nil {
				id = c.prep(r, sc)
			}
			before := c.read(t, r)
			c.do(r, sc, id)
			after := c.read(t, r)
			if after == before {
				t.Fatal("the step changed nothing: the test reads the wrong thing")
			}
			if sc.redoTop() != "" {
				t.Fatal("a redo offered before any undo")
			}
			sc.do("undo", "", nil).must(t)
			if got := c.read(t, r); got != before {
				t.Fatalf("undone: %s, want %s", got, before)
			}
			redo := sc.redo(nil).must(t)
			if got := c.read(t, r); got != after {
				t.Fatalf("redone: %s, want %s", got, after)
			}
			if redo.UndoStep == nil || redo.Redo != nil {
				t.Fatalf("after the redo: Undo %v, Redo %v", redo.Undo, redo.Redo)
			}
			sc.do("undo", "", nil).must(t)
			if got := c.read(t, r); got != before {
				t.Fatalf("undone again: %s, want %s", got, before)
			}
		})
	}
}

// The redo's words: what the undone step's command said it did, and the
// mine topic says it, then that there is none.
func TestRedoSaysWhatItPutsBack(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	sc.watchMine("mine")
	sc.do("quick_light", "", map[string]any{"color": "white", "place": "porch"}).must(t)
	u := sc.do("undo", "", nil).must(t)
	m := sc.mineAt(u.V, "the redo in the mine topic", func(m *Mine) bool { return m.Redo != nil })
	if m.RedoStep == nil || *m.RedoStep != sc.redoTop() || u.Redo == nil || *u.Redo != *m.Redo {
		t.Fatalf("the redo said: reply %v, mine %v %v", u.Redo, m.Redo, m.RedoStep)
	}
	if *m.Redo == "" || (*m.Redo)[0] < 'A' || (*m.Redo)[0] > 'Z' {
		t.Fatalf("the redo's words: %q", *m.Redo)
	}
	t.Logf("Redo: %s", *m.Redo)
	d := sc.redo(nil).must(t)
	sc.mineAt(d.V, "no redo", func(m *Mine) bool { return m.Redo == nil && m.RedoStep == nil })
	_ = r
}

// Another source changes what the redo covers between the undo and the
// redo: the redo asks first, in the words an undo uses; not confirmed it
// changes nothing and stays offered; confirmed it puts back what was
// undone, over the other change.
func TestARedoOverAnotherHandsChangeAsksFirst(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	a.do("undo", "", nil).must(t)
	b := r.screen("B")
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#ffffff"}}).must(t)
	asked := a.redo(nil)
	asked.refused(t, "needs_confirm")
	if l, _ := r.a.Stack.Get(id); l.Params["color"] != "#ffffff" || a.redoTop() == "" {
		t.Fatalf("an unconfirmed redo changed something: %v, entry %q", l.Params["color"], a.redoTop())
	}
	t.Logf("asks: %s / %s", asked.err.Text, asked.err.Fix)
	a.redo(map[string]any{"confirm": true}).must(t)
	if l, _ := r.a.Stack.Get(id); l.Params["color"] != "#00ff00" {
		t.Fatalf("the confirmed redo left %v", l.Params["color"])
	}
}

// This screen's next change of its own leaves nothing to redo; another
// screen's change does not.
func TestThisScreensNextChangeLeavesNoRedo(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	id := r.push("porch", "#ff0000")
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	a.do("undo", "", nil).must(t)
	b.do("dimmer.set", "", map[string]any{"zone": "front", "level": 0.5}).must(t)
	if a.redoTop() == "" {
		t.Fatal("another screen's change took A's redo")
	}
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.5}).must(t)
	if a.redoTop() != "" {
		t.Fatal("A's own change left a redo")
	}
	a.do("redo", "", map[string]any{"step": "1"}).refused(t, "nothing_to_redo")
}

// Two undos give two redos, put back in the reverse order; a redo then an
// undo takes it back again.
func TestTwoUndosTwoRedosAndRedoThenUndo(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	id := r.push("porch", "#ff0000")
	color := func() any { l, _ := r.a.Stack.Get(id); return l.Params["color"] }
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}}).must(t)
	sc.do("undo", "", nil).must(t)
	sc.do("undo", "", nil).must(t)
	if color() != "#ff0000" {
		t.Fatalf("two undos: %v", color())
	}
	sc.redo(nil).must(t)
	if color() != "#00ff00" {
		t.Fatalf("the first redo: %v, want the first change back", color())
	}
	sc.redo(nil).must(t)
	if color() != "#0000ff" {
		t.Fatalf("the second redo: %v", color())
	}
	sc.do("undo", "", nil).must(t)
	if color() != "#00ff00" {
		t.Fatalf("an undo after the redo: %v", color())
	}
}

// A redo names the entry the screen showed (decision 19): another is
// refused, changing nothing.
func TestARedoNamingAnotherEntryIsRefused(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	id := r.push("porch", "#ff0000")
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	sc.do("undo", "", nil).must(t)
	shown := sc.redoTop()
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	sc.do("undo", "", nil).must(t) // another entry now
	sc.do("redo", "", map[string]any{"step": shown}).refused(t, "changed")
	if l, _ := r.a.Stack.Get(id); l.Params["color"] != "#ff0000" {
		t.Fatalf("a refused redo changed the look: %v", l.Params["color"])
	}
}

// Two screens, each with its own redo: one's undo and redo never touch
// the other's.
func TestTwoScreensEachHaveTheirOwnRedo(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(t)
	b.do("dimmer.set", "", map[string]any{"zone": "front", "level": 0.4}).must(t)
	a.do("undo", "", nil).must(t)
	b.do("undo", "", nil).must(t)
	a.redo(nil).must(t)
	if r.level("porch") != 0.3 || r.level("front") != 1 || b.redoTop() == "" {
		t.Fatalf("A's redo: porch %v, shed %v, B's entry %q", r.level("porch"), r.level("front"), b.redoTop())
	}
	b.redo(nil).must(t)
	if r.level("front") != 0.4 {
		t.Fatalf("B's redo: shed %v", r.level("front"))
	}
}

// A kept file's step across a reload between the undo and the redo: a hand
// edit of places.yaml read by the reload marks the entry, so the redo asks;
// confirmed, it puts back the renamed place and the hand edit stays.
func TestARedoOfAKeptFileAcrossAReload(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	sc.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(t)
	sc.do("undo", "", nil).must(t)
	// By hand: another place's name, then a reload.
	path := r.dataFile(config.PlacesFileName)
	f, err := config.DecodePlacesFile(readOr(path))
	if err != nil {
		t.Fatal(err)
	}
	pl := f.Places
	if pl.Names == nil {
		pl.Names = map[string]string{}
	}
	pl.Names["porch"] = "Tool shed"
	b, err := config.EncodePlacesFile(pl)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, string(b))
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	sc.redo(nil).refused(t, "needs_confirm")
	sc.redo(map[string]any{"confirm": true}).must(t)
	if r.a.PlaceWord("yard") != "Garden" || r.a.PlaceWord("porch") != "Tool shed" {
		t.Fatalf("after the redo: yard %q, porch %q", r.a.PlaceWord("yard"), r.a.PlaceWord("porch"))
	}
}

// A manual rig's command clock stands still (E-redo review 1, M2): a
// command held past its freshness deadline by a slow goroutine is still
// done, so no test on the manual clock fails because the machine was
// busy. The hold is real time, longer than a command may live.
func TestASlowCommandOnTheManualClockIsNotStale(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	id := r.push("porch", "#ff0000")
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	hold := func(name string) {
		if name == "undo" {
			time.Sleep(commandMaxAge + 100*time.Millisecond)
		}
	}
	r.uiOf().hooks.committing.Store(&hold)
	defer r.uiOf().hooks.committing.Store(nil)
	sc.do("undo", "", nil).must(t)
}
