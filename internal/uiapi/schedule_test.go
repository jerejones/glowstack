// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// The schedule's tests run the whole program on a manual rig: the app's
// clock is the test's, the runner's timers are that clock's (so it ticks
// only as the test moves the clock, and a tick of its own and the test's
// are one after the other), and each frame, which is where a look's
// lifetime ends, is drawn by the test. The commands' clock (their
// deadlines) is held still, and moves only by a test's skew, so a test
// held by the machine is never a command refused as late. Nothing waits
// on the wall clock.

// fictionalSite is the fictional site's location, made up for the large
// example site and these tests: it describes no real installation.
var fictionalSite = schedule.Location{Latitude: 52, Longitude: 5, TimeZone: "Europe/Amsterdam"}

func siteZone(t *testing.T) *time.Location {
	z, err := time.LoadLocation(fictionalSite.TimeZone)
	if err != nil {
		t.Fatal(err)
	}
	return z
}

// timed is a timed look on every day, armed long before the tests' days:
// a start "18:00", "sunset" or "sunset-30", an end "23:00" or "1 h".
func timed(id, look, place, start, end string) schedule.Entry {
	e := schedule.Entry{ID: id, Look: look, Place: place, Days: []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"},
		On: true, Armed: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	if s, ok := strings.CutPrefix(start, "sunset"); ok {
		o := 0
		if s != "" {
			o = -30
		}
		e.Start.Sunset = &o
	} else {
		e.Start.At = start
	}
	if strings.Contains(end, ":") {
		e.End.At = end
	} else {
		e.End.For = end
	}
	return e
}

// docOf is a schedule of es, each given its order key by its place.
func docOf(loc *schedule.Location, es ...schedule.Entry) *schedule.Doc {
	for i := range es {
		es[i].Order = int64(i + 1)
	}
	return &schedule.Doc{Schema: schedule.SchemaVersion, Location: loc, Entries: es}
}

// schedRig is the whole program on examples/fictional at a test's clock,
// with schedule.json holding doc (none when doc is nil).
type schedRig struct {
	*rig
	u  *ui
	mc *clock.Manual
	z  *time.Location
}

func newSchedRig(t *testing.T, at time.Time, doc *schedule.Doc, o rigOptions) *schedRig {
	t.Helper()
	if o.data == "" {
		o.data = t.TempDir()
		copyTree(t, "../../examples/fictional/data", o.data)
	}
	if doc != nil {
		if err := os.WriteFile(filepath.Join(o.data, schedule.File), schedule.Encode(*doc), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mc := clock.NewManual(at)
	o.clock, o.manual = mc, true
	r := newRig(t, o)
	r.uiOf().clock.freeze()
	return &schedRig{rig: r, u: r.uiOf(), mc: mc, z: siteZone(t)}
}

// startAfter moves the clock to t, a start, with each start held at the
// command gate (before the house's locks, so other hands are not held)
// until before has run, then ticks there: what before does is applied
// ahead of the start at the same moment, whichever tick, the runner's or
// the test's, puts it on.
func (s *schedRig) startAfter(t time.Time, before func()) {
	gate := make(chan struct{})
	hold := func(command string) {
		if command == "schedule.fire" {
			<-gate
		}
	}
	s.u.hooks.admitted.Store(&hold)
	s.mc.Set(t)
	before()
	close(gate)
	s.u.schedTick(t)
	s.u.hooks.admitted.Store(nil)
}

// tick sets the clock to t and ticks the schedule there.
func (s *schedRig) tick(t time.Time) {
	s.mc.Set(t)
	s.u.schedTick(t)
}

// endAt sets the clock to t and draws a frame there: a lifetime that has
// ended by then ends.
func (s *schedRig) endAt(t time.Time) {
	s.mc.Set(t)
	s.frame()
}

// timedOn are the looks on the house a timed look put on, bottom first.
func (s *schedRig) timedOn() []stack.Layer {
	var out []stack.Layer
	for _, l := range slices.Backward(s.a.Stack.List()) {
		if l.Timed != nil {
			out = append(out, l)
		}
	}
	return out
}

// runs are the runs of the night of date, by timed look.
func (s *schedRig) runs(date string) map[string][]TimedRun {
	var n ScheduleNight
	if code := s.do("GET", s.url+APIPath+"schedule/night?date="+date, nil, &n); code != 200 {
		s.t.Fatalf("night %s: %d", date, code)
	}
	out := map[string][]TimedRun{}
	for _, r := range n.Runs {
		out[r.Timed] = append(out[r.Timed], r)
	}
	return out
}

// file is schedule.json as it is on disk, read as the loader reads it.
func (s *schedRig) file() schedule.Doc {
	s.t.Helper()
	b, err := os.ReadFile(s.dataFile(schedule.File))
	if err != nil {
		s.t.Fatal(err)
	}
	d, err := schedule.Decode(b)
	if err != nil {
		s.t.Fatalf("schedule.json does not load: %v", err)
	}
	return d
}

func (s *schedRig) handEdit(d *schedule.Doc) {
	s.t.Helper()
	if err := os.WriteFile(s.dataFile(schedule.File), schedule.Encode(*d), 0o644); err != nil {
		s.t.Fatal(err)
	}
}

// publish is a reload's part in the schedule, from a goroutine of its
// own with the data gate held, as a reload has it, while the caller (a
// hook inside a command) waits: schedule.json read again and published.
// The rest of a reload (its settling of the stack) can't run while a
// start holds the house's locks.
func (s *schedRig) publish() {
	done := make(chan struct{})
	go func() {
		unlock := s.a.LockData()
		s.u.loadSchedule(true)
		unlock()
		close(done)
	}()
	<-done
}

func (s *schedRig) reload() {
	s.t.Helper()
	if _, err := s.a.Reload(); err != nil {
		s.t.Fatal(err)
	}
}

func (s *schedRig) timedLook(id string) TimedLook {
	s.t.Helper()
	for _, tl := range s.u.scheduleTopic().Timed {
		if tl.ID == id {
			return tl
		}
	}
	s.t.Fatalf("no timed look %s", id)
	return TimedLook{}
}

// An entry puts its look on at its start, on top, for its run, as the
// schedule, and its end is the schedule's; the record and the night say
// so with the run's own times. A second tick at the same time puts
// nothing on twice. (Plant: the expiry recorded as the timer's.)
func TestATimedLookGoesOnAndComesOff(t *testing.T) {
	z := siteZone(t)
	at := func(hh, mm, ss int) time.Time { return time.Date(2026, 11, 11, hh, mm, ss, 0, z) }
	s := newSchedRig(t, at(17, 0, 0), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	other := s.pushLook("everything", "solid", nil)

	s.tick(at(17, 59, 59))
	if len(s.timedOn()) != 0 {
		t.Fatal("on before its start")
	}
	if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "upcoming" {
		t.Fatalf("before: %+v", r)
	}
	s.tick(at(18, 0, 3))
	on := s.timedOn()
	if len(on) != 1 {
		t.Fatalf("%d timed looks on", len(on))
	}
	l := on[0]
	if l.Preset != "aurora-drift" || l.Target != "porch" || l.Owner != stack.OwnerSchedule || l.ChangedBy != journal.ScheduleOf("t1") ||
		!l.Lifetime.Until.Equal(at(19, 0, 0)) || l.Timed.Entry != "t1" || l.Base == nil {
		t.Fatalf("the look put on: %+v", l)
	}
	if top := s.a.Stack.List()[0]; top.ID != l.ID {
		t.Errorf("not on top: %s above it", top.ID)
	}
	h := s.history()
	if e := h[len(h)-1]; e.By != journal.ScheduleOf("t1") || e.What != journal.PutOn || e.Text != "Schedule put Aurora drift on Porch" ||
		e.Run == nil || !e.Run.Start.Equal(at(18, 0, 0)) || !e.Run.End.Equal(at(19, 0, 0)) {
		t.Errorf("history: %+v", e)
	}
	if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "on" || r[0].Look != l.ID {
		t.Fatalf("on: %+v", r)
	}
	s.tick(at(18, 0, 30))
	if len(s.timedOn()) != 1 {
		t.Fatalf("put on twice: %d", len(s.timedOn()))
	}

	s.endAt(at(19, 0, 0))
	if _, live := s.a.Stack.Get(l.ID); live {
		t.Fatal("still on at its end")
	}
	h = s.history()
	if e := h[len(h)-1]; e.What != journal.Expire || e.By != journal.ScheduleOf("t1") || !slices.Contains(e.IDs, l.ID) {
		t.Fatalf("its end: %+v", e)
	}
	if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "off" || r[0].Off == nil || r[0].Off.What != "expire" ||
		r[0].Off.By.Kind != "schedule" || r[0].Off.By.Timed != "t1" || !r[0].Off.At.Equal(at(19, 0, 0)) {
		t.Fatalf("off: %+v", r)
	}
	if _, live := s.a.Stack.Get(other); !live {
		t.Error("the look underneath went")
	}
}

// A start Glowstack did not reach in its minute is missed and never made
// up: a tick two minutes late, a clock set a day forward, and back an hour.
// A start while it was not running is missed too, and after a restart
// nothing lights until the next start, while a run that was on comes back
// and ends at its own end. A start before this run of Glowstack says that
// it did not go on, and that why was not kept. (Plant: the minute's grace
// not checked.)
func TestAMissedStartIsNotMadeUp(t *testing.T) {
	z := siteZone(t)
	at := func(d, hh, mm int) time.Time { return time.Date(2026, 11, d, hh, mm, 0, 0, z) }
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	doc := docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "2 h"), timed("t2", "glitter", "yard", "19:00", "30 min"))
	s := newSchedRig(t, at(11, 17, 0), doc, rigOptions{data: data})

	s.tick(at(11, 18, 0))
	s.tick(at(11, 19, 2)) // t2's start two minutes ago
	if on := s.timedOn(); len(on) != 1 || on[0].Timed.Entry != "t1" {
		t.Fatalf("on: %+v", on)
	}
	if r := s.runs("2026-11-11")["t2"]; r[0].Status != "missed" || r[0].Why != "Glowstack didn't get to it until 7:02 pm" {
		t.Fatalf("late: %+v", r)
	}
	s.tick(at(12, 21, 0))  // a day forward: the 12th's two are missed
	s.tick(at(11, 19, 30)) // and back: nothing
	if on := s.timedOn(); len(on) != 1 {
		t.Fatalf("made up: %+v", on)
	}
	t1 := s.timedOn()[0].ID
	s.stop()

	// Restarted at 19:30 on the 11th: t1's run is on until 20:00, and ends
	// as the schedule's.
	s = newSchedRig(t, at(11, 19, 30), nil, rigOptions{data: data})
	if on := s.timedOn(); len(on) != 1 || on[0].ID != t1 || !on[0].Lifetime.Until.Equal(at(11, 20, 0)) {
		t.Fatalf("after the restart: %+v", on)
	}
	s.endAt(at(11, 20, 0))
	if h := s.history(); h[len(h)-1].What != journal.Expire || h[len(h)-1].By != journal.ScheduleOf("t1") {
		t.Fatalf("t1's end after the restart: %+v", h[len(h)-1])
	}
	s.stop()

	// Restarted at 18:30 on the 13th, after its start.
	s = newSchedRig(t, at(13, 18, 30), nil, rigOptions{data: data})
	s.tick(at(13, 18, 31))
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("lit after a restart: %+v", on)
	}
	if r := s.runs("2026-11-13")["t1"]; r[0].Status != "missed" || r[0].Why != "It didn't go on at 6:00 pm, and why wasn't kept: Glowstack has restarted since" {
		t.Fatalf("missed while down: %+v", r)
	}
	s.tick(at(14, 17, 59))
	s.tick(at(14, 18, 0))
	if on := s.timedOn(); len(on) != 1 || on[0].Timed.Entry != "t1" {
		t.Fatalf("the next start: %+v", on)
	}
}

// Clock changes at the site: a start in the hour that does not exist goes
// on when the clock jumps; one in the repeated hour goes on once, at the
// first; "for 1 h" is an hour.
func TestAStartAcrossAClockChange(t *testing.T) {
	z := siteZone(t)
	s := newSchedRig(t, time.Date(2026, 3, 28, 12, 0, 0, 0, z), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "02:30", "1 h")), rigOptions{})
	jump := time.Date(2026, 3, 29, 3, 0, 0, 0, z) // 2:00 CET becomes 3:00 CEST
	s.tick(jump.Add(-time.Second))
	if len(s.timedOn()) != 0 {
		t.Fatal("on before the jump")
	}
	s.tick(jump)
	if on := s.timedOn(); len(on) != 1 || !on[0].Lifetime.Until.Equal(jump.Add(time.Hour)) {
		t.Fatalf("spring: %+v", on)
	}
	s.endAt(jump.Add(time.Hour))
	first := time.Date(2026, 10, 25, 0, 30, 0, 0, time.UTC) // 2:30 CEST
	s.tick(first.Add(-time.Minute))
	s.tick(first)
	s.tick(first.Add(time.Hour)) // 2:30 CET
	if on := s.timedOn(); len(on) != 1 || !on[0].Created.Equal(first) {
		t.Fatalf("autumn: %+v", on)
	}
}

