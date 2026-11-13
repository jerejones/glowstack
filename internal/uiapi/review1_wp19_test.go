// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
)

// WP19 review 1's findings, each as the rule it broke.

// R5: naming a cue is a bounded search. A base longer than a cue's name
// can be is cut to leave room for a number; names taken up to the bound
// are a refusal with a reason, never a loop. (Run with no timeout of its
// own: before the fix it never returned.)
func TestR5NamingACueIsBounded(t *testing.T) {
	long := strings.Repeat("abcdefghij", 7) // 70 characters
	name, bad := newCueName(config.Show{}, long)
	if bad != nil || len(name) > maxLookName || cueName(config.Show{}, name, -1) != nil {
		t.Fatalf("an overlong base: %q %+v", name, bad)
	}
	// A collision at the limit: the second name still fits.
	var spec config.Show
	at60 := strings.Repeat("x", maxLookName)
	first, bad := newCueName(spec, at60)
	if bad != nil {
		t.Fatal(bad)
	}
	spec.Cues = append(spec.Cues, config.ShowCue{Name: first, Effect: "solid"})
	second, bad := newCueName(spec, at60)
	if bad != nil || second == first || len(second) > maxLookName {
		t.Fatalf("a second cue of a 60-character base: %q %+v", second, bad)
	}
	// Every name of the bound taken: refused, with a reason.
	full := config.Show{Cues: []config.ShowCue{{Name: "glow", Effect: "solid"}}}
	for n := 2; n <= maxCueNameTries; n++ {
		full.Cues = append(full.Cues, config.ShowCue{Name: "glow-" + strconv.Itoa(n), Effect: "solid"})
	}
	if name, bad := newCueName(full, "glow"); bad == nil || bad.Code != "name_taken" || bad.Text == "" {
		t.Fatalf("every name taken: %q %+v, want a refusal with a reason", name, bad)
	}
}

// R5, through the command: a look whose id is longer than a cue's name
// can be is added as a cue, with a name cut to fit.
func TestR5ALookWithALongIDBecomesACue(t *testing.T) {
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	long := strings.Repeat("abcdefghij", 7)
	appendFile(t, cfg+"/presets.yaml", "\n  - { id: "+long+", effect: solid, params: { color: \"#00ff00\" } }\n", "\npresets:\n")
	r := newRig(t, rigOptions{config: cfg})
	sc := r.screen("")
	sc.do("show.open", "", map[string]any{"name": "Long"}).must(t)
	sc.do("show.cue.add", "", map[string]any{"look": long}).must(t)
	sc.do("show.cue.add", "", map[string]any{"look": long}).must(t)
	if st := sc.draftNow(); len(st.spec.Cues) != 2 || st.spec.Cues[0].Name == st.spec.Cues[1].Name {
		t.Fatalf("cues %+v", st.spec.Cues)
	}
	// A step of any size is a few steps' work: past the marks it goes
	// no further.
	sc.do("rehearse", "", map[string]any{"step": -(1 << 50)}).must(t)
	sc.do("rehearse", "", map[string]any{"step": 1 << 50}).must(t)
}

