// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// The schedule's runner never sleeps on the wall clock in a test: it ticks
// once at the mount, at the test's clock, and then waits for the end. The
// tests tick it themselves (schedTick), at the clock they set.
func init() {
	schedSleep = func(ctx context.Context, _ time.Duration) bool { <-ctx.Done(); return false }
}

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

// timed is a timed look on every day, armed long before the tests' days.
func timed(id, look, place, start, end string) schedule.Entry {
	e := schedule.Entry{ID: id, Look: look, Place: place, Days: []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"},
		On: true, Armed: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	if s, ok := strings.CutPrefix(start, "sunset"); ok {
		o := 0
		if s != "" {
			o = atoi(s)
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

func atoi(s string) int {
	n, sign := 0, 1
	for _, c := range s {
		switch {
		case c == '-':
			sign = -1
		case c >= '0' && c <= '9':
			n = n*10 + int(c-'0')
		}
	}
	return sign * n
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
	o.clock = mc
	r := newRig(t, o)
	mountedMu.Lock()
	u := mounted[r.a]
	mountedMu.Unlock()
	return &schedRig{rig: r, u: u, mc: mc, z: siteZone(t)}
}

// at is a wall time at the fictional site.
func (s *schedRig) at(y int, m time.Month, d, hh, mm, ss int) time.Time {
	return time.Date(y, m, d, hh, mm, ss, 0, s.z)
}

// tick sets the clock to t and ticks the schedule there.
func (s *schedRig) tick(t time.Time) {
	s.mc.Set(t)
	s.u.schedTick(t)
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

// until waits for a condition, never for a moment.
func (s *schedRig) until(what string, ok func() bool) {
	s.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			s.t.Fatalf("waited 10 s for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// runs are the night's runs of the topic now, by timed look.
func (s *schedRig) runs() map[string][]TimedRun {
	out := map[string][]TimedRun{}
	for _, r := range s.u.scheduleTopic().Night.Runs {
		out[r.Timed] = append(out[r.Timed], r)
	}
	return out
}

func docOf(loc *schedule.Location, es ...schedule.Entry) *schedule.Doc {
	return &schedule.Doc{Schema: schedule.SchemaVersion, Location: loc, Entries: es}
}

// An entry puts its look on at its start, on top, for its run, as the
// schedule; it comes off at its end as the schedule's; and the history and
// the topic say so. A tick again at the same time puts nothing on twice.
func TestATimedLookGoesOnAndComesOff(t *testing.T) {
	z := siteZone(t)
	day := func(hh, mm, ss int) time.Time { return time.Date(2026, 11, 11, hh, mm, ss, 0, z) }
	s := newSchedRig(t, day(17, 0, 0), docOf(&fictionalSite,
		timed("t1", "aurora-drift", "porch", "18:00", "1 h"),
		timed("t2", "warm-white", "yard", "sunset", "23:00")), rigOptions{})
	other := s.pushLook("everything", "solid", nil)

	s.tick(day(17, 59, 59))
	if len(s.timedOn()) != 0 {
		t.Fatal("on before its start")
	}
	if r := s.runs()["t1"]; len(r) != 1 || r[0].Status != "upcoming" {
		t.Fatalf("before: %+v", r)
	}
	s.tick(day(18, 0, 3))
	on := s.timedOn()
	if len(on) != 1 {
		t.Fatalf("%d timed looks on", len(on))
	}
	l := on[0]
	if l.Preset != "aurora-drift" || l.Target != "porch" || l.Owner != stack.OwnerSchedule || l.ChangedBy != journal.ScheduleOf("t1") ||
		!l.Lifetime.Until.Equal(day(19, 0, 0)) || l.Timed.Entry != "t1" || l.Base == nil {
		t.Fatalf("the look put on: %+v", l)
	}
	if top := s.a.Stack.List()[0]; top.ID != l.ID {
		t.Errorf("not on top: %s above it", top.ID)
	}
	h := s.history()
	if e := h[len(h)-1]; e.By != journal.ScheduleOf("t1") || e.What != journal.PutOn || e.Text != "Schedule put Aurora drift on Porch" {
		t.Errorf("history: %+v", e)
	}
	if r := s.runs()["t1"]; len(r) != 1 || r[0].Status != "on" || r[0].Look != l.ID {
		t.Fatalf("on: %+v", r)
	}
	s.tick(day(18, 0, 30))
	s.u.sched.mu.Lock()
	s.u.sched.since = day(17, 0, 0) // as if the clock had gone back
	s.u.sched.mu.Unlock()
	s.tick(day(18, 0, 31))
	if len(s.timedOn()) != 1 {
		t.Fatalf("put on twice: %d", len(s.timedOn()))
	}

	// Its end: the frame loop ends it at 19:00, as the schedule's.
	s.mc.Set(day(19, 0, 0))
	s.until("its end", func() bool { _, live := s.a.Stack.Get(l.ID); return !live })
	var ended *journal.Entry
	for _, e := range s.history() {
		if e.What == journal.Expire && slices.Contains(e.IDs, l.ID) {
			ended = &e
		}
	}
	if ended == nil || ended.By != journal.ScheduleOf("t1") {
		t.Fatalf("its end: %+v", ended)
	}
	if r := s.runs()["t1"]; len(r) != 1 || r[0].Status != "off" || r[0].Off == nil || r[0].Off.What != "expire" ||
		r[0].Off.By.Kind != "schedule" || r[0].Off.By.Timed != "t1" || !r[0].Off.At.Equal(day(19, 0, 0)) {
		t.Fatalf("off: %+v", r)
	}
	if _, live := s.a.Stack.Get(other); !live {
		t.Error("the look underneath went")
	}
	// The sunset one is upcoming in the same night.
	if r := s.runs()["t2"]; len(r) != 1 || r[0].Status != "missed" || r[0].Why != "Glowstack was not running at 4:54 pm" {
		t.Fatalf("sunset: %+v", r)
	}
}

// A start Glowstack did not reach in its minute is missed and never made
// up: a tick 2 minutes late, a clock set a day forward, and a start while
// it was not running, after a restart, when nothing lights until the next
// start. A look a run put on before the restart keeps its own end.
func TestAMissedStartIsNotMadeUp(t *testing.T) {
	z := siteZone(t)
	day := func(d, hh, mm int) time.Time { return time.Date(2026, 11, d, hh, mm, 0, 0, z) }
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	doc := docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "2 h"), timed("t2", "glitter", "yard", "19:00", "30 min"))
	s := newSchedRig(t, day(11, 17, 0), doc, rigOptions{data: data})

	// t1 on time; t2's tick two minutes late.
	s.tick(day(11, 18, 0))
	s.tick(day(11, 19, 2))
	if on := s.timedOn(); len(on) != 1 || on[0].Timed.Entry != "t1" {
		t.Fatalf("on: %+v", on)
	}
	if r := s.runs()["t2"]; r[0].Status != "missed" || r[0].Why != "Glowstack didn't get to it until 7:02 pm" {
		t.Fatalf("late: %+v", r)
	}
	// The clock set a day forward: both of the 12th's are missed.
	s.tick(day(12, 21, 0))
	if on := s.timedOn(); len(on) != 1 {
		t.Fatalf("made up: %+v", on)
	}
	s.tick(day(11, 19, 30)) // and back: nothing
	if on := s.timedOn(); len(on) != 1 {
		t.Fatalf("after the clock went back: %+v", on)
	}
	t1 := s.timedOn()[0].ID
	s.stop()

	// Restarted at 19:30 on the 11th: t1's run is still on until 20:00,
	// as the schedule's; t2's 19:00 start, missed while down, does not
	// light.
	s = newSchedRig(t, day(11, 19, 30), nil, rigOptions{data: data})
	s.tick(day(11, 19, 45))
	if on := s.timedOn(); len(on) != 1 || on[0].ID != t1 || !on[0].Lifetime.Until.Equal(day(11, 20, 0)) {
		t.Fatalf("after the restart: %+v", on)
	}
	s.mc.Set(day(11, 20, 0))
	s.until("t1's end", func() bool { h := s.history(); return h[len(h)-1].What == journal.Expire })
	if h := s.history(); h[len(h)-1].By != journal.ScheduleOf("t1") || !slices.Contains(h[len(h)-1].IDs, t1) {
		t.Fatalf("t1's end after the restart: %+v", h[len(h)-1])
	}

	// Restarted at 18:30 on the 13th: its 18:00 is missed, with why, and
	// nothing is on until 18:00 on the 14th.
	s.stop()
	s = newSchedRig(t, day(13, 18, 30), nil, rigOptions{data: data})
	s.tick(day(13, 18, 31))
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("lit after a restart: %+v", on)
	}
	if r := s.runs()["t1"]; r[0].Status != "missed" || r[0].Why != "Glowstack was not running at 6:00 pm" {
		t.Fatalf("missed while down: %+v", r)
	}
	s.tick(day(14, 17, 59))
	s.tick(day(14, 18, 0))
	if on := s.timedOn(); len(on) != 1 || on[0].Timed.Entry != "t1" {
		t.Fatalf("the next start: %+v", on)
	}
}

// Clock changes at the site: a start in the hour that does not exist goes
// on when the clock jumps; one in the repeated hour goes on once, at the
// first; "for 1 h" is an hour.
func TestAStartAcrossAClockChange(t *testing.T) {
	z := siteZone(t)
	s := newSchedRig(t, time.Date(2026, 3, 28, 12, 0, 0, 0, z), docOf(&fictionalSite,
		timed("t1", "aurora-drift", "porch", "02:30", "1 h")), rigOptions{})
	jump := time.Date(2026, 3, 29, 3, 0, 0, 0, z) // 2:00 CET becomes 3:00 CEST
	s.tick(jump.Add(-time.Second))
	if len(s.timedOn()) != 0 {
		t.Fatal("on before the jump")
	}
	s.tick(jump)
	if on := s.timedOn(); len(on) != 1 || !on[0].Lifetime.Until.Equal(jump.Add(time.Hour)) {
		t.Fatalf("spring: %+v", on)
	}
	// Autumn: 2:30 happens twice; a tick at each puts it on once.
	s.mc.Set(jump.Add(time.Hour))
	s.until("spring's end", func() bool { return len(s.timedOn()) == 0 })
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
// look put on just before the start goes under the timed look, one put on
// just after goes over it, and a device editing its existing look later
// does not move it on top. A device taking its looks off part of its zone
// leaves the timed looks; a timed look on part of a zone is under a device
// look on the whole zone. Both ways the home-automation system may raise
// the house at sunset (a fade in steps, one jump) are recorded step by
// step, around the start.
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
	s.mc.Set(start)
	device("porch", seg(1, true, 0, 0, 255)) // just before: shed-north, blue
	s.tick(start)
	device("porch", seg(0, true, 255, 0, 0)) // just after: porch, red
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
	// The device edits its look under them: it stays where it is.
	device("porch", seg(1, true, 0, 255, 0))
	if got := order(); !slices.Equal(got, want) {
		t.Errorf("after an edit: %v", got)
	}
	// It takes its look off part of its zone: the timed ones stay.
	device("porch", seg(1, false))
	if got := order(); !slices.Equal(got, []string{"t1", "t2", "wled-device:porch/0"}) {
		t.Errorf("after part of the zone went off: %v", got)
	}
	if r := s.runs(); r["t1"][0].Status != "on" || r["t2"][0].Status != "on" {
		t.Errorf("statuses: %+v", r)
	}

	// Sunset: a fade up in steps, then a jump, each around the start.
	for _, way := range []struct {
		name  string
		steps []int
	}{{"steps", []int{40, 80, 120, 160}}, {"jump", []int{255}}} {
		n := len(s.history())
		at := start.Add(24 * time.Hour)
		s.mc.Set(at)
		half := (len(way.steps) + 1) / 2
		for _, b := range way.steps[:half] {
			device("front", map[string]any{"bri": b})
		}
		s.tick(at)
		for _, b := range way.steps[half:] {
			device("front", map[string]any{"bri": b})
		}
		var got []string
		for _, e := range s.history()[n:] {
			if e.What == journal.Dimmer || e.What == journal.PutOn {
				got = append(got, string(e.What)+":"+e.By.Name())
			}
		}
		var exp []string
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

// The commands change only schedule.json, each one write at its deadline,
// each a step of the screen's undo, which asks when another screen has
// changed the same timed look since. Nothing on the house changes: a look
// a run put on keeps its own end whatever is done to its timed look.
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
	if rep.Text != "Added the timed Aurora drift on Porch. It waits: "+schedule.NoLocation || rep.Undo == nil ||
		*rep.Undo != "Remove the timed Aurora drift on Porch" {
		t.Fatalf("save: %+v", rep)
	}
	tl := topic().Timed[0]
	if tl.ID != "t1" || tl.Text != "Put Aurora drift on Porch 30 min before sunset until 11:00 pm" || tl.Problem != schedule.NoLocation {
		t.Fatalf("timed: %+v", tl)
	}
	// With no location, the server's own zone: the night of the 11th.
	var night ScheduleNight
	if s.do("GET", s.url+APIPath+"schedule/night?date=2026-11-11", nil, &night); len(night.Runs) != 1 || night.Runs[0].Status != "waiting" {
		t.Fatalf("waiting: %+v", night)
	}
	a.do("schedule.locate", "", map[string]any{"location": fictionalSite}).must(t)
	tl = topic().Timed[0]
	if tl.Problem != "" || tl.Next == nil || topic().LocationFrom != "here" {
		t.Fatalf("located: %+v", tl)
	}

	// A change names the version it was made to.
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false}).refused(t, "bad_request")
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": "x"}).refused(t, "changed")
	rep = a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": tl.Rev}).must(t)
	if *rep.Undo != "Switch the timed Aurora drift on Porch back on" {
		t.Errorf("switch: %+v", rep)
	}
	// Another screen changes it: the first screen's undo asks.
	tl = topic().Timed[0]
	draft["end"] = map[string]any{"for": "2 h"}
	b.do("schedule.save", "", map[string]any{"timed": "t1", "expect": tl.Rev, "draft": draft}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
	rep = a.do("undo", "", map[string]any{"confirm": true}).must(t)
	if tl = topic().Timed[0]; !tl.On || tl.End.For != "2 h" || !tl.Armed.Equal(now) {
		t.Fatalf("after the undo: %+v", tl)
	}

	// A run on; then its timed look changed, switched off and removed:
	// the look stays on with its own end.
	s.tick(now) // armed at now: today's run at sunset-30 goes on
	sun := topic().Night.Runs[0]
	s.tick(*sun.Start)
	on := s.timedOn()
	if len(on) != 1 || !on[0].Lifetime.Until.Equal(sun.Start.Add(2*time.Hour)) {
		t.Fatalf("on: %+v", on)
	}
	tl = topic().Timed[0]
	draft["end"] = map[string]any{"for": "10 min"}
	b.do("schedule.save", "", map[string]any{"timed": "t1", "expect": tl.Rev, "draft": draft}).must(t)
	tl = topic().Timed[0]
	b.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": tl.Rev}).must(t)
	tl = topic().Timed[0]
	b.do("schedule.remove", "", map[string]any{"timed": "t1", "expect": tl.Rev}).must(t)
	if l, live := s.a.Stack.Get(on[0].ID); !live || !l.Lifetime.Until.Equal(on[0].Lifetime.Until) {
		t.Fatalf("the look a run put on: %+v %v", l, live)
	}
	if len(topic().Timed) != 0 {
		t.Fatal("not removed")
	}
	b.do("undo", "", nil).must(t)
	if len(topic().Timed) != 1 {
		t.Fatal("undo did not bring it back")
	}
	// The history says who did each.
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
	tl = topic().Timed[0]
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": true, "expect": tl.Rev}).refused(t, "stale")
	storage.Replacing.Store(nil)
	s.u.clock.skew.Add(-commandMaxAge.Milliseconds() - 100)
	if now, _ := os.ReadFile(s.dataFile(schedule.File)); string(now) != string(was) {
		t.Fatal("a late command wrote the file")
	}
	// A hand edit since it was read: refused, then read at a reload.
	hand := schedule.Doc{Schema: 1, Entries: []schedule.Entry{timed("t9", "glitter", "yard", "20:00", "1 h")}}
	if err := os.WriteFile(s.dataFile(schedule.File), schedule.Encode(hand), 0o644); err != nil {
		t.Fatal(err)
	}
	a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": true, "expect": tl.Rev}).refused(t, "schedule_changed")
	if _, err := s.a.Reload(); err != nil {
		t.Fatal(err)
	}
	if tp := topic(); len(tp.Timed) != 1 || tp.Timed[0].ID != "t9" {
		t.Fatalf("after the reload: %+v", tp.Timed)
	}
	// A file that doesn't load: nothing runs, nothing is written over.
	if err := os.WriteFile(s.dataFile(schedule.File), []byte(`{"schema":1,"entries":[],"x":1}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := s.a.Reload(); err != nil {
		t.Fatal(err)
	}
	if tp := topic(); tp.Problem == nil || tp.Problem.Code != "schedule_unreadable" {
		t.Fatalf("unreadable: %+v", tp.Problem)
	}
	a.do("schedule.save", "", map[string]any{"draft": draft}).refused(t, "schedule_unreadable")
	// A session-less call (the API) may leave out the version.
	if err := os.WriteFile(s.dataFile(schedule.File), schedule.Encode(hand), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := s.a.Reload(); err != nil {
		t.Fatal(err)
	}
	if rep := s.send("schedule.switch", CommandRequest{}, map[string]any{"timed": "t9", "on": false}); rep.status != 200 {
		t.Fatalf("API: %s", rep.raw)
	}
	for _, l := range s.log.all() {
		if strings.Contains(l, "level=ERROR") {
			t.Errorf("logged: %s", l)
		}
	}
}

// What Save is told first: the draft's problems, when it first runs, and
// the stretches of the year it does not.
func TestScheduleCheck(t *testing.T) {
	z := siteZone(t)
	s := newSchedRig(t, time.Date(2026, 1, 5, 12, 0, 0, 0, z), docOf(&fictionalSite), rigOptions{})
	var out ScheduleCheckReply
	draft := TimedLookDraft{Look: "aurora-drift", Place: "porch", Start: TimedStart{Sunset: new(int)}, End: TimedEnd{At: "20:00"}, Days: []string{"sat"}}
	if code := s.do("POST", s.url+APIPath+"schedule/check", ScheduleCheck{Draft: draft}, &out); code != 200 {
		t.Fatal(code)
	}
	if len(out.Problems) != 0 || out.First == nil || out.First.Date != "2026-01-10" || len(out.Skips) != 1 ||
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
	z := siteZone(t)
	start := time.Date(2026, 11, 11, 18, 0, 0, 0, z)
	s := newSchedRig(t, start.Add(-time.Minute), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	late := func(name string) {
		if name == "schedule.fire" {
			s.u.clock.skew.Add(commandMaxAge.Milliseconds() + 100)
		}
	}
	s.u.hooks.committing.Store(&late)
	defer s.u.hooks.committing.Store(nil)
	s.tick(start)
	if on := s.timedOn(); len(on) != 0 {
		t.Fatalf("on late: %+v", on)
	}
	if r := s.runs()["t1"]; len(r) != 1 || r[0].Status != "missed" || r[0].Why != errLateAtChange.Text {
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
				if f != "schedule.go" || !strings.Contains(line, "r.Replace(schedule.File, data, st.read") {
					t.Errorf("%s writes the schedule: %s", f, strings.TrimSpace(line))
				}
			}
		}
	}
	if n != 1 {
		t.Errorf("%d writes of the schedule, want 1", n)
	}
}

// A tick with nothing to say (no start or minute passed, the same night)
// raises no version, so the runner's ticks never resend the topics; one
// past a start does.
func TestAQuietTickRaisesNoVersion(t *testing.T) {
	z := siteZone(t)
	at := time.Date(2026, 11, 11, 14, 0, 0, 0, z)
	s := newSchedRig(t, at, docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{})
	s.u.hub.update()
	v := s.u.hub.version()
	for i := 1; i <= 5; i++ {
		s.tick(at.Add(time.Duration(i) * 30 * time.Second))
		s.u.hub.update()
	}
	if got := s.u.hub.version(); got != v {
		t.Fatalf("v went from %d to %d with nothing changed", v, got)
	}
	s.tick(time.Date(2026, 11, 11, 18, 0, 0, 0, z))
	s.u.hub.update()
	if s.u.hub.version() == v {
		t.Fatal("a start passed and nothing was published")
	}
}
