// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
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
	const want = "Change Solid on Porch: Color blue"
	if got := redoSaid(t, a, u); got != want {
		t.Fatalf("redo offered as %q, want %q", got, want)
	}
	if d := a.redo(nil).must(t); d.Text != "Phone 1 redid: "+names.LowerFirst(want) {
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
	if d := a.redo(nil).must(t); d.Text != "Phone 1 redid: "+names.LowerFirst(want) {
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

// S1: a saved look's, a show's and the schedule's steps register inside
// their write, before their reply is made. Each keeps its command's words
// all the same, and its redo, exactly the step, says them.
func TestAKeptFilesRedoSaysItsCommandsWords(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		kind, want string
		do         func(a *screen) CommandReply
	}{
		{"library", "Renamed Glitter Sparkles", func(a *screen) CommandReply {
			return a.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t)
		}},
		{"schedule", "Added the timed Aurora drift on Porch", func(a *screen) CommandReply {
			return a.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}).must(t)
		}},
		{"show", "Saved Evening", func(a *screen) CommandReply {
			a.do("show.set", "", a.of("evening", map[string]any{"speed": 2.0})).must(t)
			return a.do("show.save", "", a.saving("evening", "")).must(t)
		}},
	} {
		t.Run(c.kind, func(t *testing.T) {
			_, _, a := d32(t)
			did := c.do(a)
			u := a.do("undo", "", nil).must(t)
			if got := redoSaid(t, a, u); got != c.want {
				t.Fatalf("after %q, redo offered as %q, want %q", did.Text, got, c.want)
			}
			if d := a.redo(nil).must(t); d.Text != "Phone 1 redid: "+names.LowerFirst(c.want) {
				t.Fatalf("redo said %q", d.Text)
			}
		})
	}
}

// The saved look's own entry edited by hand and reloaded after the undo:
// the redo asks, and the question says what it would put back over the
// hand edit; confirmed, it does.
func TestARedoOfASavedLookOverAHandEditSaysWhatItPutsBack(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t)
	a.do("undo", "", nil).must(t)
	orig, _ := r.a.Current().Config.Preset("glitter")
	p := *orig
	p.Name = "Hand edit"
	data, err := config.EncodePresetsFile(&config.PresetsFile{Schema: 1, Presets: []config.Preset{p}})
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, r.dataFile(config.SavedPresetsFileName), string(data))
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	asked := a.redo(nil)
	asked.refused(t, "needs_confirm")
	if want := "Since your undo, the config was reloaded. Redo puts back what you undid (renamed Glitter Sparkles) over that."; asked.err.Text != want {
		t.Fatalf("asked %q, want %q", asked.err.Text, want)
	}
	if cur, _ := r.a.Current().Config.Preset("glitter"); cur.Name != "Hand edit" {
		t.Fatalf("an unconfirmed redo wrote %q", cur.Name)
	}
	a.redo(map[string]any{"confirm": true}).must(t)
	if cur, _ := r.a.Current().Config.Preset("glitter"); cur.Name != "Sparkles" {
		t.Fatalf("the confirmed redo left %q", cur.Name)
	}
}

// A place renamed by A, then by B; A's confirmed undo puts A's old name
// back over B's. The redo puts back B's name, which the place had when A
// undid, and says so: A's words, and what they differ by.
func TestARedoOfAPlaceOverAnotherHandSaysWhatItPutsBack(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	a.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(t)
	b.do("place.rename", "", map[string]any{"place": "yard", "name": "Lawn"}).must(t)
	u := a.do("undo", "", map[string]any{"confirm": true}).must(t)
	got := redoSaid(t, a, u)
	if want := "Renamed Yard to Garden, as it was when you undid it: named Lawn, after B renamed Garden"; got != want {
		t.Fatalf("redo offered as %q, want %q", got, want)
	}
	a.redo(nil).must(t)
	if n := r.a.Current().Config.Places.Names["yard"]; n != "Lawn" {
		t.Fatalf("redo named it %q, want B's Lawn", n)
	}
}

// S2: a redo the schedule refuses says Redo. A full schedule less one: A
// adds a timed look and undoes it; B adds another, filling it; A's redo
// would leave more than a schedule holds, and is refused as a redo.
func TestARefusedScheduleRedoSaysRedo(t *testing.T) {
	t.Parallel()
	var es []schedule.Entry
	for i := range schedule.MaxEntries - 1 {
		es = append(es, timed("e"+string(rune('a'+i/26))+string(rune('a'+i%26)), "aurora-drift", "porch", "18:00", "1 h"))
	}
	s := newSchedRig(t, time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t)), docOf(&fictionalSite, es...), rigOptions{})
	a, b := s.screen("A"), s.screen("B")
	a.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "19:00", "1 h"))}).must(t)
	a.do("undo", "", nil).must(t)
	b.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "20:00", "1 h"))}).must(t)
	rep := a.redo(nil)
	rep.refused(t, "cannot_redo")
	if !strings.HasPrefix(rep.err.Text, "Redo would leave a schedule Glowstack can't load (") || !strings.HasSuffix(rep.err.Text, "), so nothing was put back.") {
		t.Fatalf("refused as %q", rep.err.Text)
	}
	if n := len(s.file().Entries); n != schedule.MaxEntries {
		t.Fatalf("%d timed looks", n)
	}
	if a.redoTop() == "" {
		t.Fatal("a refused redo let go of its entry")
	}
}

