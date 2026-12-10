// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
)

// A Start pressed on an idle view that is no longer the session's is
// refused (WP17 review 2, M1), through the UI's own command path: the desk
// shows the session idle at revision R; the phone starts it and stops it;
// the desk's Start, naming R, arrives after and is refused "changed", and
// nothing lights. The revision is never 0 (0 is "not asked", the old
// interfaces' form, which still starts).
func TestALateStartFromAnOldIdleViewIsRefused(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	phone, desk := r.screen("Phone"), r.screen("Desk")
	shown := r.cal().State().Rev
	if shown == 0 {
		t.Fatal("the session's revision is 0, which a press uses for not asked")
	}
	start := func(sc *screen, rev uint64) answer {
		return sc.do("cal.start", "", map[string]any{"target": eaveMid, "expect": map[string]any{"idle": true, "rev": rev}})
	}
	start(phone, shown).must(t)
	phone.do("cal.stop", "", map[string]any{}).must(t)
	late := start(desk, shown)
	if late.err.Code != "changed" {
		t.Fatalf("the desk's Start from its old idle view: %d %+v, want changed", late.status, late.err)
	}
	if r.cal().State().Lighting {
		t.Fatal("a late Start lit the session")
	}
	// The same view seen again (its revision now) starts it.
	start(desk, r.cal().State().Rev).must(t)
	if !r.cal().State().Lighting {
		t.Fatal("a Start from the idle view shown now did not light")
	}
	desk.do("cal.stop", "", map[string]any{}).must(t)
}

// Stop through HTTP never waits on a save's disk write (WP17 review 2, M2):
// with a confirm's write held at the disk (the data gate held, the saving
// screen's command lock and the shared one held by it), Stop from another
// screen and from the saving screen itself each return at once and the
// session is idle; the save then completes and leaves it idle.
func TestStopThroughHTTPNeverWaitsOnASave(t *testing.T) {
	r := newRig(t, rigOptions{live: true})
	phone, desk := r.screen("Phone"), r.screen("Desk")
	for _, who := range []*screen{desk, phone} {
		phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
		at, release := make(chan struct{}), make(chan struct{})
		hook := func() {
			close(at)
			<-release
		}
		calibrate.HoldWrites(&hook)
		saved := make(chan answer, 1)
		go func() { saved <- phone.do("cal.confirm", "", map[string]any{}) }()
		select {
		case <-at:
		case <-time.After(10 * time.Second):
			calibrate.HoldWrites(nil)
			t.Fatal("the confirm never reached the disk")
		}
		calibrate.HoldWrites(nil)
		stopped := make(chan answer, 1)
		go func() { stopped <- who.do("cal.stop", "", map[string]any{}) }()
		select {
		case a := <-stopped:
			a.must(t)
			if r.cal().State().Lighting {
				t.Errorf("Stop from %s answered with the session still lighting", who.session.Screen)
			}
		case <-time.After(10 * time.Second): // names a hang; nothing waits on it when the code is right
			close(release)
			<-saved
			t.Fatalf("Stop from %s waited for a save held at the disk", who.session.Screen)
		}
		close(release)
		(<-saved).must(t)
		if r.cal().State().Lighting {
			t.Fatalf("the save finished after %s's Stop relit", who.session.Screen)
		}
	}
}

