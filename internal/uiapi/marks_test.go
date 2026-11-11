// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"sync/atomic"
	"testing"
	"time"
)

// registered is how many marks the watches look at.
func (u *ui) registered() int {
	markMu.Lock()
	defer markMu.Unlock()
	return len(u.marks.all)
}

// held is how many marks the sessions' steps hold.
func (u *ui) held() int {
	u.commands.Lock()
	defer u.commands.Unlock()
	n := 0
	u.sessions.mu.Lock()
	defer u.sessions.mu.Unlock()
	for _, s := range u.sessions.byID {
		for _, st := range s.steps {
			n += len(st.items)
		}
	}
	return n
}

// S10. A command refused at its commit leaves no mark registered, and one
// done leaves exactly its items' marks.
func TestAnAbortedCommandLeavesNoMarks(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	a := r.screen("A")
	a.do("quick_light", "", map[string]any{"place": "porch", "color": "white"}).must(t)
	if u.registered() != 1 || u.held() != 1 {
		t.Fatalf("one item: %d marks registered, %d held", u.registered(), u.held())
	}
	skew := func(string) { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
	r.uiOf().hooks.committing.Store(&skew)
	for range 5 {
		a.do("quick_light", "", map[string]any{"place": "porch", "color": "white"}).refused(t, "stale")
		req := a.req("")
		req.Group = "G"
		r.send("quick_light", req, map[string]any{"place": "yard", "color": "white"}).refused(t, "stale")
	}
	r.uiOf().hooks.committing.Store(nil)
	if u.registered() != 1 || u.held() != 1 {
		t.Errorf("after refused commands: %d marks registered, %d held", u.registered(), u.held())
	}
}

// S10. An evicted session's marks go with it, and so do the marks of a
// step past the last 20.
func TestMarksGoWithTheirItems(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	a, b := r.screen("A"), r.screen("B")
	for range maxSteps + 3 {
		a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.5}).must(t)
		a.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.6}).must(t)
	}
	b.do("quick_light", "", map[string]any{"place": "porch", "color": "white"}).must(t)
	if got := u.registered(); got != maxSteps+1 || u.held() != maxSteps+1 {
		t.Fatalf("20 steps of A's and one of B's: %d marks registered, %d held", got, u.held())
	}
	b.c.ws.CloseNow()
	deadline := time.Now().Add(5 * time.Second)
	for {
		u.sessions.mu.Lock()
		s := u.sessions.byID[b.session.Session]
		closed := s == nil || s.conn == nil
		u.sessions.mu.Unlock()
		if closed {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("B's socket did not close")
		}
		time.Sleep(10 * time.Millisecond)
	}
	for range maxSessions {
		r.session(SessionRequest{Device: "phone"})
	}
	if u.sessions.get(b.session.Session) != nil {
		t.Fatal("B's session was not evicted")
	}
	if got := u.registered(); got != maxSteps {
		t.Errorf("after B's session was evicted: %d marks registered, want A's %d", got, maxSteps)
	}
}

// evict closes the screen's socket and makes enough sessions that its
// own is evicted.
func evict(t *testing.T, r *rig, sc *screen) {
	t.Helper()
	u := r.uiOf()
	sc.c.ws.CloseNow()
	deadline := time.Now().Add(5 * time.Second)
	for {
		u.sessions.mu.Lock()
		s := u.sessions.byID[sc.session.Session]
		closed := s == nil || s.conn == nil
		u.sessions.mu.Unlock()
		if closed {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the socket did not close")
		}
		time.Sleep(10 * time.Millisecond)
	}
	for range maxSessions {
		r.session(SessionRequest{Device: "phone"})
	}
	if u.sessions.get(sc.session.Session) != nil {
		t.Fatal("the session was not evicted")
	}
}

// S10 (reviews 10 and 11). A session evicted while its command is on its
// way ends with no mark, whichever comes first: evicted after the command
// is admitted but before it reads its session (review 11's interleaving),
// or after that, before its commit (the mirror). Either way the command
// is refused as no_session (decision 11) and changes nothing.
func TestAnEvictionDuringACommandLeavesNoMarks(t *testing.T) {
	t.Parallel()
	for _, at := range []struct {
		name string
		hook func(*hooks) *atomic.Pointer[func(string)]
	}{{"after admission", func(h *hooks) *atomic.Pointer[func(string)] { return &h.admitted }},
		{"before the commit", func(h *hooks) *atomic.Pointer[func(string)] { return &h.committing }}} {
		r := newRig(t, rigOptions{})
		u := r.uiOf()
		a := r.screen("A")
		a.do("quick_light", "", map[string]any{"place": "porch", "color": "white"}).must(t)
		reached, release := holdAt(t, at.hook(&u.hooks))
		done := make(chan answer)
		req := a.req("")
		go func() { done <- r.send("quick_light", req, map[string]any{"place": "yard", "color": "white"}) }()
		<-reached
		evict(t, r, a)
		release()
		(<-done).refused(t, "no_session")
		if n := r.a.Stack.Len(); n != 1 {
			t.Errorf("%s: %d looks on, want the first only", at.name, n)
		}
		if got := u.registered(); got != 0 {
			t.Errorf("%s: %d marks registered, want 0", at.name, got)
		}
	}
}
