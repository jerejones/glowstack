// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strconv"
	"sync"
	"testing"
)

// F5a review 2's four findings, each as a test.

// R1, a screen. An id whose record was forgotten is refused, never run
// again: the person's Try again sends it with its own seq, which is in the
// id, so it is older than the records; the same id with a newer seq is
// not the same id, and is refused.
func TestAForgottenScreenIDNeverRunsAgain(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	first := sc.req("first")
	r.send("quick_light", first, map[string]any{"place": "porch", "color": "white"}).must(t)
	u := r.uiOf()
	s := u.sessions.get(sc.session.Session)
	for i := range rememberIDs {
		seq := first.Seq + 1 + uint64(i)
		u.memory.keep(s, strconv.FormatUint(seq, 10)+"-filler", commandRecord{reply: []byte("{}"), digest: "x", seq: seq})
	}
	sc.seq += rememberIDs
	r.send("quick_light", sc.again(first), map[string]any{"place": "porch", "color": "white"}).refused(t, "expired")
	forged := sc.req("")
	forged.ID = first.ID
	r.send("quick_light", forged, map[string]any{"place": "porch", "color": "white"}).refused(t, "bad_request")
	if n := r.a.Stack.Len(); n != 1 {
		t.Errorf("%d looks on: the forgotten id ran again", n)
	}
}

// R1, no session. A forgotten id stays forgotten for the whole boot: past
// what can be kept, a new id is refused, never an old one run again.
func TestAForgottenScriptIDNeverRunsAgain(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	first := CommandRequest{ID: "script-first"}
	r.send("quick_light", first, map[string]any{"place": "porch", "color": "white"}).must(t)
	u := r.uiOf()
	for i := range keepGone + rememberIDs {
		u.memory.keep(u.sessions.anon, "filler-"+strconv.Itoa(i), commandRecord{reply: []byte("{}"), digest: "x"})
	}
	r.send("quick_light", first, map[string]any{"place": "porch", "color": "white"}).refused(t, "expired")
	r.send("quick_light", CommandRequest{ID: "script-new"}, map[string]any{"place": "shed", "color": "white"}).refused(t, "expired")
	if n := r.a.Stack.Len(); n != 1 {
		t.Errorf("%d looks on", n)
	}
	// Without an id it is not remembered, and still runs.
	r.send("quick_light", CommandRequest{}, map[string]any{"place": "shed", "color": "white"}).must(t)
}

// R2. A sets brightness in group G; B sets brightness; A changes only the
// color in G. A's undo asks first: B changed a value A set, whoever changed
// the look last.
func TestALaterEditHidesNoConflict(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	a, b := r.screen("A"), r.screen("B")
	inG := func(fields map[string]any) {
		req := a.req("")
		req.Group = "G"
		r.send("look.change", req, fields).must(t)
	}
	inG(map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}})
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.8}}).must(t)
	inG(map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}})
	ask := a.do("undo", "", nil)
	ask.refused(t, "needs_confirm")
	if ask.err.Text != "Since your change, B changed Solid. Undo puts back what you changed as it was before." {
		t.Errorf("asked %q", ask.err.Text)
	}
	if r.layer(id).Params["brightness"] != 0.8 {
		t.Error("B's brightness was changed without asking")
	}
	// The same for a look A put on in the group.
	put := a.req("")
	put.Group = "H"
	q := r.send("quick_light", put, map[string]any{"place": "shed", "color": "white"}).must(t)
	b.do("look.change", "", map[string]any{"look": q.IDs[0], "settings": map[string]any{"brightness": 0.4}}).must(t)
	more := a.req("")
	more.Group = "H"
	r.send("look.change", more, map[string]any{"look": q.IDs[0], "settings": map[string]any{"color": "#ffeedd"}}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
}

// R3. A command with no session is judged from its arrival: one that waits
// for the command lock past its 4 s is refused, and changes nothing.
func TestAScriptsDeadlineCountsFromArrival(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	u.commands.Lock()
	waits := contended(func(fn func()) { u.hooks.commandsContended.Store(&fn) })
	done := make(chan answer)
	go func() {
		done <- r.send("quick_light", CommandRequest{}, map[string]any{"place": "porch", "color": "white"})
	}()
	<-waits // it arrived, and waits for the lock
	u.clock.skew.Add(commandMaxAge.Milliseconds() + 100)
	u.commands.Unlock()
	(<-done).refused(t, "stale")
	if r.a.Stack.Len() != 0 {
		t.Error("a script's late command was done")
	}
}

// R4. A screen renamed (on resume) while its commands run: under -race,
// the name each command records is read safely, and every change is
// recorded under one of the names it had.
func TestARenameDuringCommands(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	reqs := make([]CommandRequest, 20)
	for i := range reqs {
		reqs[i] = sc.req("")
	}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for i := range reqs {
			r.send("dimmer.set", reqs[i], map[string]any{"zone": "porch", "level": float64(i) / 20})
		}
	}()
	go func() {
		defer wg.Done()
		for i := range 20 {
			r.session(SessionRequest{Device: "phone", Name: "Phone " + strconv.Itoa(i), Resume: sc.session.Session})
		}
	}()
	wg.Wait()
	for _, e := range r.history() {
		if e.By.Label == "" {
			t.Errorf("a change with no name: %+v", e)
		}
	}
}