// Every Stop is a barrier for the Starts pressed before it, also when
// nothing is lit (WP17 review 3, M1): a Start from an idle view, admitted
// and held there, crossed by a Stop that answers first (from another
// screen, and from the same one), is refused "changed" when it arrives,
// and nothing lights. The Stop published a new revision; a Start pressed
// on it starts.
func TestAnIdleStopRefusesTheStartItCrossed(t *testing.T) {
	t.Parallel()
	for _, same := range []bool{false, true} {
		r := newRig(t, rigOptions{live: true})
		a, b := r.screen("Phone"), r.screen("Desk")
		stopper := b
		if same {
			stopper = a
		}
		shown := r.cal().State().Rev
		at, release := make(chan struct{}), make(chan struct{})
		hook := func(name string) {
			if name == "cal.start" {
				close(at)
				<-release
			}
		}
		r.uiOf().hooks.admitted.Store(&hook)
		started := make(chan answer, 1)
		go func() {
			started <- a.do("cal.start", "", map[string]any{"target": eaveMid, "expect": map[string]any{"idle": true, "rev": shown}})
		}()
		select {
		case <-at:
		case <-time.After(10 * time.Second):
			t.Fatal("the Start was never admitted")
		}
		r.uiOf().hooks.admitted.Store(nil)
		stopped := make(chan answer, 1)
		go func() { stopped <- stopper.do("cal.stop", "", map[string]any{}) }()
		select {
		case s := <-stopped:
			s.must(t)
			if s.reply.V == 0 {
				t.Errorf("same screen %v: the idle Stop's reply names no version", same)
			}
		case <-time.After(10 * time.Second): // names a hang; nothing waits on it when the code is right
			close(release)
			t.Fatalf("same screen %v: the idle Stop waited for the Start held at its admission", same)
		}
		moved := r.cal().State().Rev
		if moved == shown {
			t.Errorf("same screen %v: an idle Stop left the revision at %d", same, shown)
		}
		close(release)
		if late := <-started; late.err.Code != "changed" {
			t.Errorf("same screen %v: the crossed Start: %d %+v, want changed", same, late.status, late.err)
		}
		if r.cal().State().Lighting {
			t.Fatalf("same screen %v: a Start pressed before the Stop lit after it answered", same)
		}
		a.do("cal.start", "", map[string]any{"target": eaveMid, "expect": map[string]any{"idle": true, "rev": moved}}).must(t)
		if !r.cal().State().Lighting {
			t.Fatalf("same screen %v: a Start on the Stop's revision did not light", same)
		}
		a.do("cal.stop", "", map[string]any{}).must(t)
	}
}

// A Stop's id is the one Stop it names, from its recall to its reply kept
// (WP17 review 3, M2): a second sending while the first is being done
// waits for it and is answered as it was, never done again against a
// Start made since; a different command with the id is refused as a
// reuse; and a sending after its publication is answered from its record.
func TestTwoSendingsOfOneStopAreOneStop(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	a, b := r.screen("Phone"), r.screen("Desk")
	u := r.uiOf()
	a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	req := a.req("stop")
	at, release, waiting := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var ran atomic.Int32
	admitted := func(name string) {
		if name == "cal.stop" && ran.Add(1) == 1 {
			close(at)
			<-release
		}
	}
	var once sync.Once
	waits := func() { once.Do(func() { close(waiting) }) }
	u.hooks.admitted.Store(&admitted)
	u.hooks.idWaits.Store(&waits)
	first := make(chan answer, 1)
	go func() { first <- r.send("cal.stop", req, nil) }()
	<-at
	// A different command with the id, while the Stop is being done.
	r.send("cal.start", req, map[string]any{"target": eaveMid}).refused(t, "id_reused")
	second := make(chan answer, 1)
	go func() { second <- r.send("cal.stop", req, nil) }()
	select {
	case <-waiting:
	case a := <-second:
		close(release)
		<-first
		t.Fatalf("a second sending of a Stop being done was answered %d %s without waiting for it", a.status, a.raw)
	case <-time.After(10 * time.Second):
		close(release)
		t.Fatal("the second sending neither waited nor answered")
	}
	close(release)
	one, two := <-first, <-second
	one.must(t)
	two.must(t)
	u.hooks.admitted.Store(nil)
	u.hooks.idWaits.Store(nil)
	if n := ran.Load(); n != 1 {
		t.Errorf("one Stop's id was done %d times", n)
	}
	if !bytes.Equal(one.raw, two.raw) {
		t.Errorf("the two sendings answered differently:\n%s\n%s", one.raw, two.raw)
	}
	// After its publication: a Start since, then the Stop sent again.
	b.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	again := r.send("cal.stop", req, nil)
	again.must(t)
	if !bytes.Equal(one.raw, again.raw) || !r.cal().State().Lighting {
		t.Errorf("a Stop sent again after its publication was done again (lighting %v):\n%s\n%s", r.cal().State().Lighting, one.raw, again.raw)
	}
	b.do("cal.stop", "", map[string]any{}).must(t)
}