// What other hands do in the same minute is applied in the order it
// arrives and recorded so; nothing waits for the schedule. A WLED device's
// look put on just before the start goes under the timed looks, one just
// after over them, and a device editing its look does not move it. A
// device taking its look off part of its zone leaves the timed ones; a
// timed look on part of a zone is under a device look on the whole zone.
// Two timed looks in one minute go on in the schedule's order. Both ways
// the home-automation system may raise the house at sunset (a fade in
// steps, one jump) are recorded step by step, around the start.
func TestOtherHandsInTheSameMinute(t *testing.T) {
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	s := newSchedRig(t, start.Add(-time.Hour), docOf(&fictionalSite,
		timed("t1", "aurora-drift", "porch", "18:00", "1 h"),
		timed("t2", "glitter", "shed-north", "18:00", "1 h")), rigOptions{wled: true})
	device := func(zone string, body map[string]any) {
		t.Helper()
		if code := s.do("POST", "http://"+s.wled[zone]+"/json/state", body, nil); code/100 != 2 {
			t.Fatalf("%s: %d", zone, code)
		}
	}
	seg := func(id int, on bool, rgb ...int) map[string]any {
		sg := map[string]any{"id": id, "on": on}
		if len(rgb) > 0 {
			sg["fx"], sg["col"] = 0, []any{rgb}
		}
		return map[string]any{"on": true, "seg": []any{sg}}
	}
	s.startAfter(start, func() { device("porch", seg(1, true, 0, 0, 255)) }) // just before: shed-north
	device("porch", seg(0, true, 255, 0, 0))                                 // just after: porch
	order := func() []string {
		var out []string
		for _, l := range slices.Backward(s.a.Stack.List()) {
			who := l.Owner
			if l.Timed != nil {
				who = l.Timed.Entry
			}
			out = append(out, who)
		}
		return out
	}
	want := []string{"wled-device:porch/1", "t1", "t2", "wled-device:porch/0"}
	if got := order(); !slices.Equal(got, want) {
		t.Fatalf("bottom to top %v, want %v", got, want)
	}
	var said []string
	for _, e := range s.history() {
		if e.What == journal.PutOn {
			said = append(said, e.By.Name())
		}
	}
	if !slices.Equal(said, []string{"Home Assistant", "Schedule", "Schedule", "Home Assistant"}) {
		t.Errorf("recorded in the order %v", said)
	}
	device("porch", seg(1, true, 0, 255, 0))
	if got := order(); !slices.Equal(got, want) {
		t.Errorf("after an edit: %v", got)
	}
	device("porch", seg(1, false))
	if got := order(); !slices.Equal(got, []string{"t1", "t2", "wled-device:porch/0"}) {
		t.Errorf("after part of the zone went off: %v", got)
	}

	for _, way := range []struct {
		name  string
		steps []int
	}{{"steps", []int{40, 80, 120, 160}}, {"jump", []int{255}}} {
		n := len(s.history())
		at := start.Add(24 * time.Hour)
		half := (len(way.steps) + 1) / 2
		s.startAfter(at, func() {
			for _, b := range way.steps[:half] {
				device("front", map[string]any{"bri": b})
			}
		})
		for _, b := range way.steps[half:] {
			device("front", map[string]any{"bri": b})
		}
		var got, exp []string
		for _, e := range s.history()[n:] {
			if e.What == journal.Dimmer || e.What == journal.PutOn {
				got = append(got, string(e.What)+":"+e.By.Name())
			}
		}
		for i := range way.steps {
			if i == half {
				exp = append(exp, "put_on:Schedule", "put_on:Schedule")
			}
			exp = append(exp, "dimmer:Home Assistant")
		}
		if half == len(way.steps) {
			exp = append(exp, "put_on:Schedule", "put_on:Schedule")
		}
		if !slices.Equal(got, exp) {
			t.Errorf("%s: recorded %v, want %v", way.name, got, exp)
		}
		start = at
	}
}

