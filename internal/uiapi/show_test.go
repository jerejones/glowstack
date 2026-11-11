// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"fmt"
	"math/rand/v2"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
	"github.com/jerejones/glowstack/internal/units"
)

// draftNow is the screen's draft as the server holds it now.
func (sc *screen) draftNow() *draftState {
	return sc.r.uiOf().sessions.get(sc.session.Session).draftOf().load()
}

// expect is the draft's version as a screen shows it.
func (sc *screen) expect() string {
	sc.r.t.Helper()
	st := sc.draftNow()
	if st == nil {
		return "none"
	}
	return draftVersion(st)
}

// onlyGets fails the test if any fake was sent anything but a GET, or a
// power-off.
func onlyGets(t *testing.T, fakes map[string]*fakewled.Device) {
	t.Helper()
	for name, d := range fakes {
		for _, q := range d.Requests() {
			if q.Method != http.MethodGet || q.PowerOff() {
				t.Errorf("%s was sent %s %s %s", name, q.Method, q.Path, q.Body)
			}
		}
	}
}

func blue(rgb []byte) bool  { return rgb[2] > 200 && rgb[0] < 30 && rgb[1] < 30 }
func green(rgb []byte) bool { return rgb[1] > 200 && rgb[0] < 30 && rgb[2] < 30 }

