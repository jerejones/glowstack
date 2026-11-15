// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/frames"
)

func mine(t Topics) *Mine { return t.Mine }

// watchMine asks for this screen's own frames of the porch.
func (sc *screen) watchMine(show string) {
	sc.r.t.Helper()
	if err := sc.c.send(WatchMessage{Type: "watch", Topics: watchable, Frames: &FrameWatch{FPS: 20, Show: show, Areas: []string{"porch"}}}); err != nil {
		sc.r.t.Fatal(err)
	}
	sc.c.until("watching", func() bool { return len(sc.c.watch) > 0 && sc.c.watch[len(sc.c.watch)-1].Show == show })
}

// mineAt waits for the screen to have been sent v or later (the pending
// rule) and its newest mine topic to hold ok.
func (sc *screen) mineAt(v uint64, what string, ok func(*Mine) bool) *Mine {
	sc.r.t.Helper()
	var m *Mine
	sc.c.until(what, func() bool {
		m, _ = last(sc.c, mine)
		return m != nil && sc.c.v() >= v && ok(m)
	})
	return m
}

// v is the newest state version the client was sent. c.mu is held.
func (c *client) v() uint64 {
	if len(c.states) == 0 {
		return 0
	}
	return c.states[len(c.states)-1].msg.V
}

// frameFrom waits for a frame from the client that holds ok, after the
// first skip frames: an event, never a duration (K2b review 1, N1). Each
// message the client reads wakes it (client.wake, given after the message
// is kept), so it checks every frame as it arrives, and it ends when one
// holds, or fails when the socket closes. What it waits for is produced
// without a wait of its own: a drawer draws its first frame as it starts,
// and its ticker is armed before the watch is answered; the house's frame
// is drawn by the test (rig.frame); the socket's pacing timer is set at
// the moment its frame is due, so a manual clock moved before it was armed
// fires it at once. It holds no lock while it waits. The test's own
// timeout (go test -timeout) is the only deadline: reaching it is a
// deadlock to read from the goroutine dump, not a slow machine.
func (c *client) frameFrom(skip int, what string, ok func(flags byte, rgb []byte) bool) {
	c.t.Helper()
	for {
		c.mu.Lock()
		for _, f := range c.frames[min(skip, len(c.frames)):] {
			if len(f.msg) > frames.HeaderSize && ok(f.msg[1], f.msg[frames.HeaderSize:]) {
				c.mu.Unlock()
				return
			}
		}
		closed, n := c.closed, len(c.frames)
		c.mu.Unlock()
		if closed != nil {
			c.t.Fatalf("waiting for %s: the socket closed (%v) after %d frames", what, closed, n)
		}
		<-c.wake
	}
}

func red(rgb []byte) bool  { return rgb[0] > 200 && rgb[1] < 30 && rgb[2] < 30 }
func warm(rgb []byte) bool { return rgb[0] > 200 && rgb[1] > 80 }

