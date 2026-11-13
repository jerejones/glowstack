// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package schedule

import (
	"math"
	"slices"
	"strings"
	"testing"
	"time"
)

// fictional is the fictional site's location: a made-up point used by the
// large example site and every test. It describes no real installation.
var fictional = Location{Latitude: 52, Longitude: 5, TimeZone: "Europe/Amsterdam"}

func zone(t *testing.T, name string) *time.Location {
	t.Helper()
	z, err := time.LoadLocation(name)
	if err != nil {
		t.Fatal(err)
	}
	return z
}

func site(t *testing.T) Site {
	return Site{Zone: zone(t, fictional.TimeZone), Where: &fictional}
}

var everyDay = []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"}

func sunset(o int) *int { return &o }

// entry is a timed look on every day with a start and an end as written:
// "18:00", "sunset", "sunset-30"; "23:00", "3 h".
func entry(start, end string) Entry {
	e := Entry{ID: "t1", Order: 1, Look: "l", Place: "p", Days: everyDay, On: true}
	if o, ok := strings.CutPrefix(start, "sunset"); ok {
		n := 0
		if o != "" {
			n = -30
		}
		e.Start.Sunset = &n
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

// The clock's readings of a time of day, each way a date can have it: an
// ordinary day reads it once; the spring change skips it (Wall is the
// moment of the jump, the next real time); the autumn change reads it
// twice (Wall is the first); a zone whose clock moves by half an hour
// skips only that half hour.
func TestReadings(t *testing.T) {
	ams := zone(t, "Europe/Amsterdam")
	howe := zone(t, "Australia/Lord_Howe")
	for _, c := range []struct {
		name string
		loc  *time.Location
		d    Date
		c    Clock
		n    int
		wall string // Wall in the zone, as 15:04 MST
	}{
		{"an ordinary day", ams, Date{2026, time.November, 11}, Clock{18, 0}, 1, "18:00 CET"},
		{"the hour the spring change skips", ams, Date{2026, time.March, 29}, Clock{2, 30}, 0, "03:00 CEST"},
		{"the hour the autumn change repeats", ams, Date{2026, time.October, 25}, Clock{2, 30}, 2, "02:30 CEST"},
		{"the half hour a half-hour change skips", howe, Date{2026, time.October, 4}, Clock{2, 15}, 0, "02:30 +11"},
		{"just past that half hour", howe, Date{2026, time.October, 4}, Clock{2, 30}, 1, "02:30 +11"},
	} {
		r := Readings(c.d, c.c, c.loc)
		w := Wall(c.d, c.c, c.loc)
		if len(r) != c.n || w.In(c.loc).Format("15:04 MST") != c.wall || len(r) > 0 && !w.Equal(r[0]) {
			t.Errorf("%s: %d readings %v, Wall %s; want %d, %s", c.name, len(r), r, w.In(c.loc).Format("15:04 MST"), c.n, c.wall)
		}
		for _, x := range r {
			if got := x.In(c.loc); got.Hour() != c.c.Hour || got.Minute() != c.c.Minute || DateOf(got) != c.d {
				t.Errorf("%s: a reading at %v", c.name, got)
			}
		}
	}
	// The noon-to-noon day is 23 and 25 hours on the change days, and
	// half past midnight is still the day before's.
	if n := NightFor(Date{2026, time.March, 28}, ams); n.To.Sub(n.From) != 23*time.Hour {
		t.Errorf("the spring night is %v", n.To.Sub(n.From))
	}
	if n := NightFor(Date{2026, time.October, 24}, ams); n.To.Sub(n.From) != 25*time.Hour {
		t.Errorf("the autumn night is %v", n.To.Sub(n.From))
	}
	if n := NightOf(Wall(Date{2026, time.October, 25}, Clock{0, 30}, ams), ams); n.Date != (Date{2026, time.October, 24}) {
		t.Errorf("0:30 is in the night of %s", n.Date)
	}
}

// altitude is the sun's altitude in degrees at t, at a place, by the
// Astronomical Almanac's low-precision formulas: a different calculation
// from Sunset's, to check it against.
func altitude(t time.Time, lat, lon float64) float64 {
	n := float64(t.Unix())/86400 + 2440587.5 - 2451545
	L := math.Mod(280.460+0.9856474*n, 360)
	g := rad(math.Mod(357.528+0.9856003*n, 360))
	lambda := rad(L + 1.915*math.Sin(g) + 0.020*math.Sin(2*g))
	eps := rad(23.439 - 0.0000004*n)
	ra := math.Atan2(math.Cos(eps)*math.Sin(lambda), math.Cos(lambda))
	dec := math.Asin(math.Sin(eps) * math.Sin(lambda))
	gmst := math.Mod(18.697374558+24.06570982441908*n, 24)
	ha := rad(gmst*15+lon) - ra
	phi := rad(lat)
	return deg(math.Asin(math.Sin(phi)*math.Sin(dec) + math.Cos(phi)*math.Cos(dec)*math.Cos(ha)))
}

// Sunset is when the sun's center is 0.833° below the horizon and going
// down, by the other formula, on each kind of day: an ordinary one, the
// longest and the shortest at the fictional site, one south of the
// equator, and one far north where the sunset is after midnight (it is
// still that date's night's). Where the sun does not set, it says so.
func TestSunset(t *testing.T) {
	loc := zone(t, fictional.TimeZone)
	for _, c := range []struct {
		lat float64
		d   Date
	}{
		{fictional.Latitude, Date{2026, time.November, 11}},
		{fictional.Latitude, Date{2026, time.June, 21}},
		{fictional.Latitude, Date{2026, time.December, 21}},
		{-33, Date{2026, time.June, 21}},
		{65, Date{2026, time.June, 1}},
	} {
		s, ok := Sunset(c.d, c.lat, fictional.Longitude, loc)
		if !ok {
			t.Fatalf("%g° %s: no sunset", c.lat, c.d)
		}
		if NightOf(s, loc).Date != c.d {
			t.Errorf("%g° %s: the sunset %v is in the night of %s", c.lat, c.d, s.In(loc), NightOf(s, loc).Date)
		}
		if a := altitude(s, c.lat, fictional.Longitude); math.Abs(a+0.833) > 0.25 {
			t.Errorf("%g° %s: the sun is at %.3f° at its sunset", c.lat, c.d, a)
		}
		if altitude(s.Add(-10*time.Minute), c.lat, fictional.Longitude) <= altitude(s, c.lat, fictional.Longitude) {
			t.Errorf("%g° %s: the sun is rising at %v", c.lat, c.d, s)
		}
	}
	// A zone whose date is far from its longitude's (+14 hours at 160°
	// west, a point in open ocean): the sunset of the date's own evening.
	kiri := zone(t, "Pacific/Kiritimati")
	d := Date{2026, time.November, 11}
	if s, ok := Sunset(d, 0, -160, kiri); !ok || NightOf(s, kiri).Date != d || math.Abs(altitude(s, 0, -160)+0.833) > 0.25 {
		t.Errorf("across the date line: %v, in the night of %s", s.In(kiri), NightOf(s, kiri).Date)
	}
	if s, ok := Sunset(Date{2026, time.June, 21}, 80, fictional.Longitude, loc); ok {
		t.Errorf("80° at midsummer: a sunset at %v", s)
	}
}

// A run, by each path through RunOn, at the fictional site.
func TestRunOn(t *testing.T) {
	s := site(t)
	loc := s.Zone
	winter, summer := Date{2026, time.December, 18}, Date{2026, time.June, 27}
	spring, autumn := Date{2026, time.March, 29}, Date{2026, time.October, 25}
	hm := func(x time.Time) string { return x.In(loc).Format("Jan 2 15:04") }
	for _, c := range []struct {
		name       string
		e          Entry
		d          Date
		start, end string // "" for a run that does not run
		kind       string
	}{
		{"a time and a length", entry("18:00", "3 h"), winter, "Dec 18 18:00", "Dec 18 21:00", ""},
		{"a time and an end the same evening", entry("09:00", "23:00"), winter, "Dec 18 09:00", "Dec 18 23:00", ""},
		{"an end the next morning", entry("22:00", "06:00"), winter, "Dec 18 22:00", "Dec 19 06:00", ""},
		{"a length is elapsed time across a change", entry("01:00", "3 h"), spring, "Mar 29 01:00", "Mar 29 05:00", ""},
		{"an end is wall time across a change", entry("01:00", "04:00"), spring, "Mar 29 01:00", "Mar 29 04:00", ""},
		{"a start the change skips", entry("02:30", "1 h"), spring, "Mar 29 03:00", "Mar 29 04:00", ""},
		{"an end the clock reads again", entry("02:45", "02:15"), autumn, "Oct 25 02:45", "Oct 25 02:15", ""},
		{"a start and an end made one moment", entry("02:30", "03:00"), spring, "", "", KindSameMoment},
		{"sunset until an evening time", entry("sunset", "23:00"), winter, "Dec 18 16:29", "Dec 18 23:00", ""},
		{"sunset until the morning", entry("sunset-30", "06:30"), winter, "Dec 18 15:59", "Dec 19 06:30", ""},
		{"sunset for a length", entry("sunset", "2 h"), winter, "Dec 18 16:29", "Dec 18 18:29", ""},
		{"sunset after its end", entry("sunset", "20:00"), summer, "", "", KindAfterEnd},
	} {
		r, ok := c.e.RunOn(c.d, s)
		if !ok {
			t.Fatalf("%s: not set for the day", c.name)
		}
		if c.kind != "" {
			if r.Runs || r.Kind != c.kind || r.Why == "" {
				t.Errorf("%s: %+v, want %s with why", c.name, r, c.kind)
			}
			continue
		}
		if !r.Runs || hm(r.Start) != c.start || hm(r.End) != c.end {
			t.Errorf("%s: %s to %s (runs %v, %s), want %s to %s", c.name, hm(r.Start), hm(r.End), r.Runs, r.Why, c.start, c.end)
		}
	}
	// The repeated end is the second 2:15: 30 minutes, not a day.
	if r, _ := entry("02:45", "02:15").RunOn(autumn, s); r.End.Sub(r.Start) != 30*time.Minute {
		t.Errorf("2:45 until 2:15 on the autumn night lasts %v", r.End.Sub(r.Start))
	}
	// Its words for the person, when sunset is after its end.
	if r, _ := entry("sunset", "20:00").RunOn(summer, s); !strings.HasPrefix(r.Why, "Does not run: its start, 10:") {
		t.Errorf("why: %q", r.Why)
	}
	// With no location, a sunset start waits and says why; where the sun
	// does not set, it does not run.
	if r, _ := entry("sunset", "2 h").RunOn(winter, Site{Zone: loc}); r.Runs || r.Kind != KindNoLocation || r.Why != NoLocation {
		t.Errorf("no location: %+v", r)
	}
	north := Location{Latitude: 80, Longitude: 5, TimeZone: fictional.TimeZone}
	if r, _ := entry("sunset", "2 h").RunOn(summer, Site{Zone: loc, Where: &north}); r.Runs || r.Kind != KindNoSunset {
		t.Errorf("no sunset: %+v", r)
	}
	// Not set for the day.
	fri := entry("18:00", "1 h")
	fri.Days = []string{"fri"}
	if _, ok := fri.RunOn(Date{2026, time.December, 17}, s); ok {
		t.Error("a Friday look on a Thursday")
	}
}

// What Save is told: the dates a sunset start is not before its end, as
// one stretch across the summer, and when it next runs.
func TestSkipsAndNext(t *testing.T) {
	s := site(t)
	late := entry("sunset", "20:00")
	skips := late.Skips(Date{2026, time.January, 1}, 365, s)
	if len(skips) != 1 || skips[0].Kind != KindAfterEnd || !skips[0].From.Before(Date{2026, time.June, 21}) ||
		!(Date{2026, time.June, 21}).Before(skips[0].To) || !strings.HasPrefix(skips[0].Why, "From ") ||
		!strings.HasSuffix(skips[0].Why, "sunset is not before 8:00 pm, so it does not run then") {
		t.Errorf("skips: %+v", skips)
	}
	fri := entry("22:00", "02:00")
	fri.Days = []string{"fri"}
	now := time.Date(2026, time.November, 11, 22, 24, 0, 0, s.Zone)
	r, ok := fri.Next(now, s)
	if !ok || r.Date != (Date{2026, time.November, 13}) {
		t.Fatalf("next: %+v", r)
	}
	if got := fri.Runs(NightFor(r.Date, s.Zone), s); len(got) != 1 {
		t.Errorf("Friday night: %+v", got)
	}
	if got := fri.Runs(NightFor(r.Date.AddDays(1), s.Zone), s); len(got) != 0 {
		t.Errorf("Saturday night: %+v", got)
	}
	// A 2 am Saturday start is in Friday's night.
	early := entry("02:00", "1 h")
	early.Days = []string{"sat"}
	if got := early.Runs(NightFor(Date{2026, time.November, 13}, s.Zone), s); len(got) != 1 || got[0].Date != (Date{2026, time.November, 14}) {
		t.Errorf("2 am Saturday: %+v", got)
	}
}

// Check refuses each problem with a sentence, and Decode refuses a file
// with any problem, whole: an entry's, the order's, the file's own.
func TestCheckAndDecode(t *testing.T) {
	good := Entry{ID: "t1", Order: 1, Look: "aurora", Place: "porch", Start: Start{At: "18:00"}, End: End{For: "3 h"}, Days: []string{"fri"}, On: true}
	cases := map[string]func(*Entry){
		"It needs a look":                     func(e *Entry) { e.Look = "" },
		"It needs a place":                    func(e *Entry) { e.Place = "" },
		"not both":                            func(e *Entry) { e.Start.Sunset = sunset(0) },
		"It needs a start":                    func(e *Entry) { e.Start = Start{} },
		"not a time of day":                   func(e *Entry) { e.Start.At = "25:00" },
		"in steps of 5":                       func(e *Entry) { e.Start = Start{Sunset: sunset(7)} },
		"from 120 minutes":                    func(e *Entry) { e.Start = Start{Sunset: sunset(125)} },
		"it needs an end":                     func(e *Entry) { e.End = End{} },
		"A length is under 24 hours":          func(e *Entry) { e.End.For = "24 h" },
		"A length is at least 1 min":          func(e *Entry) { e.End.For = "30 s" },
		"How long is":                         func(e *Entry) { e.End.For = "a while" },
		"It needs to end at a different time": func(e *Entry) { e.End = End{At: "18:00"} },
		"It needs at least one day":           func(e *Entry) { e.Days = nil },
		"is not a day":                        func(e *Entry) { e.Days = []string{"friday"} },
		"listed twice":                        func(e *Entry) { e.Days = []string{"fri", "fri"} },
		"Brightness is from 0 to 1":           func(e *Entry) { b := 1.5; e.Brightness = &b },
	}
	if bad := good.Check(); len(bad) > 0 {
		t.Fatal(bad)
	}
	for want, change := range cases {
		e := good.Clone()
		change(&e)
		if bad := strings.Join(e.Check(), "; "); !strings.Contains(bad, want) {
			t.Errorf("%s: got %q", want, bad)
		}
		if _, err := Decode(Encode(Doc{Entries: []Entry{e}})); err == nil {
			t.Errorf("%s: the file loads", want)
		}
	}
	second := good.Clone()
	second.ID, second.Order = "t2", 2
	doc := Doc{Location: &fictional, Entries: []Entry{good, second}}
	back, err := Decode(Encode(doc))
	if err != nil || back.Entries[1].Rev() != second.Rev() || *back.Location != fictional {
		t.Fatalf("round trip: %v %+v", err, back)
	}
	sameOrder := second.Clone()
	sameOrder.Order = 1
	ok := string(Encode(doc))
	for name, text := range map[string]string{
		"an unknown field":        `{"schema":1,"entries":[],"extra":1}`,
		"another schema":          `{"schema":2,"entries":[]}`,
		"two with one id":         string(Encode(Doc{Entries: []Entry{good, good}})),
		"two with one order":      string(Encode(Doc{Entries: []Entry{good, sameOrder}})),
		"no order":                `{"schema":1,"entries":[{"id":"a","look":"a","place":"b","start":{"at":"18:00"},"end":{"for":"1 h"},"days":["fri"],"on":true,"armed":"2026-01-01T00:00:00Z"}]}`,
		"no id":                   `{"schema":1,"entries":[{"order":1,"look":"a","place":"b","start":{"at":"18:00"},"end":{"for":"1 h"},"days":["fri"],"on":true,"armed":"2026-01-01T00:00:00Z"}]}`,
		"an unknown zone":         `{"schema":1,"location":{"latitude":1,"longitude":2,"time_zone":"Nowhere/Else"},"entries":[]}`,
		"a latitude past 90":      `{"schema":1,"location":{"latitude":91,"longitude":2},"entries":[]}`,
		"a second value":          `{"schema":1,"entries":[]} {}`,
		"a closing brace after":   ok + "}",
		"a closing bracket after": ok + "]",
	} {
		if _, err := Decode([]byte(text)); err == nil {
			t.Errorf("%s: loads", name)
		}
	}
	// Insert puts a timed look back at its key.
	d := Doc{Entries: []Entry{good}}
	third := good.Clone()
	third.ID, third.Order = "t3", 3
	d.Insert(third)
	d.Insert(second)
	if got := []string{d.Entries[0].ID, d.Entries[1].ID, d.Entries[2].ID}; !slices.Equal(got, []string{"t1", "t2", "t3"}) {
		t.Errorf("insert: %v", got)
	}
	// A key is never given twice: not after the last is removed, nor
	// after the file is written and read again.
	if n := d.NextOrder(); n != 4 {
		t.Errorf("next %d, want 4", n)
	}
	d.Entries = d.Entries[:2]
	back, err = Decode(Encode(d))
	if n := back.NextOrder(); err != nil || n != 5 {
		t.Errorf("after the last was removed: next %d (%v), want 5", n, err)
	}
}