// Done means, 1: a two-cue show is made, changed and rehearsed through
// commands. The rehearsal is drawn in its own screen's frames only, never
// on the fakes or another screen; it never changes the house stack, and
// moving its clock two hours on never ends a look on the house that has
// an hour left.
func TestATwoCueShowIsMadeChangedAndRehearsedHere(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true})
	timed, err := r.a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "solid",
		Params: map[string]any{"color": "#ff0000", "fade_in": "0s"}, Lifetime: stack.Lifetime{For: units.Duration(time.Hour)}})
	if err != nil {
		t.Fatal(err)
	}
	shown(t, r.fakes["yard"], "the porch red", func(b []byte) bool { return len(b) >= 480*3 && red(b[390*3:]) })
	a, b := r.screen("A"), r.screen("B")
	a.watchMine("mine")
	b.watchMine("mine")
	version, dimmers := r.a.Stack.Version(), r.a.LevelsVersion()

	a.do("show.open", "", map[string]any{"name": "Dusk walk"}).must(t)
	if st := a.draftNow(); st == nil || st.drawable || len(st.spec.Cues) != 0 {
		t.Fatalf("a new show: %+v", st)
	}
	first := a.do("show.cue.add", "", map[string]any{"pattern": "solid", "place": "porch", "for": 7200.0,
		"settings": map[string]any{"color": "#0000ff"}}).must(t)
	second := a.do("show.cue.add", "", map[string]any{"look": "warm-white", "at": 5.0, "for": 10.0, "fade_in": 1.0}).must(t)
	if first.Item == "" || second.Item == "" || first.Item == second.Item {
		t.Fatalf("cue keys %q %q", first.Item, second.Item)
	}
	m := a.mineAt(0, "the two cues in A's own topic", func(m *Mine) bool { return m.Show != nil && len(m.Show.Cues) == 2 })
	if m.Show.Length != 7200 || m.Show.Cues[0].Light == nil || len(m.Show.Cues[0].Light) == 0 || m.Show.Cues[0].Light[0] != "#0000ff" {
		t.Errorf("the draft as shown: length %v, first cue's light %v", m.Show.Length, m.Show.Cues[0].Light)
	}
	a.c.frameFrom(0, "A's rehearsal: the porch blue, its own", func(flags byte, rgb []byte) bool {
		return flags&frames.FlagOwn != 0 && flags&frames.FlagPaused != 0 && blue(rgb)
	})

	// Changed: the first cue green, the show twice as fast, an act.
	a.do("show.cue.change", "", map[string]any{"cue": first.Item, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	a.do("show.set", "", map[string]any{"speed": 2.0, "name": "Dusk walk, quick"}).must(t)
	a.do("show.act.add", "", map[string]any{"name": "Arrival", "at": 0.0}).must(t)
	a.c.frameFrom(a.c.count(), "A's rehearsal: the porch green", func(flags byte, rgb []byte) bool { return flags&frames.FlagOwn != 0 && green(rgb) })

	// Rehearsed: played, moved to near its end (two hours of the show),
	// stepped, looped, run fast.
	a.do("rehearse", "", map[string]any{"play": true, "speed": 16.0}).must(t)
	a.do("rehearse", "", map[string]any{"at": 7190.0}).must(t)
	if pos := r.uiOf().rehearsalAt(a.sessionDraft(), a.draftNow()); pos.at < 7190 {
		t.Errorf("moved to %v, want 7190 or later", pos.at)
	}
	a.do("rehearse", "", map[string]any{"step": -1}).must(t)
	a.do("rehearse", "", map[string]any{"loop": true}).must(t)
	a.do("rehearse", "", map[string]any{"play": false}).must(t)
	m = a.mineAt(0, "paused", func(m *Mine) bool { return m.Show != nil && !m.Show.Clock.Playing && m.Show.Clock.Loop })
	if m.Show.Clock.Speed != 16 || m.Show.Clock.Rate != 0 {
		t.Errorf("clock %+v", m.Show.Clock)
	}

	// Nothing of it reached anything else.
	if v, d := r.a.Stack.Version(), r.a.LevelsVersion(); v != version || d != dimmers {
		t.Errorf("the house moved: stack %d→%d, dimmers %d→%d", version, v, dimmers, d)
	}
	if _, ok := r.a.Stack.Get(timed.ID); !ok {
		t.Error("rehearsing ended a look on the house")
	}
	if bm, _ := latest(b.c, mine); bm != nil && bm.Show != nil {
		t.Error("B was sent A's show")
	}
	b.c.mu.Lock()
	for _, f := range b.c.frames {
		if len(f.msg) > 1 && f.msg[1]&frames.FlagOwn != 0 {
			t.Error("B was sent a frame of its own")
			break
		}
	}
	b.c.mu.Unlock()
	f, _ := r.fakes["yard"].Frame()
	if !red(f[390*3:]) {
		t.Errorf("the fake's porch is %v, want the house's red", f[390*3:390*3+3])
	}
	onlyGets(t, r.fakes)

	// Put away, the screen's own frames are the house's again.
	a.do("show.close", "", nil).must(t)
	a.mineAt(0, "no show", func(m *Mine) bool { return m.Show == nil })
	a.c.frameFrom(a.c.count(), "the house's frames", func(flags byte, rgb []byte) bool { return flags&frames.FlagOwn == 0 && red(rgb) })
}

// sessionDraft is the screen's showDraft.
func (sc *screen) sessionDraft() *showDraft {
	return sc.r.uiOf().sessions.get(sc.session.Session).draftOf()
}

// Done means, 2: a saved show is registered at once, with no restart, and
// can be put on; saving it again doesn't change it where it is on; it
// survives a restart, still playing as it was put on, and put on again
// plays as saved. Measured on the fakes.
func TestASavedShowIsRegisteredSurvivesARestartAndCanBePutOn(t *testing.T) {
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{fakes: true, data: data})
	sc := r.screen("")
	sc.do("show.open", "", map[string]any{"name": "Blue porch"}).must(t)
	cue := sc.do("show.cue.add", "", map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}}).must(t)
	sc.do("show.save", "", map[string]any{"expect": sc.expect()}).refused(t, "bad_request") // a new show needs a name
	saved := sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Blue porch"}).must(t)
	id := saved.Look
	if def, ok := r.a.Effects.Get(id); !ok || def.Version == "" {
		t.Fatalf("%q isn't registered once saved", id)
	}
	lib := sc.libraryShow(id)
	if lib.Source != "saved" || lib.Problem != "" {
		t.Fatalf("in the library: %+v", lib)
	}
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": "not-it"}).refused(t, "changed")
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": lib.Version}).must(t)
	shown(t, r.fakes["yard"], "the porch blue", func(b []byte) bool { return len(b) >= 480*3 && blue(b[390*3:]) })

	// Saved again, red: what is on stays blue.
	sc.do("show.cue.change", "", map[string]any{"cue": cue.Item, "settings": map[string]any{"color": "#ff0000"}}).must(t)
	again := sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
	if len(again.Kept) != 1 {
		t.Errorf("saving said nothing of the show that is on: %+v", again)
	}
	twoFrames(t, r.fakes["yard"])
	if f, _ := r.fakes["yard"].Frame(); !blue(f[390*3:]) {
		t.Fatalf("saving the show changed it where it is on: %v", f[390*3:390*3+3])
	}

	r.stop()
	r = newRig(t, rigOptions{fakes: true, data: data})
	if _, ok := r.a.Effects.Get(id); !ok {
		t.Fatal("after a restart the saved show isn't registered")
	}
	shown(t, r.fakes["yard"], "the porch blue after a restart", func(b []byte) bool { return len(b) >= 480*3 && blue(b[390*3:]) })
	sc = r.screen("")
	lib = sc.libraryShow(id)
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": lib.Version}).must(t)
	shown(t, r.fakes["yard"], "the porch red, as saved", func(b []byte) bool { return len(b) >= 480*3 && red(b[390*3:]) })
	sc.do("undo", "", nil).must(t)
	shown(t, r.fakes["yard"], "the porch blue again", func(b []byte) bool { return len(b) >= 480*3 && blue(b[390*3:]) })
	onlyGets(t, r.fakes)
}

// twoFrames waits for two frames more to reach the fake.
func twoFrames(t *testing.T, d *fakewled.Device) {
	t.Helper()
	for range 2 {
		select {
		case <-d.Shown():
		case <-time.After(5 * time.Second):
			t.Fatal("no frame")
		}
	}
}

// libraryShow is show id in the looks topic, as the screen was sent it.
func (sc *screen) libraryShow(id string) LibraryShow {
	sc.r.t.Helper()
	return sc.libraryShowWhere(id, func(LibraryShow) bool { return true })
}

