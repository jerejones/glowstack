// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// Decision 34: every write is listed for the screens, with who made it and
// the things it touched, as decision 18's marking point saw it, so a
// screen tells its own write from another hand's by the source, never by
// comparing values.

// The hub lists the writes in order and no later than the message whose
// topics hold them: a foreign write and then this screen's own, coalesced
// into one message, are both there, the foreign one first; and a socket
// left behind the writes the hub still keeps is told of the gap.
func TestTouchesAreListedInOrderAndAGapIsSaid(t *testing.T) {
	t.Parallel()
	content := map[string]string{}
	for _, tp := range knownTopics {
		content[tp] = "0"
	}
	h := newHub(func(tp string) any { return content[tp] }, func() uint64 { return 0 }, func(b journal.By) Source { return Source{Kind: string(b.Kind)} })
	st := sent{topics: map[string]uint64{}}
	h.message(&st, knownTopics, 1, &firstInfo{"x", "s1", 0})
	bands := "look:L/settings/bands"
	h.touch(Touch{By: Source{Kind: "screen", Screen: "s2"}, Things: []string{bands}})
	h.touch(Touch{By: Source{Kind: "screen", Screen: "s1"}, Things: []string{bands}, Seq: 7})
	h.update()
	var m touchedMessage
	if err := json.Unmarshal(h.message(&st, knownTopics, 1, nil), &m); err != nil {
		t.Fatal(err)
	}
	if len(m.Touched) != 2 || m.Touched[0].By.Screen != "s2" || m.Touched[1].By.Screen != "s1" || m.Touched[1].Seq != 7 || m.Gap {
		t.Fatalf("one message, the foreign write then this screen's own: %+v (gap %v)", m.Touched, m.Gap)
	}
	// A write that changed no topic is still published.
	h.touch(Touch{By: Source{Kind: "automation"}, Things: []string{bands}})
	h.update()
	if raw := h.message(&st, knownTopics, 1, nil); raw == nil || !strings.Contains(string(raw), `"touched":[{`) {
		t.Fatalf("a write with no topic changed was not published: %s", raw)
	}
	// A socket behind more writes than the hub keeps is told of the gap.
	behind := sent{topics: map[string]uint64{}, v: st.v}
	for range keepChanges + 2 {
		h.touch(Touch{By: Source{Kind: "api"}, Things: []string{bands}})
		h.update()
	}
	var g touchedMessage
	if err := json.Unmarshal(h.message(&behind, knownTopics, 1, nil), &g); err != nil {
		t.Fatal(err)
	}
	if !g.Gap || len(g.Touched) != keepChanges {
		t.Fatalf("behind the kept writes: gap %v, %d listed", g.Gap, len(g.Touched))
	}
	var n touchedMessage
	h.touch(Touch{By: Source{Kind: "api"}, Things: []string{bands}})
	h.update()
	if err := json.Unmarshal(h.message(&behind, knownTopics, 1, nil), &n); err != nil || n.Gap {
		t.Fatalf("up to date again, no gap: %v %v", n.Gap, err)
	}
}

// touchedMessage is what a state message lists of the writes.
type touchedMessage struct {
	Touched []Touch
	Gap     bool
}

// touchesOf waits until the writes of thing sc's socket has listed hold
// want, and returns them, each once, in the order they were first listed.
//
// A write may be listed twice (one that lands while a build is under way
// is listed on both sides of it, docs/architecture.md, F3b.2), so a
// listing is not a write: counting listings counted one write as two
// (T-touched; TestAWriteListedTwiceIsOneWrite forces it). A write is known
// by who made it, its command's seq and what it touched; its V is the
// listing's.
func touchesOf(t *testing.T, sc *screen, thing string, want func([]Touch) bool) []Touch {
	t.Helper()
	var out []Touch
	sc.c.until("the writes of "+thing, func() bool {
		var ws []Touch
		for _, s := range sc.c.states {
			for _, w := range s.msg.Touched {
				if slices.ContainsFunc(w.Things, func(f string) bool { return f == thing || covers(f, thing) }) {
					ws = append(ws, w)
				}
			}
		}
		out = writesOnce(ws)
		return want(out)
	})
	return out
}