// A try-on is drawn in its own screen's frames and state only: never in
// another screen's, never in the frames the controllers are sent, and
// never in the house stack's
// version, whatever the try-on commands do. Only Put on changes the
// house.
func TestATryOnIsThisScreensOwn(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.push("porch", "#ff0000")
	clk.Advance(10 * time.Second) // its fade in over
	if y := r.frame()["yard"]; len(y) < 480*3 || !red(y[390*3:]) {
		t.Fatal("the porch is not sent red")
	}
	a, b := r.screen("A"), r.screen("B")
	a.watchMine("mine")
	b.watchMine("mine")
	clk.Advance(time.Second)
	r.frame()
	b.c.frameFrom(0, "B's first frame", func(byte, []byte) bool { return true })
	version := r.a.Stack.Version()

	start := a.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	if start.Item == "" || start.Undo != nil {
		t.Fatalf("tryon.start replied %+v", start)
	}
	m := a.mineAt(start.V, "A's try-on in its own topic", func(m *Mine) bool { return m.TryOn != nil })
	if len(m.TryOn.Looks) != 1 || m.TryOn.Looks[0].Look != "warm-white" || m.TryOn.Looks[0].Place.Name != "Porch" {
		t.Fatalf("A's try-on: %+v", m.TryOn)
	}
	if len(m.TryOn.Over) != 1 || m.TryOn.Over[0].Place != "Porch" {
		t.Errorf("goes on top of %+v, want the red look on the porch", m.TryOn.Over)
	}
	clk.Advance(time.Second) // A's next frame is due
	a.c.frameFrom(0, "A's own frame of its try-on", func(flags byte, rgb []byte) bool { return flags&frames.FlagOwn != 0 && warm(rgb) })

	steps := []struct {
		name   string
		fields map[string]any
	}{
		{"tryon.change", map[string]any{"item": start.Item, "settings": map[string]any{"brightness": 0.5}}},
		{"tryon.add", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#0000ff"}, "place": map[string]any{"targets": []string{"shed"}, "except": []string{}}}},
		{"tryon.change", map[string]any{"item": start.Item, "lifetime": map[string]any{"for": "10 min"}}},
		{"tryon.drop", map[string]any{"item": start.Item}},
		{"tryon.clear", nil},
	}
	for _, s := range steps {
		s := a.do(s.name, "", s.fields).must(t)
		if v := r.a.Stack.Version(); v != version {
			t.Fatalf("the house stack went from version %d to %d", version, v)
		}
		a.mineAt(s.V, "A's mine after the command", func(*Mine) bool { return true })
	}

	// B saw none of it: no frame of its own, no mine with a try-on, the
	// porch red in every frame.
	b.c.mu.Lock()
	for _, st := range b.c.states {
		if m := st.msg.Topics.Mine; m != nil && m.TryOn != nil {
			t.Errorf("B was sent a try-on: %+v", m.TryOn)
		}
	}
	for _, f := range b.c.frames {
		if f.msg[1]&frames.FlagOwn != 0 || !red(f.msg[frames.HeaderSize:]) {
			t.Errorf("B was sent flags %d, porch %v", f.msg[1], f.msg[frames.HeaderSize:frames.HeaderSize+3])
			break
		}
	}
	nb := len(b.c.frames)
	b.c.mu.Unlock()
	if nb == 0 {
		t.Error("B was sent no frames")
	}
	if y := r.frame()["yard"]; !red(y[390*3:]) {
		t.Errorf("the porch is sent %v, want red throughout", y[390*3:390*3+3])
	}
	// With its try-on gone, A's "mine" is the house's frames again.
	a.c.mu.Lock()
	n := len(a.c.frames)
	a.c.mu.Unlock()
	clk.Advance(time.Second)
	r.frame()
	a.c.frameFrom(n, "A's frames as the house again", func(flags byte, rgb []byte) bool { return flags&frames.FlagOwn == 0 && red(rgb) })
	if r.uiOf().tries.drawn() != 0 {
		t.Errorf("%d try-ons still drawn", r.uiOf().tries.drawn())
	}
}

// Put on puts the try-on's looks on in order, a change in place, and
// clears the try-on; one undo takes exactly them off and back.
//
// On the test's clock, with frames drawn only when it draws them: a look
// taken off is dropped from the house at the first frame drawn once its
// fade has ended, and that raises the house's version, which a try-on's
// version holds (decision 19). With the app's own frame loop, a frame
// drawn between withTry and the Put on that names it got the Put on
// refused as changed (T-hang: it was, on a loaded machine).
func TestPutOnInOrderAndOneUndo(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	under := r.push("shed", "#00ff00")
	other := r.push("yard", "#0000ff")
	sc := r.screen("")
	before := r.a.Stack.List()

	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	sc.do("tryon.add", "", map[string]any{"look": "glitter"}).must(t)
	sc.do("tryon.add", "", map[string]any{"edit": under, "settings": map[string]any{"brightness": 0.4}}).must(t)
	put := sc.do("tryon.put_on", "", sc.withTry(nil)).must(t)
	if put.Undo == nil {
		t.Fatal("Put on left nothing to undo")
	}
	got := r.a.Stack.List()
	if len(got) != 4 || got[0].Preset != "glitter" || got[1].Preset != "warm-white" || got[2].ID != other || got[3].ID != under {
		t.Fatalf("the house after Put on, top first: %+v", got)
	}
	if got[3].Params["brightness"] != 0.4 || got[3].Owner != before[1].Owner {
		t.Errorf("the change in place: %+v", got[3])
	}
	if got[0].Owner != "screen" || got[0].Target != "everything" {
		t.Errorf("a new look with no place: %+v", got[0])
	}
	sc.mineAt(put.V, "the try-on cleared", func(m *Mine) bool { return m.TryOn == nil && m.Undo != nil })

	sc.do("undo", "", nil).must(t)
	after := r.a.Stack.List()
	if len(after) != 2 || after[0].ID != other || after[1].ID != under || after[1].Params["brightness"] != nil {
		t.Fatalf("after one undo: %+v", after)
	}

	// "Put on, and take everything else off", and its undo.
	sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	sc.do("tryon.put_on", "", sc.withTry(map[string]any{"only": true})).must(t)
	if l := r.a.Stack.List(); len(l) != 1 || l[0].Preset != "warm-white" {
		t.Fatalf("after Put on, only: %+v", l)
	}
	sc.do("undo", "", nil).must(t)
	if l := r.a.Stack.List(); len(l) != 2 || l[0].ID != other || l[1].ID != under {
		t.Fatalf("after its undo: %+v", l)
	}
}

// The try-on's amber line says which other looks are on the dimmers its
// raise would set (decision 20: where the looks are, never what will
// light): the screen's mine topic carries them as also, and none when the
// zone holds no other look.
func TestATryOnSaysWhatElseIsOnItsDarkZones(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0}).must(t)
	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	m := sc.mineAt(0, "the porch at 0% in the try-on", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Dark) == 1 })
	if len(m.TryOn.Also) != 0 {
		t.Fatalf("nothing else is on the porch, yet also: %+v", m.TryOn.Also)
	}
	other := r.push("porch", "#00ff00")
	m = sc.mineAt(0, "the other look on the porch", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Also) > 0 })
	if len(m.TryOn.Dark) != 1 || m.TryOn.Dark[0].Zone != "porch" || !slices.Equal(lookIDs(m.TryOn.Also), []string{other}) {
		t.Fatalf("dark %+v, also %+v: want the porch, and the look on it", m.TryOn.Dark, m.TryOn.Also)
	}
}

