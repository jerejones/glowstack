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
	z, _ := fictional.Zone()
	return Site{Zone: z, Where: &fictional}
}

func every(d ...string) []string {
	if len(d) == 0 {
		return slices.Clone(dayNames)
	}
	return d
}

func sunset(o int) *int { return &o }

// days are the dates of a year a walk visits: every day, or under the race
// detector every seventh and the three around each clock change of loc.
func days(year int, loc *time.Location) []Date {
	var out []Date
	d := Date{year, time.January, 1}
	for i := 0; d.Year == year; i++ {
		noon := Wall(d, Clock{12, 0}, loc)
		next := Wall(d.AddDays(1), Clock{12, 0}, loc)
		change := next.Sub(noon) != 24*time.Hour || noon.Sub(Wall(d.AddDays(-1), Clock{12, 0}, loc)) != 24*time.Hour
		if !raceDetector || i%7 == 0 || change {
			out = append(out, d)
		}
		d = d.AddDays(1)
	}
	return out
}

// zones are the walks' time zones: two with clock changes on different
// dates, one whose clock moves by half an hour, one south of the
// equator, and two with none.
var zones = []string{"Europe/Amsterdam", "America/New_York", "Australia/Lord_Howe", "America/Santiago", "Asia/Kolkata", "UTC"}

// Readings agree with the clock itself: walking every minute around each
// day, the moments whose wall clock reads a time are exactly those
// Readings gives; and Wall is the first of them, or, for a time the clock
// skips, the moment it jumps over it.
func TestReadingsAreWhatTheClockReads(t *testing.T) {
	for _, name := range zones {
		loc := zone(t, name)
		for _, d := range days(2026, loc) {
			brute := map[Clock][]time.Time{}
			from := time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC).Add(-16 * time.Hour)
			for m := 0; m < 56*60; m++ {
				at := from.Add(time.Duration(m) * time.Minute)
				w := at.In(loc)
				if DateOf(w) == d && w.Second() == 0 {
					c := Clock{w.Hour(), w.Minute()}
					brute[c] = append(brute[c], at)
				}
			}
			for mins := range 24 * 60 {
				c := Clock{mins / 60, mins % 60}
				got := Readings(d, c, loc)
				if !slices.EqualFunc(got, brute[c], time.Time.Equal) {
					t.Fatalf("%s %s %s: readings %v, the clock reads it at %v", name, d, c, got, brute[c])
				}
				w := Wall(d, c, loc)
				if len(got) > 0 {
					if !w.Equal(got[0]) {
						t.Fatalf("%s %s %s: Wall %v, want the first reading %v", name, d, c, w, got[0])
					}
					continue
				}
				// Skipped: the clock reads later than c at w, and earlier
				// a second before.
				if !wallOf(w.In(loc)).After(time.Date(d.Year, d.Month, d.Day, c.Hour, c.Minute, 0, 0, time.UTC)) ||
					!wallOf(w.Add(-time.Second).In(loc)).Before(time.Date(d.Year, d.Month, d.Day, c.Hour, c.Minute, 0, 0, time.UTC)) {
					t.Fatalf("%s %s %s: skipped, but Wall %v is not the jump over it", name, d, c, w.In(loc))
				}
			}
		}
	}
}