// writesOnce keeps each write's first listing, in order.
func writesOnce(ws []Touch) []Touch {
	type write struct {
		by     Source
		seq    uint64
		things string
	}
	seen := map[write]bool{}
	var out []Touch
	for _, w := range ws {
		k := write{w.By, w.Seq, strings.Join(w.Things, "\x00")}
		if !seen[k] {
			seen[k] = true
			out = append(out, w)
		}
	}
	return out
}

// Through the commands: this screen's write and another screen's write of
// the same value are each listed by who made it, whichever came first (the
// other's after this screen's answer, or before its write); the equal
// value written is listed too; this screen's own carries its seq; and a
// command skipped by its seq writes nothing and lists nothing.
func TestEveryWriteIsListedByWhoMadeIt(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	look := r.push("yard", "#0000ff")
	color := "look:" + look + "/settings/color"
	set := func(sc *screen, c string) CommandReply {
		return sc.do("look.change", "", map[string]any{"look": look, "settings": map[string]any{"color": c}}).must(t)
	}
	by := func(ws []Touch, screen string) int {
		return len(slices.DeleteFunc(slices.Clone(ws), func(w Touch) bool { return w.By.Screen != screen }))
	}
	sa, sb := a.session.Screen, b.session.Screen

	// After this screen's answer: A sets red, then B sets red too, an equal value.
	set(a, "#ff0000")
	ownSeq := a.seq
	set(b, "#ff0000")
	ws := touchesOf(t, a, color, func(ws []Touch) bool { return by(ws, sa) >= 1 && by(ws, sb) >= 1 })
	if i := slices.IndexFunc(ws, func(w Touch) bool { return w.By.Screen == sa }); ws[i].Seq != ownSeq {
		t.Fatalf("this screen's own write carries its seq %d: %+v", ownSeq, ws[i])
	}
	if i := slices.IndexFunc(ws, func(w Touch) bool { return w.By.Screen == sb }); !slices.Contains(ws[i].Things, "look:"+look+"/*") {
		t.Fatalf("the other's equal write is listed as touching the look: %+v", ws[i])
	}
	if ws[len(ws)-1].By.Screen != sb {
		t.Fatalf("the other's write is listed after this screen's: %+v", ws)
	}

	// Before this screen's write: B sets green, then A sets green: listed in that order.
	set(b, "#00ff00")
	set(a, "#00ff00")
	ws = touchesOf(t, a, color, func(ws []Touch) bool { return by(ws, sb) >= 2 && by(ws, sa) >= 2 })
	if w := ws[len(ws)-2:]; w[0].By.Screen != sb || w[1].By.Screen != sa {
		t.Fatalf("the other's write, then this screen's equal one: %+v", w)
	}

	// A command skipped by its seq (an older one of A's arriving after a newer one) writes nothing and lists nothing.
	before := len(touchesOf(t, a, color, func([]Touch) bool { return true }))
	newer := a.req("")
	older := a.req("")
	newer.Seq, older.Seq = older.Seq, newer.Seq
	r.send("look.change", newer, map[string]any{"look": look, "settings": map[string]any{"color": "#ffffff"}}).must(t)
	r.send("look.change", older, map[string]any{"look": look, "settings": map[string]any{"color": "#000000"}}).must(t)
	set(b, "#123456") // a write after both, to know the socket has caught up
	ws = touchesOf(t, a, color, func(ws []Touch) bool { return len(ws) > before && ws[len(ws)-1].By.Screen == sb })
	mine := slices.DeleteFunc(slices.Clone(ws[before:]), func(w Touch) bool { return w.By.Screen != sa })
	if len(mine) != 1 || mine[0].Seq != newer.Seq {
		t.Fatalf("the newer command's write alone is listed, the skipped one's not: %+v", mine)
	}
}