// A try-on ignores the dimmers (decision O2) and says which at 0% would
// keep it dark; dimmer.raise for the try-on raises just those.
func TestDimmerRaiseForATryOn(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0}).must(t)
	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	m := sc.mineAt(0, "the porch at 0% in the try-on", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Dark) == 1 })
	if d := m.TryOn.Dark[0]; d.Zone != "porch" || d.To != 1 {
		t.Fatalf("dark: %+v", m.TryOn.Dark)
	}
	raised := sc.do("dimmer.raise", "", sc.withTry(map[string]any{"tryon": true})).must(t)
	if len(raised.Raised) != 1 || r.level("porch") != 1 {
		t.Fatalf("raised %+v; porch at %v", raised.Raised, r.level("porch"))
	}
	sc.mineAt(raised.V, "nothing dark any more", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Dark) == 0 })
	sc.do("undo", "", nil).must(t)
	if r.level("porch") != 0 {
		t.Errorf("after undo the porch is at %v", r.level("porch"))
	}
	sc.do("tryon.clear", "", nil).must(t)
	sc.do("dimmer.raise", "", sc.withTry(map[string]any{"tryon": true})).refused(t, "no_tryon")
}

// At most eight try-ons are drawn at once. The ninth screen is told, sees
// the house, and gets its own frames once a place is free.
func TestEightTryOnsAreDrawn(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	var scs []*screen
	for i := range maxTryFeeds + 1 {
		sc := r.screen("")
		sc.watchMine("mine")
		sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
		if i < maxTryFeeds {
			sc.c.frameFrom(0, "an own frame", func(flags byte, _ []byte) bool { return flags&frames.FlagOwn != 0 })
		}
		scs = append(scs, sc)
	}
	ninth := scs[maxTryFeeds]
	ninth.mineAt(0, "the ninth told", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.TooMany != "" })
	if n := r.uiOf().tries.drawn(); n != maxTryFeeds {
		t.Fatalf("%d drawn, want %d", n, maxTryFeeds)
	}
	ninth.c.mu.Lock()
	for _, f := range ninth.c.frames {
		if f.msg[1]&frames.FlagOwn != 0 {
			t.Error("the ninth was sent a frame of its own")
		}
	}
	n := len(ninth.c.frames)
	ninth.c.mu.Unlock()
	for _, sc := range scs[:maxTryFeeds] {
		if m, _ := latest(sc.c, mine); m == nil || m.TryOn == nil || m.TryOn.TooMany != "" {
			t.Errorf("a screen with a place reads %+v", m)
		}
	}
	scs[0].do("tryon.clear", "", nil).must(t)
	ninth.mineAt(0, "the ninth no longer told", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.TooMany == "" })
	ninth.c.frameFrom(n, "the ninth's own frame", func(flags byte, _ []byte) bool { return flags&frames.FlagOwn != 0 })
	// A screen that stops watching its own frames gives its place up.
	scs[1].watchMine("house")
	scs[1].c.until("a place given up", func() bool { return r.uiOf().tries.drawn() == maxTryFeeds-1 })
}

