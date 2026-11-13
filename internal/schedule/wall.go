// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package schedule

import (
	"fmt"
	"slices"
	"time"
)

// Date is a calendar date, with no zone: the day a start falls on.
type Date struct {
	Year  int
	Month time.Month
	Day   int
}

// DateOf is the calendar date of t where it is.
func DateOf(t time.Time) Date {
	y, m, d := t.Date()
	return Date{y, m, d}
}

// ParseDate reads "2006-01-02".
func ParseDate(s string) (Date, error) {
	t, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return Date{}, fmt.Errorf("%q is not a date (YYYY-MM-DD)", s)
	}
	return DateOf(t), nil
}

func (d Date) String() string { return fmt.Sprintf("%04d-%02d-%02d", d.Year, d.Month, d.Day) }

// AddDays is the date n days later (earlier for a negative n).
func (d Date) AddDays(n int) Date {
	return DateOf(time.Date(d.Year, d.Month, d.Day+n, 12, 0, 0, 0, time.UTC))
}

// Weekday is the date's day of the week.
func (d Date) Weekday() time.Weekday {
	return time.Date(d.Year, d.Month, d.Day, 12, 0, 0, 0, time.UTC).Weekday()
}

// Before reports whether d is earlier than o.
func (d Date) Before(o Date) bool { return d.Compare(o) < 0 }

// Compare is -1, 0 or +1 as d is before, the same as or after o.
func (d Date) Compare(o Date) int {
	a := time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC)
	b := time.Date(o.Year, o.Month, o.Day, 0, 0, 0, 0, time.UTC)
	return a.Compare(b)
}

// Words is a date as a person reads it: "Apr 27".
func (d Date) Words() string {
	return time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC).Format("Jan 2")
}

// Readings are the moments on date d in loc when the clock reads c, in
// order: one on an ordinary day, two when a clock change repeats that
// time, none when a clock change skips it.
func Readings(d Date, c Clock, loc *time.Location) []time.Time {
	naive := time.Date(d.Year, d.Month, d.Day, c.Hour, c.Minute, 0, 0, time.UTC)
	var out []time.Time
	// Every offset the zone has within two days either side: a clock
	// change near the time is among them.
	var offsets []int
	for h := -48; h <= 48; h += 6 {
		_, off := naive.Add(time.Duration(h) * time.Hour).In(loc).Zone()
		if !slices.Contains(offsets, off) {
			offsets = append(offsets, off)
		}
	}
	for _, off := range offsets {
		t := naive.Add(-time.Duration(off) * time.Second)
		if reads(t.In(loc), d, c) && !slices.ContainsFunc(out, t.Equal) {
			out = append(out, t)
		}
	}
	slices.SortFunc(out, time.Time.Compare)
	return out
}

// reads reports whether the wall clock at w is date d, time c.
func reads(w time.Time, d Date, c Clock) bool {
	y, m, day := w.Date()
	return y == d.Year && m == d.Month && day == d.Day && w.Hour() == c.Hour && w.Minute() == c.Minute && w.Second() == 0
}

// Wall is the moment date d's clock reads c in loc. When a clock change
// repeats that time, it is the first of the two. When a clock change
// skips it, it is the moment the clock jumps over it, the next time that
// exists ("2:30 am" on the night the clocks go from 2:00 to 3:00 is
// 3:00 am).
func Wall(d Date, c Clock, loc *time.Location) time.Time {
	if r := Readings(d, c, loc); len(r) > 0 {
		return r[0]
	}
	return skipped(d, c, loc)
}

// skipped is the moment the clock jumps over date d's time c, which it
// never reads.
func skipped(d Date, c Clock, loc *time.Location) time.Time {
	naive := time.Date(d.Year, d.Month, d.Day, c.Hour, c.Minute, 0, 0, time.UTC)
	want := naive // as a wall reading, compared in UTC terms
	for h := -48; h <= 48; h += 6 {
		_, off := naive.Add(time.Duration(h) * time.Hour).In(loc).Zone()
		w := naive.Add(-time.Duration(off) * time.Second).In(loc)
		if wallOf(w).Before(want) {
			// In the period before the jump: it ends at the jump.
			if _, end := w.ZoneBounds(); !end.IsZero() && !wallOf(end.In(loc)).Before(want) {
				return end
			}
		}
	}
	// Not found (a zone with a stranger history): Go's own reading.
	return time.Date(d.Year, d.Month, d.Day, c.Hour, c.Minute, 0, 0, loc)
}

// wallOf is the wall clock reading of w as if it were UTC, to compare
// readings.
func wallOf(w time.Time) time.Time {
	return time.Date(w.Year(), w.Month(), w.Day(), w.Hour(), w.Minute(), w.Second(), 0, time.UTC)
}

// endReadings are the moments on date d when the clock reads c, or, when
// it never does, the moment it jumps over it: what "until c" can mean on
// that date.
func endReadings(d Date, c Clock, loc *time.Location) []time.Time {
	if r := Readings(d, c, loc); len(r) > 0 {
		return r
	}
	return []time.Time{skipped(d, c, loc)}
}

// Words is a time of day as a person reads it: "8:31 pm", "12:00 am".
func Words(t time.Time) string {
	h := t.Hour()
	ampm := "am"
	if h >= 12 {
		ampm = "pm"
	}
	h %= 12
	if h == 0 {
		h = 12
	}
	return fmt.Sprintf("%d:%02d %s", h, t.Minute(), ampm)
}