// A Stop whose screen's session was evicted after its admission is
// refused as having ended and stops nothing (WP17 review 3, M2): evicted
// before its life is read, and evicted after, by its point of change.
func TestAStopFromAnEvictedSessionStopsNothing(t *testing.T) {
	t.Parallel()
	for _, hook := range []string{"admitted", "committing"} {
		r := newRig(t, rigOptions{live: true})
		s := r.screen("Phone")
		u := r.uiOf()
		s.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
		q := s.req("stop")
		evict := func(name string) {
			if name == "cal.stop" {
				u.sessions.mu.Lock()
				u.sessions.dropLocked(u.sessions.byID[q.Session])
				u.sessions.mu.Unlock()
			}
		}
		h := &u.hooks.admitted
		if hook == "committing" {
			h = &u.hooks.committing
		}
		h.Store(&evict)
		a := r.send("cal.stop", q, nil)
		h.Store(nil)
		if a.err.Code != "no_session" {
			t.Errorf("evicted at %s: %d %+v, want no_session", hook, a.status, a.err)
		}
		if !r.cal().State().Lighting {
			t.Errorf("evicted at %s: a Stop from an ended session stopped the light", hook)
		}
		_, _ = r.cal().As(calibrate.Call{}).Stop()
	}
}

// A screen's Start names a revision (WP17 review 3, S1): one that names
// none, or 0, is refused and lights nothing, even pressed on a view a Stop
// has since passed. A Start with no screen (the old API's form, glowctl's)
// still starts without one.
func TestAScreensStartMustNameARevision(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	a, b := r.screen("Phone"), r.screen("Desk")
	obsolete := b.req("")
	a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	a.do("cal.stop", "", map[string]any{}).must(t)
	for _, expect := range []any{nil, map[string]any{"idle": true}, map[string]any{"idle": true, "rev": 0}} {
		q := obsolete
		got := r.send("cal.start", q, map[string]any{"target": eaveMid, "expect": expect})
		if got.err.Code != "bad_request" {
			t.Errorf("a screen's Start with expect %v: %d %+v, want bad_request", expect, got.status, got.err)
		}
		if r.cal().State().Lighting {
			t.Fatalf("a screen's Start with expect %v lit", expect)
		}
	}
	r.send("cal.start", CommandRequest{}, map[string]any{"target": eaveMid}).must(t)
	if !r.cal().State().Lighting {
		t.Fatal("a Start with no screen and no revision did not light")
	}
	r.send("cal.stop", CommandRequest{}, nil).must(t)
}

// The commands that skip the command locks are exactly cal.stop, and it
// is one that may (WP17 review 3, S2): a calibration command (direct, no
// house run), neither kept, nor a places or schedule one, nor private,
// nor a screen's only. A command added to the set, or a change to its
// shape, fails here before it can end up outside the transaction.
func TestOnlyStopSkipsTheCommandLocks(t *testing.T) {
	t.Parallel()
	var ends []string
	for name, c := range commandTable {
		if !c.ends {
			continue
		}
		ends = append(ends, name)
		if c.direct == nil || c.run != nil || c.kept || c.places || c.sched || c.private || c.screen {
			t.Errorf("%s skips the command locks but is not a plain calibration command: direct %v, run %v, kept %v, places %v, sched %v, private %v, screen %v",
				name, c.direct != nil, c.run != nil, c.kept, c.places, c.sched, c.private, c.screen)
		}
	}
	if len(ends) != 1 || ends[0] != "cal.stop" {
		t.Errorf("the commands that skip the command locks are %v, want [cal.stop]", ends)
	}
	// And a ui's own table, which tests may change, starts as it.
	r := newRig(t, rigOptions{live: true})
	for name, c := range r.uiOf().commandTable {
		if c.ends != (name == "cal.stop") {
			t.Errorf("the ui's table: %s ends %v", name, c.ends)
		}
	}
}

// The revision is the boot's, and the boot is the fence (WP17 review 3,
// N3): two starts of Glowstack on a frozen clock begin at the same
// revision, and a Start made for the first, naming it, is refused
// "restarted" by the second before its revision is read; on a clock rolled
// back to 1970 the revision is still never 0.
func TestTheBootFencesARevisionSeenBeforeARestart(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1790000000, 0))
	before := newRig(t, rigOptions{manual: true, clock: clk})
	shown := before.cal().State().Rev
	old := before.screen("Phone").req("")
	after := newRig(t, rigOptions{manual: true, clock: clk})
	if got := after.cal().State().Rev; got != shown {
		t.Logf("on a frozen clock the revisions differ (%d, %d); the test still holds", shown, got)
	}
	fields := map[string]any{"target": eaveMid, "expect": map[string]any{"idle": true, "rev": shown}}
	after.send("cal.start", old, fields).refused(t, "restarted")
	if after.cal().State().Lighting {
		t.Fatal("a Start made before the restart lit")
	}
	after.screen("Desk").do("cal.start", "", map[string]any{"target": eaveMid, "expect": map[string]any{"idle": true, "rev": after.cal().State().Rev}}).must(t)
	after.screen("Desk").do("cal.stop", "", map[string]any{}).must(t)

	rolled := clock.NewManual(time.Unix(0, 0))
	if rev := newRig(t, rigOptions{manual: true, clock: rolled}).cal().State().Rev; rev == 0 {
		t.Fatal("a clock rolled back to 1970 started the revision at 0")
	}
}