// An undo and a redo are this screen's own writes (E-redo, after decision 34): each passes the marking point and is
// listed with this screen's source and the things it touched, so its own whole-list editor never takes them for
// another hand's.
func TestUndoAndRedoAreListedAsThisScreensOwn(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a := r.screen("A")
	look := r.push("yard", "#0000ff")
	color := "look:" + look + "/settings/color"
	set := a.do("look.change", "", map[string]any{"look": look, "settings": map[string]any{"color": "#ff0000"}}).must(t)
	setSeq := a.seq
	a.do("undo", "", map[string]any{"step": *set.UndoStep}).must(t)
	undoSeq := a.seq
	a.redo(nil).must(t)
	redoSeq := a.seq
	ws := touchesOf(t, a, color, func(ws []Touch) bool {
		return slices.ContainsFunc(ws, func(w Touch) bool { return w.Seq == redoSeq })
	})
	for _, seq := range []uint64{undoSeq, redoSeq} {
		i := slices.IndexFunc(ws, func(w Touch) bool { return w.Seq == seq })
		if i < 0 || ws[i].By.Screen != a.session.Screen {
			t.Fatalf("the write of seq %d is listed as this screen's own: %+v", seq, ws)
		}
	}
	// From this screen's change on (the look was put on before it by the API, the test's own setup).
	for _, w := range ws[slices.IndexFunc(ws, func(w Touch) bool { return w.Seq == setSeq }):] {
		if w.By.Screen != a.session.Screen {
			t.Fatalf("a write of the color by another source, none was made: %+v", w)
		}
	}
}

// K2d review 1, M1: a write is listed in the message that first holds its value, whichever side of a build it lands
// on. The reviewer's schedule (reviewer_order_test.go): a write lands while the house topic is being built, after its
// snapshot was read. It is listed then (early), and listed again with the next message, which holds its value; and a
// write made before a build is listed once, with its value.
func TestATouchIsListedWithTheValueItDescribes(t *testing.T) {
	t.Parallel()
	bands := "look:L/settings/bands"
	foreign := Touch{By: Source{Kind: "screen", Screen: "other"}, Things: []string{bands}}
	value := "old"
	inject := false
	var h *hub
	h = newHub(func(tp string) any {
		snapshot := value
		if tp == topicHouse && inject {
			inject = false
			value = "foreign-reorder" // committed after this build read its snapshot
			h.touch(foreign)
			h.mark(topicHouse)
		}
		return snapshot
	}, func() uint64 { return 0 }, func(b journal.By) Source { return Source{Kind: string(b.Kind)} })
	st := sent{topics: map[string]uint64{}}
	h.message(&st, knownTopics, 1, &firstInfo{"x", "s1", 0})
	read := func() (house string, by []string) {
		t.Helper()
		var m struct {
			Topics  map[string]json.RawMessage
			Touched []Touch
		}
		raw := h.message(&st, knownTopics, 1, nil)
		if raw == nil {
			return "", nil
		}
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatal(err)
		}
		for _, w := range m.Touched {
			by = append(by, w.By.Screen)
		}
		return string(m.Topics[topicHouse]), by
	}

	// During the build: listed early, then again with its value.
	inject = true
	h.mark(topicHouse)
	h.update()
	house1, by1 := read()
	h.update()
	house2, by2 := read()
	if house1 == `"foreign-reorder"` || !slices.Equal(by1, []string{"other"}) {
		t.Fatalf("the first message: house %s, writes by %v; want the house unchanged (its build read the old one) and the write listed early", house1, by1)
	}
	if house2 != `"foreign-reorder"` || !slices.Equal(by2, []string{"other"}) {
		t.Fatalf("the message that first holds the value lists the write too: house %s, writes by %v", house2, by2)
	}
	h.update()
	if house3, by3 := read(); house3 != "" || by3 != nil {
		t.Fatalf("listed twice and no more: house %s, writes by %v", house3, by3)
	}

	// Before the build: one message, the value and its write together, and nothing after.
	value = "another-reorder"
	h.touch(foreign)
	h.update()
	house4, by4 := read()
	if house4 != `"another-reorder"` || !slices.Equal(by4, []string{"other"}) {
		t.Fatalf("a write before the build: house %s, writes by %v", house4, by4)
	}
	h.update()
	if house5, by5 := read(); house5 != "" || by5 != nil {
		t.Fatalf("nothing more: house %s, writes by %v", house5, by5)
	}
}

