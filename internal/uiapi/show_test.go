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
	var out LibraryShow
	sc.c.until(5*time.Second, "show "+id+" in the library", func() bool {
		l, _ := last(sc.c, func(t Topics) *Library { return t.Looks })
		if l == nil {
			return false
		}
		for _, s := range l.Shows {
			if s.ID == id {
				out = s
				return true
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
		{"show.set", func() map[string]any { return map[string]any{"loop": true, "hold": false, "speed": 0.5, "length": 30.0} }},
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
	keyN := 0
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
				keyN++
				c := modelCue{key: fmt.Sprintf("c%d", keyN), name: n, at: at}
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
				keyN++
				next.acts = append(next.acts, modelCue{key: fmt.Sprintf("a%d", keyN), name: n, at: at})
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