// A place's redo while places.yaml doesn't load is refused as a redo, with
// the code an undo has there.
func TestARefusedPlacesRedoSaysRedo(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	a.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(t)
	a.do("undo", "", nil).must(t)
	writeFile(t, r.placesFile(), "names: [\n")
	r.do("POST", r.url+"/api/v1/reload", nil, nil)
	if r.a.Current().Config.PlacesErr == nil {
		t.Fatal("places.yaml still loads")
	}
	a.redo(nil).refused(t, "needs_confirm") // the reload marked it
	rep := a.redo(map[string]any{"confirm": true})
	rep.refused(t, "places_unreadable")
	if !strings.Contains(rep.err.Text, "so nothing was put back") || strings.Contains(rep.err.Text, "taken back") {
		t.Fatalf("refused as %q", rep.err.Text)
	}
}

// N1 (the reviewer's probe, kept). A redo's marks are registered before
// the house's locks are let go: an API change made the moment they are
// (App.OnHeld, after the stack's commit unlocks), before the undo has
// returned, marks the redo entry, so the redo asks. (Plant: the house's
// marks registered after App.Change returns; the redo applies over it.)
func TestARedoEntryIsMarkedFromTheUndosCommit(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	id := r.push("porch", "#ff0000")
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	var tell func()
	r.a.OnHeld(func(time.Duration) {
		r.a.OnHeld(nil)
		tx := r.a.Stack.Begin()
		if _, _, err := tx.Edit(journal.API, id, func(l *stack.Layer) { l.Params["color"] = "#0000ff" }); err != nil {
			t.Error(err)
		}
		var err error
		if tell, err = tx.Commit(nil); err != nil {
			t.Error(err)
		}
	})
	a.do("undo", "", nil).must(t)
	tell()
	a.redo(nil).refused(t, "needs_confirm")
}

// N1. A session evicted while its redo is on its way: the house's redo is
// refused no_session and changes nothing; a kept file's, already written,
// is done, and the session that comes back has neither list. Neither
// leaves a mark registered.
func TestAnEvictionDuringARedo(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name string
		do   func(a *screen)
		read func(r *rig) string
		want func(t *testing.T, got answer)
		then string
	}{
		{"the house", func(a *screen) {
			a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.3}).must(a.r.t)
		}, func(r *rig) string { return levelWords(r.level("porch")) },
			func(t *testing.T, got answer) { got.refused(t, "no_session") }, "100%"},
		{"a kept file", func(a *screen) {
			a.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(a.r.t)
		}, func(r *rig) string { return r.a.PlaceWord("yard") },
			func(t *testing.T, got answer) { got.must(t) }, "Garden"},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			r, _, a := d32(t)
			u := r.uiOf()
			c.do(a)
			a.do("undo", "", nil).must(t)
			reached, release := holdAt(t, &u.hooks.committing)
			done := make(chan answer)
			req := a.req("")
			step := a.redoTop()
			go func() { done <- r.send("redo", req, map[string]any{"step": step}) }()
			<-reached
			evict(t, r, a)
			release()
			c.want(t, <-done)
			if got := c.read(r); got != c.then {
				t.Errorf("after the redo: %s, want %s", got, c.then)
			}
			if got := u.registered(); got != 0 {
				t.Errorf("%d marks registered, want 0", got)
			}
		})
	}
}

// E-redo review 2, M2b (the reviewer's schedule, kept): the client's
// reader is held, after the state carrying the redo arrived, for longer
// than any wait the rig used to allow (5 s). The wait for it in the mine
// topic is an event, so it ends when the state is kept, however late.
func TestAWaitForTheMineTopicOutlastsASlowReader(t *testing.T) {
	t.Parallel()
	_, _, sc := d32(t)
	sc.watchMine("mine")
	hold := func(m StateMessage) {
		if m.Topics.Mine != nil && m.Topics.Mine.Redo != nil {
			time.Sleep(6 * time.Second)
		}
	}
	sc.c.keeping.Store(&hold)
	sc.do("quick_light", "", map[string]any{"color": "white", "place": "porch"}).must(t)
	u := sc.do("undo", "", nil).must(t)
	sc.mineAt(u.V, "the redo in the mine topic", func(m *Mine) bool { return m.Redo != nil })
}
