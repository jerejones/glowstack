// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package schedule is looks that start themselves (slice E8): timed looks,
// each a look on a place from a start (a time of day, or sunset with an
// offset) to an end (a time of day, or a length), on some days of the
// week, kept in the data folder's library.yaml's schedule with where the house is.
//
// This package only works out times. It knows nothing of the stack, the
// commands or the clock: given an entry, a calendar date, the site's time
// zone and its location, it says when that day's run starts and ends, or
// why it does not run (Run). The engine that puts the looks on is in
// internal/app (schedule.go), attached by internal/httpapi; it reads the
// time from the app's clock, which a test drives.
//
// The rules (decisions E8.1 to E8.4 in docs/architecture.md):
//
//   - Days are the days of the week the start falls on.
//   - A time of day is wall time in the site's zone. A time in the hour a
//     clock change skips moves to the moment the clock jumps (the next
//     real time); a time in the hour a clock change repeats is the first
//     of the two (Wall).
//   - An end "for" a length is elapsed time from the start. An end at a
//     time of day is the next time the clock reads it after the start,
//     so "10:00 pm until 6:00 am" ends the next morning; except that a
//     sunset start is compared with its end inside the noon-to-noon day,
//     and on a day it is not before its end the look does not run that
//     day (the sunset rule comes first). A start and an end that are the
//     same moment after a clock change do not run that day.
package schedule

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // a site's zone loads in a container with no zoneinfo

	"github.com/jerejones/glowstack/internal/units"
)

// File is the schedule's section of the data folder's library.yaml
// (config.LibSchedule; package schedule imports no config).
const File = "schedule"

// SchemaVersion is the schedule section's schema.
const SchemaVersion = 1

// MaxEntries is the most timed looks a schedule holds.
const MaxEntries = 200

// MaxOffset is how far from sunset a start may be, either way; offsets
// are whole multiples of OffsetStep.
const (
	MaxOffset  = 120 // minutes
	OffsetStep = 5   // minutes
)

// MaxLength is a length's limit: a length is under 24 hours.
const MaxLength = 24 * time.Hour

// Doc is library.yaml's schedule: where the house is, if it was set here, and the
// timed looks in the order they were added.
type Doc struct {
	Schema   int       `json:"schema"`
	Location *Location `json:"location,omitempty"`
	Entries  []Entry   `json:"entries"`
	// OrderMark is the largest serial ever given, as an order key or in a
	// generated id ("t12"), so a removed timed look's key and id are never
	// given to another while an undo may bring it back (as a look's order
	// key, the build's decision 18, addendum).
	OrderMark int64 `json:"order_mark,omitempty"`
}

// Location is where the house is: its latitude and longitude in degrees
// (north and east positive), and its time zone, an IANA name ("" for the
// server's own zone).
type Location struct {
	Latitude  float64 `json:"latitude" yaml:"latitude"`
	Longitude float64 `json:"longitude" yaml:"longitude"`
	TimeZone  string  `json:"time_zone,omitempty" yaml:"time_zone"`
}

// Entry is one timed look.
type Entry struct {
	// ID names it, unique in the schedule.
	ID string `json:"id"`
	// Order is its place in the schedule, a key it keeps: the file lists
	// the timed looks by it, and of two that start in the same minute the
	// one with the larger key goes on later, so it is on top. A new one
	// takes a key larger than any; one brought back by Undo takes its
	// own, so it goes back between the same neighbors.
	Order int64 `json:"order"`
	// Look is the saved look's id; Place a place, group or zone, or
	// Everything.
	Look  string `json:"look"`
	Place string `json:"place"`
	Start Start  `json:"start"`
	End   End    `json:"end"`
	// Days are the days of the week it starts on: "mon" … "sun".
	Days []string `json:"days"`
	// Brightness is the look's brightness, 0 to 1; nil for its own.
	Brightness *float64 `json:"brightness,omitempty"`
	// On is the switch: an entry switched off does not start.
	On bool `json:"on"`
	// Armed is when it was saved or last switched on: a start before it
	// is not run and not missed ("First runs …").
	Armed time.Time `json:"armed"`
}

// Start is a time of day ("18:30") or sunset with an offset in minutes.
type Start struct {
	At     string `json:"at,omitempty"`
	Sunset *int   `json:"sunset,omitempty"`
}

// End is a time of day ("23:00") or a length ("3 h", "90 min").
type End struct {
	At  string `json:"at,omitempty"`
	For string `json:"for,omitempty"`
}

// Days of the week as the file names them, Sunday first as time.Weekday.
var dayNames = []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"}