// A try-on survives changes underneath it: a change to a look on the
// house follows what others do to the rest of that look, and when the
// look leaves the house it is gone, not drawn, and Put on is refused.
func TestATryOnSurvivesChangesUnderIt(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc, other := r.screen(""), r.screen("")
	start := sc.do("tryon.start", "", map[string]any{"edit": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	other.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	m := sc.mineAt(0, "the other change followed", func(m *Mine) bool {
		return m.TryOn != nil && m.TryOn.Looks[0].Settings["color"] == "#00ff00"
	})
	if l := m.TryOn.Looks[0]; l.Edit != id || l.Settings["brightness"] != 0.5 || l.Brightness != 0.5 {
		t.Fatalf("the change tried on: %+v", l)
	}
	other.do("look.take_off", "", map[string]any{"look": id}).must(t)
	sc.mineAt(0, "gone", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Gone })
	sc.do("tryon.put_on", "", sc.withTry(nil)).refused(t, "gone")
	sc.do("tryon.drop", "", map[string]any{"item": start.Item}).must(t)
	if m, _ := latest(sc.c, mine); m == nil {
		t.Fatal("no mine")
	}
}

// Every try-on command needs a session; a session-less call is refused.
func TestTryOnNeedsASession(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	for _, name := range []string{"tryon.start", "tryon.add", "tryon.change", "tryon.drop", "tryon.clear", "tryon.put_on"} {
		r.send(name, CommandRequest{}, nil).refused(t, "needs_session")
	}
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"look": "nope"}).refused(t, "not_found")
	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "pattern": "solid"}).refused(t, "bad_request")
	sc.do("tryon.put_on", "", sc.withTry(nil)).refused(t, "no_tryon")
	if slices.ContainsFunc(r.log.all(), func(s string) bool { return len(s) > 9 && s[:9] == "level=ERR" }) {
		t.Errorf("a refusal logged an error:\n%v", r.log.all())
	}
}

// A try-on's stack is drawn on its own clock (SetDrawnClock). A speed
// change made in a try-on, turned round within half a second, draws the
// same frame at a time after it whether the clock got there straight or
// was moved back past the change (more than clock.Slack) and forward
// again; and nothing on the way is blank where the look is.
func TestATryOnSpeedChangeOnItsOwnClock(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	start := sc.do("tryon.start", "", map[string]any{"look": "comet-chase", "settings": map[string]any{"overlay": false}}).must(t)
	u := r.uiOf()
	s := u.sessions.get(sc.session.Session)
	tr := s.try.Load()
	tr.clock.Pause()
	t0 := tr.clock.Now()
	sc.do("tryon.change", "", map[string]any{"item": start.Item, "settings": map[string]any{"speed": "3 m/s"}}).must(t)
	tr.clock.Step(300 * time.Millisecond)
	sc.do("tryon.change", "", map[string]any{"item": start.Item, "settings": map[string]any{"speed": "-2 m/s"}}).must(t)
	d := newTryDraw(u, s, "")
	at := func(off time.Duration) []byte {
		tr.clock.Seek(t0.Add(off))
		return d.frame().RGB
	}
	straight := at(2 * time.Second)
	if !slices.ContainsFunc(straight, func(b byte) bool { return b > 0 }) {
		t.Fatal("the chase is not drawn")
	}
	for _, back := range []time.Duration{-time.Second, 100 * time.Millisecond, 250 * time.Millisecond, 600 * time.Millisecond} {
		if f := at(back); f == nil {
			t.Fatalf("no frame at %v", back)
		}
		if again := at(2 * time.Second); !slices.Equal(again, straight) {
			t.Errorf("after a seek back to %v, the frame 2 s on differs", back)
		}
	}
}

// withTry is fields with the version of the try-on this screen has as
// "expect": what the screen names when it puts the try-on on or raises
// the dimmers for it (decision 19). With no try-on, fields as they are.
func (sc *screen) withTry(fields map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range fields {
		out[k] = v
	}
	u := sc.r.uiOf()
	if t := u.sessions.get(sc.session.Session).try.Load(); t != nil {
		out["expect"] = tryVersion(t.load(), u.app.Stack.Version(), u.app.LevelsVersion(), u.app.Current().Gen)
	}
	return out
}

// withTryFor is withTry for the commands that name a try-on's version.
func (sc *screen) withTryFor(name string, fields map[string]any) map[string]any {
	if name == "tryon.put_on" || name == "dimmer.raise" && fields["tryon"] == true {
		return sc.withTry(fields)
	}
	return fields
}