// The two clock changes of the fictional site's zone, by hand.
func TestClockChangesByHand(t *testing.T) {
	loc := zone(t, "Europe/Amsterdam")
	spring, autumn := Date{2026, time.March, 29}, Date{2026, time.October, 25}
	// 2:30 am does not exist in spring: it moves to 3:00 am, the next
	// real time.
	if got := Wall(spring, Clock{2, 30}, loc); got.In(loc).Format("15:04 MST") != "03:00 CEST" {
		t.Errorf("spring 2:30 is %s, want 03:00 CEST", got.In(loc).Format("15:04 MST"))
	}
	// 2:30 am happens twice in autumn: the first.
	r := Readings(autumn, Clock{2, 30}, loc)
	if len(r) != 2 || Wall(autumn, Clock{2, 30}, loc).In(loc).Format("15:04 MST") != "02:30 CEST" {
		t.Errorf("autumn 2:30: readings %v, Wall %v", r, Wall(autumn, Clock{2, 30}, loc).In(loc))
	}
	// The noon-to-noon day is 23 and 25 hours long on those days.
	if h := NightFor(spring.AddDays(-1), loc); h.To.Sub(h.From) != 23*time.Hour {
		t.Errorf("the spring night is %v long", h.To.Sub(h.From))
	}
	if h := NightFor(autumn.AddDays(-1), loc); h.To.Sub(h.From) != 25*time.Hour {
		t.Errorf("the autumn night is %v long", h.To.Sub(h.From))
	}
	// Half past midnight is still the day before's night.
	if n := NightOf(Wall(autumn, Clock{0, 30}, loc), loc); n.Date != autumn.AddDays(-1) {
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
// down, on the date asked, every day of the year, at the fictional site
// and at points north and south of it; where the sun does not set it
// says so.
func TestSunsetIsWhenTheSunSets(t *testing.T) {
	loc := zone(t, fictional.TimeZone)
	for _, lat := range []float64{fictional.Latitude, -33, 0, 60, 65} {
		for _, d := range days(2026, loc) {
			s, ok := Sunset(d, lat, fictional.Longitude, loc)
			if !ok {
				t.Fatalf("%g° %s: no sunset", lat, d)
			}
			if NightOf(s, loc).Date != d {
				t.Fatalf("%g° %s: the sunset is in the night of %s", lat, d, NightOf(s, loc).Date)
			}
			// Within a minute of the moment, by the other formula (its
			// error near the horizon is under a tenth of a degree).
			if a := altitude(s, lat, fictional.Longitude); math.Abs(a+0.833) > 0.25 {
				t.Fatalf("%g° %s: the sun is at %.3f° at its sunset %v", lat, d, a, s)
			}
			if altitude(s.Add(-10*time.Minute), lat, fictional.Longitude) <= altitude(s, lat, fictional.Longitude) {
				t.Fatalf("%g° %s: the sun is rising at %v", lat, d, s)
			}
		}
	}
	// Midsummer and midwinter far north: no sunset.
	for _, d := range []Date{{2026, time.June, 21}, {2026, time.December, 21}} {
		if s, ok := Sunset(d, 80, fictional.Longitude, loc); ok {
			t.Errorf("80° on %s: a sunset at %v", d, s)
		}
	}
}

// The worked cases of the design, at the fictional site.
func TestWorkedCases(t *testing.T) {
	s := site(t)
	loc := s.Zone
	summer, winter := Date{2026, time.June, 27}, Date{2026, time.December, 18}
	at := func(e Entry, d Date) Run {
		t.Helper()
		e.Days = every()
		if bad := e.Check(); len(bad) > 0 {
			t.Fatalf("%+v: %v", e, bad)
		}
		r, ok := e.RunOn(d, s)
		if !ok {
			t.Fatal("not set for the day")
		}
		return r
	}
	hm := func(t time.Time) string { return t.In(loc).Format("Jan 2 15:04") }

	// Sunset until 11:00 pm: runs, summer and winter.
	for _, d := range []Date{summer, winter} {
		r := at(Entry{Look: "l", Place: "p", Start: Start{Sunset: sunset(0)}, End: End{At: "23:00"}}, d)
		if !r.Runs || hm(r.End) != d.Words()+" 23:00" || !r.Start.Equal(r.Sunset.Truncate(time.Minute)) {
			t.Errorf("sunset until 11 pm on %s: %+v", d, r)
		}
	}
	// Sunset until 8:00 pm: not on a summer day, with its start in words;
	// on a winter day it runs.
	late := Entry{Look: "l", Place: "p", Start: Start{Sunset: sunset(0)}, End: End{At: "20:00"}}
	if r := at(late, summer); r.Runs || r.Kind != KindAfterEnd || !strings.HasPrefix(r.Why, "Does not run: its start, 10:") {
		t.Errorf("sunset until 8 pm in summer: %+v", r)
	}
	if r := at(late, winter); !r.Runs {
		t.Errorf("sunset until 8 pm in winter: %+v", r)
	}
	// Save is told the dates: one stretch in the year, summer inside it.
	late.Days = every()
	skips := late.Skips(Date{2026, time.January, 1}, 365, s)
	if len(skips) != 1 || skips[0].Kind != KindAfterEnd || !skips[0].From.Before(summer) || !summer.Before(skips[0].To) ||
		!strings.HasPrefix(skips[0].Why, "From ") || !strings.Contains(skips[0].Why, "sunset is not before 8:00 pm, so it does not run then") {
		t.Errorf("skips: %+v", skips)
	}
	// Sunset until 6:30 am: ends the next morning.
	if r := at(Entry{Look: "l", Place: "p", Start: Start{Sunset: sunset(-30)}, End: End{At: "06:30"}}, winter); !r.Runs || hm(r.End) != winter.AddDays(1).Words()+" 06:30" {
		t.Errorf("sunset until 6:30 am: %+v", r)
	}
	// 10:00 pm until 6:00 am: the next morning, 8 hours.
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "22:00"}, End: End{At: "06:00"}}, winter); !r.Runs || r.End.Sub(r.Start) != 8*time.Hour {
		t.Errorf("10 pm until 6 am: %+v", r)
	}
	// 9 am until 11 pm: 14 hours.
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "09:00"}, End: End{At: "23:00"}}, winter); !r.Runs || r.End.Sub(r.Start) != 14*time.Hour {
		t.Errorf("9 am until 11 pm: %+v", r)
	}
	// The same start and end is refused.
	if bad := (Entry{Look: "l", Place: "p", Start: Start{At: "21:00"}, End: End{At: "21:00"}, Days: every()}).Check(); !slices.Contains(bad, "It needs to end at a different time") {
		t.Errorf("the same start and end: %v", bad)
	}

	spring, autumn := Date{2026, time.March, 29}, Date{2026, time.October, 25}
	// "For 3 hours" is elapsed time; a clock end is wall time.
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "01:00"}, End: End{For: "3 h"}}, spring); r.End.Sub(r.Start) != 3*time.Hour || r.End.In(loc).Hour() != 5 {
		t.Errorf("1 am for 3 h in spring: %v to %v", r.Start.In(loc), r.End.In(loc))
	}
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "01:00"}, End: End{At: "04:00"}}, spring); r.End.Sub(r.Start) != 2*time.Hour {
		t.Errorf("1 am until 4 am in spring: %v long", r.End.Sub(r.Start))
	}
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "01:00"}, End: End{At: "04:00"}}, autumn); r.End.Sub(r.Start) != 4*time.Hour {
		t.Errorf("1 am until 4 am in autumn: %v long", r.End.Sub(r.Start))
	}
	// A start in the hour that does not exist moves to the next real
	// time; one in the repeated hour runs once, at the first.
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "02:30"}, End: End{For: "1 h"}}, spring); r.Start.In(loc).Format("15:04") != "03:00" {
		t.Errorf("2:30 in spring starts at %v", r.Start.In(loc))
	}
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "02:30"}, End: End{For: "1 h"}}, autumn); r.Start.In(loc).Format("15:04 MST") != "02:30 CEST" {
		t.Errorf("2:30 in autumn starts at %v", r.Start.In(loc))
	}
	// A start and an end made the same moment by the change: settled as
	// not running that day, before anything goes on.
	if r := at(Entry{Look: "l", Place: "p", Start: Start{At: "02:30"}, End: End{At: "03:00"}}, spring); r.Runs || r.Kind != KindSameMoment {
		t.Errorf("2:30 until 3:00 in spring: %+v", r)
	}
	// With no location, a sunset start waits and says why.
	if r, _ := (Entry{Look: "l", Place: "p", Start: Start{Sunset: sunset(0)}, End: End{For: "1 h"}, Days: every()}).RunOn(winter, Site{Zone: loc}); r.Runs || r.Why != NoLocation {
		t.Errorf("no location: %+v", r)
	}
}