// A Start that names no revision (a request with no session, the old
// API's form) is fenced by the light's generation read as it entered
// (WP17 review 4, M1, the reviewer's schedule): admitted and held, crossed
// by a Stop that answers first, it is refused "changed" and nothing
// lights; a fresh Start with no revision after the Stop lights.
func TestARevisionlessStartCrossedByAStopDoesNotLight(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	u := r.uiOf()
	at, release := make(chan struct{}), make(chan struct{})
	hook := func(name string) {
		if name == "cal.start" {
			close(at)
			<-release
		}
	}
	u.hooks.admitted.Store(&hook)
	done := make(chan answer, 1)
	go func() { done <- r.send("cal.start", CommandRequest{}, map[string]any{"target": eaveMid}) }()
	select {
	case <-at:
	case <-time.After(10 * time.Second):
		t.Fatal("the Start was never admitted")
	}
	u.hooks.admitted.Store(nil)
	r.send("cal.stop", CommandRequest{}, nil).must(t)
	close(release)
	if a := <-done; a.err.Code != "changed" {
		t.Errorf("the crossed revision-less Start: %d %+v, want changed", a.status, a.err)
	}
	if r.cal().State().Lighting {
		t.Fatal("a revision-less Start admitted before a Stop lit after it answered")
	}
	r.send("cal.start", CommandRequest{}, map[string]any{"target": eaveMid}).must(t)
	if !r.cal().State().Lighting {
		t.Fatal("a fresh revision-less Start after the Stop did not light")
	}
	r.send("cal.stop", CommandRequest{}, nil).must(t)
}

// A Stop is bound to its session's life as it is admitted (WP17 review 4,
// M2a, the reviewer's schedules): dropped and revived after its admission,
// by the sessions' own attach or by hand at its admission and at its
// point of change, the session is live again, but in another life, and
// the old Stop is refused no_session and stops nothing.
func TestAStopFromBeforeItsSessionCameBackStopsNothing(t *testing.T) {
	t.Parallel()
	for _, how := range []string{"attach", "admitted", "committing"} {
		r := newRig(t, rigOptions{live: true})
		a := r.screen("Phone")
		u := r.uiOf()
		a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
		old := u.sessions.get(a.session.Session)
		revive := func(name string) {
			if name != "cal.stop" {
				return
			}
			u.sessions.mu.Lock()
			u.sessions.dropLocked(old)
			if how == "attach" {
				u.sessions.mu.Unlock()
				u.sessions.attach(old, old.conn)
				return
			}
			u.sessions.byID[old.id], u.sessions.screens[old.screen] = old, old
			u.marks.back(old)
			u.sessions.mu.Unlock()
		}
		h := &u.hooks.admitted
		if how == "committing" {
			h = &u.hooks.committing
		}
		h.Store(&revive)
		got := a.do("cal.stop", "", nil)
		h.Store(nil)
		if got.err.Code != "no_session" {
			t.Errorf("revived by %s: %d %+v, want no_session", how, got.status, got.err)
		}
		if !r.cal().State().Lighting {
			t.Errorf("revived by %s: a Stop from the session's earlier life stopped the light", how)
		}
		_, _ = r.cal().As(calibrate.Call{}).Stop()
	}
}