// DayName is a weekday as the file names it.
func DayName(d time.Weekday) string { return dayNames[d] }

// Clock is a time of day: hours and minutes.
type Clock struct{ Hour, Minute int }

// ParseClock reads "HH:MM", 00:00 to 23:59.
func ParseClock(s string) (Clock, error) {
	h, m, ok := strings.Cut(s, ":")
	if !ok || len(h) != 2 || len(m) != 2 {
		return Clock{}, fmt.Errorf("%q is not a time of day (HH:MM)", s)
	}
	hh, err1 := strconv.Atoi(h)
	mm, err2 := strconv.Atoi(m)
	if err1 != nil || err2 != nil || hh < 0 || hh > 23 || mm < 0 || mm > 59 {
		return Clock{}, fmt.Errorf("%q is not a time of day (HH:MM)", s)
	}
	return Clock{hh, mm}, nil
}

func (c Clock) String() string { return fmt.Sprintf("%02d:%02d", c.Hour, c.Minute) }

// minutes is the clock as minutes after midnight.
func (c Clock) minutes() int { return c.Hour*60 + c.Minute }

// Length is the entry's end as a length, and whether it is one.
func (e Entry) Length() (time.Duration, bool) {
	if e.End.For == "" {
		return 0, false
	}
	d, err := units.ParseDuration(e.End.For)
	if err != nil {
		return 0, false
	}
	return time.Duration(d), true
}

// Check reports what is wrong with an entry on its own (not whether its
// look and place exist, which the engine knows): every problem, as
// sentences a person reads.
func (e Entry) Check() []string {
	var bad []string
	if e.Look == "" {
		bad = append(bad, "It needs a look")
	}
	if e.Place == "" {
		bad = append(bad, "It needs a place")
	}
	var start, end *Clock
	switch {
	case e.Start.At != "" && e.Start.Sunset != nil:
		bad = append(bad, "Its start is a time or sunset, not both")
	case e.Start.At != "":
		c, err := ParseClock(e.Start.At)
		if err != nil {
			bad = append(bad, "Its start: "+err.Error())
		} else {
			start = &c
		}
	case e.Start.Sunset != nil:
		if o := *e.Start.Sunset; o < -MaxOffset || o > MaxOffset || o%OffsetStep != 0 {
			bad = append(bad, fmt.Sprintf("A start is from %d minutes before sunset to %d after, in steps of %d", MaxOffset, MaxOffset, OffsetStep))
		}
	default:
		bad = append(bad, "It needs a start")
	}
	switch {
	case e.End.At != "" && e.End.For != "":
		bad = append(bad, "Its end is a time or a length, not both")
	case e.End.At != "":
		c, err := ParseClock(e.End.At)
		if err != nil {
			bad = append(bad, "Its end: "+err.Error())
		} else {
			end = &c
		}
	case e.End.For != "":
		d, err := units.ParseDuration(e.End.For)
		switch {
		case err != nil:
			bad = append(bad, "How long is "+e.End.For+"? Say, for example, 3 h or 90 min")
		case time.Duration(d) < time.Minute:
			bad = append(bad, "A length is at least 1 min")
		case time.Duration(d) >= MaxLength:
			bad = append(bad, "A length is under 24 hours")
		}
	default:
		bad = append(bad, "Every timed look ends: it needs an end")
	}
	if start != nil && end != nil && start.minutes() == end.minutes() {
		bad = append(bad, "It needs to end at a different time")
	}
	if len(e.Days) == 0 {
		bad = append(bad, "It needs at least one day")
	}
	seen := map[string]bool{}
	for _, d := range e.Days {
		if !slices.Contains(dayNames, d) {
			bad = append(bad, fmt.Sprintf("%q is not a day (mon to sun)", d))
		} else if seen[d] {
			bad = append(bad, fmt.Sprintf("%s is listed twice", d))
		}
		seen[d] = true
	}
	if b := e.Brightness; b != nil && (*b < 0 || *b > 1) {
		bad = append(bad, "Brightness is from 0 to 1")
	}
	return bad
}

