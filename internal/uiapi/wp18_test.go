// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// WP18 (slices W6a, W7): what the Schedule page reads that the server
// works out, on the manual rig.

// A timed look made on the Schedule page fires: the arguments the page's
// Save sends for a new timed look (testdata/schedule-page-save.json, which
// ui/src/workshop/schedule.test.ts holds the page's builder to, byte for
// byte as JSON) are sent by a screen; on the fake clock the look goes on
// at its start, tagged as the schedule's, and comes off at its end. (Plant:
// the builder's "1 h" written "60 min" fails the TypeScript side; a start
// read as sunset here fails this side at "on".)
func TestATimedLookMadeOnTheSchedulePageFires(t *testing.T) {
	z := siteZone(t)
	at := func(hh, mm, ss int) time.Time { return time.Date(2026, 11, 11, hh, mm, ss, 0, z) }
	s := newSchedRig(t, at(17, 0, 0), docOf(&fictionalSite), rigOptions{})
	raw, err := os.ReadFile("testdata/schedule-page-save.json")
	if err != nil {
		t.Fatal(err)
	}
	var args map[string]any
	if err := json.Unmarshal(raw, &args); err != nil {
		t.Fatal(err)
	}
	desk := s.screen("Desk")
	rep := desk.do("schedule.save", "", args).must(t)
	if len(rep.IDs) != 1 {
		t.Fatalf("save: %+v", rep)
	}
	id := rep.IDs[0]
	if tl := s.timedLook(id); !tl.On || tl.Next == nil || !tl.Next.Start.Equal(at(18, 0, 0)) {
		t.Fatalf("saved: %+v", tl)
	}

	s.tick(at(17, 59, 59))
	if len(s.timedOn()) != 0 {
		t.Fatal("on before its start")
	}
	s.tick(at(18, 0, 1))
	on := s.timedOn()
	if len(on) != 1 || on[0].Preset != "aurora-drift" || on[0].Target != "porch" || on[0].Owner != stack.OwnerSchedule ||
		on[0].ChangedBy != journal.ScheduleOf(id) || !on[0].Lifetime.Until.Equal(at(19, 0, 0)) {
		t.Fatalf("on: %+v", on)
	}
	if r := s.runs("2026-11-11")[id]; len(r) != 1 || r[0].Status != "on" {
		t.Fatalf("its run: %+v", r)
	}
	s.endAt(at(19, 0, 0))
	if len(s.timedOn()) != 0 {
		t.Fatal("still on at its end")
	}
	if r := s.runs("2026-11-11")[id]; len(r) != 1 || r[0].Status != "off" || r[0].Off == nil || r[0].Off.What != "expire" {
		t.Fatalf("after its end: %+v", r)
	}
}

// The night's last row is what the home-automation system did, from the
// record: its put-ons, edits and dimmers through a WLED device, in the
// order recorded, with the looks' names as they were and the dimmer's
// level; a screen's change and the schedule's own are not in it, a night
// ahead has none, and a look renamed since keeps the name it had. (Plant:
// the kind not checked lists the screen's dimmer and the schedule's
// put-on.)
func TestTheNightListsWhatTheHomeAutomationSystemDid(t *testing.T) {
	z := siteZone(t)
	at := func(hh, mm, ss int) time.Time { return time.Date(2026, 11, 11, hh, mm, ss, 0, z) }
	s := newSchedRig(t, at(17, 0, 0), docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{wled: true})
	device := func(zone string, body map[string]any) {
		t.Helper()
		if code := s.do("POST", "http://"+s.wled[zone]+"/json/state", body, nil); code/100 != 2 {
			t.Fatalf("%s: %d", zone, code)
		}
	}
	s.mc.Set(at(17, 30, 5))
	device("porch", map[string]any{"on": true, "seg": []any{map[string]any{"id": 0, "on": true, "fx": 0, "col": []any{[]int{255, 0, 0}}}}})
	s.mc.Set(at(17, 30, 40))
	device("front", map[string]any{"bri": 51})
	desk := s.screen("Desk")
	desk.do("dimmer.set", "", map[string]any{"zone": "front", "level": 0.25}).must(t)
	s.tick(at(18, 0, 1))

	n := s.u.scheduleTopic().Night
	var got []string
	for _, c := range n.Automation {
		got = append(got, fmt.Sprintf("%s %s %s %v %v", c.At.In(z).Format("15:04:05"), c.What, c.Zone, c.Level, c.Looks))
	}
	if len(n.Automation) != 2 {
		t.Fatalf("what it did: %v", got)
	}
	put, dim := n.Automation[0], n.Automation[1]
	if put.What != "put_on" || !put.At.Equal(at(17, 30, 5)) || len(put.Looks) != 1 || put.Text == "" {
		t.Errorf("the put-on: %+v", put)
	}
	if dim.What != "dimmer" || dim.Zone != "front" || dim.Level == nil || *dim.Level != 0.2 || !dim.At.Equal(at(17, 30, 40)) || len(dim.Looks) != 0 {
		t.Errorf("the dimmer: %+v", dim)
	}
	look := put.Looks[0]
	if look == "" {
		t.Fatal("the look's name is not kept")
	}
	// The night ahead: none.
	var ahead ScheduleNight
	if code := s.do("GET", s.url+APIPath+"schedule/night?date=2026-11-12", nil, &ahead); code != 200 || len(ahead.Automation) != 0 || ahead.Automation == nil {
		t.Errorf("a night ahead: %d %+v", code, ahead.Automation)
	}
	// The name is the record's: the history entry carries it, whatever the
	// look is called now.
	for _, e := range s.history() {
		if e.By.Kind == journal.KindAutomation && e.What == journal.PutOn && !slices.Equal(e.Looks, []string{look}) {
			t.Errorf("recorded %v", e.Looks)
		}
	}
}

// Which records rebuild the schedule topic (W7): the schedule's own, the
// home-automation system's changes to the house (its last row), and every
// take-off of a look (a run's "Taken off at"); a screen's drag step and a
// change to the library do not.
func TestWhichRecordsMarkTheSchedule(t *testing.T) {
	ha, screen := journal.HomeAutomation, journal.Screen("s1", "Desk")
	for _, c := range []struct {
		e    journal.Entry
		want bool
	}{
		{journal.Entry{By: journal.ScheduleOf("t1"), What: journal.PutOn}, true},
		{journal.Entry{By: ha, What: journal.PutOn}, true},
		{journal.Entry{By: ha, What: journal.Dimmer}, true},
		{journal.Entry{By: ha, What: journal.Change}, true},
		{journal.Entry{By: ha, What: journal.SaveLook}, false},
		{journal.Entry{By: screen, What: journal.TakeOff}, true},
		{journal.Entry{By: screen, What: journal.TakeOffAll}, true},
		{journal.Entry{By: screen, What: journal.Change}, false},
		{journal.Entry{By: screen, What: journal.Dimmer}, false},
		{journal.Entry{By: screen, What: journal.PutOn}, false},
	} {
		h := &hub{dirty: map[string]bool{}, wake: make(chan struct{}, 1)}
		h.record(c.e)
		if h.dirty[topicSchedule] != c.want {
			t.Errorf("%s %s: marked %v, want %v", c.e.By.Kind, c.e.What, h.dirty[topicSchedule], c.want)
		}
	}
}
