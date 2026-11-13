// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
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
// on the controllers or another screen; it never changes the house stack,
// and moving its clock two hours on never ends a look on the house that
// has an hour left. On the manual clock: each frame is drawn when the test
// moves the clock on.
func TestATwoCueShowIsMadeChangedAndRehearsedHere(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	timed, err := r.a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "solid",
		Params: map[string]any{"color": "#ff0000", "fade_in": "0s"}, Lifetime: stack.Lifetime{For: units.Duration(time.Hour)}})
	if err != nil {
		t.Fatal(err)
	}
	if y := r.frame()["yard"]; len(y) < 480*3 || !red(y[390*3:]) {
		t.Fatal("the porch is not sent red")
	}
	a, b := r.screen("A"), r.screen("B")
	a.watchMine("mine")
	b.watchMine("mine")
	clk.Advance(time.Second)
	r.frame()
	b.c.frameFrom(0, "B's first frame", func(byte, []byte) bool { return true })
	version, dimmers := r.a.Stack.Version(), r.a.LevelsVersion()

	a.do("show.open", "", a.replacing(map[string]any{"name": "Dusk walk"})).must(t)
	if st := a.draftNow(); st == nil || st.drawable || len(st.spec.Cues) != 0 {
		t.Fatalf("a new show: %+v", st)
	}
	// A is sent frames of its own: the first is sent once the clock has
	// moved past the house frame sent before it, whichever comes first.
	clk.Advance(time.Second)
	a.c.frameFrom(0, "A's first frame of its own", func(flags byte, _ []byte) bool { return flags&frames.FlagOwn != 0 })
	first := a.do("show.cue.add", "", a.on(map[string]any{"pattern": "solid", "place": "porch", "for": 7200.0,
		"settings": map[string]any{"color": "#0000ff"}})).must(t)
	second := a.do("show.cue.add", "", a.on(map[string]any{"look": "warm-white", "at": 5.0, "for": 10.0, "fade_in": 1.0})).must(t)
	if first.Item == "" || second.Item == "" || first.Item == second.Item {
		t.Fatalf("cue keys %q %q", first.Item, second.Item)
	}
	m := a.mineAt(0, "the two cues in A's own topic", func(m *Mine) bool { return m.Show != nil && len(m.Show.Cues) == 2 })
	if m.Show.Length != 7200 || len(m.Show.Cues[0].Light) == 0 || m.Show.Cues[0].Light[0] != "#0000ff" {
		t.Errorf("the draft as shown: length %v, first cue's light %v", m.Show.Length, m.Show.Cues[0].Light)
	}
	// What the rehearsal draws is read from the screen's own frame, drawn
	// as its drawer draws it (the frame the feed publishes for it).
	own := func(what string, want func([]byte) bool) {
		t.Helper()
		fr := newTryDraw(r.uiOf(), r.uiOf().sessions.get(a.session.Session)).frame()
		if fr == nil || !fr.Preview || !fr.Paused || !want(fr.RGB[994*3:]) {
			t.Fatalf("%s: A's own frame %+v", what, fr)
		}
	}
	own("the porch blue", blue)

	// Changed: the first cue green, the show twice as fast, an act.
	a.do("show.cue.change", "", a.on(map[string]any{"cue": first.Item, "settings": map[string]any{"color": "#00ff00"}})).must(t)
	a.do("show.set", "", a.on(map[string]any{"speed": 2.0, "name": "Dusk walk, quick"})).must(t)
	a.do("show.act.add", "", a.on(map[string]any{"name": "Arrival", "at": 0.0})).must(t)
	own("the porch green", green)

	// Rehearsed: moved to near its end (two hours of the show), stepped,
	// looped, sped up, played and paused.
	a.do("rehearse", "", a.on(map[string]any{"at": 7190.0})).must(t)
	if pos := r.uiOf().rehearsalAt(a.sessionDraft(), a.draftNow()); pos.at != 7190 {
		t.Errorf("moved to %v, want 7190", pos.at)
	}
	a.do("rehearse", "", a.on(map[string]any{"step": -1})).must(t)
	a.do("rehearse", "", a.on(map[string]any{"play": true, "speed": 16.0, "loop": true})).must(t)
	a.do("rehearse", "", a.on(map[string]any{"play": false})).must(t)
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
	if y := r.frame()["yard"]; !red(y[390*3:]) {
		t.Errorf("the porch is sent %v, want the house's red", y[390*3:390*3+3])
	}

	// Put away: nothing of its own is drawn for A any more.
	a.do("show.close", "", a.on(nil)).must(t)
	a.mineAt(0, "no show", func(m *Mine) bool { return m.Show == nil })
	if fr := newTryDraw(r.uiOf(), r.uiOf().sessions.get(a.session.Session)).frame(); fr != nil {
		t.Error("A still has frames of its own with its show put away")
	}
	if n := r.uiOf().tries.drawn(); n != 0 {
		t.Errorf("%d screens' own frames still drawn", n)
	}
}