// Every shape of entry, on every day walked, at the fictional site and in
// the other zones: a run that runs ends after it starts and lasts as its
// end says; one that does not says why, with one of the four kinds.
func TestEveryShapeOfEntry(t *testing.T) {
	var starts []Start
	for h := 0; h < 24; h += 1 {
		starts = append(starts, Start{At: Clock{h, 30}.String()})
	}
	for _, o := range []int{-120, -30, 0, 45, 120} {
		starts = append(starts, Start{Sunset: sunset(o)})
	}
	var ends []End
	for h := 0; h < 24; h += 3 {
		ends = append(ends, End{At: Clock{h, 0}.String()}, End{At: Clock{h, 30}.String()})
	}
	ends = append(ends, End{For: "3 min"}, End{For: "90 min"}, End{For: "23 h 59 min"})
	if raceDetector {
		// Every fourth start time and every sunset start, against every
		// end; the hours between are left out.
		starts = slices.DeleteFunc(starts, func(s Start) bool { return s.At != "" && s.At[1]%4 != 0 })
	}
	for _, name := range []string{"Europe/Amsterdam", "America/New_York", "Australia/Lord_Howe"} {
		loc := zone(t, name)
		s := Site{Zone: loc, Where: &fictional}
		ds := days(2026, loc)
		if !raceDetector {
			// Every day is walked by the other test; here every third,
			// and every clock change.
			ds = slices.DeleteFunc(ds, func(d Date) bool {
				n := NightFor(d, loc)
				return d.Day%3 != 0 && n.To.Sub(n.From) == 24*time.Hour && NightFor(d.AddDays(-1), loc).To.Sub(NightFor(d.AddDays(-1), loc).From) == 24*time.Hour
			})
		}
		for _, st := range starts {
			for _, en := range ends {
				e := Entry{Look: "l", Place: "p", Start: st, End: en, Days: every()}
				if len(e.Check()) > 0 {
					continue // the same start and end
				}
				for _, d := range ds {
					r, _ := e.RunOn(d, s)
					checkRun(t, name, e, d, r, loc)
				}
			}
		}
	}
}

