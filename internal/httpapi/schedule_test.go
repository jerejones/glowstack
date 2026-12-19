// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

func (f *fixture) timed(id, at string, on bool) {
	f.t.Helper()
	f.putLibrary("schedule/"+id, fmt.Sprintf(`{"look":"slow-crawl","place":"yard","start":{"at":%q},"end":{"for":"1 h"},"days":["thu"],"on":%t,"armed":"2000-01-01T00:00:00Z","order":99}`, at, on))
}

func (f *fixture) schedule() ScheduleState {
	f.t.Helper()
	st, err := (&API{app: f.app}).scheduleState()
	if err != nil {
		f.t.Fatal(err)
	}
	return st
}

const utcSite = `{"latitude":0,"longitude":0,"time_zone":"UTC"}`

func TestScheduleActivation(t *testing.T) {
	for _, late := range []time.Duration{0, time.Nanosecond, 2 * time.Minute} {
		t.Run(late.String(), func(t *testing.T) {
			f := newFixture(t, nil)
			f.putLibrary("location", utcSite)
			f.timed("a", "18:01", true)
			f.timed("b", "18:01", false)
			f.clock.Advance(30 * time.Second)
			f.timed("a", "18:01", false)
			st := f.schedule()
			if !st.Entries[0].Armed.Equal(t0) || len(st.Next) != 0 || len(st.Night.Runs) != 0 || st.Night.Notes["a"].Status != "switched_off" {
				t.Fatalf("disabled: %+v", st)
			}
			f.app.Schedule.Tick(f.clock.Now())
			start := t0.Add(time.Minute)
			f.clock.Set(start.Add(late))
			f.timed("b", "18:01", true)
			f.timed("a", "18:01", true)
			f.timed("c", "18:01", true)
			f.app.Schedule.Tick(f.clock.Now())
			f.app.Schedule.Tick(f.clock.Now())
			st = f.schedule()
			for i, id := range []string{"a", "b", "c"} {
				e := st.Entries[i]
				if e.ID != id || e.Order != int64(i+1) || !e.Armed.Equal(f.clock.Now()) {
					t.Fatalf("save changed order or trusted client time: %+v", e)
				}
				if next := st.Next[id]; next.Status != "upcoming" || !next.Start.Equal(start.AddDate(0, 0, 7)) {
					t.Fatalf("next: %+v", next)
				}
				fired, missed, _ := f.app.Schedule.Outcome(app.RunKey(id, start))
				if fired != (late == 0) || missed {
					t.Fatalf("%s fired=%v missed=%v", id, fired, missed)
				}
			}
			layers := f.app.Stack.List()
			if late == 0 {
				if len(layers) != 3 || layers[0].Timed.Entry != "c" || layers[2].Timed.Entry != "a" || len(st.Night.Runs) != 3 {
					t.Fatalf("at activation: %+v, %+v", layers, st.Night)
				}
			} else if len(layers) != 0 || len(st.Night.Runs) != 0 || st.Night.Notes["b"].Why == "" {
				t.Fatalf("after start: %+v, %+v", layers, st.Night)
			}
			// Even after a clock correction Next cannot precede activation.
			f.clock.Set(t0)
			if late > 0 && !f.schedule().Next["b"].Start.Equal(start.AddDate(0, 0, 7)) {
				t.Fatal("next moved before activation")
			}
		})
	}
}

