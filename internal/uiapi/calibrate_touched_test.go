// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
)

// Each change of the calibration session a screen sees is listed on the
// wire with who made it and what it touched (decision 34; WP17 review 3,
// N1), to the hub's contract (K2d, 34369454; WP17 review 4, M3): the
// topics a write touched are built in the pass that takes it, and it is
// listed with their value; a write that lands during a build is listed
// twice, early in that build (whose value may be the old one) and again
// with its value in the next, the carried build. So the first message
// that exposes a change's value lists it. Both sides of a build are
// forced: the change made before the hub builds, and made while a build
// holds, after it read the calibration topic's old value (that build lists
// it early; the carried build exposes the value and lists it again).
// The changes: a screen's Start (the session, its seq); a Stop through
// doEnd (the light, by the screen that stopped it, with its seq); the
// lease running out (the light, by Calibration, no screen); and a reload
// (the anchors, by the system). The rig is quiet: every build is this
// test's or a command's own, none the hub's loop's.
func TestCalibratesChangesAreListedWithTheirValue(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{quiet: true, clock: clk, live: true})
	u, h := r.uiOf(), r.uiOf().hub
	phone, desk := r.screen("Phone"), r.screen("Desk")
	ps, ds := phone.session.Screen, desk.session.Screen

	// Every publication, as the hub made it: the calibration topic when it
	// changed there, and the writes listed with it.
	type pub struct {
		cal     *calibrate.State
		touched []Touch
	}
	var mu sync.Mutex
	var pubs []pub
	record := func(v uint64, topics map[string]json.RawMessage) {
		p := pub{}
		if raw, ok := topics[topicCalibration]; ok {
			var c CalibrationTopic
			if err := json.Unmarshal(raw, &c); err == nil {
				p.cal = &c.Session
			}
		}
		for _, w := range h.touched { // the hub's lock is held here
			if w.V == v {
				p.touched = append(p.touched, w)
			}
		}
		mu.Lock()
		pubs = append(pubs, p)
		mu.Unlock()
	}
	h.published.Store(&record)
	t.Cleanup(func() { h.published.Store(nil) })
	h.mark(topicCalibration)
	h.update()

	// exposes checks the publications since from: the first whose
	// calibration topic shows the change (value) lists a write of thing
	// that want accepts. It returns the publications it read.
	exposes := func(what string, from int, thing string, value func(calibrate.State) bool, want func(Touch) bool) []pub {
		t.Helper()
		mu.Lock()
		since := slices.Clone(pubs[from:])
		mu.Unlock()
		for _, p := range since {
			if p.cal == nil || !value(*p.cal) {
				continue
			}
			if !slices.ContainsFunc(p.touched, func(w Touch) bool { return slices.Contains(w.Things, thing) && want(w) }) {
				t.Errorf("%s: the first message exposing it lists %+v, no write of %s by its maker", what, p.touched, thing)
			}
			return since
		}
		t.Errorf("%s: no message exposed it (%d published)", what, len(since))
		return since
	}
	count := func() int {
		mu.Lock()
		defer mu.Unlock()
		return len(pubs)
	}
	lit := func(s calibrate.State) bool { return s.Lighting }
	idle := func(s calibrate.State) bool { return !s.Lighting }
	byScreen := func(screen string, seq *uint64) func(Touch) bool {
		return func(w Touch) bool { return w.By.Screen == screen && w.By.Kind == "screen" && w.Seq == *seq }
	}

	// Before a build: each command's own publication.
	n := count()
	phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	exposes("the phone's Start", n, calibrate.ThingSession, lit, byScreen(ps, &phone.seq))
	n = count()
	desk.do("cal.stop", "", map[string]any{}).must(t)
	exposes("the desk's Stop", n, calibrate.ThingLight, idle, byScreen(ds, &desk.seq))

	// During a build: the hub holds just after it read the calibration
	// topic (lit); the desk's Stop is made and listed then; the build is let
	// go, and then the Stop's own publication runs.
	phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	n = count()
	at, release, wrote := make(chan struct{}), make(chan struct{}), make(chan struct{})
	build := h.build
	var held, listed sync.Once
	h.build = func(tp string) any {
		v := build(tp)
		if tp == topicCalibration {
			held.Do(func() {
				close(at)
				<-release
			})
		}
		return v
	}
	u.cal.OnWrite(func(w calibrate.Write) {
		u.calWrote(w)
		if slices.Contains(w.Things, calibrate.ThingLight) {
			listed.Do(func() { close(wrote) })
		}
	})
	h.mark(topicCalibration)
	built := make(chan struct{})
	go func() {
		h.update()
		close(built)
	}()
	<-at
	stopped := make(chan answer, 1)
	go func() { stopped <- desk.do("cal.stop", "", map[string]any{}) }()
	<-wrote
	close(release)
	<-built
	(<-stopped).must(t)
	h.build = build
	u.cal.OnWrite(u.calWrote)
	since := exposes("the desk's Stop during a build", n, calibrate.ThingLight, idle, byScreen(ds, &desk.seq))
	// The held build published the old value (the topic unchanged, so not
	// in it, or lit) with the Stop listed early: the schedule was forced.
	// The carried build, the next, exposes the value and lists it again.
	stop := func(w Touch) bool {
		return slices.Contains(w.Things, calibrate.ThingLight) && byScreen(ds, &desk.seq)(w)
	}
	if len(since) < 2 || (since[0].cal != nil && !since[0].cal.Lighting) || !slices.ContainsFunc(since[0].touched, stop) {
		t.Errorf("the forced schedule did not happen: the held build should publish the old (lit) value with the Stop listed early; got %+v", since)
	} else if c := since[1]; c.cal == nil || c.cal.Lighting || !slices.ContainsFunc(c.touched, stop) {
		t.Errorf("the carried build should expose the session idle and list the Stop with it; got %+v", c)
	}

	// The lease, and a reload: made, then built by the hub.
	phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	n = count()
	clk.Advance(calibrate.Lease + time.Second)
	if err := r.cal().Keep(); err != nil {
		t.Fatal(err)
	}
	h.update()
	h.update()
	exposes("the lease", n, calibrate.ThingLight, idle, func(w Touch) bool { return w.By.Kind == "calibration" && w.By.Screen == "" && w.Seq == 0 })

	rev := r.cal().State().Rev
	n = count()
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	h.update()
	h.update()
	exposes("the reload", n, calibrate.ThingAnchors, func(s calibrate.State) bool { return s.Rev != rev },
		func(w Touch) bool { return w.By.Kind == "system" && w.By.Screen == "" && w.Seq == 0 })
}