// The commands change only schedule.json, each a step of the screen's
// undo, which asks when another screen has changed the same timed look
// since and puts back only what its step changed. A look a run put on
// keeps its own end whatever is done to its timed look. A late write, a
// hand edit and a file that does not load are each refused, the file as
// it was.
func TestTheScheduleCommands(t *testing.T) {
	z := siteZone(t)
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, z)
	s := newSchedRig(t, now, nil, rigOptions{})
	a, b := s.screen("Phone"), s.screen("Desk")
	topic := func() ScheduleTopic { return s.u.scheduleTopic() }
	if tp := topic(); tp.Location != nil || len(tp.Timed) != 0 || tp.Problem != nil {
		t.Fatalf("examples/fictional: %+v", tp)
	}
	draft := map[string]any{"look": "aurora-drift", "place": "porch", "start": map[string]any{"sunset": -30},
		"end": map[string]any{"at": "23:00"}, "days": []string{"wed", "thu"}}
	rep := a.do("schedule.save", "", map[string]any{"draft": draft}).must(t)
	if rep.Text != "Added the timed Aurora drift on Porch. It waits: "+schedule.NoLocation || *rep.Undo != "Remove the timed Aurora drift on Porch" {
		t.Fatalf("save: %+v", rep)
	}
	if tl := s.timedLook("t1"); tl.Text != "Put Aurora drift on Porch 30 min before sunset until 11:00 pm" || tl.Problem != schedule.NoLocation {
		t.Fatalf("timed: %+v", tl)
	}
	if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "waiting" {
		t.Fatalf("waiting: %+v", r)
	}
	a.do("schedule.locate", "", map[string]any{"location": fictionalSite}).must(t)
	if tl := s.timedLook("t1"); tl.Problem != "" || tl.Next == nil || topic().LocationFrom != "here" {
		t.Fatalf("located: %+v", tl)
	}

	// A change names the version it was made to.
	tl := s.timedLook("t1")
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false}).refused(t, "bad_request")
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": "x"}).refused(t, "changed")
	rep = a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": tl.Rev}).must(t)
	if *rep.Undo != "Switch the timed Aurora drift on Porch back on" {
		t.Errorf("switch: %+v", rep)
	}
	// Another screen changes its end: the first screen's undo asks, and
	// puts back only the switch.
	draft["end"] = map[string]any{"for": "2 h"}
	b.do("schedule.save", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev, "draft": draft}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
	a.do("undo", "", map[string]any{"confirm": true}).must(t)
	if tl = s.timedLook("t1"); !tl.On || tl.End.For != "2 h" || !tl.Armed.Equal(now) {
		t.Fatalf("after the undo: %+v", tl)
	}

	// A run on; its timed look then changed, switched off and removed:
	// the look stays with its own end.
	sun := s.runs("2026-11-11")["t1"][0]
	s.tick(*sun.Start)
	on := s.timedOn()
	if len(on) != 1 || !on[0].Lifetime.Until.Equal(sun.Start.Add(2*time.Hour)) {
		t.Fatalf("on: %+v", on)
	}
	draft["end"] = map[string]any{"for": "10 min"}
	b.do("schedule.save", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev, "draft": draft}).must(t)
	b.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": s.timedLook("t1").Rev}).must(t)
	b.do("schedule.remove", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev}).must(t)
	if l, live := s.a.Stack.Get(on[0].ID); !live || !l.Lifetime.Until.Equal(on[0].Lifetime.Until) {
		t.Fatalf("the look a run put on: %+v %v", l, live)
	}
	b.do("undo", "", nil).must(t)
	if len(topic().Timed) != 1 {
		t.Fatal("undo did not bring it back")
	}
	var said []string
	for _, e := range s.history() {
		if e.What == journal.Timed {
			said = append(said, e.Text)
		}
	}
	if len(said) != 9 || !strings.HasPrefix(said[0], "Phone added the timed Aurora drift") || !strings.HasPrefix(said[8], "Desk undid: bring back") {
		t.Errorf("history: %q", said)
	}

	// Late at the write: refused, the file as it was.
	was, _ := os.ReadFile(s.dataFile(schedule.File))
	late := func(string) { s.u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
	storage.Replacing.Store(&late)
	tl = s.timedLook("t1")
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": true, "expect": tl.Rev}).refused(t, "stale")
	storage.Replacing.Store(nil)
	s.u.clock.skew.Add(-commandMaxAge.Milliseconds() - 100)
	if got, _ := os.ReadFile(s.dataFile(schedule.File)); string(got) != string(was) {
		t.Fatal("a late command wrote the file")
	}
	// A hand edit since it was read: refused, then read at a reload.
	hand := docOf(nil, timed("t9", "glitter", "yard", "20:00", "1 h"))
	s.handEdit(hand)
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": true, "expect": tl.Rev}).refused(t, "schedule_changed")
	s.reload()
	if tp := topic(); len(tp.Timed) != 1 || tp.Timed[0].ID != "t9" {
		t.Fatalf("after the reload: %+v", tp.Timed)
	}
	// A file that doesn't load: nothing runs, nothing is written over.
	if err := os.WriteFile(s.dataFile(schedule.File), []byte(`{"schema":1,"entries":[],"x":1}`), 0o644); err != nil {
		t.Fatal(err)
	}
	s.reload()
	if tp := topic(); tp.Problem == nil || tp.Problem.Code != "schedule_unreadable" {
		t.Fatalf("unreadable: %+v", tp.Problem)
	}
	a.do("schedule.save", "", map[string]any{"draft": draft}).refused(t, "schedule_unreadable")
	// A call without a session (the API) may leave out the version.
	s.handEdit(hand)
	s.reload()
	if rep := s.send("schedule.switch", CommandRequest{}, map[string]any{"timed": "t9", "on": false}); rep.status != 200 {
		t.Fatalf("API: %s", rep.raw)
	}
}