// R4: the rehearsal's loop decides, both ways, whatever the show's own
// loop says: off, a looping show is drawn held at its end; on, a show that
// doesn't loop starts over. A looping show opens looping. The clock says
// the same as what is drawn.
func TestR4TheRehearsalsLoopDecides(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	u := r.uiOf()
	sc.do("show.open", "", map[string]any{"name": "Loops"}).must(t)
	sc.do("show.cue.add", "", map[string]any{"pattern": "solid", "for": 10.0}).must(t)
	drawnLoop := func() bool {
		t.Helper()
		l := u.rehearsalLayer(sc.sessionDraft(), sc.draftNow())
		v, err := r.a.Current().Engine.Inspect(&l)
		if err != nil {
			t.Fatal(err)
		}
		return v.Params.Bool("loop")
	}
	at := func() float64 { return u.rehearsalAt(sc.sessionDraft(), sc.draftNow()).at }
	for _, c := range []struct {
		show, rehearsal bool
	}{{true, false}, {false, true}, {true, true}, {false, false}} {
		sc.do("show.set", "", map[string]any{"loop": c.show}).must(t)
		sc.do("rehearse", "", map[string]any{"loop": c.rehearsal, "at": 9.0}).must(t)
		// 6 s on: past the end.
		sc.sessionDraft().clock.Seek(sc.sessionDraft().clock.Now().Add(6e9))
		m := sc.mineAt(0, "the clock", func(m *Mine) bool { return m.Show != nil && m.Show.Clock.Loop == c.rehearsal })
		if drawnLoop() != c.rehearsal || m.Show.Clock.Loop != c.rehearsal {
			t.Errorf("show loop %v, rehearsal loop %v: drawn %v, clock %v", c.show, c.rehearsal, drawnLoop(), m.Show.Clock.Loop)
		}
		want := 10.0
		if c.rehearsal {
			want = 5
		}
		if got := at(); got < want-0.01 || got > want+0.01 {
			t.Errorf("show loop %v, rehearsal loop %v: 6 s past 9 s is %v, want %v", c.show, c.rehearsal, got, want)
		}
	}
	// A saved looping show opens looping.
	sc.do("show.set", "", map[string]any{"loop": true}).must(t)
	sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Loops"}).must(t)
	sc.do("show.open", "", map[string]any{"show": "loops"}).must(t)
	if !sc.sessionDraft().loop.Load() || !drawnLoop() {
		t.Error("a looping show doesn't open looping")
	}
}

// appendFile puts text into a file after the first after.
func appendFile(t *testing.T, path, text, after string) {
	t.Helper()
	b := readOr(path)
	s := strings.Replace(string(b), after, after+strings.TrimPrefix(text, "\n"), 1)
	if s == string(b) {
		t.Fatalf("%s has no %q", path, after)
	}
	writeFile(t, path, s)
}

func writeFile(t *testing.T, path, s string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

// R1: a version a screen names (decision 19) is never given twice in one
// start of the server, across drafts, opens, closes and screens; and a
// cue's or act's key is never given twice either, so a press made on one
// draft can't save, undo or change another. Every press here names what
// the screen showed of a draft that has since been replaced.
func TestR1ADraftsVersionsAndKeysAreNeverReused(t *testing.T) {
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	seen := map[string]string{}
	note := func(sc *screen, what string) string {
		t.Helper()
		v := sc.expect()
		if was, ok := seen[v]; ok {
			t.Fatalf("version %s given to %s and to %s", v, was, what)
		}
		seen[v] = what
		return v
	}
	type shown struct{ version, cue, act string }
	draft := func(sc *screen, name string) shown {
		t.Helper()
		sc.do("show.open", "", map[string]any{"name": name}).must(t)
		note(sc, name+" opened")
		cue := sc.do("show.cue.add", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}}).must(t).Item
		note(sc, name+" with a cue")
		act := sc.do("show.act.add", "", map[string]any{"name": "One", "at": 0.0}).must(t).Item
		return shown{note(sc, name+" with an act"), cue, act}
	}
	first := draft(a, "First")
	draft(b, "Elsewhere") // another screen's drafts share no version
	for _, replace := range []string{"open", "close then open"} {
		if replace == "close then open" {
			a.do("show.close", "", nil).must(t)
		}
		second := draft(a, "Second "+replace)
		if second.cue == first.cue || second.act == first.act {
			t.Fatalf("%s: keys given again: %v and %v", replace, first, second)
		}
		// Presses made on the first draft, arriving now.
		a.do("show.save", "", map[string]any{"expect": first.version, "name": "Stale"}).refused(t, "changed")
		a.do("show.undo", "", map[string]any{"expect": first.version}).refused(t, "changed")
		a.do("show.cue.change", "", map[string]any{"cue": first.cue, "at": 3.0}).refused(t, "not_found")
		a.do("show.cue.remove", "", map[string]any{"cue": first.cue}).refused(t, "not_found")
		a.do("show.act.remove", "", map[string]any{"act": first.act}).refused(t, "not_found")
		if st := a.draftNow(); len(st.spec.Cues) != 1 || secs(st.spec.Cues[0].At) != 0 {
			t.Fatalf("%s: the second draft was changed by presses on the first", replace)
		}
		first = second
	}
	// An undo back to an earlier state is a new version too.
	a.do("show.undo", "", map[string]any{"expect": a.expect()}).must(t)
	note(a, "after an undo")
}