// A Stop whose publication failed is recorded, and finalized once (WP17
// review 4, M2b, the reviewer's schedule): its first sending answers
// unconfirmed; a retry finalizes it, held at its publication; a second
// retry meanwhile waits for that one finalizer, a Start by another screen
// comes between, and both retries, and a replay after, answer the one
// reply it published. The Stop was done once: the new light stays on.
func TestAStopFinalizedOnceForConcurrentRetries(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	a, b := r.screen("Phone"), r.screen("Desk")
	u := r.uiOf()
	a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	q := a.req("stop")
	fail := func(stage string) {
		if stage == "published" {
			panic("a publication that fails")
		}
	}
	u.hooks.failAfterCommit.Store(&fail)
	r.send("cal.stop", q, nil).refused(t, "unconfirmed")
	at, release, waiting := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var n atomic.Int32
	hold := func(stage string) {
		if stage == "published" && n.Add(1) == 1 {
			close(at)
			<-release
		}
	}
	var once sync.Once
	waits := func() { once.Do(func() { close(waiting) }) }
	u.hooks.failAfterCommit.Store(&hold)
	u.hooks.idWaits.Store(&waits)
	first := make(chan answer, 1)
	go func() { first <- r.send("cal.stop", q, nil) }()
	<-at
	second := make(chan answer, 1)
	go func() { second <- r.send("cal.stop", q, nil) }()
	select {
	case <-waiting:
	case got := <-second:
		close(release)
		<-first
		t.Fatalf("a second retry of a Stop being finalized answered %d %s without waiting for it", got.status, got.raw)
	case <-time.After(10 * time.Second):
		close(release)
		t.Fatal("the second retry neither waited nor answered")
	}
	b.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	close(release)
	one, two := <-first, <-second
	one.must(t)
	two.must(t)
	u.hooks.failAfterCommit.Store(nil)
	u.hooks.idWaits.Store(nil)
	again := r.send("cal.stop", q, nil)
	again.must(t)
	if !bytes.Equal(one.raw, two.raw) || !bytes.Equal(one.raw, again.raw) {
		t.Errorf("one Stop's reply was published more than once:\n%s\n%s\n%s", one.raw, two.raw, again.raw)
	}
	if !r.cal().State().Lighting {
		t.Error("the Stop's retries stopped the Start made since")
	}
	b.do("cal.stop", "", map[string]any{}).must(t)
}

// A sending of an id waiting for another sending of it gives up alone
// (WP17 review 4, S1, the reviewer's schedule): with the first Stop held
// at its admission, a duplicate whose client goes away, and one that
// waits past its bound, each answer pending (a 5xx: the screen can't say)
// or end, and the first keeps its reservation: released, it stops the
// light, and the id sent again answers its reply.
func TestAWaitingSendingGivesUpAlone(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	a := r.screen("Phone")
	u := r.uiOf()
	a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	q := a.req("stop")
	at, release := make(chan struct{}), make(chan struct{})
	admitted := func(name string) {
		if name == "cal.stop" {
			close(at)
			<-release
		}
	}
	waits := make(chan struct{}, 4)
	waiting := func() { waits <- struct{}{} }
	gaveUp := make(chan struct{}, 4)
	gave := func() { gaveUp <- struct{}{} }
	u.hooks.admitted.Store(&admitted)
	u.hooks.idWaits.Store(&waiting)
	u.hooks.idGaveUp.Store(&gave)
	first := make(chan answer, 1)
	go func() { first <- r.send("cal.stop", q, nil) }()
	<-at
	u.hooks.admitted.Store(nil)
	wait := func(what string, ch chan struct{}) {
		t.Helper()
		select {
		case <-ch:
		case <-time.After(10 * time.Second): // names a hang; nothing waits on it when the code is right
			close(release)
			t.Fatalf("%s never happened", what)
		}
	}

	// Its client goes away: the server's waiter gives up.
	body, _ := json.Marshal(q)
	ctx, cancel := context.WithCancel(context.Background())
	hr, _ := http.NewRequestWithContext(ctx, "POST", r.url+APIPath+"do/cal.stop", bytes.NewReader(body))
	hr.Header.Set("Content-Type", "application/json")
	gone := make(chan error, 1)
	go func() {
		res, err := http.DefaultClient.Do(hr)
		if res != nil {
			res.Body.Close()
		}
		gone <- err
	}()
	wait("the duplicate's wait", waits)
	cancel()
	<-gone
	wait("the gone client's waiter giving up", gaveUp)

	// Its bound passes: the waiter answers pending.
	u.idWait = 50 * time.Millisecond // read by the next sending; the first's own is behind it
	late := r.send("cal.stop", q, nil)
	if late.status != http.StatusServiceUnavailable || late.err.Code != "pending" {
		t.Errorf("a duplicate past its bound: %d %+v, want 503 pending", late.status, late.err)
	}
	if !r.cal().State().Lighting {
		t.Fatal("a waiter giving up stopped the light")
	}
	select {
	case got := <-first:
		t.Fatalf("the first sending ended when a waiter gave up: %d %s", got.status, got.raw)
	default:
	}
	close(release)
	one := <-first
	one.must(t)
	u.hooks.idWaits.Store(nil)
	u.hooks.idGaveUp.Store(nil)
	if r.cal().State().Lighting {
		t.Fatal("the first sending, kept, did not stop the light")
	}
	if again := r.send("cal.stop", q, nil); !bytes.Equal(again.raw, one.raw) {
		t.Errorf("the id sent again: %s, want the first's reply %s", again.raw, one.raw)
	}
}