// libraryShowWhere waits for show id in the newest looks topic to hold ok.
func (sc *screen) libraryShowWhere(id string, ok func(LibraryShow) bool) LibraryShow {
	sc.r.t.Helper()
	var out LibraryShow
	sc.c.until(5*time.Second, "show "+id+" in the library", func() bool {
		l, _ := last(sc.c, func(t Topics) *Library { return t.Looks })
		if l == nil {
			return false
		}
		for _, s := range l.Shows {
			if s.ID == id {
				out = s
				return ok(s)
			}
		}
		return false
	})
	return out
}

// Every show command and rehearse, from every state a screen's show can
// be in, leaves the house as it was: the stack, the dimmers, and what the
// fakes are sent. Only show.put_on changes the house, and its undo takes
// exactly it off. A refusal leaves the draft, and the saved shows' file,
// exactly as they were. (Every command once, from every state once.)
func TestEveryShowCommandLeavesTheHouseAlone(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true})
	r.push("porch", "#ff0000")
	sc := r.screen("")
	states := []struct {
		name  string
		setup func()
	}{
		{"no show open", func() { sc.do("show.close", "", nil).must(t) }},
		{"a new show with no cues", func() { sc.do("show.open", "", map[string]any{"name": "Empty"}).must(t) }},
		{"a new show with two cues and an act", func() {
			sc.do("show.open", "", map[string]any{"name": "Two"}).must(t)
			sc.do("show.cue.add", "", map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#00ff00"}}).must(t)
			sc.do("show.cue.add", "", map[string]any{"pattern": "chase", "at": 2.0, "for": 4.0}).must(t)
			sc.do("show.act.add", "", map[string]any{"name": "One", "at": 0.0}).must(t)
		}},
		{"the config's show", func() { sc.do("show.open", "", map[string]any{"show": "evening"}).must(t) }},
	}
	cueKey := func() string {
		if st := sc.draftNow(); st != nil && len(st.cues) > 0 {
			return st.cues[0]
		}
		return "c999"
	}
	actKey := func() string {
		if st := sc.draftNow(); st != nil && len(st.acts) > 0 {
			return st.acts[0]
		}
		return "a999"
	}
	commands := []struct {
		name   string
		fields func() map[string]any
	}{
		{"show.set", func() map[string]any {
			return map[string]any{"loop": true, "hold": false, "speed": 0.5, "length": 30.0}
		}},
		{"show.cue.add", func() map[string]any { return map[string]any{"pattern": "sparkle", "at": 1.0, "for": 3.0} }},
		{"show.cue.change", func() map[string]any {
			return map[string]any{"cue": cueKey(), "at": 1.5, "fade_out": 0.5, "opacity": 0.5, "blend": "add"}
		}},
		{"show.cue.move", func() map[string]any { return map[string]any{"cue": cueKey()} }},
		{"show.act.add", func() map[string]any { return map[string]any{"name": "Later", "at": 3.0} }},
		{"show.act.change", func() map[string]any { return map[string]any{"act": actKey(), "name": "Renamed"} }},
		{"show.act.remove", func() map[string]any { return map[string]any{"act": actKey()} }},
		{"show.cue.remove", func() map[string]any { return map[string]any{"cue": cueKey()} }},
		{"show.undo", func() map[string]any { return map[string]any{"expect": sc.expect()} }},
		{"rehearse", func() map[string]any { return map[string]any{"play": true, "at": 2.0, "loop": true, "speed": 4.0} }},
		{"rehearse", func() map[string]any { return map[string]any{"step": 1} }},
		{"show.save", func() map[string]any { return map[string]any{"expect": sc.expect(), "name": "Kept"} }},
		{"show.save", func() map[string]any { return map[string]any{"expect": sc.expect()} }},
		{"show.restore", func() map[string]any { return map[string]any{"show": "evening"} }},
		{"show.delete", func() map[string]any { return map[string]any{"show": "kept"} }},
		{"show.open", func() map[string]any { return map[string]any{"show": "evening"} }},
		{"show.close", func() map[string]any { return nil }},
	}
	saved := filepath.Join(r.data, config.SavedShowsFileName)
	done := map[string]int{}
	for _, s := range states {
		for _, c := range commands {
			s.setup()
			version, dimmers := r.a.Stack.Version(), r.a.LevelsVersion()
			before, file := sc.expect(), readOr(saved)
			a := sc.do(c.name, "", c.fields())
			if a.status == http.StatusOK {
				done[c.name]++
			}
			if v, d := r.a.Stack.Version(), r.a.LevelsVersion(); v != version || d != dimmers {
				t.Errorf("%s, %s: the house moved (stack %d→%d, dimmers %d→%d)", s.name, c.name, version, v, dimmers, d)
			}
			if a.status != http.StatusOK {
				if after := sc.expect(); after != before {
					t.Errorf("%s, %s refused (%s), and the draft moved %s→%s", s.name, c.name, a.err.Code, before, after)
				}
				if !bytes.Equal(readOr(saved), file) {
					t.Errorf("%s, %s refused (%s), and %s changed", s.name, c.name, a.err.Code, config.SavedShowsFileName)
				}
			}
		}
	}
	for _, c := range commands {
		if done[c.name] == 0 {
			t.Errorf("%s was refused from every state: the walk tests nothing of it", c.name)
		}
	}
	// show.put_on, and its undo, change the house by exactly the show.
	ids := func() []string {
		var out []string
		for _, l := range r.a.Stack.List() {
			out = append(out, l.ID)
		}
		return out
	}
	was := ids()
	lib := sc.libraryShow("evening")
	put := sc.do("show.put_on", "", map[string]any{"show": "evening", "expect": lib.Version, "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	if now := ids(); len(now) != len(was)+1 || now[0] != put.IDs[0] {
		t.Errorf("put on: %v, was %v", now, was)
	}
	sc.do("undo", "", nil).must(t)
	if now := ids(); !slices.Equal(now, was) {
		t.Errorf("undone: %v, was %v", now, was)
	}
	onlyGets(t, r.fakes)
}

// readOr is a file's bytes, or nil.
func readOr(path string) []byte {
	b, _ := os.ReadFile(path)
	return b
}

// draftModel is what a draft should be after a sequence of commands: its
// cues by key in order with their names and starts, its acts by key with
// their names, and its earlier versions for show.undo.
type draftModel struct {
	cues  []modelCue
	acts  []modelCue
	speed float64
	prev  []draftModel
}

type modelCue struct {
	key, name string
	at        float64
}

func (m draftModel) clone() draftModel {
	return draftModel{cues: slices.Clone(m.cues), acts: slices.Clone(m.acts), speed: m.speed}
}

// The draft against a reference model, over random sequences of every
// command that changes it (cues added under others, changed, renamed,
// moved, taken out; acts added, renamed, taken out; the show's speed;
// show.undo), with refusals (a name taken, a cue or act gone, a stale
// version): after every command the server's draft is the model's, a
// cue's key is its own for good, and a refusal changes nothing. Sized to
// run in seconds; the race detector runs fewer steps.
func TestTheDraftAgainstAModel(t *testing.T) {
	steps := 240
	if raceShorter == 1 {
		steps = 60
	}
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", map[string]any{"name": "Model"}).must(t)
	rng := rand.New(rand.NewPCG(19, 9))
	var m draftModel
	m.speed = 1
	pick := func(xs []modelCue) (int, modelCue) {
		if len(xs) == 0 || rng.IntN(8) == 0 {
			return -1, modelCue{key: "c999", name: "nobody"}
		}
		i := rng.IntN(len(xs))
		return i, xs[i]
	}
	names := []string{"red", "glow", "comet", "wash", "spark", "tide"}
	for step := range steps {
		op := rng.IntN(9)
		next := m.clone()
		next.prev = append(slices.Clone(m.prev), m)
		if len(next.prev) > maxDraftUndo {
			next.prev = next.prev[1:]
		}
		var name string
		var fields map[string]any
		ok := true
		switch op {
		case 0, 1: // add a cue, under another or on top
			n := names[rng.IntN(len(names))]
			at := float64(rng.IntN(20))
			fields = map[string]any{"pattern": "solid", "name": n, "at": at, "settings": map[string]any{"color": "#102030"}}
			for _, c := range m.cues {
				if c.name == n {
					ok = false
				}
			}
			i, under := pick(m.cues)
			if under.key != "c999" || rng.IntN(2) == 0 {
				fields["before"] = under.key
			}
			if ok && fields["before"] == "c999" {
				ok = false
			}
			if ok {
				c := modelCue{key: "new", name: n, at: at} // its key is the reply's
				if fields["before"] == nil {
					next.cues = append(next.cues, c)
				} else {
					next.cues = slices.Insert(next.cues, i, c)
				}
			}
			name = "show.cue.add"
		case 2: // rename or retime a cue
			i, c := pick(m.cues)
			n := names[rng.IntN(len(names))]
			at := float64(rng.IntN(20))
			fields = map[string]any{"cue": c.key, "name": n, "at": at}
			if i < 0 {
				ok = false
			}
			for j, o := range m.cues {
				if j != i && o.name == n {
					ok = false
				}
			}
			if ok {
				next.cues[i].name, next.cues[i].at = n, at
			}
			name = "show.cue.change"
		case 3: // move a cue
			i, c := pick(m.cues)
			_, under := pick(m.cues)
			fields = map[string]any{"cue": c.key}
			if under.key != "c999" {
				fields["before"] = under.key
			}
			switch {
			case i < 0:
				ok = false
			case under.key == c.key:
				ok = true // nothing to do: changes nothing
				next = m
			default:
				moved := next.cues[i]
				next.cues = slices.Delete(next.cues, i, i+1)
				at := len(next.cues)
				if under.key != "c999" {
					at = slices.IndexFunc(next.cues, func(x modelCue) bool { return x.key == under.key })
				}
				next.cues = slices.Insert(next.cues, at, moved)
				if slices.Equal(next.cues, m.cues) {
					next = m
				}
			}
			name = "show.cue.move"
		case 4: // take a cue out
			i, c := pick(m.cues)
			fields = map[string]any{"cue": c.key}
			if i < 0 {
				ok = false
			} else {
				next.cues = slices.Delete(next.cues, i, i+1)
			}
			name = "show.cue.remove"
		case 5: // add or rename an act
			n := names[rng.IntN(len(names))]
			for _, a := range m.acts {
				if a.name == n {
					ok = false
				}
			}
			at := float64(rng.IntN(20))
			if i, a := pick(m.acts); i >= 0 && rng.IntN(2) == 0 {
				fields, name = map[string]any{"act": a.key, "name": n}, "show.act.change"
				ok = true
				for j, o := range m.acts {
					ok = ok && (j == i || o.name != n)
				}
				if ok {
					next.acts[i].name = n
				}
				break
			}
			fields, name = map[string]any{"name": n, "at": at}, "show.act.add"
			if ok {
				next.acts = append(next.acts, modelCue{key: "new", name: n, at: at}) // its key is the reply's
				slices.SortStableFunc(next.acts, func(x, y modelCue) int { return int(x.at - y.at) })
			}
		case 6: // take an act out
			i, a := pick(m.acts)
			fields, name = map[string]any{"act": a.key}, "show.act.remove"
			if i < 0 {
				ok = false
			} else {
				next.acts = slices.Delete(next.acts, i, i+1)
			}
		case 7: // the show's speed
			s := float64(1 + rng.IntN(3))
			fields, name = map[string]any{"speed": s}, "show.set"
			next.speed = s
		case 8: // undo, sometimes naming a version not shown
			fields, name = map[string]any{"expect": sc.expect()}, "show.undo"
			if rng.IntN(6) == 0 {
				fields["expect"] = "s0"
				ok = false
			} else if len(m.prev) == 0 {
				ok = false
			} else {
				next = m.prev[len(m.prev)-1]
			}
		}
		before := sc.expect()
		a := sc.do(name, "", fields)
		if (a.status == http.StatusOK) != ok {
			t.Fatalf("step %d: %s %v: %d %s, want ok %v", step, name, fields, a.status, a.raw, ok)
		}
		if !ok {
			if sc.expect() != before {
				t.Fatalf("step %d: %s refused and the draft moved", step, name)
			}
			continue
		}
		if a.reply.Skipped {
			continue
		}
		for _, xs := range [][]modelCue{next.cues, next.acts} {
			for i := range xs {
				if xs[i].key == "new" {
					for _, o := range append(slices.Clone(m.cues), m.acts...) {
						if o.key == a.reply.Item {
							t.Fatalf("step %d: key %s given again", step, o.key)
						}
					}
					xs[i].key = a.reply.Item
				}
			}
		}
		m = next
		st := sc.draftNow()
		var gotCues, gotActs []modelCue
		for i, c := range st.spec.Cues {
			gotCues = append(gotCues, modelCue{key: st.cues[i], name: c.Name, at: secs(c.At)})
		}
		for i, a := range st.spec.Acts {
			gotActs = append(gotActs, modelCue{key: st.acts[i], name: a.Name, at: secs(a.At)})
		}
		speed := 1.0
		if st.spec.Speed != nil {
			speed = *st.spec.Speed
		}
		if !slices.Equal(gotCues, m.cues) || !slices.Equal(gotActs, m.acts) || speed != m.speed {
			t.Fatalf("step %d, after %s %v:\ncues %v\nwant %v\nacts %v\nwant %v\nspeed %v want %v", step, name, fields, gotCues, m.cues, gotActs, m.acts, speed, m.speed)
		}
		if st.drawable != (len(m.cues) > 0) {
			t.Fatalf("step %d: drawable %v with %d cues", step, st.drawable, len(m.cues))
		}
	}
}

// count is how many frames the client has been sent.
func (c *client) count() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.frames)
}