// A reload that changed a timed look, removed one, brought one back or
// moved where the house is marks every screen's undo items on them
// (decision 18): Undo asks instead of throwing the other change away. A
// reload that changed nothing marks nothing. (Plant: no marks at the
// reload.)
func TestAReloadMarksWhatItChanged(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, now, docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	a := s.screen("Phone")
	switchT1 := func() {
		t.Helper()
		a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": !s.timedLook("t1").On, "expect": s.timedLook("t1").Rev}).must(t)
	}
	edited := func(change func(*schedule.Doc)) {
		t.Helper()
		d := s.file()
		change(&d)
		s.handEdit(&d)
		s.reload()
	}

	// Nothing changed: Undo does not ask.
	switchT1()
	s.reload()
	a.do("undo", "", nil).must(t)
	// Changed by hand: it asks, and nothing was undone.
	switchT1()
	edited(func(d *schedule.Doc) { d.Entries[0].Look = "glitter" })
	a.do("undo", "", nil).refused(t, "needs_confirm")
	if tl := s.timedLook("t1"); tl.Look != "glitter" || tl.On {
		t.Fatalf("the hand edit was undone without asking: %+v", tl)
	}
	a.do("undo", "", map[string]any{"confirm": true}).must(t)
	// Removed by hand, then brought back by hand as it was: it asks.
	switchT1()
	t1 := s.file().Entries[0]
	edited(func(d *schedule.Doc) { d.Entries = nil })
	edited(func(d *schedule.Doc) { d.Entries = []schedule.Entry{t1} })
	a.do("undo", "", nil).refused(t, "needs_confirm")
	a.do("undo", "", map[string]any{"confirm": true}).must(t)
	// Where the house is, moved by hand: the locate's undo asks.
	a.do("schedule.locate", "", map[string]any{"location": map[string]any{"latitude": 50, "longitude": 4, "time_zone": "Europe/Amsterdam"}}).must(t)
	edited(func(d *schedule.Doc) { d.Location = &fictionalSite })
	a.do("undo", "", nil).refused(t, "needs_confirm")
}

// No command and no undo leaves a schedule.json Glowstack can't load. An
// undo whose fields, put back on another screen's change, would make an
// entry with the same start and end is refused, and so is one that would
// bring back a 201st timed look; the file and the step stay as they were.
// (Plant: the proposed document not read before the write.)
func TestUndoNeverLeavesAScheduleThatDoesNotLoad(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, now, docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "20:00")), rigOptions{})
	a, b := s.screen("A"), s.screen("B")
	d := draftOf(s.file().Entries[0])
	d.Start.At = "19:00"
	a.do("schedule.save", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev, "draft": d}).must(t)
	d.End.At = "18:00" // 19:00 until 18:00, overnight: allowed
	b.do("schedule.save", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev, "draft": d}).must(t)
	was, _ := os.ReadFile(s.dataFile(schedule.File))
	rep := a.do("undo", "", map[string]any{"confirm": true})
	rep.refused(t, "cannot_undo")
	if !strings.Contains(rep.err.Text, "It needs to end at a different time") {
		t.Errorf("why: %q", rep.err.Text)
	}
	if got, _ := os.ReadFile(s.dataFile(schedule.File)); string(got) != string(was) {
		t.Fatal("the file changed")
	}
	a.do("undo", "", map[string]any{"confirm": true}).refused(t, "cannot_undo") // the step is still there

	// A full schedule: a removal undone after another screen added one.
	var es []schedule.Entry
	for i := range schedule.MaxEntries {
		es = append(es, timed("e"+string(rune('a'+i/26))+string(rune('a'+i%26)), "aurora-drift", "porch", "18:00", "1 h"))
	}
	s = newSchedRig(t, now, docOf(&fictionalSite, es...), rigOptions{})
	a, b = s.screen("A"), s.screen("B")
	first := s.file().Entries[0]
	a.do("schedule.remove", "", map[string]any{"timed": first.ID, "expect": first.Rev()}).must(t)
	b.do("schedule.save", "", map[string]any{"draft": draftOf(first)}).must(t)
	a.do("undo", "", map[string]any{"confirm": true}).refused(t, "cannot_undo")
	if n := len(s.file().Entries); n != schedule.MaxEntries {
		t.Fatalf("%d timed looks", n)
	}
}