// Rev is the entry's version: a hash of all of it, so a command can name
// the version a screen showed (the build's decision 19).
func (e Entry) Rev() string {
	b, _ := json.Marshal(e)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

// Check reports what is wrong with a location.
func (l Location) Check() error {
	if l.Latitude < -90 || l.Latitude > 90 || l.Latitude != l.Latitude {
		return errors.New("a latitude is from -90 to 90")
	}
	if l.Longitude < -180 || l.Longitude > 180 || l.Longitude != l.Longitude {
		return errors.New("a longitude is from -180 to 180")
	}
	if _, err := l.Zone(); err != nil {
		return err
	}
	return nil
}

// Zone is the location's time zone: its TimeZone, or the server's own.
func (l *Location) Zone() (*time.Location, error) {
	if l == nil || l.TimeZone == "" {
		return time.Local, nil
	}
	z, err := time.LoadLocation(l.TimeZone)
	if err != nil {
		return nil, fmt.Errorf("%q is not a time zone Glowstack knows (say, for example, Europe/Amsterdam)", l.TimeZone)
	}
	return z, nil
}

// Decode reads library.yaml's schedule strictly: an unknown field, a wrong schema,
// two entries with one id, or an entry with a problem is an error, and
// nothing of the file is used.
func Decode(data []byte) (Doc, error) {
	var d Doc
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&d); err != nil {
		return Doc{}, fmt.Errorf("%s: %w", File, err)
	}
	if _, err := dec.Token(); err != io.EOF {
		return Doc{}, fmt.Errorf("%s: something after the end of the schedule", File)
	}
	if d.Schema != SchemaVersion {
		return Doc{}, fmt.Errorf("%s: schema %d, want %d", File, d.Schema, SchemaVersion)
	}
	if d.OrderMark < 0 {
		return Doc{}, fmt.Errorf("%s: order_mark is a key, 0 or more", File)
	}
	if d.Location != nil {
		if err := d.Location.Check(); err != nil {
			return Doc{}, fmt.Errorf("%s: location: %w", File, err)
		}
	}
	if len(d.Entries) > MaxEntries {
		return Doc{}, fmt.Errorf("%s: %d timed looks, at most %d", File, len(d.Entries), MaxEntries)
	}
	ids := map[string]bool{}
	for i, e := range d.Entries {
		if e.ID == "" {
			return Doc{}, fmt.Errorf("%s: timed look %d has no id", File, i+1)
		}
		if ids[e.ID] {
			return Doc{}, fmt.Errorf("%s: two timed looks are %s", File, e.ID)
		}
		ids[e.ID] = true
		if e.Order < 1 || i > 0 && e.Order <= d.Entries[i-1].Order {
			return Doc{}, fmt.Errorf("%s: timed look %s: its order must be a whole number above the one before it", File, e.ID)
		}
		if bad := e.Check(); len(bad) > 0 {
			return Doc{}, fmt.Errorf("%s: timed look %s: %s", File, e.ID, strings.Join(bad, "; "))
		}
	}
	if d.Entries == nil {
		d.Entries = []Entry{}
	}
	return d, nil
}

// Encode is the file's content for d.
func Encode(d Doc) []byte {
	d.Schema = SchemaVersion
	if d.Entries == nil {
		d.Entries = []Entry{}
	}
	b, _ := json.MarshalIndent(d, "", "  ")
	return append(b, '\n')
}

// Clone is a copy of d that shares nothing that can change.
func (d Doc) Clone() Doc {
	out := Doc{Schema: d.Schema, Entries: make([]Entry, len(d.Entries)), OrderMark: d.OrderMark}
	if d.Location != nil {
		l := *d.Location
		out.Location = &l
	}
	for i, e := range d.Entries {
		out.Entries[i] = e.Clone()
	}
	return out
}

// Clone is a copy of e that shares nothing that can change.
func (e Entry) Clone() Entry {
	e.Days = slices.Clone(e.Days)
	if e.Start.Sunset != nil {
		o := *e.Start.Sunset
		e.Start.Sunset = &o
	}
	if e.Brightness != nil {
		b := *e.Brightness
		e.Brightness = &b
	}
	return e
}

// NextOrder gives a key never given before (larger than any timed
// look's and than OrderMark) and keeps it as the mark.
func (d *Doc) NextOrder() int64 {
	n := d.OrderMark
	for _, e := range d.Entries {
		n = max(n, e.Order)
	}
	d.OrderMark = n + 1
	return d.OrderMark
}

// Insert puts e in the schedule at its order key.
func (d *Doc) Insert(e Entry) {
	i, _ := slices.BinarySearchFunc(d.Entries, e.Order, func(x Entry, o int64) int { return cmp.Compare(x.Order, o) })
	d.Entries = slices.Insert(d.Entries, i, e)
}

// Find is the entry id and its index, or -1.
func (d Doc) Find(id string) (Entry, int) {
	for i, e := range d.Entries {
		if e.ID == id {
			return e, i
		}
	}
	return Entry{}, -1
}