func checkRun(t *testing.T, zoneName string, e Entry, d Date, r Run, loc *time.Location) {
	t.Helper()
	fail := func(f string, a ...any) {
		t.Helper()
		t.Fatalf("%s %s start %+v end %+v: "+f, append([]any{zoneName, d, e.Start, e.End}, a...)...)
	}
	if !r.Runs {
		if !slices.Contains([]string{KindAfterEnd, KindSameMoment, KindNoSunset, KindNoLocation}, r.Kind) || r.Why == "" {
			fail("does not run, without a reason: %+v", r)
		}
		if r.Kind == KindAfterEnd && (e.Start.Sunset == nil || r.End.After(r.Start)) {
			fail("after its end, but %+v", r)
		}
		return
	}
	if r.Start.Second() != 0 || !r.End.After(r.Start) {
		fail("start %v end %v", r.Start, r.End)
	}
	if n, ok := e.Length(); ok {
		if r.End.Sub(r.Start) != n {
			fail("lasts %v, not %v", r.End.Sub(r.Start), n)
		}
	} else {
		end, _ := ParseClock(e.End.At)
		w := r.End.In(loc)
		readsEnd := w.Hour() == end.Hour && w.Minute() == end.Minute
		jumped := !readsEnd && len(Readings(DateOf(w), end, loc)) == 0
		if !readsEnd && !jumped {
			fail("ends at %v, not %s", w, end)
		}
		if r.End.Sub(r.Start) > 25*time.Hour {
			fail("lasts %v", r.End.Sub(r.Start))
		}
		if e.Start.At != "" {
			// The next time the clock reads its end: never earlier.
			for _, day := range []Date{d, d.AddDays(1)} {
				for _, x := range Readings(day, end, loc) {
					if x.After(r.Start) && x.Before(r.End) {
						fail("ends at %v, but the clock read %s at %v", r.End.In(loc), end, x.In(loc))
					}
				}
			}
		} else if NightOf(r.End.Add(-time.Second), loc).Date != NightOf(r.Start, loc).Date {
			fail("a sunset start ends in another night: %v to %v", r.Start.In(loc), r.End.In(loc))
		}
	}
	if e.Start.At != "" {
		c, _ := ParseClock(e.Start.At)
		if !r.Start.Equal(Wall(d, c, loc)) {
			fail("starts %v", r.Start.In(loc))
		}
	} else if !r.Start.Equal(r.Sunset.Add(time.Duration(*e.Start.Sunset) * time.Minute).Truncate(time.Minute)) {
		fail("starts %v, sunset %v", r.Start, r.Sunset)
	}
}