// sessionDraft is the screen's showDraft.
func (sc *screen) sessionDraft() *showDraft {
	return sc.r.uiOf().sessions.get(sc.session.Session).draftOf()
}

// Done means, 2: a saved show is registered at once, with no restart, and
// can be put on; saving it again doesn't change it where it is on; it
// survives a restart, still playing as it was put on, and put on again
// plays as saved; undo takes that off. Read from what the controllers
// are sent, a frame at a time on the manual clock.
func TestASavedShowIsRegisteredSurvivesARestartAndCanBePutOn(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk, data: data})
	porch := func(what string, want func([]byte) bool) {
		t.Helper()
		clk.Advance(10 * time.Second) // past any fade
		if y := r.frame()["yard"]; len(y) < 480*3 || !want(y[390*3:]) {
			t.Fatalf("%s: the porch is sent %v", what, y[390*3:390*3+3])
		}
	}
	sc := r.screen("")
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Blue porch"})).must(t)
	cue := sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#0000ff"}})).must(t)
	sc.do("show.save", "", map[string]any{"expect": sc.expect()}).refused(t, "bad_request") // a new show needs a name
	id := sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Blue porch"}).must(t).Look
	if def, ok := r.a.Effects.Get(id); !ok || def.Version == "" {
		t.Fatalf("%q isn't registered once saved", id)
	}
	lib := sc.libraryShow(id)
	if lib.Source != "saved" || lib.Problem != "" {
		t.Fatalf("in the library: %+v", lib)
	}
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": "not-it"}).refused(t, "changed")
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": lib.Version}).must(t)
	porch("put on", blue)

	// Saved again, red: what is on stays blue.
	sc.do("show.cue.change", "", sc.on(map[string]any{"cue": cue.Item, "settings": map[string]any{"color": "#ff0000"}})).must(t)
	if again := sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t); len(again.Kept) != 1 {
		t.Errorf("saving said nothing of the show that is on: %+v", again)
	}
	porch("saved again", blue)

	r.stop()
	r = newRig(t, rigOptions{manual: true, clock: clk, data: data})
	if _, ok := r.a.Effects.Get(id); !ok {
		t.Fatal("after a restart the saved show isn't registered")
	}
	porch("after a restart", blue)
	sc = r.screen("")
	sc.do("show.put_on", "", map[string]any{"show": id, "expect": sc.libraryShow(id).Version}).must(t)
	porch("put on again, as saved", red)
	sc.do("undo", "", nil).must(t)
	porch("undone", blue)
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