// The rehearsal draws on its own clock, with a change of speed anchored
// there (E2b's line for E9a): a cue's speed reversed (a turn) and changed
// again within half a second, then the clock moved back more than
// clock.Slack before the changes and forward past them again, draws the
// same frame at the same moment of the show each time; and a moment
// before the changes draws the same each time it is visited. Drawn as the
// screen's own frames are (tryDraw), on a paused clock.
func TestARehearsalSeeksAcrossASpeedChange(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", map[string]any{"name": "Turns"}).must(t)
	cue := sc.do("show.cue.add", "", map[string]any{"pattern": "chase", "place": "porch",
		"settings": map[string]any{"speed": "2 m/s", "spacing": "3 m", "tail": "1 m"}}).must(t)
	u := r.uiOf()
	s := u.sessions.get(sc.session.Session)
	draw := func(at float64) []byte {
		t.Helper()
		sc.do("rehearse", "", map[string]any{"at": at}).must(t)
		d := newTryDraw(u, s)
		fr := d.frame()
		if fr == nil || !fr.Paused || !fr.Preview {
			t.Fatalf("at %v: no paused frame of its own: %+v", at, fr)
		}
		return fr.RGB
	}
	speed := func(v string) {
		t.Helper()
		sc.do("show.cue.change", "", map[string]any{"cue": cue.Item, "settings": map[string]any{"speed": v}}).must(t)
	}
	early := draw(1)
	draw(10)
	speed("-2 m/s") // a turn at 10 s
	sc.do("rehearse", "", map[string]any{"at": 10.3}).must(t)
	speed("-3 m/s") // and another change 0.3 s after it
	after := draw(10.6)
	if bytes.Equal(after, early) {
		t.Fatal("the frames don't differ: the test draws nothing")
	}
	back := draw(10 - 2*clock.Slack)
	if again := draw(10.6); !bytes.Equal(again, after) {
		t.Error("back across the changes and forward again, the same moment draws differently")
	}
	if b2 := draw(10 - 2*clock.Slack); !bytes.Equal(b2, back) {
		t.Error("a moment before the changes draws differently each time")
	}
	if st := sc.draftNow(); len(st.layer.Phase) == 0 {
		t.Error("the changes of speed weren't anchored")
	}
}