// T-touched: the schedule that failed TestEveryWriteIsListedByWhoMadeIt by chance (at its lines 137 and 151 on main
// 92865aa7). This screen's write lands while the hub is building the house (there, a build the hub's loop had begun
// for something else; here, one the test holds), so the hub lists it on both sides of that build, as the contract
// allows (F3b.2: "may be listed again"). The test counted listings: with this screen's one write listed twice, its
// wait for "two writes of each" ended before this screen's second write had arrived, and the last two writes it read
// were the other's (line 137); and a write listed again after the test's mark was taken for a second write of the
// command's (line 151). The hub is right; a write is counted once (writesOnce).
func TestAWriteListedTwiceIsOneWrite(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{quiet: true}) // no hub loop: the only build running beside a command is the held one
	a, b := r.screen("A"), r.screen("B")
	look := r.push("yard", "#0000ff")
	color := "look:" + look + "/settings/color"
	set := func(sc *screen, c string) {
		sc.do("look.change", "", map[string]any{"look": look, "settings": map[string]any{"color": c}}).must(t)
	}
	sa, sb := a.session.Screen, b.session.Screen

	// The hold: the next build of the house waits, before it reads anything, until a write has been listed. Every
	// update builds under h.updating, so the build is swapped under it. Nothing but the held build reads the hub's
	// wake in a quiet rig, so each poke (touch's among them) reaches it.
	h := r.uiOf().hub
	holding, held := make(chan struct{}), make(chan struct{})
	h.updating.Lock()
	build := h.build
	hold := true
	h.build = func(tp string) any {
		if tp == topicHouse && hold {
			hold = false
			close(holding)
			for {
				h.mu.Lock()
				n := len(h.pending)
				h.mu.Unlock()
				if n > 0 {
					break
				}
				<-h.wake
			}
		}
		return build(tp)
	}
	h.updating.Unlock()
	select { // a poke from before the hold is not a write
	case <-h.wake:
	default:
	}
	go func() {
		defer close(held)
		h.mark(topicHouse)
		h.update()
	}()
	<-holding
	set(a, "#ff0000") // listed during the held build, then again by its own command's update
	<-held

	// The schedule: this screen's one write, listed at two versions. The command's reply came after its update
	// published, so the socket is read once it holds the hub's version (it is sent every write listed).
	v := h.version()
	a.c.until("the socket at the hub's version", func() bool { n := len(a.c.states); return n > 0 && a.c.states[n-1].msg.V >= v })
	var listings []Touch
	a.c.mu.Lock()
	for _, s := range a.c.states {
		for _, w := range s.msg.Touched {
			if w.By.Screen == sa && slices.Contains(w.Things, color) {
				listings = append(listings, w)
			}
		}
	}
	a.c.mu.Unlock()
	if len(listings) != 2 || listings[0].V == listings[1].V || listings[0].Seq != listings[1].Seq {
		t.Fatalf("one write, listed on both sides of the build: %+v", listings)
	}

	// Line 137's wait, read before this screen's second write is made: two of the other's, and this screen's one.
	set(b, "#ff0000")
	set(b, "#00ff00")
	count := func(ws []Touch, screen string) int {
		return len(slices.DeleteFunc(slices.Clone(ws), func(w Touch) bool { return w.By.Screen != screen }))
	}
	ws := touchesOf(t, a, color, func(ws []Touch) bool { return count(ws, sb) >= 2 })
	if n := count(ws, sa); n != 1 {
		t.Fatalf("this screen has made one write of the color, listed twice; %d counted: %+v", n, ws)
	}
}