func TestScheduleSavedAtPreviousTick(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("location", utcSite)
	f.app.Schedule.Tick(t0)
	f.timed("same", "18:00", true)
	f.app.Schedule.Tick(t0)
	if runs := f.schedule().Night.Runs; len(runs) != 1 || runs[0].Status != "on" {
		t.Fatalf("saved exactly at the tick: %+v", runs)
	}
	// Restart with the clock still on the boundary. The restored layer
	// accounts for this start even though the scheduler lost its memory.
	f.restart()
	f.app.Schedule.Tick(t0)
	st := f.schedule()
	if f.app.Stack.Len() != 1 || st.Night.Runs[0].Status != "on" || !st.Next["same"].Start.Equal(t0.AddDate(0, 0, 7)) {
		t.Fatalf("same start on restart: %+v", st)
	}
	// After the layer expires and Glowstack restarts later, the old
	// boundary start must stay unclassified rather than become Missed.
	f.render(2 * time.Hour)
	f.restart()
	f.app.Schedule.Tick(f.clock.Now())
	st = f.schedule()
	if f.app.Stack.Len() != 0 || len(st.Night.Runs) != 1 || st.Night.Runs[0].Status != "" {
		t.Fatalf("later restart fabricated outcome: %+v", st.Night)
	}
}

func TestScheduleWaitingAndMissed(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("schedule/sunset", `{"look":"slow-crawl","place":"yard","start":{"sunset":0},"end":{"for":"1 h"},"days":["thu"],"on":true}`)
	st := f.schedule()
	if note := st.Night.Notes["sunset"]; note.Status != "waiting" || note.Why == "" || len(st.Night.Runs) != 0 || len(st.Next) != 0 {
		t.Fatalf("missing location: %+v", st)
	}
	f.putLibrary("location", utcSite)
	f.timed("late", "18:01", true)
	f.clock.Advance(3 * time.Minute)
	f.app.Schedule.Tick(f.clock.Now())
	for _, r := range f.schedule().Night.Runs {
		if r.Timed == "late" && r.Status == "missed" && r.Why != "" {
			return
		}
	}
	t.Fatal("no missed start with reason")
}

func TestScheduleRestartOvernightDST(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("location", `{"latitude":52,"longitude":5,"time_zone":"Europe/Amsterdam"}`)
	f.clock.Set(time.Date(2026, 10, 24, 21, 29, 0, 0, time.UTC))
	f.app.Schedule.Tick(f.clock.Now())
	f.putLibrary("schedule/overnight", `{"look":"slow-crawl","place":"yard","start":{"at":"23:30"},"end":{"at":"03:30"},"days":["sat"],"on":true}`)
	f.clock.Advance(time.Minute)
	f.app.Schedule.Tick(f.clock.Now())
	f.clock.Advance(4 * time.Hour) // the second 02:30
	f.restart()
	st := f.schedule()
	if st.Night.Date != "2026-10-24" || st.Night.To.Sub(st.Night.From) != 25*time.Hour || len(st.Night.Runs) != 1 {
		t.Fatalf("night across the clock change: %+v", st.Night)
	}
	r := st.Night.Runs[0]
	if r.Status != "on" || r.Look == "" || r.End.Sub(*r.Start) != 5*time.Hour {
		t.Fatalf("restored run: %+v", r)
	}
	f.must(204, "DELETE", Prefix+"layers/"+r.Look, nil)
	f.clock.Advance(2 * time.Hour)
	f.restart()
	if runs := f.schedule().Night.Runs; len(runs) != 1 || runs[0].Status != "" || runs[0].Why != "" {
		t.Fatalf("no evidence after restart: %+v", runs)
	}
}

