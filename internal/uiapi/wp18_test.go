// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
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

// FX5c, WR21: a timed look saved inside its own hours names that run as
// inside, so the page can say why it is not on: the start before it was
// saved is not made up, the night has no run for it, and it first runs at
// the next start. Saved before its start, or once its hours are over, it
// has none. (Plant: insideRun returning false fails at "inside".)
func TestATimedLookSavedInsideItsHoursSaysSo(t *testing.T) {
	z := siteZone(t)
	at := func(day, hh, mm int) time.Time { return time.Date(2026, 11, day, hh, mm, 0, 0, z) }
	raw, err := os.ReadFile("testdata/schedule-page-save.json")
	if err != nil {
		t.Fatal(err)
	}
	var args map[string]any
	if err := json.Unmarshal(raw, &args); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name         string
		saved, after time.Time
		inside       bool
	}{
		{"inside its hours", at(11, 18, 30), at(11, 18, 45), true},
		{"before its start", at(11, 17, 30), at(11, 17, 45), false},
		{"after its hours", at(11, 18, 30), at(11, 19, 0), false},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := newSchedRig(t, c.saved, docOf(&fictionalSite), rigOptions{})
			rep := s.screen("Desk").do("schedule.save", "", args).must(t)
			id := rep.IDs[0]
			s.tick(c.after)
			tl := s.timedLook(id)
			if got := tl.Inside != nil; got != c.inside {
				t.Fatalf("inside: %v, want %v (%+v)", got, c.inside, tl.Inside)
			}
			if c.inside {
				if !tl.Inside.Start.Equal(at(11, 18, 0)) || !tl.Inside.End.Equal(at(11, 19, 0)) || tl.Next == nil || !tl.Next.Start.Equal(at(12, 18, 0)) {
					t.Fatalf("inside %+v, next %+v", tl.Inside, tl.Next)
				}
				if r := s.runs("2026-11-11")[id]; len(r) != 0 {
					t.Fatalf("a run on the night it was saved inside: %+v", r)
				}
			}
		})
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

// WP18 review 1, M2: every command an editor of a kept file sends names
// what the screen showed, and is refused "changed", writing nothing, when
// another screen changed that since. Each case is the reviewer's crossing:
// A shows a thing; B changes it; A's command naming what it showed is
// refused and B's change stands; the same command naming what is there now
// is done. (Plant: each check removed in turn; its case fails at A's
// refusal.)
func TestAKeptFileEditorNamesWhatItShowed(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("Desk A"), r.screen("Desk B")

	t.Run("rename", func(t *testing.T) {
		b.do("place.rename", "", map[string]any{"place": "shed", "name": "Barn"}).must(t)
		a.do("place.rename", "", map[string]any{"place": "shed", "name": "Workshop", "expect": "Shed"}).refused(t, "changed")
		if n := r.site().place(t, "shed").Name; n != "Barn" {
			t.Fatalf("B's name lost: %q", n)
		}
		// Back to the config's name, naming what is shown now.
		a.do("place.rename", "", map[string]any{"place": "shed", "name": "", "expect": "Barn"}).must(t)
	})

	t.Run("move", func(t *testing.T) {
		shown, bad := siblingIDs(r.site(), "yard")
		if bad != nil {
			t.Fatal(bad)
		}
		b.do("place.move", "", map[string]any{"place": shown[1], "before": shown[0]}).must(t)
		now, _ := siblingIDs(r.site(), "yard")
		a.do("place.move", "", map[string]any{"place": shown[0], "before": "", "expect": shown}).refused(t, "changed")
		if after, _ := siblingIDs(r.site(), "yard"); !slices.Equal(after, now) {
			t.Fatalf("B's order lost: %v, want %v", after, now)
		}
		a.do("place.move", "", map[string]any{"place": now[0], "before": "", "expect": now}).must(t)
	})

	t.Run("group", func(t *testing.T) {
		id := a.do("place.group", "", map[string]any{"name": "Entrance", "places": []string{"shed", "yard"}}).must(t).IDs[0]
		shown := map[string]any{"name": "Entrance", "places": []string{"shed", "yard"}}
		// B changes its places (here their order: the small site has two that make a group); A, having shown
		// the first, renames the group with the places it showed.
		b.do("place.group", "", map[string]any{"place": id, "places": []string{"yard", "shed"}, "expect": shown}).must(t)
		a.do("place.group", "", map[string]any{"place": id, "name": "Way in", "places": []string{"shed", "yard"}, "expect": shown}).refused(t, "changed")
		if g := r.site().Groups[0]; g.Places[0] != "yard" || g.Name != "Entrance" {
			t.Fatalf("B's places lost: %+v", g)
		}
		a.do("place.ungroup", "", map[string]any{"place": id, "expect": shown}).refused(t, "changed")
		if len(r.site().Groups) != 1 {
			t.Fatal("deleted though it had changed")
		}
		a.do("place.ungroup", "", map[string]any{"place": id, "expect": map[string]any{"name": "Entrance", "places": []string{"yard", "shed"}}}).must(t)
	})

	t.Run("locate", func(t *testing.T) {
		none := map[string]any{"location": nil}
		b.do("schedule.locate", "", map[string]any{"location": fictionalSite}).must(t)
		a.do("schedule.locate", "", map[string]any{"location": map[string]any{"latitude": 10, "longitude": 10}, "expect": none}).refused(t, "changed")
		if l := r.uiOf().scheduleTopic().Location; l == nil || l.Latitude != fictionalSite.Latitude {
			t.Fatalf("B's location lost: %+v", l)
		}
		shown := map[string]any{"location": map[string]any{"latitude": fictionalSite.Latitude, "longitude": fictionalSite.Longitude, "time_zone": fictionalSite.TimeZone}}
		a.do("schedule.locate", "", map[string]any{"location": nil, "expect": shown}).must(t)
	})
}