// Check refuses each problem with a sentence, and Decode refuses a file
// with any problem, whole.
func TestCheckAndDecode(t *testing.T) {
	good := Entry{ID: "t1", Look: "aurora", Place: "porch", Start: Start{At: "18:00"}, End: End{For: "3 h"}, Days: every("fri"), On: true}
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
	doc := Doc{Location: &fictional, Entries: []Entry{good}}
	back, err := Decode(Encode(doc))
	if err != nil || back.Entries[0].Rev() != good.Rev() || *back.Location != fictional {
		t.Fatalf("round trip: %v %+v", err, back)
	}
	for name, text := range map[string]string{
		"unknown field": `{"schema":1,"entries":[],"extra":1}`,
		"schema":        `{"schema":2,"entries":[]}`,
		"two ids":       string(Encode(Doc{Entries: []Entry{good, good}})),
		"no id":         `{"schema":1,"entries":[{"look":"a","place":"b","start":{"at":"18:00"},"end":{"for":"1 h"},"days":["fri"],"on":true,"armed":"2026-01-01T00:00:00Z"}]}`,
		"bad zone":      `{"schema":1,"location":{"latitude":1,"longitude":2,"time_zone":"Nowhere/Else"},"entries":[]}`,
		"bad latitude":  `{"schema":1,"location":{"latitude":91,"longitude":2},"entries":[]}`,
		"two values":    `{"schema":1,"entries":[]} {}`,
	} {
		if _, err := Decode([]byte(text)); err == nil {
			t.Errorf("%s: loads", name)
		}
	}
}

// Next is the first run at or after a moment, and Runs lists a night's.
func TestNextAndRuns(t *testing.T) {
	s := site(t)
	e := Entry{Look: "l", Place: "p", Start: Start{At: "22:00"}, End: End{At: "02:00"}, Days: every("fri")}
	// Wednesday 2026-11-11 at 10:24 pm: the next is Friday the 13th.
	now := time.Date(2026, time.November, 11, 22, 24, 0, 0, s.Zone)
	r, ok := e.Next(now, s)
	if !ok || r.Date != (Date{2026, time.November, 13}) {
		t.Fatalf("next: %+v", r)
	}
	// The Friday night holds its run; the Saturday night none, though it
	// ends then.
	if got := e.Runs(NightFor(r.Date, s.Zone), s); len(got) != 1 {
		t.Errorf("Friday night: %+v", got)
	}
	if got := e.Runs(NightFor(r.Date.AddDays(1), s.Zone), s); len(got) != 0 {
		t.Errorf("Saturday night: %+v", got)
	}
	// A 2 am start on Saturday is on Friday's night.
	early := Entry{Look: "l", Place: "p", Start: Start{At: "02:00"}, End: End{For: "1 h"}, Days: every("sat")}
	if got := early.Runs(NightFor(Date{2026, time.November, 13}, s.Zone), s); len(got) != 1 || got[0].Date != (Date{2026, time.November, 14}) {
		t.Errorf("2 am Saturday: %+v", got)
	}
}