// A reload comes wholly before or after a schedule command: one that
// lands while the command is preparing its write waits for it, so the
// command's comparison is with the file it read, the hand edit is not
// written over, and the reload then reads it. (Plant: the command without
// the data gate; the reload then lands inside it.)
func TestAReloadComesWhollyBeforeOrAfterACommand(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, now, docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	a := s.screen("Phone")
	rev := s.timedLook("t1").Rev
	s.handEdit(docOf(&fictionalSite, timed("t1", "glitter", "yard", "20:00", "2 h")))
	var waited atomic.Bool
	reloaded := make(chan error, 1)
	land := func() {
		// The reload, at the moment the command is about to write: it
		// lands now if the data gate lets it, and waits otherwise.
		if !s.a.DataHeld() {
			_, err := s.a.Reload()
			reloaded <- err
			return
		}
		waited.Store(true)
		go func() { _, err := s.a.Reload(); reloaded <- err }()
	}
	s.u.hooks.schedWriting.Store(&land)
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": rev}).refused(t, "schedule_changed")
	s.u.hooks.schedWriting.Store(nil)
	if err := <-reloaded; err != nil {
		t.Fatal(err)
	}
	if !waited.Load() {
		t.Error("the reload landed inside the command")
	}
	if got := s.file().Entries[0]; got.Look != "glitter" || !got.On {
		t.Fatalf("the hand edit was written over: %+v", got)
	}
	if tl := s.timedLook("t1"); tl.Look != "glitter" {
		t.Fatalf("not read: %+v", tl)
	}
}

// A due start is worked out again under the command lock, from the
// schedule as it is then, and is refused at its commit if the schedule
// changes under it: where the house is or its zone changed after the tick
// found it due (a clock start, and a sunset start), or the timed look's
// time changed by a reload while its command was going on. Each goes on at
// its new time instead. (Plants: the run not worked out again; the
// generation not checked at the commit.)
func TestADueStartIsWorkedOutAgainAtItsCommand(t *testing.T) {
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	for _, c := range []struct {
		name  string
		e     schedule.Entry
		moved schedule.Location
	}{
		{"a clock start, the zone changed", timed("t1", "aurora-drift", "porch", "18:00", "1 h"),
			schedule.Location{Latitude: 52, Longitude: 5, TimeZone: "UTC"}},
		{"a sunset start, the place changed", timed("t1", "aurora-drift", "porch", "sunset", "1 h"),
			schedule.Location{Latitude: 40, Longitude: 5, TimeZone: "Europe/Amsterdam"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := newSchedRig(t, start.Add(-12*time.Hour), docOf(&fictionalSite, c.e), rigOptions{})
			r, _ := c.e.RunOn(schedule.DateOf(start), schedule.Site{Zone: z, Where: &fictionalSite})
			s.mc.Set(r.Start.Add(-time.Minute)) // the runner must not find it due itself
			s.send("schedule.locate", CommandRequest{}, map[string]any{"location": c.moved}).must(t)
			s.u.fire(dueRun{entry: c.e, run: r})
			if on := s.timedOn(); len(on) != 0 {
				t.Fatalf("on at the old time %v: %+v", r.Start, on)
			}
			z2, _ := c.moved.Zone()
			r2, _ := s.file().Entries[0].RunOn(schedule.DateOf(start), schedule.Site{Zone: z2, Where: &c.moved})
			s.tick(r2.Start)
			if on := s.timedOn(); len(on) != 1 || !on[0].Lifetime.Until.Equal(r2.End) {
				t.Fatalf("at the new time %v: %+v", r2.Start, on)
			}
		})
	}
	t.Run("changed by a reload during its command", func(t *testing.T) {
		s := newSchedRig(t, start.Add(-time.Hour), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
		later := docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:30", "1 h"))
		hold := func(command string) {
			if command == "schedule.fire" {
				s.handEdit(later)
				s.publish() // a reload's part in the schedule
			}
		}
		s.u.hooks.committing.Store(&hold)
		s.tick(start)
		s.u.hooks.committing.Store(nil)
		if on := s.timedOn(); len(on) != 0 {
			t.Fatalf("on at 18:00: %+v", on)
		}
		s.tick(start.Add(30 * time.Minute))
		if on := s.timedOn(); len(on) != 1 {
			t.Fatalf("not on at 18:30: %+v", on)
		}
	})
}

// A run is as it ran: its start and end are the ones it went on with,
// after its timed look's length or start was changed, after it was
// removed, and after a restart. (Plant: runs worked out from the timed
// looks only.)
func TestARunIsAsItRan(t *testing.T) {
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	s := newSchedRig(t, start.Add(-time.Minute), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "2 h")), rigOptions{data: data})
	s.tick(start)
	a := s.screen("Phone")
	ran := func(when string) {
		t.Helper()
		for _, r := range s.runs("2026-11-11")["t1"] {
			if r.Status == "on" && r.Start.Equal(start) && r.End.Equal(start.Add(2*time.Hour)) {
				return
			}
		}
		t.Fatalf("%s: the run on from 18:00 to 20:00 is not there: %+v", when, s.runs("2026-11-11")["t1"])
	}
	d := draftOf(s.file().Entries[0])
	d.End.For = "10 min"
	a.do("schedule.save", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev, "draft": d}).must(t)
	ran("its length changed")
	d.Start.At = "19:00"
	a.do("schedule.save", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev, "draft": d}).must(t)
	ran("its start changed")
	if r := s.runs("2026-11-11")["t1"]; len(r) != 2 {
		t.Errorf("the run that ran and the one to come: %+v", r)
	}
	a.do("schedule.remove", "", map[string]any{"timed": "t1", "expect": s.timedLook("t1").Rev}).must(t)
	ran("removed")
	s.stop()
	s = newSchedRig(t, start.Add(time.Hour), nil, rigOptions{data: data})
	ran("after a restart")
}

// Undo puts a removed timed look back at its own place in the schedule,
// so the timed look that won a collision still wins: remove then undo,
// and two screens' removals undone in either order. (Plant: brought back
// at the end.)
func TestUndoPutsATimedLookBackInItsPlace(t *testing.T) {
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, siteZone(t))
	winner := func(t *testing.T, s *schedRig) string {
		t.Helper()
		s.tick(start)
		on := s.timedOn()
		if len(on) != 2 {
			t.Fatalf("%d on", len(on))
		}
		return on[1].Timed.Entry
	}
	two := func() *schedule.Doc {
		return docOf(&fictionalSite, timed("a", "aurora-drift", "porch", "18:00", "1 h"), timed("b", "glitter", "porch", "18:00", "1 h"))
	}
	t.Run("remove then undo", func(t *testing.T) {
		s := newSchedRig(t, start.Add(-time.Minute), two(), rigOptions{})
		p := s.screen("A")
		p.do("schedule.remove", "", map[string]any{"timed": "a", "expect": s.timedLook("a").Rev}).must(t)
		p.do("undo", "", nil).must(t)
		if w := winner(t, s); w != "b" {
			t.Errorf("the winner is %s, want b", w)
		}
	})
	for _, first := range []string{"A", "B"} {
		t.Run("two removals, "+first+" undone first", func(t *testing.T) {
			s := newSchedRig(t, start.Add(-time.Minute), two(), rigOptions{})
			sc := map[string]*screen{"A": s.screen("A"), "B": s.screen("B")}
			sc["A"].do("schedule.remove", "", map[string]any{"timed": "a", "expect": s.timedLook("a").Rev}).must(t)
			sc["B"].do("schedule.remove", "", map[string]any{"timed": "b", "expect": s.timedLook("b").Rev}).must(t)
			second := map[string]string{"A": "B", "B": "A"}[first]
			sc[first].do("undo", "", nil).must(t)
			sc[second].do("undo", "", nil).must(t)
			if w := winner(t, s); w != "b" {
				t.Errorf("the winner is %s, want b", w)
			}
		})
	}
}