// Every show command and rehearse, each once, leaves the house as it
// was: the stack, the dimmers, and what the fakes are sent. Only
// show.put_on changes the house, and its undo takes exactly it off. Each
// is one path: a draft or clock change staged at the house transaction's
// commit with nothing in the house changed, or a write of
// shows.saved.yaml, which touches no house lock.
func TestEveryShowCommandLeavesTheHouseAlone(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true})
	r.push("porch", "#ff0000")
	sc := r.screen("")
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Two"})).must(t)
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "solid", "place": "porch", "settings": map[string]any{"color": "#00ff00"}})).must(t)
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "chase", "at": 2.0, "for": 4.0})).must(t)
	sc.do("show.act.add", "", sc.on(map[string]any{"name": "One", "at": 0.0})).must(t)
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
		{"show.open", func() map[string]any { return map[string]any{"show": "evening"} }},
		{"show.set", func() map[string]any { return map[string]any{"speed": 1.5} }},
		{"show.save", func() map[string]any { return map[string]any{"expect": sc.expect()} }}, // evening changed here
		{"show.restore", func() map[string]any { return map[string]any{"show": "evening"} }},
		{"show.delete", func() map[string]any { return map[string]any{"show": "kept"} }},
		{"show.close", func() map[string]any { return nil }},
	}
	for _, c := range commands {
		version, dimmers := r.a.Stack.Version(), r.a.LevelsVersion()
		sc.do(c.name, "", sc.pressed(c.name, c.fields())).must(t)
		if v, d := r.a.Stack.Version(), r.a.LevelsVersion(); v != version || d != dimmers {
			t.Errorf("%s: the house moved (stack %d→%d, dimmers %d→%d)", c.name, version, v, dimmers, d)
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

// part is a cue or an act as the test expects it: its key, name and start.
type part struct {
	key, name string
	at        float64
}

// The draft's commands, each path once, against what each should leave:
// a cue added on top and under another, renamed and retimed, moved under
// another and to the top, taken out; acts added (kept in order of their
// start), renamed, taken out; the show's speed; show.undo back over a
// take-out (the cue comes back where it was, with its key); and each kind
// of refusal (a name taken, a cue or act gone, a version not shown, a
// move onto itself), which changes nothing.
func TestTheDraftsCommandsEachPath(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Paths"})).must(t)
	state := func() (cues, acts []part) {
		st := sc.draftNow()
		for i, c := range st.spec.Cues {
			cues = append(cues, part{st.cues[i], c.Name, secs(c.At)})
		}
		for i, a := range st.spec.Acts {
			acts = append(acts, part{st.acts[i], a.Name, secs(a.At)})
		}
		return cues, acts
	}
	expect := func(step string, cues, acts []part) {
		t.Helper()
		gc, ga := state()
		if !slices.Equal(gc, cues) || !slices.Equal(ga, acts) {
			t.Fatalf("after %s:\ncues %v\nwant %v\nacts %v\nwant %v", step, gc, cues, ga, acts)
		}
	}
	refused := func(name, code string, fields map[string]any) {
		t.Helper()
		before := sc.expect()
		sc.do(name, "", sc.pressed(name, fields)).refused(t, code)
		if sc.expect() != before {
			t.Fatalf("%s refused (%s) and the draft moved", name, code)
		}
	}
	add := func(fields map[string]any) string {
		t.Helper()
		fields["pattern"] = "solid"
		return sc.do("show.cue.add", "", sc.on(fields)).must(t).Item
	}
	glow := add(map[string]any{"name": "glow", "at": 1.0})
	tide := add(map[string]any{"name": "tide", "at": 2.0})
	wash := add(map[string]any{"name": "wash", "at": 3.0, "before": glow}) // under glow
	expect("three cues added", []part{{wash, "wash", 3}, {glow, "glow", 1}, {tide, "tide", 2}}, nil)
	refused("show.cue.add", "name_taken", map[string]any{"pattern": "solid", "name": "glow"})
	refused("show.cue.add", "not_found", map[string]any{"pattern": "solid", "before": "c0"})

	sc.do("show.cue.change", "", sc.on(map[string]any{"cue": glow, "name": "comet", "at": 5.0})).must(t)
	expect("glow renamed and retimed", []part{{wash, "wash", 3}, {glow, "comet", 5}, {tide, "tide", 2}}, nil)
	refused("show.cue.change", "name_taken", map[string]any{"cue": tide, "name": "comet"})
	refused("show.cue.change", "not_found", map[string]any{"cue": "c0", "at": 1.0})

	sc.do("show.cue.move", "", sc.on(map[string]any{"cue": tide, "before": wash})).must(t)
	expect("tide moved to the bottom", []part{{tide, "tide", 2}, {wash, "wash", 3}, {glow, "comet", 5}}, nil)
	sc.do("show.cue.move", "", sc.on(map[string]any{"cue": tide})).must(t)
	expect("tide moved to the top", []part{{wash, "wash", 3}, {glow, "comet", 5}, {tide, "tide", 2}}, nil)
	if a := sc.do("show.cue.move", "", sc.on(map[string]any{"cue": tide, "before": tide})).must(t); !a.Skipped {
		t.Error("a move onto itself changed something")
	}

	sc.do("show.cue.remove", "", sc.on(map[string]any{"cue": glow})).must(t)
	expect("comet taken out", []part{{wash, "wash", 3}, {tide, "tide", 2}}, nil)
	sc.do("show.undo", "", map[string]any{"expect": sc.expect()}).must(t)
	expect("the take-out undone", []part{{wash, "wash", 3}, {glow, "comet", 5}, {tide, "tide", 2}}, nil)
	refused("show.undo", "changed", map[string]any{"expect": "s0"})

	late := sc.do("show.act.add", "", sc.on(map[string]any{"name": "Late", "at": 8.0})).must(t).Item
	early := sc.do("show.act.add", "", sc.on(map[string]any{"name": "Early", "at": 0.0})).must(t).Item
	cues := []part{{wash, "wash", 3}, {glow, "comet", 5}, {tide, "tide", 2}}
	expect("two acts, in order of their start", cues, []part{{early, "Early", 0}, {late, "Late", 8}})
	refused("show.act.add", "name_taken", map[string]any{"name": "Late", "at": 1.0})
	sc.do("show.act.change", "", sc.on(map[string]any{"act": late, "name": "Finale", "at": 6.0})).must(t)
	expect("an act renamed and moved", cues, []part{{early, "Early", 0}, {late, "Finale", 6}})
	sc.do("show.act.remove", "", sc.on(map[string]any{"act": early})).must(t)
	expect("an act taken out", cues, []part{{late, "Finale", 6}})
	refused("show.act.remove", "not_found", map[string]any{"act": early})

	sc.do("show.set", "", sc.on(map[string]any{"speed": 2.0})).must(t)
	if st := sc.draftNow(); st.spec.Speed == nil || *st.spec.Speed != 2 {
		t.Errorf("the show's speed: %v", st.spec.Speed)
	}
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
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Turns"})).must(t)
	cue := sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "chase", "place": "porch",
		"settings": map[string]any{"speed": "2 m/s", "spacing": "3 m", "tail": "1 m"}})).must(t)
	u := r.uiOf()
	s := u.sessions.get(sc.session.Session)
	draw := func(at float64) []byte {
		t.Helper()
		sc.do("rehearse", "", sc.on(map[string]any{"at": at})).must(t)
		d := newTryDraw(u, s)
		fr := d.frame()
		if fr == nil || !fr.Paused || !fr.Preview {
			t.Fatalf("at %v: no paused frame of its own: %+v", at, fr)
		}
		return fr.RGB
	}
	speed := func(v string) {
		t.Helper()
		sc.do("show.cue.change", "", sc.on(map[string]any{"cue": cue.Item, "settings": map[string]any{"speed": v}})).must(t)
	}
	early := draw(1)
	// A change of speed keeps the pattern where it is at the moment it is
	// made, on the rehearsal's clock: the same moment draws the same just
	// before and just after it.
	at8 := draw(8)
	speed("3 m/s")
	if now := draw(8); !bytes.Equal(now, at8) {
		t.Fatal("a change of speed moved the pattern at the moment it was made")
	}
	draw(10)
	speed("-2 m/s") // a turn at 10 s
	sc.do("rehearse", "", sc.on(map[string]any{"at": 10.3})).must(t)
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