// Undo of a show change asks first if and only if anyone else changed
// that show since (the build's decision 18): every sequence of up to two
// changes by others after screen A saves show X (another screen saving X,
// or Y, or a new show; X or Y edited by hand, then a reload; a reload
// that changed nothing), then A's undo of its save of X: needs_confirm
// exactly when one of them changed X or was a reload (a reload is a
// source and marks every show's items, whatever it changed); confirmed,
// it puts X back as it was before A's save. Nothing is compared: B
// saving X back exactly as it was still makes A's undo ask.
func TestShowUndoAsksIffSomeoneElseChangedTheShow(t *testing.T) {
	type op struct {
		name    string
		touches bool // changes X, by someone other than A
		do      func(r *rig, a, b *screen)
	}
	saveAs := func(sc *screen, show, color string) {
		sc.do("show.open", "", map[string]any{"show": show}).must(t)
		st := sc.draftNow()
		sc.do("show.cue.change", "", map[string]any{"cue": st.cues[0], "settings": map[string]any{"color": color}}).must(t)
		sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
	}
	handEdit := func(r *rig, show, color string) {
		path := filepath.Join(r.data, config.SavedShowsFileName)
		f, err := config.DecodeShowsFile(readOr(path))
		if err != nil {
			t.Fatal(err)
		}
		for i := range f.Shows {
			if f.Shows[i].ID == show {
				f.Shows[i].Cues[0].Params = map[string]any{"color": color}
			}
		}
		b, _ := config.EncodeShowsFile(*f)
		if err := os.WriteFile(path, b, 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
	}
	ops := []op{
		{"B saves X", true, func(r *rig, a, b *screen) { saveAs(b, "x", "#00ff00") }},
		{"B saves X as it was", true, func(r *rig, a, b *screen) { saveAs(b, "x", "#ff0000") }},
		{"B saves Y", false, func(r *rig, a, b *screen) { saveAs(b, "y", "#00ff00") }},
		// A reload is a source: it marks every show's items, whatever it
		// changed (WP19 review 1, R2).
		{"a reload that changes nothing", true, func(r *rig, a, b *screen) {
			if _, err := r.a.Reload(); err != nil {
				t.Fatal(err)
			}
		}},
		{"X edited by hand, then a reload", true, func(r *rig, a, b *screen) { handEdit(r, "x", "#ffffff") }},
		{"Y edited by hand, then a reload", true, func(r *rig, a, b *screen) { handEdit(r, "y", "#ffffff") }},
		{"B makes a new show", false, func(r *rig, a, b *screen) {
			b.do("show.open", "", map[string]any{"name": "Zed"}).must(t)
			b.do("show.cue.add", "", map[string]any{"pattern": "solid"}).must(t)
			b.do("show.save", "", map[string]any{"expect": b.expect(), "name": "Zed"}).must(t)
		}},
	}
	var seqs [][]op
	for _, o := range ops {
		seqs = append(seqs, []op{o})
		for _, p := range ops {
			seqs = append(seqs, []op{o, p})
		}
	}
	if raceShorter == 1 {
		seqs = seqs[:len(ops)] // every op once, alone
	}
	for _, seq := range append([][]op{nil}, seqs...) {
		var names []string
		touched := false
		for _, o := range seq {
			names = append(names, o.name)
			touched = touched || o.touches
		}
		t.Run(fmt.Sprint(names), func(t *testing.T) {
			r := newRig(t, rigOptions{})
			a, b := r.screen("A"), r.screen("B")
			for _, id := range []string{"x", "y"} {
				a.do("show.open", "", map[string]any{"name": id}).must(t)
				a.do("show.cue.add", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}}).must(t)
				a.do("show.save", "", map[string]any{"expect": a.expect(), "name": id}).must(t)
			}
			// A's step: X saved blue. Then the others; then A undoes it.
			b.do("show.open", "", map[string]any{"show": "x"}).must(t)
			saveAs(a, "x", "#0000ff")
			for _, o := range seq {
				o.do(r, a, b)
			}
			ans := a.do("undo", "", nil)
			if touched {
				ans.refused(t, "needs_confirm")
				a.do("undo", "", map[string]any{"confirm": true}).must(t)
			} else if ans.status != http.StatusOK {
				t.Fatalf("undo asked or failed with nobody else changing X: %s", ans.raw)
			}
			s, ok := r.a.Current().Config.SavedShow("x")
			if !ok || s.Cues[0].Params["color"] != "#ff0000" {
				t.Errorf("X after the undo: %+v", s)
			}
		})
	}
}