// The desk's chip as published (WP17 review 5, S2): a screen that pressed
// is listed by its public id, the one its page knows itself by
// (SessionReply.Screen), with its name only to show; and ten minutes after
// its press the hub publishes the topic without it, on the server's clock
// (Keep's tick), with no other change made.
func TestTheChipsScreensArePublishedByIDAndExpire(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{quiet: true, clock: clk, live: true})
	h := r.uiOf().hub
	desk := r.screen("Desk")
	var mu sync.Mutex
	var last *calibrate.State
	record := func(_ uint64, topics map[string]json.RawMessage) {
		if raw, ok := topics[topicCalibration]; ok {
			var c CalibrationTopic
			if err := json.Unmarshal(raw, &c); err == nil {
				mu.Lock()
				last = &c.Session
				mu.Unlock()
			}
		}
	}
	h.published.Store(&record)
	t.Cleanup(func() { h.published.Store(nil) })
	desk.do("cal.aim", "", map[string]any{"target": eaveMid}).must(t)
	h.update()
	mu.Lock()
	got := last
	mu.Unlock()
	if got == nil || len(got.Screens) != 1 || got.Screens[0].Screen != desk.session.Screen || got.Screens[0].Label != "Desk" {
		t.Fatalf("the desk that pressed alone, as published: %+v, want its public id %q and its name", got, desk.session.Screen)
	}
	clk.Advance(calibrate.Lease + time.Second)
	if err := r.cal().Keep(); err != nil {
		t.Fatal(err)
	}
	h.update()
	mu.Lock()
	got = last
	mu.Unlock()
	if len(got.Screens) != 0 {
		t.Fatalf("ten minutes after the press, the published chip still lists %+v", got.Screens)
	}
}

// The walk's end is listed on the wire as the other endings are (FX5b,
// WR8): the first publication that shows the session idle after a walk
// ended by its skips lists a write of the light by the screen whose step
// ended it, with its seq.
func TestTheWalksEndIsListedWithItsValue(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{quiet: true, live: true})
	h := r.uiOf().hub
	phone := r.screen("Phone")
	ps := phone.session.Screen
	type pub struct {
		cal     *calibrate.State
		touched []Touch
	}
	var mu sync.Mutex
	var pubs []pub
	record := func(v uint64, topics map[string]json.RawMessage) {
		p := pub{}
		if raw, ok := topics[topicCalibration]; ok {
			var c CalibrationTopic
			if err := json.Unmarshal(raw, &c); err == nil {
				p.cal = &c.Session
			}
		}
		for _, w := range h.touched {
			if w.V == v {
				p.touched = append(p.touched, w)
			}
		}
		mu.Lock()
		pubs = append(pubs, p)
		mu.Unlock()
	}
	h.published.Store(&record)
	t.Cleanup(func() { h.published.Store(nil) })
	h.mark(topicCalibration)
	h.update()
	phone.do("cal.start", "", map[string]any{}).must(t)
	mu.Lock()
	from := len(pubs)
	mu.Unlock()
	for i := 0; i < 200 && r.cal().State().Lighting; i++ {
		phone.do("cal.skip", "", map[string]any{}).must(t)
	}
	if st := r.cal().State(); st.Lighting || st.Stopped == nil || !st.Stopped.Walk {
		t.Fatalf("the walk did not end with a stopped of its own: lighting %v, %+v", st.Lighting, st.Stopped)
	}
	h.update()
	mu.Lock()
	since := slices.Clone(pubs[from:])
	mu.Unlock()
	for _, p := range since {
		if p.cal == nil || p.cal.Lighting {
			continue
		}
		if !slices.ContainsFunc(p.touched, func(w Touch) bool {
			return slices.Contains(w.Things, calibrate.ThingLight) && w.By.Screen == ps && w.By.Kind == "screen" && w.Seq == phone.seq
		}) {
			t.Fatalf("the first message showing the walk's end lists %+v, no write of the light by the phone", p.touched)
		}
		return
	}
	t.Fatalf("no message showed the walk's end (%d published)", len(since))
}
