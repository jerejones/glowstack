// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package schedule

import (
	"fmt"
	"slices"
	"time"
)

// Site is what working out a day's times needs of the house: its zone,
// and where it is (nil when nobody has said).
type Site struct {
	Zone  *time.Location
	Where *Location
}

// Why a day's run does not run, as a kind (Run.Kind).
const (
	KindAfterEnd   = "after_end"   // a sunset start that is not before its end
	KindSameMoment = "same_moment" // a start and end made one moment by a clock change
	KindNoSunset   = "no_sunset"   // the sun does not set there that day
	KindNoLocation = "no_location" // nobody has said where the house is
)

// Run is one day's run of an entry: when it starts and ends, or why it
// does not run that day.
type Run struct {
	// Date is the calendar date its start falls on (for a sunset start,
	// the date of the sunset).
	Date Date
	// Start and End are moments; Start is at the first second of its
	// minute. Both are zero when it can't be worked out (no location,
	// no sunset).
	Start, End time.Time
	// Runs is false on a day it does not run; Kind and Why say why.
	Runs bool
	Kind string
	Why  string
	// Sunset is the day's sunset, for a sunset start.
	Sunset time.Time
}

// NoLocation is why a sunset start can't be worked out.
const NoLocation = "Glowstack doesn't know where the house is, so it can't tell when sunset is"

// RunOn is the entry's run on date d, and false when it is not set for that
// day of the week. Whether it is switched on or armed is not asked here.
func (e Entry) RunOn(d Date, s Site) (Run, bool) {
	if !slices.Contains(e.Days, DayName(d.Weekday())) {
		return Run{}, false
	}
	r := Run{Date: d}
	if e.Start.Sunset != nil {
		if s.Where == nil {
			r.Kind, r.Why = KindNoLocation, NoLocation
			return r, true
		}
		set, ok := Sunset(d, s.Where.Latitude, s.Where.Longitude, s.Zone)
		if !ok {
			r.Kind, r.Why = KindNoSunset, "The sun doesn't set at the house on "+d.Words()
			return r, true
		}
		r.Sunset = set
		r.Start = set.Add(time.Duration(*e.Start.Sunset) * time.Minute).Truncate(time.Minute)
	} else {
		c, err := ParseClock(e.Start.At)
		if err != nil {
			r.Kind, r.Why = KindSameMoment, err.Error() // never: Check refused it
			return r, true
		}
		r.Start = Wall(d, c, s.Zone)
	}
	if n, ok := e.Length(); ok {
		r.End = r.Start.Add(n)
		r.Runs = true
		return r, true
	}
	end, err := ParseClock(e.End.At)
	if err != nil {
		r.Kind, r.Why = KindSameMoment, err.Error() // never: Check refused it
		return r, true
	}
	if e.Start.Sunset != nil {
		// The sunset rule first: start and end compared in the
		// noon-to-noon day the start is in.
		night := NightOf(r.Start, s.Zone)
		r.End = Wall(night.dayOf(end), end, s.Zone)
		if !r.End.After(r.Start) {
			r.Kind = KindAfterEnd
			r.Why = fmt.Sprintf("Does not run: its start, %s, is after its end", Words(r.Start.In(s.Zone)))
			if r.End.Equal(r.Start) {
				r.Why = fmt.Sprintf("Does not run: its start, %s, is its end", Words(r.Start.In(s.Zone)))
			}
			return r, true
		}
		r.Runs = true
		return r, true
	}
	// A time start: the next time the clock reads the end after it.
	var next time.Time
	for _, day := range []Date{d, d.AddDays(1), d.AddDays(2)} {
		for _, t := range endReadings(day, end, s.Zone) {
			if t.Equal(r.Start) {
				r.Kind = KindSameMoment
				r.Why = fmt.Sprintf("Does not run: the clock change on %s makes its start and end the same moment", d.Words())
				return r, true
			}
			if t.After(r.Start) && (next.IsZero() || t.Before(next)) {
				next = t
			}
		}
		if !next.IsZero() {
			break
		}
	}
	r.End, r.Runs = next, true
	return r, true
}

// Night is a noon-to-noon day: from noon on its date to noon the next
// day, so a night is never cut in two. It is 23 or 25 hours long on the
// day of a clock change.
type Night struct {
	Date     Date
	From, To time.Time
	zone     *time.Location
}

// NightOf is the noon-to-noon day t is in, in zone loc: at half past
// midnight it is still the day before's.
func NightOf(t time.Time, loc *time.Location) Night {
	d := DateOf(t.In(loc))
	if t.Before(Wall(d, Clock{12, 0}, loc)) {
		d = d.AddDays(-1)
	}
	return NightFor(d, loc)
}

// NightFor is the noon-to-noon day starting at noon on date d.
func NightFor(d Date, loc *time.Location) Night {
	return Night{Date: d, From: Wall(d, Clock{12, 0}, loc), To: Wall(d.AddDays(1), Clock{12, 0}, loc), zone: loc}
}

// dayOf is the calendar date a time of day c falls on in the night: its
// own date from noon, the next date before noon.
func (n Night) dayOf(c Clock) Date {
	if c.Hour >= 12 {
		return n.Date
	}
	return n.Date.AddDays(1)
}

