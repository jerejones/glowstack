// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// R7. A group puts a look on (or changes one) and takes it off; the API's
// undo puts it back; the group goes on to change it. The command is done
// once and recorded; B changes the look; the same id sent again answers
// with its first reply and changes nothing; A's undo asks first.
func TestALookPutBackByTheAPIInAGroup(t *testing.T) {
	t.Parallel()
	for _, putOn := range []bool{true, false} {
		r := newRig(t, rigOptions{})
		a, b := r.screen("A"), r.screen("B")
		inG := func(name string, fields map[string]any) CommandReply {
			req := a.req("")
			req.Group = "G"
			return r.send(name, req, fields).must(t)
		}
		var id string
		if putOn {
			id = inG("quick_light", map[string]any{"place": "porch", "color": "white"}).IDs[0]
		} else {
			id = r.push("porch", "#ff0000")
			inG("look.change", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}})
		}
		var mark struct{ ID string }
		r.do("PUT", r.url+"/api/v1/undo", nil, &mark)
		inG("look.take_off", map[string]any{"look": id})
		r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark.ID}, nil)
		req := a.req("bright")
		req.Group = "G"
		first := r.send("look.change", req, map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
		b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.8}}).must(t)
		again := r.send("look.change", a.again(req), map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
		if again.V != first.V || r.layer(id).Params["brightness"] != 0.8 {
			t.Errorf("put on %v: the id ran again: %+v, brightness %v", putOn, again, r.layer(id).Params["brightness"])
		}
		a.do("undo", "", nil).refused(t, "needs_confirm")
		if r.layer(id).Params["brightness"] != 0.8 {
			t.Errorf("put on %v: a refused undo changed B's brightness", putOn)
		}
	}
}

// R8. A sets Porch to 30% in G, B sets 70%, A sets 30% in G: the question
// says B changed it between A's changes, never that B set A's 30%.
func TestAContestedDimmerIsSaidTruly(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	for _, c := range []struct {
		d     *screen
		level float64
	}{{a, 0.3}, {b, 0.7}, {a, 0.3}} {
		req := c.d.req("")
		if c.d == a {
			req.Group = "G"
		}
		r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": c.level}).must(t)
	}
	ask := a.do("undo", "", nil)
	ask.refused(t, "needs_confirm")
	if ask.err.Text != "Since your change, B set Porch to 70%. Undo puts back what you changed as it was before." {
		t.Errorf("asked %q", ask.err.Text)
	}
	if r.level("porch") != 0.3 {
		t.Error("a refused undo changed the dimmer")
	}
}

// Nothing after the commit can fail the command: a failure forced at each
// stage after the change is made still leaves the id recorded as done, so
// sending it again changes nothing. A failure before the commit changes
// nothing, and the next command runs.
func TestAFailureAfterTheCommitKeepsTheID(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	// Every house the hub publishes, with the v it was published at: the
	// only place a version and its content stand together. A socket is
	// sent the current state, so a socket that falls behind can skip v's.
	var (
		pubMu  sync.Mutex
		houses = map[uint64]json.RawMessage{}
	)
	note := func(v uint64, topics map[string]json.RawMessage) {
		if raw, ok := topics[topicHouse]; ok {
			pubMu.Lock()
			houses[v] = raw
			pubMu.Unlock()
		}
	}
	r.uiOf().hub.published.Store(&note)
	defer r.uiOf().hub.published.Store(nil)
	hasLook := func(h *House, look string) bool {
		return h != nil && slices.ContainsFunc(h.Looks, func(l HouseLook) bool { return l.ID == look })
	}
	for _, stage := range []string{"told", "published"} {
		fail := func(at string) {
			if at == stage {
				panic("failing at " + at)
			}
		}
		r.uiOf().hooks.failAfterCommit.Store(&fail)
		req := sc.req("ql-" + stage)
		first := r.send("quick_light", req, map[string]any{"place": "porch", "color": "white"})
		r.uiOf().hooks.failAfterCommit.Store(nil)
		n := r.a.Stack.Len()
		// A failure telling the listeners still publishes; a failure
		// publishing answers that it couldn't confirm, never a success
		// naming a state from before the change (S6).
		switch {
		case stage == "published" && (first.status != 503 || first.err.Code != "unconfirmed"):
			t.Errorf("%s: %d %s, want unconfirmed", stage, first.status, first.raw)
		case stage == "told" && first.status != 200:
			t.Errorf("%s: %d %s", stage, first.status, first.raw)
		}
		again := r.send("quick_light", sc.again(req), map[string]any{"place": "porch", "color": "white"}).must(t)
		if r.a.Stack.Len() != n || (first.status == 200 && again.IDs[0] != first.reply.IDs[0]) {
			t.Errorf("%s: again %+v, %d looks then %d", stage, again, n, r.a.Stack.Len())
		}
		// The reply's version holds the change: the house as published at
		// the newest v at or before the reply's has the look. (The hub's
		// latest house can be newer: the house holds what sampled frames
		// measured, which the frame loop goes on sampling as the look
		// fades in.)
		look := again.IDs[0]
		pubMu.Lock()
		var at uint64
		for v := range houses {
			if v <= again.V && v > at {
				at = v
			}
		}
		var held House
		raw, ok := houses[at]
		pubMu.Unlock()
		if ok {
			if err := json.Unmarshal(raw, &held); err != nil {
				t.Fatal(err)
			}
		}
		switch {
		case !ok:
			t.Errorf("%s: no house was published at or before the reply's v%d", stage, again.V)
		case !hasLook(&held, look):
			t.Errorf("%s: the house as of the reply's v%d (published at v%d) has no look %s", stage, again.V, at, look)
		}
		// And the screen, however far behind its socket falls, is sent the
		// look at a version at least as new as the reply's: its newest
		// house, once it has been sent that version.
		sc.c.until(5*time.Second, "the reply's version", func() bool { return sc.c.v() >= again.V })
		sc.c.mu.Lock()
		var seen *House
		sent := sc.c.v()
		for _, s := range slices.Backward(sc.c.states) {
			if s.msg.Topics.House != nil {
				seen = s.msg.Topics.House
				break
			}
		}
		sc.c.mu.Unlock()
		if !hasLook(seen, look) {
			t.Errorf("%s: the screen, sent v%d, has no look %s", stage, sent, look)
		}
	}
	before := r.a.Stack.Len()
	boom := func(string) { panic("failing before the commit") }
	r.uiOf().hooks.committing.Store(&boom)
	a := r.send("quick_light", sc.req("ql-before"), map[string]any{"place": "porch", "color": "white"})
	r.uiOf().hooks.committing.Store(nil)
	a.refused(t, "failed")
	if r.a.Stack.Len() != before || !strings.Contains(a.err.Text, "nothing changed") {
		t.Errorf("a failure before the commit: %s, %d looks (was %d)", a.raw, r.a.Stack.Len(), before)
	}
	sc.do("quick_light", "", map[string]any{"place": "shed", "color": "white"}).must(t)
}