// Undo of a show change asks first if and only if someone else changed
// that show since (the build's decision 18), one case for each way: no
// one (it doesn't ask); another screen saving another show (it doesn't);
// another screen saving it, even exactly as it was (it asks: nothing is
// compared); and a reload, which is a source and marks every show's
// items whatever it changed (WP19 review 1, R2), here one that changed
// nothing. Confirmed, the undo puts X back as it was before A's save.
func TestShowUndoAsksIffSomeoneElseChangedTheShow(t *testing.T) {
	type op struct {
		name    string
		touches bool // marks X's item
		do      func(r *rig, a, b *screen)
	}
	saveAs := func(sc *screen, show, color string) {
		sc.do("show.open", "", sc.replacing(map[string]any{"show": show})).must(t)
		st := sc.draftNow()
		sc.do("show.cue.change", "", sc.on(map[string]any{"cue": st.cues[0], "settings": map[string]any{"color": color}})).must(t)
		sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
	}
	ops := []op{
		{"nobody else", false, func(*rig, *screen, *screen) {}},
		{"B saves Y", false, func(r *rig, a, b *screen) { saveAs(b, "y", "#00ff00") }},
		{"B saves X", true, func(r *rig, a, b *screen) { saveAs(b, "x", "#00ff00") }},
		{"B saves X as it was", true, func(r *rig, a, b *screen) { saveAs(b, "x", "#0000ff") }},
		{"a reload that changes nothing", true, func(r *rig, a, b *screen) {
			if _, err := r.a.Reload(); err != nil {
				t.Fatal(err)
			}
		}},
	}
	for _, o := range ops {
		touched := o.touches
		seq := []op{o}
		t.Run(o.name, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			a, b := r.screen("A"), r.screen("B")
			for _, id := range []string{"x", "y"} {
				a.do("show.open", "", a.replacing(map[string]any{"name": id})).must(t)
				a.do("show.cue.add", "", a.on(map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}})).must(t)
				a.do("show.save", "", map[string]any{"expect": a.expect(), "name": id}).must(t)
			}
			// A's step: X saved blue. Then the others; then A undoes it.
			b.do("show.open", "", b.replacing(map[string]any{"show": "x"})).must(t)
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

// A show command held up past its deadline at the last moment before its
// change is refused as stale and changes nothing, one case for each way a
// show command changes something: a draft's change (every draft command
// stages its draft with House.Also, at the house transaction's commit),
// the rehearsal's clock (staged the same way), a put-on (the house
// transaction's own commit), a write of shows.saved.yaml (save, restore
// and delete all write through setShow, at the replace before the
// rename), and an undo's write (showUndoStep, likewise).
func TestEveryShowCommandIsRefusedWhenLate(t *testing.T) {
	type late struct {
		name   string
		write  bool // made at the replace of shows.saved.yaml
		fields func(sc *screen) map[string]any
	}
	cases := []late{
		{"show.cue.add", false, func(*screen) map[string]any { return map[string]any{"pattern": "solid"} }},
		{"rehearse", false, func(*screen) map[string]any { return map[string]any{"play": true, "at": 3.0} }},
		{"show.put_on", false, func(sc *screen) map[string]any {
			return map[string]any{"show": "evening", "expect": sc.libraryShow("evening").Version}
		}},
		{"show.save", true, func(sc *screen) map[string]any { return map[string]any{"expect": sc.expect()} }},
		{"undo", true, func(*screen) map[string]any { return nil }}, // of the save of evening
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("")
			u := r.uiOf()
			// A show made here (kept), evening changed here, and evening open
			// with a change of its own: every command has something to do.
			sc.do("show.open", "", sc.replacing(map[string]any{"name": "Kept"})).must(t)
			sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "solid"})).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Kept"}).must(t)
			sc.do("show.open", "", sc.replacing(map[string]any{"show": "evening"})).must(t)
			sc.do("show.set", "", sc.on(map[string]any{"speed": 1.5})).must(t)
			sc.do("show.save", "", map[string]any{"expect": sc.expect()}).must(t)
			sc.do("show.set", "", sc.on(map[string]any{"speed": 2.0})).must(t)
			sc.do("show.act.add", "", sc.on(map[string]any{"name": "First", "at": 0.0})).must(t)
			fields := sc.pressed(c.name, c.fields(sc))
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
				u.hooks.committing.Store(&hook)
				defer u.hooks.committing.Store(nil)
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
	sc.do("show.open", "", sc.replacing(map[string]any{"show": "evening"})).must(t)
	sc.do("show.set", "", sc.on(map[string]any{"loop": true})).must(t)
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
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Inner"})).must(t)
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": "solid"})).must(t)
	inner := sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Inner"}).must(t).Look
	sc.do("show.open", "", sc.replacing(map[string]any{"name": "Outer"})).must(t)
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": inner, "for": 5.0})).must(t)
	outer := sc.do("show.save", "", map[string]any{"expect": sc.expect(), "name": "Outer"}).must(t).Look
	sc.libraryShowWhere(inner, func(s LibraryShow) bool { return slices.Contains(s.In, outer) })
	sc.libraryShowWhere(outer, func(s LibraryShow) bool { return slices.Contains(s.Contains, inner) })
	sc.do("show.delete", "", map[string]any{"show": inner}).refused(t, "bad_request")
	// Inner, opened, can't take Outer (which contains it) or itself.
	sc.do("show.open", "", sc.replacing(map[string]any{"show": inner})).must(t)
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": outer})).refused(t, "contains")
	sc.do("show.cue.add", "", sc.on(map[string]any{"pattern": inner})).refused(t, "contains")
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