func TestScheduleWebSocket(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("location", utcSite)
	f.timed("remove", "18:01", true)
	f.timed("expire", "18:01", true)
	f.timed("switch", "18:01", true)
	c := dialWS(t, f)
	// Every socket update must agree with the night endpoint, including
	// on a fresh connection to the same running app.
	check := func(want ...string) ScheduleState {
		t.Helper()
		var st ScheduleState
		c.update("schedule", func(data map[string]any) bool {
			raw, _ := json.Marshal(data)
			st = ScheduleState{}
			if err := json.Unmarshal(raw, &st); err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, run := range st.Night.Runs {
				got = append(got, run.Status)
			}
			return reflect.DeepEqual(got, want) && st.Entries[2].On == f.schedule().Entries[2].On
		})
		night := f.must(200, "GET", Prefix+"schedule/night?date="+st.Night.Date, nil)
		raw, _ := json.Marshal(st.Night)
		var topic map[string]any
		if err := json.Unmarshal(raw, &topic); err != nil || !reflect.DeepEqual(topic, night) {
			t.Fatalf("socket %+v, HTTP %+v", topic, night)
		}
		return st
	}
	check("upcoming", "upcoming", "upcoming")
	f.clock.Advance(time.Minute)
	f.app.Schedule.Tick(f.clock.Now())
	check("on", "on", "on")
	f.clock.Advance(time.Second)
	f.timed("switch", "18:01", false)
	st := check("on", "on", "on")
	if _, ok := st.Next["switch"]; ok || st.Entries[2].On {
		t.Fatal("switch did not stop future starts")
	}
	f.must(204, "DELETE", Prefix+"layers/"+st.Night.Runs[0].Look, nil)
	check("off", "on", "on")
	c.ws.CloseNow()
	c = connectWS(t, f)
	check("off", "on", "on")
	f.render(time.Hour)
	if st := check("off", "off"); st.Night.Notes["switch"].Status != "switched_off" {
		t.Fatalf("after expiry: %+v", st.Night)
	}
}

func TestScheduleEditWhileRunningKeepsFinished(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("location", utcSite)
	f.timed("a", "18:01", true)
	f.clock.Advance(time.Minute)
	f.app.Schedule.Tick(f.clock.Now())
	st := f.schedule()
	if len(st.Night.Runs) != 1 || st.Night.Runs[0].Status != "on" {
		t.Fatalf("expected running: %+v", st.Night)
	}
	f.clock.Advance(10 * time.Minute)
	f.timed("a", "18:01", true)
	f.must(204, "DELETE", Prefix+"layers/"+st.Night.Runs[0].Look, nil)
	st = f.schedule()
	if len(st.Night.Runs) != 1 || st.Night.Runs[0].Status != "off" {
		t.Fatalf("edit after start hid finished outcome: %+v", st.Night)
	}
}

func TestScheduleWaitingWithLiveSunsetLayer(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("schedule/sunset", `{"look":"slow-crawl","place":"porch","start":{"sunset":0},"end":{"for":"2 h"},"days":["thu"],"on":true}`)
	start := f.clock.Now().Add(-10 * time.Minute)
	end := start.Add(2 * time.Hour)
	if _, err := f.app.Stack.Push(journal.ScheduleOf("sunset"), stack.Layer{
		Owner:    stack.OwnerSchedule,
		Preset:   "slow-crawl",
		Target:   "porch",
		Lifetime: stack.Lifetime{Until: end},
		Timed:    &stack.Timed{Entry: "sunset", Starts: start, Ends: end},
	}); err != nil {
		t.Fatal(err)
	}
	st := f.schedule()
	if len(st.Night.Runs) != 1 || st.Night.Runs[0].Status != "on" || st.Night.Notes["sunset"].Status != "waiting" {
		t.Fatalf("expected live sunset layer to show running with waiting note: %+v", st.Night)
	}
}

func TestScheduleRestartRestoredLayerNotDuplicated(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("location", utcSite)
	start := f.clock.Now()
	end := start.Add(time.Hour)
	f.timed("a", "18:00", true)
	if _, err := f.app.Stack.Push(journal.ScheduleOf("a"), stack.Layer{
		Owner:    stack.OwnerSchedule,
		Preset:   "slow-crawl",
		Target:   "porch",
		Lifetime: stack.Lifetime{Until: end},
		Timed:    &stack.Timed{Entry: "a", Starts: start, Ends: end},
	}); err != nil {
		t.Fatal(err)
	}
	f.timed("b", "18:00", true)
	f.app.Schedule.Tick(start)
	if got := len(f.app.Stack.ByOwner(stack.OwnerSchedule)); got != 2 {
		t.Fatalf("expected 2 scheduled layers (restored a + new b), got %d", got)
	}
}
