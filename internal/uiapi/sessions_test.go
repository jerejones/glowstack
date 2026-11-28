// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time { return c.t }

func TestSessionsAreKeptADayAndAtMost64(t *testing.T) {
	t.Parallel()
	clk := &fakeClock{time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	tb := newSessions(clk.now)
	first := tb.create("phone", "")
	if first.label != "Phone 1" || first.screen != "s1" || len(first.id) < 20 {
		t.Errorf("first session %+v", first)
	}
	// One with a socket is never dropped.
	held := tb.create("desktop", "Desk")
	if _, ok := tb.attach(held, &conn{}); !ok {
		t.Fatal("attach")
	}
	clk.t = clk.t.Add(time.Hour)
	for range maxSessions - 2 {
		tb.create("", "")
	}
	if tb.get(first.id) != first || len(tb.byID) != maxSessions {
		t.Fatalf("%d sessions", len(tb.byID))
	}
	// The 65th drops the one closed longest ago.
	tb.create("", "")
	if tb.get(first.id) != nil || tb.get(held.id) != held || len(tb.byID) != maxSessions {
		t.Errorf("after the 65th: first kept %v, held kept %v, %d sessions", tb.get(first.id) != nil, tb.get(held.id) != nil, len(tb.byID))
	}
	// A day later, every closed one goes.
	clk.t = clk.t.Add(keepSession + time.Minute)
	last := tb.create("", "")
	if len(tb.byID) != 2 || tb.get(held.id) == nil || tb.get(last.id) == nil {
		t.Errorf("a day later: %d sessions", len(tb.byID))
	}
	// Resuming one that went is a new one.
	if s, ok := tb.resume(first.id, "phone", "", false); ok || s == first {
		t.Error("resumed an evicted session")
	}
	// Resuming one that is there keeps it, with its new name.
	if s, ok := tb.resume(held.id, "desktop", "  Studio desk  ", false); !ok || s != held || held.label != "Studio desk" {
		t.Errorf("resume: %v %q", ok, held.label)
	}
	if s := tb.create("", strings.Repeat("x", 100)); len(s.name) != maxName || s.label != s.name {
		t.Errorf("a long name: %d", len(s.name))
	}
}

// A screen renamed on This phone: a name given, then cleared. Cleared, it
// is called by its kind and the lowest number no other unnamed screen of
// its kind has; an empty name without rename leaves the name alone.
func TestSessionRename(t *testing.T) {
	tb := newSessions(time.Now)
	other := tb.create("phone", "")
	s := tb.create("phone", "")
	if other.label != "Phone 1" || s.label != "Phone 2" {
		t.Fatalf("labels %q %q", other.label, s.label)
	}
	if r, ok := tb.resume(s.id, "phone", "Porch tablet", true); !ok || r != s || s.label != "Porch tablet" {
		t.Fatalf("named: %q", s.label)
	}
	if tb.resume(s.id, "phone", "", false); s.label != "Porch tablet" {
		t.Errorf("an empty name without rename changed it: %q", s.label)
	}
	tb.resume(other.id, "phone", "Kitchen", true)
	if tb.resume(s.id, "phone", "", true); s.name != "" || s.label != "Phone 1" {
		t.Errorf("cleared: name %q label %q", s.name, s.label)
	}
	if tb.resume(s.id, "phone", "", true); s.label != "Phone 1" {
		t.Errorf("cleared again: %q", s.label)
	}
}

// The command gate: the id is checked before the epoch, and only a reply
// to a command that took effect is remembered (plan 3.2, "Commands").
func TestCommandGate(t *testing.T) {
	t.Parallel()
	tb := newSessions(time.Now)
	s := tb.create("phone", "")
	fresh := func() Freshness {
		if s.conn == nil {
			return Freshness{N: 1, At: testNow - 150, Ago: 100}
		}
		return stampOn(s.conn, testNow)
	}
	if _, _, refused := tb.admit(s, 0, "a", fresh(), testNow); refused == nil || refused.Code != "stale" {
		t.Errorf("no socket: %+v", refused)
	}
	c1 := &conn{}
	e1, _ := tb.attach(s, c1)
	if reply, _, refused := tb.admit(s, e1, "a", fresh(), testNow); reply != nil || refused != nil {
		t.Fatalf("admit: %s %+v", reply, refused)
	}
	tb.remember(s, "a", []byte(`{"v":7}`))
	// The socket drops; the screen reconnects.
	tb.detach(s, c1)
	e2, _ := tb.attach(s, &conn{})
	if e2 != e1+1 {
		t.Errorf("epoch %d after %d", e2, e1)
	}
	// "a" took effect: a repeat gets its reply, even from the old epoch.
	if reply, _, _ := tb.admit(s, e1, "a", fresh(), testNow); string(reply) != `{"v":7}` {
		t.Errorf("repeat: %s", reply)
	}
	// "b" was sent under the old socket and refused; it is not remembered,
	// so the same id under the new epoch goes through.
	if _, _, refused := tb.admit(s, e1, "b", fresh(), testNow); refused == nil || refused.Code != "stale" {
		t.Errorf("old epoch: %+v", refused)
	}
	if reply, _, refused := tb.admit(s, e2, "b", fresh(), testNow); reply != nil || refused != nil {
		t.Errorf("retry: %s %+v", reply, refused)
	}
	// A session that was dropped says so.
	tb.mu.Lock()
	tb.dropLocked(s)
	tb.mu.Unlock()
	if _, _, refused := tb.admit(s, e2, "c", fresh(), testNow); refused == nil || refused.Code != "no_session" {
		t.Errorf("dropped: %+v", refused)
	}
	// Remembered ids are bounded.
	for i := range rememberIDs + 5 {
		tb.remember(s, string(rune('A'+i%26))+strings.Repeat("x", i), []byte("r"))
	}
	if len(s.records) != rememberIDs || len(s.ids) != rememberIDs {
		t.Errorf("%d remembered", len(s.records))
	}
	// Order: a value-setting command older than one applied is ignored.
	if !tb.inOrder(s, "look 3 speed", 5) || tb.inOrder(s, "look 3 speed", 4) || !tb.inOrder(s, "look 3 speed", 6) || !tb.inOrder(s, "look 4 speed", 1) {
		t.Error("inOrder")
	}
}

// A screen's session id is never sent to another screen: changes carry
// its public name.
func TestSourceHidesTheSession(t *testing.T) {
	t.Parallel()
	tb := newSessions(time.Now)
	s := tb.create("phone", "Hall phone")
	got := tb.source(s.by())
	if got != (Source{Kind: "screen", Label: "Hall phone", Screen: s.screen}) {
		t.Errorf("source %+v", got)
	}
	if got := tb.source(journal.Screen("gone", "Old phone")); got != (Source{Kind: "screen", Label: "Old phone"}) {
		t.Errorf("unknown session %+v", got)
	}
	if got := tb.source(journal.HomeAutomation); got != (Source{Kind: "automation", Label: "Home Assistant"}) {
		t.Errorf("automation %+v", got)
	}
}

// The state message is put together by hand from encoded topics; it must
// be exactly StateMessage, every field known.
func TestStateMessageIsTheType(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	r.push("porch", "#ff0000")
	u := r.uiOf()
	u.hub.Update()
	for _, first := range []*hub.FirstInfo{{Session: "secret", Screen: "s1", Seq: 7}, nil} {
		st := hub.Sent[*session]{Topics: map[string]uint64{}}
		b := u.hub.Message(&st, allTopics, 3, first)
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		var m StateMessage
		if err := dec.Decode(&m); err != nil {
			t.Fatalf("%v\n%s", err, b)
		}
		again, _ := json.Marshal(m)
		var x, y any
		json.Unmarshal(b, &x)
		json.Unmarshal(again, &y)
		if xb, _ := json.Marshal(x); !bytes.Equal(xb, mustJSON(y)) {
			t.Errorf("the message does not round-trip:\n%s\n%s", b, again)
		}
		if m.Epoch != 3 || m.Topics.House == nil || m.Topics.Presence == nil || (first != nil) != m.First || first != nil && m.Seq != 7 {
			t.Errorf("message %+v", m)
		}
		// Up to date: nothing more to send.
		if more := u.hub.Message(&st, allTopics, 3, nil); more != nil {
			t.Errorf("sent again: %s", more)
		}
	}
	// A screen that watches health gets it beside the others, as
	// WorkshopTopics has it.
	st := hub.Sent[*session]{Topics: map[string]uint64{}}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(u.hub.Message(&st, append(slices.Clone(allTopics), topicHealth), 3, &hub.FirstInfo{Session: "secret", Screen: "s1", Seq: 0}), &raw); err != nil {
		t.Fatal(err)
	}
	td := json.NewDecoder(bytes.NewReader(raw["topics"]))
	td.DisallowUnknownFields()
	var both struct {
		Topics
		WorkshopTopics
	}
	if err := td.Decode(&both); err != nil || both.Health == nil || both.House == nil {
		t.Errorf("health is not sent beside the others as WorkshopTopics: %v\n%s", err, raw["topics"])
	}
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// testNow is a moment on the hub's clock (serverClock.ms) for the gate's
// unit tests.
const testNow int64 = 100_000

// stampOn is the stamp of a press made at now (on the hub's clock): the
// socket c answers a ping 150 ms before, the screen pressed 100 ms after
// sending it. The pong is put on c's record, as the writer does.
func stampOn(c *conn, now int64) Freshness {
	n := pongN.Add(1)
	at := max(1, now-150)
	c.pong(n, at, 0)
	return Freshness{N: n, At: at, Ago: 100}
}

var pongN atomic.Uint64

// A command outside the gate's limits is refused, whatever its epoch: a
// change is never applied late (review 2, S1; reviews 3 and 4; decision
// F3b.10). The stamp must name a pong the session's current socket sent;
// the age is judged on the hub's clock from that pong, so no client clock
// can make a command younger. The refusal is not remembered, so the same id
// pressed again, fresh, goes through; a command that did take effect
// answers its repeat however late.
func TestLateCommandIsRefused(t *testing.T) {
	t.Parallel()
	tb := newSessions(time.Now)
	s := tb.create("phone", "")
	c := &conn{}
	epoch, _ := tb.attach(s, c)
	now := testNow
	pong := func(n uint64, at int64) (uint64, int64) { c.pong(n, at, 0); return n, at }
	for _, k := range []struct {
		name  string
		f     func() Freshness
		stale bool
	}{
		{"pressed now", func() Freshness { n, at := pong(101, now-300); return Freshness{N: n, At: at, Ago: 200} }, false},
		{"pong 3.9 s ago, ping 2.9 s before the press", func() Freshness { n, at := pong(102, now-3900); return Freshness{N: n, At: at, Ago: 2900} }, false},
		{"pong 4.1 s ago", func() Freshness { n, at := pong(103, now-4100); return Freshness{N: n, At: at, Ago: 100} }, true},
		// Review 3, M1: a client clock that makes ago small changes
		// nothing; the hub counts from its own pong.
		{"a stale pong with a young ago", func() Freshness { n, at := pong(104, now-5203); return Freshness{N: n, At: at, Ago: 10} }, true},
		{"ping sent 3 s before the press", func() Freshness { n, at := pong(105, now-100); return Freshness{N: n, At: at, Ago: 3000} }, true},
		{"ago negative", func() Freshness { n, at := pong(106, now-100); return Freshness{N: n, At: at, Ago: -1} }, true},
		{"a pong the hub never sent", func() Freshness { return Freshness{N: 107, At: now - 100, Ago: 50} }, true},
		{"a real pong number with another time", func() Freshness { n, at := pong(108, now-100); return Freshness{N: n, At: at + 1, Ago: 50} }, true},
		{"a time the hub has not reached", func() Freshness { n, at := pong(109, now+5000); return Freshness{N: n, At: at, Ago: 0} }, true},
		{"no stamp", func() Freshness { return Freshness{} }, true},
	} {
		_, deadline, refused := tb.admit(s, epoch, "x-"+k.name, k.f(), now)
		if got := refused != nil; got != k.stale {
			t.Errorf("%s: refused %v, want %v", k.name, got, k.stale)
		}
		if refused != nil && (refused.Code != "stale" || !strings.Contains(refused.Text, "too late")) {
			t.Errorf("%s: %+v", k.name, refused)
		}
		if refused == nil && deadline <= now {
			t.Errorf("%s: deadline %d at %d", k.name, deadline, now)
		}
	}
	// The deadline is the pong's time and 4 s.
	if _, deadline, _ := tb.admit(s, epoch, "d", func() Freshness { n, at := pong(110, now-1000); return Freshness{N: n, At: at, Ago: 50} }(), now); deadline != now-1000+4000 {
		t.Errorf("deadline %d", deadline)
	}
	// A pong from the socket before is not this socket's.
	old := stampOn(c, now)
	tb.detach(s, c)
	epoch2, _ := tb.attach(s, &conn{})
	if _, _, refused := tb.admit(s, epoch2, "y", old, now); refused == nil {
		t.Error("a pong from the old socket was admitted")
	}
	c2 := s.conn
	late := Freshness{N: 1, At: now - 10_000, Ago: 100}
	c2.pong(1, now-10_000, 0)
	if _, _, refused := tb.admit(s, epoch2, "late", late, now); refused == nil {
		t.Fatal("a late command was admitted")
	}
	if reply, _, refused := tb.admit(s, epoch2, "late", stampOn(c2, now), now); reply != nil || refused != nil {
		t.Errorf("pressed again fresh: %s %+v", reply, refused)
	}
	tb.remember(s, "late", []byte(`{"v":9}`))
	if reply, _, _ := tb.admit(s, epoch2, "late", late, now); string(reply) != `{"v":9}` {
		t.Errorf("a repeat of one that took effect: %s", reply)
	}
}

// A screen brought up to date is sent nothing more until something
// changes: its own topic (mine) included, which goes only when its
// version moved past what the screen was sent.
func TestAScreenUpToDateIsSentNothingMore(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	sc := r.screen("A")
	u := r.uiOf()
	s := u.sessions.get(sc.session.Session)
	u.hub.MarkMine(s)
	u.hub.Update()
	watched := append(slices.Clone(allTopics), topicMine)
	st := hub.Sent[*session]{Topics: map[string]uint64{}, Sess: s}
	var first StateMessage
	if err := json.Unmarshal(u.hub.Message(&st, watched, 1, &hub.FirstInfo{Session: s.id, Screen: s.screen, Seq: 0}), &first); err != nil {
		t.Fatal(err)
	}
	if first.Topics.Mine == nil {
		t.Fatal("the first message has no mine")
	}
	if more := u.hub.Message(&st, watched, 1, nil); more != nil {
		t.Errorf("sent again with nothing changed: %s", more)
	}
	// Its own topic changed: it is sent, and then nothing more.
	sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	var next StateMessage
	if err := json.Unmarshal(u.hub.Message(&st, watched, 1, nil), &next); err != nil || next.Topics.Mine == nil {
		t.Fatalf("after its try-on began: %v, %+v", err, next.Topics)
	}
	if more := u.hub.Message(&st, watched, 1, nil); more != nil {
		t.Errorf("sent again with nothing changed: %s", more)
	}
}
