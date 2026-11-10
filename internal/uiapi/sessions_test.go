// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time { return c.t }

func TestSessionsAreKeptADayAndAtMost64(t *testing.T) {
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
	if s, ok := tb.resume(first.id, "phone", ""); ok || s == first {
		t.Error("resumed an evicted session")
	}
	// Resuming one that is there keeps it, with its new name.
	if s, ok := tb.resume(held.id, "desktop", "  Studio desk  "); !ok || s != held || held.label != "Studio desk" {
		t.Errorf("resume: %v %q", ok, held.label)
	}
	if s := tb.create("", strings.Repeat("x", 100)); len(s.name) != maxName || s.label != s.name {
		t.Errorf("a long name: %d", len(s.name))
	}
}

// The command gate: the id is checked before the epoch, and only a reply
// to a command that took effect is remembered (plan 3.2, "Commands").
func TestCommandGate(t *testing.T) {
	tb := newSessions(time.Now)
	s := tb.create("phone", "")
	if _, refused := tb.admit(s, 0, "a", freshAt(testNow), testNow); refused == nil || refused.Code != "stale" {
		t.Errorf("no socket: %+v", refused)
	}
	c1 := &conn{}
	e1, _ := tb.attach(s, c1)
	if reply, refused := tb.admit(s, e1, "a", freshAt(testNow), testNow); reply != nil || refused != nil {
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
	if reply, _ := tb.admit(s, e1, "a", freshAt(testNow), testNow); string(reply) != `{"v":7}` {
		t.Errorf("repeat: %s", reply)
	}
	// "b" was sent under the old socket and refused; it is not remembered,
	// so the same id under the new epoch goes through.
	if _, refused := tb.admit(s, e1, "b", freshAt(testNow), testNow); refused == nil || refused.Code != "stale" {
		t.Errorf("old epoch: %+v", refused)
	}
	if reply, refused := tb.admit(s, e2, "b", freshAt(testNow), testNow); reply != nil || refused != nil {
		t.Errorf("retry: %s %+v", reply, refused)
	}
	// A session that was dropped says so.
	tb.mu.Lock()
	tb.dropLocked(s)
	tb.mu.Unlock()
	if _, refused := tb.admit(s, e2, "c", freshAt(testNow), testNow); refused == nil || refused.Code != "no_session" {
		t.Errorf("dropped: %+v", refused)
	}
	// Remembered ids are bounded.
	for i := range rememberIDs + 5 {
		tb.remember(s, string(rune('A'+i%26))+strings.Repeat("x", i), []byte("r"))
	}
	if len(s.replies) != rememberIDs || len(s.ids) != rememberIDs {
		t.Errorf("%d remembered", len(s.replies))
	}
	// Order: a value-setting command older than one applied is ignored.
	if !tb.inOrder(s, "look 3 speed", 5) || tb.inOrder(s, "look 3 speed", 4) || !tb.inOrder(s, "look 3 speed", 6) || !tb.inOrder(s, "look 4 speed", 1) {
		t.Error("inOrder")
	}
}

// A screen's session id is never sent to another screen: changes carry
// its public name.
func TestSourceHidesTheSession(t *testing.T) {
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
	r := newRig(t, rigOptions{})
	r.push("porch", "#ff0000")
	u := r.uiOf()
	u.hub.update()
	for _, first := range []*firstInfo{{"secret", "s1"}, nil} {
		st := sent{topics: map[string]uint64{}}
		b := u.hub.message(&st, allTopics, 3, first)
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
		if m.Epoch != 3 || m.Topics.House == nil || m.Topics.Presence == nil || (first != nil) != m.First {
			t.Errorf("message %+v", m)
		}
		// Up to date: nothing more to send.
		if more := u.hub.message(&st, allTopics, 3, nil); more != nil {
			t.Errorf("sent again: %s", more)
		}
	}
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// testNow is a moment on the server's clock (serverClock.ms) for the gate's
// unit tests.
const testNow int64 = 100_000

// freshAt is the stamp of a press made at now (on the server's clock), on a
// screen that read the server's message 150 ms before and pressed 100 ms
// after reading it.
func freshAt(now int64) Freshness {
	heard := max(1, now-150)
	return Freshness{Heard: heard, Ago: min(100, now-heard)}
}

// A command that took too long to arrive is refused, whatever its epoch:
// a change is never applied late (review 2, S1; review 3, M1). The age is
// judged on the server's clock, so a client clock that jumped can't make a
// command younger. The refusal is not remembered, so the same id pressed
// again, fresh, goes through; a command that did take effect answers its
// repeat however late.
func TestLateCommandIsRefused(t *testing.T) {
	tb := newSessions(time.Now)
	s := tb.create("phone", "")
	epoch, _ := tb.attach(s, &conn{})
	now := testNow
	for _, c := range []struct {
		name  string
		f     Freshness
		stale bool
	}{
		{"pressed now", Freshness{Heard: now - 300, Ago: 200}, false},
		{"pressed 2.9 s ago, view 3.0 s old", Freshness{Heard: now - 3000, Ago: 100}, false},
		{"pressed 3.5 s ago, held up on the way", Freshness{Heard: now - 3900, Ago: 400}, true},
		{"pressed 6.6 s ago in an outage", Freshness{Heard: now - 7000, Ago: 400}, true},
		// Review 3, M1: a +2.8 s jump of the phone's wall clock made ago
		// 3,065 ms for a press 5,203 ms before arrival. Judged on the
		// server's clock the view is 5.2 s old: refused, whatever ago says.
		{"a client that over-reports ago, view 5.2 s old", Freshness{Heard: now - 5203 - 265, Ago: 3065}, true},
		{"a client that claims the view is newer than the press", Freshness{Heard: now - 4100, Ago: 3900}, true},
		{"pressed after 5 s of hearing nothing", Freshness{Heard: now - 5100, Ago: 5000}, true},
		{"no stamp", Freshness{}, true},
		{"ago negative", Freshness{Heard: now - 100, Ago: -10}, true},
		{"heard a time the server has not reached", Freshness{Heard: now + 5000, Ago: 0}, true},
	} {
		_, refused := tb.admit(s, epoch, "x-"+c.name, c.f, now)
		if got := refused != nil; got != c.stale {
			t.Errorf("%s: refused %v, want %v", c.name, got, c.stale)
		}
		if refused != nil && (refused.Code != "stale" || !strings.Contains(refused.Text, "too late")) {
			t.Errorf("%s: %+v", c.name, refused)
		}
	}
	old := Freshness{Heard: now - 10_000, Ago: 100}
	if _, refused := tb.admit(s, epoch, "late", old, now); refused == nil {
		t.Fatal("a late command was admitted")
	}
	if reply, refused := tb.admit(s, epoch, "late", freshAt(now), now); reply != nil || refused != nil {
		t.Errorf("pressed again fresh: %s %+v", reply, refused)
	}
	tb.remember(s, "late", []byte(`{"v":9}`))
	if reply, _ := tb.admit(s, epoch, "late", old, now); string(reply) != `{"v":9}` {
		t.Errorf("a repeat of one that took effect: %s", reply)
	}
}