// What Save is told first: the draft's problems, when it first runs, and
// the stretches of the year it does not; and another night's runs.
func TestScheduleCheck(t *testing.T) {
	z := siteZone(t)
	s := newSchedRig(t, time.Date(2026, 1, 5, 12, 0, 0, 0, z), docOf(&fictionalSite), rigOptions{})
	var out ScheduleCheckReply
	draft := TimedLookDraft{Look: "aurora-drift", Place: "porch", Start: TimedStart{Sunset: new(int)}, End: TimedEnd{At: "20:00"}, Days: []string{"sat"}}
	if code := s.do("POST", s.url+APIPath+"schedule/check", ScheduleCheck{Draft: draft}, &out); code != 200 {
		t.Fatal(code)
	}
	if len(out.Problems) != 0 || out.First == nil || out.First.Date != "2026-01-10" || out.First.Timed != "" || len(out.Skips) != 1 ||
		!strings.Contains(out.Skips[0].Why, "sunset is not before 8:00 pm, so it does not run then") {
		t.Fatalf("%+v", out)
	}
	draft.Look, draft.End = "no-such-look", TimedEnd{For: "30 s"}
	if code := s.do("POST", s.url+APIPath+"schedule/check", ScheduleCheck{Draft: draft}, &out); code != 200 ||
		!slices.Contains(out.Problems, "A length is at least 1 min") || !slices.Contains(out.Problems, "Its look, no-such-look, is not in the library") {
		t.Fatalf("problems: %+v", out.Problems)
	}
	var night ScheduleNight
	if code := s.do("GET", s.url+APIPath+"schedule/night?date=2026-03-28", nil, &night); code != 200 || night.To.Sub(night.From) != 23*time.Hour || night.Sunset == nil {
		t.Fatalf("the spring night: %d %+v", code, night)
	}
}

// A run whose command can't be made by its deadline is refused at the
// write, like any command, and is missed with why; nothing goes on.
func TestALateRunIsMissed(t *testing.T) {
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, start.Add(-time.Minute), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	late := func(name string) {
		if name == "schedule.fire" {
			s.u.clock.skew.Add(commandMaxAge.Milliseconds() + 100)
		}
	}
	s.u.hooks.committing.Store(&late)
	s.tick(start)
	s.u.hooks.committing.Store(nil)
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("on late: %+v", on)
	}
	if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "missed" || r[0].Why != errLateAtChange.Text {
		t.Fatalf("%+v", r)
	}
}

// schedule.json is written at one point, schedChange, where every other
// screen's undo items it overlaps are marked (decision 18): no other code
// in the package replaces or writes it.
func TestTheScheduleIsWrittenAtOnePoint(t *testing.T) {
	files, _ := filepath.Glob("*.go")
	n := 0
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range strings.Split(string(b), "\n") {
			if strings.Contains(line, "schedule.File") && (strings.Contains(line, "Replace(") || strings.Contains(line, "Write(")) {
				n++
				if f != "schedule.go" || !strings.Contains(line, "r.Replace(schedule.File, data, v.read") {
					t.Errorf("%s writes the schedule: %s", f, strings.TrimSpace(line))
				}
			}
		}
	}
	if n != 1 {
		t.Errorf("%d writes of the schedule, want 1", n)
	}
}

// A reload cannot fall between a schedule command's write and the
// registration of its undo item's mark: one that tries then waits for
// the mark, and then marks it, so Undo of a newly added timed look asks
// instead of deleting what the reload read (review 2, M1). (Plant: the
// data gate let go before the mark is registered.)
func TestAReloadCannotFallBetweenAWriteAndItsMark(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, now, docOf(&fictionalSite), rigOptions{})
	a := s.screen("Phone")
	reloaded := make(chan error, 1)
	var waited atomic.Bool
	land := func() {
		// The new entry, changed by hand, and a reload at once: after the
		// write, before the command's mark is registered.
		d := s.file()
		d.Entries[0].Look = "glitter"
		s.handEdit(&d)
		if !s.a.DataHeld() {
			_, err := s.a.Reload()
			reloaded <- err
			return
		}
		waited.Store(true)
		go func() { _, err := s.a.Reload(); reloaded <- err }()
	}
	s.u.hooks.schedWritten.Store(&land)
	a.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}).must(t)
	s.u.hooks.schedWritten.Store(nil)
	if err := <-reloaded; err != nil {
		t.Fatal(err)
	}
	if !waited.Load() {
		t.Error("the reload ran between the write and the mark")
	}
	a.do("undo", "", nil).refused(t, "needs_confirm")
	if d := s.file(); len(d.Entries) != 1 || d.Entries[0].Look != "glitter" {
		t.Fatalf("the reloaded change: %+v", d.Entries)
	}
}

// A start goes on only while it is in its minute by the clock at its
// commit: one that waited behind a slow write past its minute is missed,
// and says so, and nothing goes on (review 2, M2). Handed to fire past its
// minute, the same. (Plant: the minute checked only when the tick woke.)
func TestAStartThatWaitedPastItsMinuteIsMissed(t *testing.T) {
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	s := newSchedRig(t, start.Add(-time.Hour), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	a := s.screen("Phone")
	// A schedule write holds the command lock (here at its admission, as
	// a slow disk would hold it at its sync) while the tick at 18:00 finds
	// the start due and waits for the lock; the clock then moves to 18:02.
	saving, release := make(chan struct{}), make(chan struct{})
	hold := func(command string) {
		if command == "schedule.save" {
			close(saving)
			<-release
		}
	}
	s.u.hooks.admitted.Store(&hold)
	waiting := make(chan struct{}, 1)
	contended := func() {
		select {
		case waiting <- struct{}{}:
		default:
		}
	}
	saved := make(chan answer, 1)
	go func() {
		saved <- a.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "glitter", "yard", "20:00", "1 h"))})
	}()
	<-saving
	s.u.hooks.commandsContended.Store(&contended)
	ticked := make(chan struct{})
	s.mc.Set(start)
	go func() { s.u.schedTick(start); close(ticked) }()
	<-waiting // the start, due, waits for the command lock
	s.u.hooks.commandsContended.Store(nil)
	s.mc.Set(start.Add(2 * time.Minute))
	close(release)
	(<-saved).must(t)
	<-ticked
	s.u.hooks.admitted.Store(nil)
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("on at %v, past its minute: %+v", s.mc.Now(), on)
	}
	if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "missed" || r[0].Why != "Glowstack couldn't put it on until 6:02 pm, past its minute" {
		t.Fatalf("%+v", r)
	}
	// Past its minute while its own transaction waited, at the commit.
	e := s.file().Entries[0]
	next, _ := e.RunOn(schedule.DateOf(start).AddDays(1), schedule.Site{Zone: z, Where: &fictionalSite})
	late := func(command string) {
		if command == "schedule.fire" {
			s.mc.Set(next.Start.Add(2 * time.Minute))
		}
	}
	s.u.hooks.committing.Store(&late)
	s.tick(next.Start)
	s.u.hooks.committing.Store(nil)
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("on past its minute, at the commit: %+v", on)
	}
	// Handed straight to fire, past its minute.
	start = next.Start
	r, _ := e.RunOn(schedule.DateOf(start).AddDays(1), schedule.Site{Zone: z, Where: &fictionalSite})
	s.mc.Set(r.Start.Add(2 * time.Minute))
	s.u.fire(dueRun{entry: e, run: r})
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("on past its minute: %+v", on)
	}
}