// Runs are the entry's runs whose starts fall in the night (in its
// [From, To)), set for their day of the week; runs that do not run are
// listed with why, as long as their start is known to be in the night or
// their date's is (no location, no sunset).
func (e Entry) Runs(n Night, s Site) []Run {
	var out []Run
	for _, d := range []Date{n.Date.AddDays(-1), n.Date, n.Date.AddDays(1)} {
		r, ok := e.RunOn(d, s)
		if !ok {
			continue
		}
		if r.Start.IsZero() {
			// Not worked out: a sunset start belongs to its date's night.
			if d == n.Date {
				out = append(out, r)
			}
			continue
		}
		if !r.Start.Before(n.From) && r.Start.Before(n.To) {
			out = append(out, r)
		}
	}
	return out
}

// Next is an enabled entry's first start at or after both from and Armed,
// looking a year ahead; false if there is none.
func (e Entry) Next(from time.Time, s Site) (Run, bool) {
	if !e.On {
		return Run{}, false
	}
	if from.Before(e.Armed) {
		from = e.Armed
	}
	d := DateOf(from.In(s.Zone)).AddDays(-1)
	for range 368 {
		if r, ok := e.RunOn(d, s); ok && r.Runs && !r.Start.Before(from) {
			return r, true
		}
		d = d.AddDays(1)
	}
	return Run{}, false
}

// Skip is a stretch of days an entry does not run, for one reason: the
// dates the person is told of before saving it ("From Apr 27 to Aug 24
// sunset is after 8:00 pm, so it does not run then").
type Skip struct {
	From, To Date
	Kind     string
	// Why says it for the stretch.
	Why string
}

// Skips are the stretches, in the days days from date from, on which an
// entry set for those days of the week does not run. Consecutive days it
// is set for with the same reason are one stretch, so a look for Fridays
// has one stretch across many Fridays.
func (e Entry) Skips(from Date, days int, s Site) []Skip {
	var out []Skip
	var cur *Skip
	for i := range days {
		d := from.AddDays(i)
		r, ok := e.RunOn(d, s)
		if !ok {
			continue
		}
		if r.Runs {
			cur = nil
			continue
		}
		if cur != nil && cur.Kind == r.Kind {
			cur.To = d
			continue
		}
		out = append(out, Skip{From: d, To: d, Kind: r.Kind})
		cur = &out[len(out)-1]
	}
	for i := range out {
		out[i].Why = e.skipWords(out[i])
	}
	return out
}

// skipWords says why the entry does not run over a stretch: the reason
// alone ("sunset is not before 8:00 pm"), no dates. A screen writes the
// stretch's dates in its own words around it, from From and To (a span written twice, or a year's stretch written without its
// years, read as a range that ends before it begins).
func (e Entry) skipWords(k Skip) string {
	switch k.Kind {
	case KindAfterEnd:
		start := "sunset"
		if o := *e.Start.Sunset; o != 0 {
			start = offsetWords(o)
		}
		end, _ := ParseClock(e.End.At)
		return fmt.Sprintf("%s is not before %s", start, Words(time.Date(2000, 1, 1, end.Hour, end.Minute, 0, 0, time.UTC)))
	case KindSameMoment:
		return "a clock change makes its start and end the same moment"
	case KindNoSunset:
		return "the sun doesn't set at the house"
	case KindNoLocation:
		return "Glowstack doesn't know where the house is"
	}
	return "it does not run"
}

// offsetWords is a start relative to sunset: "30 min before sunset".
func offsetWords(o int) string {
	switch {
	case o < 0:
		return fmt.Sprintf("%s before sunset", minutesWords(-o))
	case o > 0:
		return fmt.Sprintf("%s after sunset", minutesWords(o))
	}
	return "sunset"
}

func minutesWords(m int) string {
	switch {
	case m%60 == 0 && m == 60:
		return "1 hour"
	case m%60 == 0:
		return fmt.Sprintf("%d hours", m/60)
	case m > 60:
		return fmt.Sprintf("%d h %d min", m/60, m%60)
	}
	return fmt.Sprintf("%d min", m)
}

// StartWords is the entry's start as a person reads it: "at 6:30 pm", "at
// sunset", "30 min before sunset".
func (e Entry) StartWords() string {
	if o := e.Start.Sunset; o != nil {
		if *o == 0 {
			return "at sunset"
		}
		return offsetWords(*o)
	}
	c, err := ParseClock(e.Start.At)
	if err != nil {
		return "at " + e.Start.At
	}
	return "at " + Words(time.Date(2000, 1, 1, c.Hour, c.Minute, 0, 0, time.UTC))
}

// EndWords is the entry's end: "until 11:00 pm", "for 3 h".
func (e Entry) EndWords() string {
	if e.End.For != "" {
		return "for " + e.End.For
	}
	c, err := ParseClock(e.End.At)
	if err != nil {
		return "until " + e.End.At
	}
	return "until " + Words(time.Date(2000, 1, 1, c.Hour, c.Minute, 0, 0, time.UTC))
}