// WP18 review 1, M5 and review 2, R2-M3: the schedule's zone is always
// the one the server reads times in: the site's own, else the server's from
// $TZ or /etc/localtime, else the server's own offset now, fractional hours
// included, never "Local" and never UTC unless that is the server's clock.
// (Plants: time.Local returned by its Go name, "Local": the server cases
// fail; the offset rounded to whole hours: the +05:30 server fails.)
func TestTheScheduleZoneIsNamed(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, time.UTC)
	ams := siteZone(t)
	local := time.Local
	none := func() (string, error) { return "", os.ErrNotExist }
	link := func() (string, error) { return "/usr/share/zoneinfo/Pacific/Honolulu", nil }
	for _, c := range []struct {
		z         *time.Location
		tz        string
		localtime func() (string, error)
		name      string
		from      string
	}{
		{ams, "", none, "Europe/Amsterdam", "site"},
		{local, ":America/Chicago", none, "America/Chicago", "server"},
		{local, "", link, "Pacific/Honolulu", "server"},
		{local, "Not/AZone", link, "Pacific/Honolulu", "server"},
	} {
		name, from := zoneName(c.z, local, now, c.tz, c.localtime)
		if name != c.name || from != c.from {
			t.Errorf("%v %q: %q %q, want %q %q", c.z, c.tz, name, from, c.name, c.from)
		}
	}
	// A server whose own zone has no name and is not UTC: its offset, fractional hours kept.
	for _, c := range []struct {
		offset int
		want   string
	}{{5*3600 + 1800, "+05:30"}, {-4 * 3600, "-04:00"}, {-(3*3600 + 1800), "-03:30"}, {0, "+00:00"}} {
		unnamed := time.FixedZone("", c.offset)
		name, from := zoneName(unnamed, unnamed, now, "", none)
		if name != c.want || from != "server_offset" {
			t.Errorf("offset %d: %q %q, want %q server_offset", c.offset, name, from, c.want)
		}
	}
}