// Step by act, as stepTo decides it: forward to the next act's start,
// past the last to the end; back to this act's start, or within a second
// of it the one before; with no acts, by the cues' starts; a step of any
// size goes no further than the marks there are.
func TestStepByAct(t *testing.T) {
	acts := &draftState{spec: config.Show{Acts: []config.ShowAct{{Name: "a", At: "0 s"}, {Name: "b", At: "12 s"}, {Name: "c", At: "24 s"}}}}
	cues := &draftState{spec: config.Show{Cues: []config.ShowCue{{Effect: "solid", At: "5 s"}, {Effect: "solid", At: "9 s"}}}}
	for _, c := range []struct {
		name    string
		st      *draftState
		t, want float64
		n       int
	}{
		{"forward to the next act", acts, 3, 12, 1},
		{"forward from an act's start", acts, 12, 24, 1},
		{"past the last act, the end", acts, 30, 36, 1},
		{"back to this act's start", acts, 15, 12, -1},
		{"back within a second of it, the one before", acts, 12.5, 0, -1},
		{"two forward", acts, 0, 24, 2},
		{"no acts: by the cues' starts", cues, 6, 9, 1},
		{"a huge step back: 0", acts, 30, 0, -(1 << 50)},
		{"a huge step forward: the end", acts, 0, 36, 1 << 50},
	} {
		if got := stepTo(c.st, c.t, 36, c.n); got != c.want {
			t.Errorf("%s: %v steps from %v went to %v, want %v", c.name, c.n, c.t, got, c.want)
		}
	}
}

// count is how many frames the client has been sent.
func (c *client) count() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.frames)
}

// on is fields with the draft this screen shows named (draft), as a
// press on the screen carries it.
func (sc *screen) on(fields map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range fields {
		out[k] = v
	}
	if st := sc.draftNow(); st != nil {
		out["draft"] = st.life
	}
	return out
}

// replacing is show.open's fields naming the draft the screen shows open
// (replace), as a press on the screen carries it.
func (sc *screen) replacing(fields map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range fields {
		out[k] = v
	}
	if st := sc.draftNow(); st != nil {
		out["replace"] = st.life
	}
	return out
}

// pressed is a command's fields as a press on the screen carries them:
// show.open names the draft it replaces, a command on a draft names it.
func (sc *screen) pressed(name string, fields map[string]any) map[string]any {
	switch {
	case name == "show.open":
		return sc.replacing(fields)
	case name == "rehearse" || strings.HasPrefix(name, "show.cue.") || strings.HasPrefix(name, "show.act.") || name == "show.set" || name == "show.close":
		return sc.on(fields)
	}
	return fields
}