// A try-on says the settings it plays with and its pitch, as the house
// says them for a look that is on, so a settings panel shows every
// setting of a try-on (WP8: the studio's settings panel). An edit of a
// look that is on starts from the house's values, with its own change
// over them.
func TestATryOnSaysItsValues(t *testing.T) {
	r := newRig(t, rigOptions{})
	under := r.push("shed", "#00ff00")
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"edit": under, "settings": map[string]any{"brightness": 0.4}}).must(t)
	m := sc.mineAt(0, "the try-on", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	got := m.TryOn.Looks[0]
	house := r.uiOf().house().Looks[0]
	if got.Values["color"] != house.Values["color"] || got.Values["brightness"] != 0.4 {
		t.Errorf("the edit's values: %v; the house's: %v", got.Values, house.Values)
	}
	if got.Pitch <= 0 || got.Pitch != house.Pitch {
		t.Errorf("the edit's pitch %v, the house's %v", got.Pitch, house.Pitch)
	}
}

// Review 1, M3: a try-on says its own See-through reading, the engine's, from
// its own settings: a sparkle over what is under it leaves gaps (Mixes), a
// solid covers (Off), and an edit's own blend is read, not its look's on the
// house.
func TestATryOnSaysItsSeeThrough(t *testing.T) {
	r := newRig(t, rigOptions{})
	under := r.push("shed", "#00ff00")
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"pattern": "sparkle", "settings": map[string]any{"blend": "over"}}).must(t)
	m := sc.mineAt(0, "the sparkle try-on", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	if st := m.TryOn.Looks[0].SeeThrough; st == nil || !st.Gaps || st.Mode == "off" {
		t.Errorf("a sparkle tried on over what is under it: %+v, want gaps and not off", st)
	}
	sc.do("tryon.clear", "", map[string]any{}).must(t)
	sc.mineAt(0, "cleared", func(m *Mine) bool { return m.TryOn == nil })
	sc.do("tryon.start", "", map[string]any{"edit": under}).must(t)
	m = sc.mineAt(0, "the edit", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	if st := m.TryOn.Looks[0].SeeThrough; st == nil || st.Gaps || st.Mode != "off" {
		t.Errorf("a solid's edit: %+v, want off", st)
	}
	it := m.TryOn.Looks[0]
	sc.do("tryon.change", m.TryOn.Version, map[string]any{"item": it.Item, "settings": map[string]any{"blend": "add"}}).must(t)
	m = sc.mineAt(0, "the edit adds", func(m *Mine) bool {
		return m.TryOn != nil && m.TryOn.Looks[0].SeeThrough != nil && m.TryOn.Looks[0].SeeThrough.Mode != "off"
	})
	if st := m.TryOn.Looks[0].SeeThrough; st.Mode != "adds" {
		t.Errorf("the edit set to add: %+v, want adds", st)
	}
	if h := r.uiOf().house().Looks[0].About.SeeThrough; h.Mode != "off" {
		t.Errorf("the look on the house changed: %+v", h)
	}
}

// WP8 after decision 27: an edit says what it sets on its look. Started with
// nothing (the desk's panel opening on a look that is on), it sets nothing;
// a change makes it set that value, and only that one.
func TestATryOnEditSaysWhatItSets(t *testing.T) {
	r := newRig(t, rigOptions{})
	under := r.push("shed", "#00ff00")
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"edit": under}).must(t)
	m := sc.mineAt(0, "the edit", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	if s := m.TryOn.Looks[0].Sets; len(s) != 0 {
		t.Errorf("an edit started with nothing sets %v", s)
	}
	it := m.TryOn.Looks[0]
	sc.do("tryon.change", m.TryOn.Version, map[string]any{"item": it.Item, "settings": map[string]any{"brightness": 0.4}}).must(t)
	m = sc.mineAt(0, "the edit changed", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks[0].Sets) > 0 })
	if s := m.TryOn.Looks[0].Sets; len(s) != 1 {
		t.Errorf("a brightness changed: sets %v, want that one value", s)
	}
	sc.do("tryon.clear", "", map[string]any{}).must(t)
	sc.mineAt(0, "cleared", func(m *Mine) bool { return m.TryOn == nil })
	sc.do("tryon.start", "", map[string]any{"pattern": "solid"}).must(t)
	m = sc.mineAt(0, "a new look", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	if s := m.TryOn.Looks[0].Sets; s == nil || len(s) != 0 {
		t.Errorf("a new look sets %v, want []", s)
	}
}