// WP18 review 1, S2: the schedule topic reads the whole history, so it is
// built only while a screen watches it, and built when one starts to.
// (Plant: the watcher check removed: built with nobody watching.)
func TestTheScheduleIsBuiltOnlyWhileWatched(t *testing.T) {
	built := 0
	h := newHub(func(tp string) any {
		if tp == topicSchedule {
			built++
		}
		return built
	}, func() uint64 { return 0 }, func(b journal.By) Source { return Source{Kind: string(b.Kind), Label: b.Name()} })
	h.record(journal.Entry{Seq: 1, What: journal.Dimmer, By: journal.HomeAutomation})
	h.update()
	if built != 0 {
		t.Fatalf("built %d times with nobody watching", built)
	}
	h.scheduleWatchers.Store(1)
	h.mark(topicSchedule) // as a socket that starts to watch it does
	h.update()
	if built != 1 {
		t.Fatalf("built %d times once watched", built)
	}
}

// BenchmarkTheScheduleTopic is the schedule topic's build and encoding on
// the large site, with an empty history and with a full one of the
// home-automation system's dimmer changes in tonight (WP18 review 1, S2's
// instrument): what a watched schedule costs per rebuild.
func BenchmarkTheScheduleTopic(b *testing.B) {
	for _, n := range []int{0, journal.MaxEntries} {
		b.Run(fmt.Sprintf("history-%d", n), func(b *testing.B) {
			data := b.TempDir()
			if err := os.CopyFS(data, os.DirFS("../../examples/fictional-large/data")); err != nil {
				b.Fatal(err)
			}
			a, u, _ := powerApp(b, 1, func(o *app.Options) { o.DataDir = data })
			now, level := a.Clock.Now(), 0.5
			for i := range n {
				a.Journal.Record(journal.Entry{At: now.Add(time.Duration(i-n) * time.Second), By: journal.HomeAutomation, What: journal.Dimmer, Level: &level, Text: "Home Assistant set Porch to 50%"})
			}
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				if _, err := json.Marshal(u.scheduleTopic()); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

// A place's other names (FX1's also), set from the Places page: whole, on
// the places file, shown in the site document, one step for Undo, under
// the name's rules (1 to 40 characters, not blank, not twice, not another
// place's, group's or zone's name), naming the list shown (refused
// "changed" after another screen's change). (Plants: the expect check
// removed fails at A's refusal; the taken-name check removed fails at
// "Porch".)
func TestAPlacesOtherNames(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("Desk A"), r.screen("Desk B")
	also := func() []string { return r.site().place(t, "yard").Also }
	a.do("place.also", "", map[string]any{"place": "yard", "also": []string{" Garden ", "Lawn"}}).must(t)
	if got := also(); !slices.Equal(got, []string{"Garden", "Lawn"}) {
		t.Fatalf("other names %v", got)
	}
	a.do("place.also", "", map[string]any{"place": "yard", "also": []string{"  "}}).refused(t, "bad_name")
	a.do("place.also", "", map[string]any{"place": "yard", "also": []string{strings.Repeat("x", 41)}}).refused(t, "bad_name")
	a.do("place.also", "", map[string]any{"place": "yard", "also": []string{"Lawn", "lawn"}}).refused(t, "bad_name")
	a.do("place.also", "", map[string]any{"place": "yard", "also": []string{"PORCH"}}).refused(t, "name_taken")
	a.do("place.also", "", map[string]any{"place": "everything", "also": []string{"All"}}).refused(t, "bad_request")

	// B changes them; A, having shown Garden and Lawn, is refused and B's stand.
	b.do("place.also", "", map[string]any{"place": "yard", "also": []string{"Garden"}, "expect": []string{"Garden", "Lawn"}}).must(t)
	a.do("place.also", "", map[string]any{"place": "yard", "also": []string{"Garden", "Lawn", "Back"}, "expect": []string{"Garden", "Lawn"}}).refused(t, "changed")
	if got := also(); !slices.Equal(got, []string{"Garden"}) {
		t.Fatalf("B's lost: %v", got)
	}
	// B's undo puts back what B's step changed.
	b.do("undo", "", nil).must(t)
	if got := also(); !slices.Equal(got, []string{"Garden", "Lawn"}) {
		t.Fatalf("after undo: %v", got)
	}
}