// Every show command held up past its deadline at the last moment before
// its change is refused as stale and changes nothing: a draft command or
// rehearse at its commit (the house transaction's), show.put_on at its
// commit, and show.save, show.restore and show.delete at the replace of
// shows.saved.yaml, after its file is written and before the rename.
func TestEveryShowCommandIsRefusedWhenLate(t *testing.T) {
	type late struct {
		name   string
		write  bool // made at the replace of shows.saved.yaml
		fields func(sc *screen) map[string]any
	}
	cue := func(sc *screen) string { return sc.draftNow().cues[0] }
	cases := []late{
		{"show.open", false, func(*screen) map[string]any { return map[string]any{"show": "evening"} }},
		{"show.close", false, func(*screen) map[string]any { return nil }},
		{"show.set", false, func(*screen) map[string]any { return map[string]any{"loop": true} }},
		{"show.cue.add", false, func(*screen) map[string]any { return map[string]any{"pattern": "solid"} }},
		{"show.cue.change", false, func(sc *screen) map[string]any { return map[string]any{"cue": cue(sc), "at": 2.0} }},
		{"show.cue.move", false, func(sc *screen) map[string]any { return map[string]any{"cue": cue(sc)} }},
		{"show.cue.remove", false, func(sc *screen) map[string]any { return map[string]any{"cue": cue(sc)} }},
		{"show.act.add", false, func(*screen) map[string]any { return map[string]any{"name": "Late", "at": 1.0} }},
		{"show.act.change", false, func(sc *screen) map[string]any { return map[string]any{"act": sc.draftNow().acts[0], "name": "Later"} }},
		{"show.act.remove", false, func(sc *screen) map[string]any { return map[string]any{"act": sc.draftNow().acts[0]} }},
		{"show.undo", false, func(sc *screen) map[string]any { return map[string]any{"expect": sc.expect()} }},
		{"rehearse", false, func(*screen) map[string]any { return map[string]any{"play": true, "at": 3.0} }},
		{"show.put_on", false, func(sc *screen) map[string]any {
			return map[string]any{"show": "evening", "expect": sc.libraryShow("evening").Version}
		}},
		{"show.save", true, func(sc *screen) map[string]any { return map[string]any{"expect": sc.expect()} }},
		{"show.restore", true, func(*screen) map[string]any { return map[string]any{"show": "evening"} }},
		{"show.delete", true, func(*screen) map[string]any { return map[string]any{"show": "kept"} }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("")
			u := r.uiOf()
			// A show made here (kept), evening changed here, and evening open
			// with a change of its own: every command has something to do.
			sc.do("show.open", "", map[string]any{"name": "Kept"}).must(t)
			sc.do("show.cue.add", "", map[string]any{"pattern": "solid"}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Kept"}).must(t)
			sc.do("show.open", "", map[string]any{"show": "evening"}).must(t)
			sc.do("show.set", "", map[string]any{"speed": 1.5}).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
			sc.do("show.set", "", map[string]any{"speed": 2.0}).must(t)
			sc.do("show.act.add", "", map[string]any{"name": "First", "at": 0.0}).must(t)
			fields := c.fields(sc)
			clockWas := sc.sessionDraft().clock.Now()
			loopWas := sc.sessionDraft().loop.Load()
			path := filepath.Join(r.data, config.SavedShowsFileName)
			draft, file, version := sc.expect(), readOr(path), r.a.Stack.Version()
			registered := map[string]string{}
			for _, d := range r.a.Effects.All() {
				registered[d.ID] = d.Version
			}
			makeLate := func() { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
			if c.write {
				hold := func(string) { makeLate() }
				storage.Replacing.Store(&hold)
				defer storage.Replacing.Store(nil)
			} else {
				hook := func(string) { makeLate() }
				committing.Store(&hook)
				defer committing.Store(nil)
			}
			a := sc.do(c.name, "", fields)
			storage.Replacing.Store(nil)
			a.refused(t, "stale")
			u.clock.skew.Store(0)
			if sc.expect() != draft {
				t.Error("the draft changed")
			}
			if d := sc.sessionDraft(); d.clock.Now() != clockWas || d.loop.Load() != loopWas {
				t.Error("the rehearsal's clock changed")
			}
			if !bytes.Equal(readOr(path), file) {
				t.Errorf("%s changed", config.SavedShowsFileName)
			}
			if r.a.Stack.Version() != version {
				t.Error("the house changed")
			}
			for _, d := range r.a.Effects.All() {
				if v, ok := registered[d.ID]; !ok || v != d.Version {
					t.Errorf("%s was registered anew", d.ID)
				}
			}
		})
	}
}

// The library's rules for shows (decision O4, for shows): a config show
// changed here reads "Changed here", can be restored (and that undone),
// and can't be deleted; a show made here can be deleted, unless another
// show contains it; a show can't go inside itself or a show it is in.
// The looks topic lists every show with what it contains and is in.
func TestTheLibrarysRulesForShows(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", map[string]any{"show": "evening"}).must(t)
	sc.do("show.set", "", map[string]any{"loop": true}).must(t)
	sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
	sc.libraryShowWhere("evening", func(s LibraryShow) bool { return s.Shadows && s.Source == "config" && s.Loop })
	sc.do("show.delete", "", map[string]any{"show": "evening"}).refused(t, "config_show")
	sc.do("show.restore", "", map[string]any{"show": "evening"}).must(t)
	sc.c.until(5*time.Second, "evening restored", func() bool {
		l, _ := last(sc.c, func(t Topics) *Library { return t.Looks })
		return l != nil && slices.ContainsFunc(l.Shows, func(s LibraryShow) bool { return s.ID == "evening" && !s.Shadows && !s.Loop })
	})
	sc.do("show.restore", "", map[string]any{"show": "evening"}).refused(t, "not_changed")
	sc.do("undo", "", nil).must(t) // the restore undone: changed here again
	if s, ok := r.a.Current().Config.SavedShow("evening"); !ok || !s.Loop {
		t.Fatalf("the restore undone: %+v %v", s, ok)
	}

	// A show made here, inside another made here.
	sc.do("show.open", "", map[string]any{"name": "Inner"}).must(t)
	sc.do("show.cue.add", "", map[string]any{"pattern": "solid"}).must(t)
	inner := sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Inner"}).must(t).Look
	sc.do("show.open", "", map[string]any{"name": "Outer"}).must(t)
	sc.do("show.cue.add", "", map[string]any{"pattern": inner, "for": 5.0}).must(t)
	outer := sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Outer"}).must(t).Look
	sc.libraryShowWhere(inner, func(s LibraryShow) bool { return slices.Contains(s.In, outer) })
	sc.libraryShowWhere(outer, func(s LibraryShow) bool { return slices.Contains(s.Contains, inner) })
	sc.do("show.delete", "", map[string]any{"show": inner}).refused(t, "bad_request")
	// Inner, opened, can't take Outer (which contains it) or itself.
	sc.do("show.open", "", map[string]any{"show": inner}).must(t)
	sc.do("show.cue.add", "", map[string]any{"pattern": outer}).refused(t, "contains")
	sc.do("show.cue.add", "", map[string]any{"pattern": inner}).refused(t, "contains")
	// Outer can be deleted, then Inner.
	sc.do("show.delete", "", map[string]any{"show": outer}).must(t)
	sc.do("show.delete", "", map[string]any{"show": inner}).must(t)
	if _, ok := r.a.Effects.Get(inner); ok {
		t.Error("a deleted show is still a pattern")
	}
	// The draft that was opened from Inner says its show is gone.
	m := sc.mineAt(0, "the show gone", func(m *Mine) bool { return m.Show != nil && m.Show.Gone })
	if !m.Show.Changed {
		t.Error("a draft whose show is gone isn't said to be changed")
	}
}

// The large site's thirty-act show opens as a draft with its thirty acts
// and every cue, draws, and steps through its acts on the rehearsal clock
// one by one, forward and back.
func TestTheThirtyActShowRehearses(t *testing.T) {
	r := newRig(t, rigOptions{site: "fictional-large"})
	sc := r.screen("")
	sc.do("show.open", "", map[string]any{"show": "almanac"}).must(t)
	st := sc.draftNow()
	if len(st.spec.Acts) != 30 || !st.drawable {
		t.Fatalf("almanac opened with %d acts, drawable %v (%s)", len(st.spec.Acts), st.drawable, st.problem)
	}
	u := r.uiOf()
	for i := 1; i < 30; i++ {
		sc.do("rehearse", "", map[string]any{"step": 1}).must(t)
		if at := u.rehearsalAt(sc.sessionDraft(), sc.draftNow()).at; at != float64(i*12) {
			t.Fatalf("step %d: at %v, want %d", i, at, i*12)
		}
	}
	sc.do("rehearse", "", map[string]any{"step": 1}).must(t)
	if at := u.rehearsalAt(sc.sessionDraft(), sc.draftNow()).at; at != 360 {
		t.Fatalf("past the last act: at %v, want the end (360)", at)
	}
	sc.do("rehearse", "", map[string]any{"step": -2}).must(t)
	if at := u.rehearsalAt(sc.sessionDraft(), sc.draftNow()).at; at != 336 {
		t.Fatalf("two acts back from the end: at %v, want 336", at)
	}
	m := sc.mineAt(0, "the draft", func(m *Mine) bool { return m.Show != nil && len(m.Show.Acts) == 30 })
	if m.Show.Length != 360 || m.Show.Acts[29].End != 360 || m.Show.Acts[0].Name == "" {
		t.Errorf("as shown: length %v, last act %+v", m.Show.Length, m.Show.Acts[29])
	}
}