// A new timed look never takes a removed one's order key or id, so Undo
// can bring the removed one back at its own (review 2, S1; review 3, S1).
// The ids are the ones the save command returns: two made, the second
// removed, another screen adds one, the first screen undoes. (Plants:
// keys, or ids, from the timed looks present only.)
func TestAKeyAndAnIDAreNeverGivenTwice(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, now, docOf(&fictionalSite), rigOptions{})
	a, b := s.screen("A"), s.screen("B")
	save := func(sc *screen, at string) string {
		t.Helper()
		rep := sc.do("schedule.save", "", map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", at, "1 h"))}).must(t)
		return rep.IDs[0]
	}
	first, second := save(a, "18:00"), save(a, "19:00")
	a.do("schedule.remove", "", map[string]any{"timed": second, "expect": s.timedLook(second).Rev}).must(t)
	third := save(b, "20:00")
	if third == second {
		t.Fatalf("the removed %s's id was given again", second)
	}
	a.do("undo", "", nil).must(t)
	var ids []string
	for _, e := range s.file().Entries {
		ids = append(ids, e.ID)
	}
	if !slices.Equal(ids, []string{first, second, third}) {
		t.Fatalf("the schedule's order: %v, want %v", ids, []string{first, second, third})
	}
}

// onScheduleFile runs fn at each of a schedule write's file steps on this
// rig's schedule.json: once it is staged (written and synced), and just
// after its rename.
func (s *schedRig) onScheduleFile(fn func(step string)) {
	path := s.dataFile(schedule.File)
	staged := func(p string) {
		if p == path {
			fn("staged")
		}
	}
	renamed := func(p string) error {
		if p == path {
			fn("renamed")
		}
		return nil
	}
	storage.Replacing.Store(&staged)
	storage.Renamed.Store(&renamed)
	s.t.Cleanup(func() {
		storage.Replacing.Store(nil)
		storage.Renamed.Store(nil)
	})
}

// watchedStore is the data folder's store with each read and replace of
// schedule.json told to see, on the goroutine that makes it, before it is
// made: the real file boundary, whoever calls it.
type watchedStore struct {
	storage.Store
	see func(op string)
}

func (w *watchedStore) Read(name string) ([]byte, error) {
	if name == schedule.File {
		w.see("read")
	}
	return w.Store.Read(name)
}

func (w *watchedStore) Replace(name string, data, want []byte, present bool, last func() error) (error, error) {
	if name == schedule.File {
		w.see("replace")
	}
	return w.Store.(storage.Replacer).Replace(name, data, want, present, last)
}

func (w *watchedStore) Stage(name string, data []byte) (storage.Staged, error) {
	return w.Store.(storage.Stager).Stage(name, data)
}

// No read or replace of schedule.json is made while the dimmers', the
// stack's, the app's config or the schedule's publication lock is held,
// and each is made with the data gate held, both its mutexes (decision
// 25). One case for each caller that reaches the file by its own code: a
// command's write, undo's write, a reload, and the reload a places write
// makes. The mount's read, before anything is served and while nothing
// else runs, is the one made without the gate, and is not watched here.
//
// The rig is quiet: no frame loop, no runner, no hub loop and no service
// run, and nothing here changes the house, so the app's savers have
// nothing to write. A lock held at the file is then the writer's own: the
// test's screen's socket takes none of these. The store is watched at its
// real read and replace, and the replace's staging and rename too.
// (Plants: the publication lock taken around the real read; the stack's
// lock taken around the replace.)
func TestTheScheduleFileIsNeverTouchedUnderAHouseOrPublicationLock(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	// The rig, once made (the mount's read, before anything is served, is
	// not watched), and what was seen, on the goroutines that serve the
	// commands.
	var rig atomic.Pointer[schedRig]
	var mu sync.Mutex
	var seen []string
	see := func(op string) {
		s := rig.Load()
		if s == nil {
			return
		}
		mu.Lock()
		seen = append(seen, op)
		mu.Unlock()
		switch {
		case s.a.HouseHeld():
			t.Errorf("%s: a house lock is held", op)
		case s.a.ConfigHeld():
			t.Errorf("%s: the app's config lock is held", op)
		case !s.a.DataHeld():
			t.Errorf("%s: the data gate is not held", op)
		}
		if !s.u.sched.mu.TryLock() {
			t.Errorf("%s: the schedule's publication lock is held", op)
		} else {
			s.u.sched.mu.Unlock()
		}
	}
	store := func(st storage.Store) storage.Store { return &watchedStore{Store: st, see: see} }
	s := newSchedRig(t, now, docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{quiet: true, store: store})
	s.onScheduleFile(see)
	a := s.screen("Phone")
	rig.Store(s)
	took := func() []string {
		mu.Lock()
		defer mu.Unlock()
		out := seen
		seen = nil
		return out
	}
	for _, c := range []struct {
		name string
		do   func()
		want []string
	}{
		{"a command's write", func() {
			s.send("schedule.switch", CommandRequest{}, map[string]any{"timed": "t1", "on": false}).must(t)
		}, []string{"replace", "staged", "renamed"}},
		{"undo's write", func() {
			a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": true, "expect": s.timedLook("t1").Rev}).must(t)
			took()
			a.do("undo", "", nil).must(t)
		}, []string{"replace", "staged", "renamed"}},
		{"a reload", func() { s.reload() }, []string{"read"}},
		{"the reload a places write makes", func() {
			s.send("place.rename", CommandRequest{}, map[string]any{"place": "yard", "name": "Back garden"}).must(t)
		}, []string{"read"}},
	} {
		took()
		c.do()
		if got := took(); !slices.Equal(got, c.want) {
			t.Errorf("%s: the file was %v, want %v", c.name, got, c.want)
		}
	}
}