// handEditShows changes shows.saved.yaml on disk with fn and reloads.
func handEditShows(t *testing.T, r *rig, fn func(*config.ShowsFile)) {
	t.Helper()
	path := r.dataFile(config.SavedShowsFileName)
	f, err := config.DecodeShowsFile(readOr(path))
	if err != nil {
		t.Fatal(err)
	}
	fn(f)
	b, err := config.EncodeShowsFile(*f)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, string(b))
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
}

// R2: a reload is a source. It marks every retained undo item on a show,
// whatever it changed: an act added by hand, a name, nothing at all, a
// change and its reversal. Nothing is compared (decision 18).
func TestR2EveryReloadMarksEveryShowItem(t *testing.T) {
	for _, c := range []struct {
		name string
		edit func(*config.ShowsFile)
	}{
		{"an act added by hand", func(f *config.ShowsFile) {
			f.Shows[0].Acts = append(f.Shows[0].Acts, config.ShowAct{Name: "By hand"})
		}},
		{"its name changed by hand", func(f *config.ShowsFile) { f.Shows[0].Name = "Renamed by hand" }},
		{"nothing changed", func(*config.ShowsFile) {}},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("")
			sc.do("show.open", "", map[string]any{"show": "evening"}).must(t)
			sc.do("show.set", "", map[string]any{"speed": 2.0}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
			handEditShows(t, r, c.edit)
			sc.do("undo", "", nil).refused(t, "needs_confirm")
		})
	}
}

// R3: a show's write and the registration of its undo item are one
// operation at the marking point, and undo judges its marks there too.
// A reload made the moment after a save's, restore's or delete's write
// (afterShowWrite) is marked on its item, so undo asks; a reload made the
// moment before an undo's write (beforeShowUndoWrite), after the old
// place undo looked at its marks, makes the undo ask too.
func TestR3TheWriteAndItsMarksAreOne(t *testing.T) {
	type step struct {
		name   string
		setup  func(sc *screen)
		fields func(sc *screen) map[string]any
	}
	steps := []step{
		{"show.save", func(sc *screen) {
			sc.do("show.open", "", map[string]any{"show": "evening"}).must(t)
			sc.do("show.set", "", map[string]any{"speed": 2.0}).must(t)
		}, func(sc *screen) map[string]any { return map[string]any{"expect": sc.expect()} }},
		{"show.restore", func(sc *screen) {
			sc.do("show.open", "", map[string]any{"show": "evening"}).must(t)
			sc.do("show.set", "", map[string]any{"speed": 2.0}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Kept"}).must(t)
		}, func(*screen) map[string]any { return map[string]any{"show": "evening"} }},
		{"show.delete", func(sc *screen) {
			sc.do("show.open", "", map[string]any{"name": "Kept"}).must(t)
			sc.do("show.cue.add", "", map[string]any{"pattern": "solid"}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Kept"}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Other"}).must(t)
		}, func(*screen) map[string]any { return map[string]any{"show": "kept"} }},
	}
	touch := func(r *rig) func() {
		return func() {
			handEditShows(t, r, func(f *config.ShowsFile) {
				if len(f.Shows) > 0 {
					f.Shows[len(f.Shows)-1].Name = "Changed by hand"
				}
			})
		}
	}
	for _, s := range steps {
		t.Run(s.name+", a reload just after its write", func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("")
			s.setup(sc)
			hook := touch(r)
			r.uiOf().hooks.afterShowWrite.Store(&hook)
			sc.do(s.name, "", s.fields(sc)).must(t)
			r.uiOf().hooks.afterShowWrite.Store(nil)
			sc.do("undo", "", nil).refused(t, "needs_confirm")
		})
		t.Run(s.name+", undone, a reload just before the undo's write", func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("")
			s.setup(sc)
			sc.do(s.name, "", s.fields(sc)).must(t)
			hook := touch(r)
			r.uiOf().hooks.beforeShowUndoWrite.Store(&hook)
			defer r.uiOf().hooks.beforeShowUndoWrite.Store(nil)
			sc.do("undo", "", nil).refused(t, "needs_confirm")
		})
	}
}