// A screen's "That light works after all" (cal.restore {out}) must name a
// nonzero revision (WP17 review 5, S1, the reviewer's schedules): with none,
// or 0, it is refused bad_request and the file is as it was. Named, it is
// refused "changed" on a view another screen has passed (the light
// restored and recorded out again, a Stop, the lease running out), and
// nothing changes; on the view shown now it restores the light. A request
// with no screen (the old API's form) is as it was.
func TestAScreensWorksAfterAllNamesARevision(t *testing.T) {
	t.Parallel()
	for _, event := range []string{"recorded-again", "stopped", "lease"} {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		r := newRig(t, rigOptions{quiet: true, live: true, clock: clk})
		a, b := r.screen("Phone"), r.screen("Desk")
		a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
		cur := r.cal().State().Cursors[0]
		key := fmt.Sprintf("%s:%d", cur.Controller, cur.Index)
		a.do("cal.out", "", nil).must(t)
		shown := r.cal().State().Rev
		switch event {
		case "recorded-again":
			b.do("cal.restore", "", map[string]any{"out": key, "expect": map[string]any{"rev": shown}}).must(t)
			b.do("cal.aim", "", map[string]any{"target": eaveMid}).must(t)
			b.do("cal.set", "", map[string]any{"light": cur.Light}).must(t)
			b.do("cal.out", "", nil).must(t)
		case "stopped":
			b.do("cal.stop", "", nil).must(t)
		case "lease":
			clk.Advance(calibrate.Lease + time.Second)
			if err := r.cal().Keep(); err != nil {
				t.Fatal(err)
			}
		}
		file := filepath.Join(r.a.Current().Config.DataDir, config.AnchorsFileName)
		before, _ := os.ReadFile(file)
		step := r.cal().State().UndoStep
		same := func(what string) {
			t.Helper()
			after, _ := os.ReadFile(file)
			if !bytes.Equal(before, after) || r.cal().State().UndoStep != step {
				t.Errorf("%s, %s: the file or the session's step changed", event, what)
			}
		}
		for _, expect := range []any{nil, map[string]any{}, map[string]any{"rev": 0}} {
			got := a.do("cal.restore", "", map[string]any{"out": key, "expect": expect})
			if got.err.Code != "bad_request" {
				t.Errorf("%s, expect %v: %d %+v, want bad_request", event, expect, got.status, got.err)
			}
			same(fmt.Sprintf("expect %v", expect))
		}
		if got := a.do("cal.restore", "", map[string]any{"out": key, "expect": map[string]any{"rev": shown}}); got.err.Code != "changed" {
			t.Errorf("%s, the old view's revision: %d %+v, want changed", event, got.status, got.err)
		}
		same("the old view's revision")
		a.do("cal.restore", "", map[string]any{"out": key, "expect": map[string]any{"rev": r.cal().State().Rev}}).must(t)
		if r.cal().State().Lighting && event != "recorded-again" {
			t.Errorf("%s: That light works after all lit the session", event)
		}
	}
	// With no screen: the old form, no revision, restores as before.
	r := newRig(t, rigOptions{quiet: true, live: true})
	a := r.screen("Phone")
	a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	cur := r.cal().State().Cursors[0]
	a.do("cal.out", "", nil).must(t)
	r.send("cal.restore", CommandRequest{}, map[string]any{"out": fmt.Sprintf("%s:%d", cur.Controller, cur.Index)}).must(t)
}