// A save held at its rename does not hold the frame loop: an expiry frame
// drawn then, whose history listener reads the schedule, returns (review
// 3, F1). (Plant: the publication lock held across the replace; the frame
// then waits for it, and the test does not finish.)
func TestASaveAtItsRenameDoesNotHoldAFrame(t *testing.T) {
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	s := newSchedRig(t, start.Add(-time.Minute), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	a := s.screen("Phone")
	s.tick(start)
	on := s.timedOn()
	if len(on) != 1 {
		t.Fatalf("%d on", len(on))
	}
	s.mc.Set(start.Add(time.Hour)) // its end
	framed := false
	s.onScheduleFile(func(step string) {
		if step == "renamed" {
			s.frame() // the frame loop, while the save is at its rename
			framed = true
		}
	})
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": s.timedLook("t1").Rev}).must(t)
	if !framed {
		t.Fatal("no frame was drawn at the rename")
	}
	if h := s.history(); !slices.ContainsFunc(h, func(e journal.Entry) bool { return e.What == journal.Expire && slices.Contains(e.IDs, on[0].ID) }) {
		t.Fatal("the look did not end at the frame")
	}
}

// A reload held at its read of schedule.json, with the data gate held,
// does not hold a due start or the frame loop: the start commits, and a
// frame drawn then returns (review 3, F1). (Plant: the publication lock
// taken before the read.)
func TestAStartCommitsWhileAReloadReads(t *testing.T) {
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, siteZone(t))
	s := newSchedRig(t, start.Add(-time.Minute), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	parked, release := make(chan struct{}), make(chan struct{})
	hold := func() {
		close(parked)
		<-release
	}
	s.u.hooks.schedReading.Store(&hold)
	reloaded := make(chan error, 1)
	go func() { _, err := s.a.Reload(); reloaded <- err }()
	<-parked
	s.tick(start)
	s.frame()
	on := s.timedOn()
	close(release)
	if err := <-reloaded; err != nil {
		t.Fatal(err)
	}
	s.u.hooks.schedReading.Store(nil)
	if len(on) != 1 {
		t.Fatalf("the start did not commit while the reload read: %d on", len(on))
	}
}

// A run's commit reads the app's clock once, after every wait: a clock
// set back before its start at the commit is early, neither fired nor
// missed, and the run goes on once when its time comes; a commit exactly
// at its end is late, and missed (decision 25, item 5). (Plants: since
// not set back after an early refusal; the end not checked as reached.)
func TestARunsCommitReadsTheClockOnce(t *testing.T) {
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	t.Run("early", func(t *testing.T) {
		s := newSchedRig(t, start.Add(-time.Hour), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
		first := true
		back := func(command string) {
			if command == "schedule.fire" && first {
				first = false
				s.mc.Set(start.Add(-time.Minute))
			}
		}
		s.u.hooks.committing.Store(&back)
		s.tick(start)
		s.u.hooks.committing.Store(nil)
		if on := s.timedOn(); len(on) != 0 {
			t.Fatalf("on before its start: %+v", on)
		}
		if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "upcoming" {
			t.Fatalf("early: %+v", r)
		}
		s.tick(start)
		s.tick(start.Add(10 * time.Second))
		if on := s.timedOn(); len(on) != 1 {
			t.Fatalf("when its time came: %d on", len(on))
		}
	})
	t.Run("at its end", func(t *testing.T) {
		s := newSchedRig(t, start.Add(-time.Hour), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 min")), rigOptions{})
		end := func(command string) {
			if command == "schedule.fire" {
				s.mc.Set(start.Add(time.Minute))
			}
		}
		s.u.hooks.committing.Store(&end)
		s.tick(start)
		s.u.hooks.committing.Store(nil)
		if on := s.timedOn(); len(on) != 0 {
			t.Fatalf("on at its end: %+v", on)
		}
		if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "missed" || !strings.Contains(r[0].Why, "when its end, 6:01 pm, had come") {
			t.Fatalf("%+v", r)
		}
	})
}

// A run refused because the schedule was published again while it went
// on is worked out again, with its own window and the arrival of its
// first attempt: it goes on, to its own end, when nothing else changed;
// it is missed when its minute has passed by then, or its deadline
// (never renewed by the retry). (Plant: a new arrival for each attempt.)
func TestARetryKeepsItsWindowAndDeadline(t *testing.T) {
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, siteZone(t))
	for _, c := range []struct {
		name    string
		also    func(s *schedRig)
		goesOn  bool
		missing string
	}{
		{"nothing else changed", func(*schedRig) {}, true, ""},
		{"past its minute", func(s *schedRig) { s.mc.Set(start.Add(2 * time.Minute)) }, false, "past its minute"},
		{"past its deadline", func(s *schedRig) {
			// The first attempt is still within its deadline (by a
			// millisecond); the retry, admitted two milliseconds later,
			// is past the first attempt's.
			s.u.clock.skew.Add(commandMaxAge.Milliseconds() - 1)
			later := func(command string) {
				if command == "schedule.fire" {
					s.u.clock.skew.Add(2)
				}
			}
			s.u.hooks.admitted.Store(&later)
		}, false, errLateAtChange.Text},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := newSchedRig(t, start.Add(-time.Minute), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
			other := docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h"), timed("t2", "glitter", "yard", "21:00", "1 h"))
			first := true
			publish := func(command string) {
				if command == "schedule.fire" && first {
					first = false
					s.handEdit(other)
					s.publish() // another timed look added: the generation moves
					c.also(s)
				}
			}
			s.u.hooks.committing.Store(&publish)
			s.tick(start)
			s.u.hooks.committing.Store(nil)
			s.u.hooks.admitted.Store(nil)
			on := s.timedOn()
			if c.goesOn {
				if len(on) != 1 || !on[0].Lifetime.Until.Equal(start.Add(time.Hour)) {
					t.Fatalf("after the retry: %+v", on)
				}
				return
			}
			if len(on) != 0 {
				t.Fatalf("on: %+v", on)
			}
			if r := s.runs("2026-11-11")["t1"]; len(r) != 1 || r[0].Status != "missed" || !strings.Contains(r[0].Why, c.missing) {
				t.Fatalf("%+v", r)
			}
		})
	}
}

// A start refused and logged does not hold the frame loop while its log
// line is written: the log is written after the publication lock is let
// go, so an expiry frame drawn while the logger's write is held returns
// (review 4, M1). (Plant: the log written with the lock held; the frame
// then waits for it, and the test does not finish.)
func TestAMissedStartsLogDoesNotHoldAFrame(t *testing.T) {
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, siteZone(t))
	doc := docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h"))
	s := newSchedRig(t, start.Add(-time.Minute), doc, rigOptions{})
	s.tick(start)
	on := s.timedOn()
	if len(on) != 1 {
		t.Fatalf("%d on", len(on))
	}
	// Its end has come, and the next day's run is handed to fire past its
	// minute: missed, and logged.
	s.mc.Set(start.Add(time.Hour))
	next, _ := doc.Entries[0].RunOn(schedule.DateOf(start), s.u.published().site)
	parked, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	hold := func(r slog.Record) {
		if r.Message == "a timed look did not go on" {
			once.Do(func() { close(parked) })
			<-release
		}
	}
	s.log.writing.Store(&hold)
	fired := make(chan struct{})
	go func() { s.u.fire(dueRun{entry: doc.Entries[0], run: next}); close(fired) }()
	<-parked
	s.frame() // the frame loop, while the log line is being written
	close(release)
	<-fired
	s.log.writing.Store(nil)
	if h := s.history(); !slices.ContainsFunc(h, func(e journal.Entry) bool { return e.What == journal.Expire && slices.Contains(e.IDs, on[0].ID) }) {
		t.Fatal("the look did not end at the frame")
	}
}
