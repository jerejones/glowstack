// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package journal says who changed what. By names the source of a change
// (the home-automation system, the command line, a timer, …); every change
// to the layer stack, a dimmer or the library carries one. Journal keeps
// the recent changes in memory: at most MaxEntries of them.
//
// The journal only records. It knows nothing about layers or dimmers; the
// app turns stack and brightness events into Changes (with their sentence)
// and records them.
package journal

import (
	"cmp"
	"fmt"
	"slices"
	"sync"
	"time"
)

// Kind is the kind of source that made a change.
type Kind string

// The kinds of source.
const (
	KindAutomation  Kind = "automation"  // a WLED device: the home-automation system
	KindCLI         Kind = "cli"         // glowctl / glowstack ctl
	KindAPI         Kind = "api"         // the native API, from anything else
	KindSchedule    Kind = "schedule"    // a look that starts itself
	KindTimer       Kind = "timer"       // a lifetime ending
	KindCalibration Kind = "calibration" // calibration mode's own layers
	KindSystem      Kind = "system"      // Glowstack itself: a start, a reload
)

// By is who made a change. Label is what a person reads ("Command line",
// the WLED device's name).
type By struct {
	Kind  Kind   `json:"kind"`
	Label string `json:"label,omitempty"`
	// Timed, for the schedule only, is the timed look that made the
	// change (its id in library.yaml's schedule).
	Timed string `json:"timed,omitempty"`
}

// IsZero reports whether b names no source.
func (b By) IsZero() bool { return b == By{} }

// Name is the label, or the kind when there is none.
func (b By) Name() string {
	if b.Label != "" {
		return b.Label
	}
	return string(b.Kind)
}

// Sources with fixed labels.
var (
	API         = By{Kind: KindAPI, Label: "API"}
	CLI         = By{Kind: KindCLI, Label: "Command line"}
	Timer       = By{Kind: KindTimer, Label: "Timer"}
	Calibration = By{Kind: KindCalibration, Label: "Calibration"}
	// Reload drops what a new config can no longer show, and keeps looks
	// whose saved preset was edited.
	Reload = By{Kind: KindSystem, Label: "Config reload"}
	// Start restores the stack from state.json, and drops what it can no
	// longer show.
	Start = By{Kind: KindSystem, Label: "Glowstack"}
	// HomeAutomation is every change made through a WLED device. Glowstack
	// can't tell Home Assistant from any other WLED client (python-wled
	// sends no User-Agent), so they are all one source, under the name
	// people know it by. The zone is in the change's sentence.
	HomeAutomation = By{Kind: KindAutomation, Label: "Home Assistant"}
)

// Schedule is the schedule's label: what a person reads for a change a
// timed look made ("Schedule put Aurora on Porch").
const Schedule = "Schedule"

// ScheduleOf is the timed look id as the source of a change.
func ScheduleOf(timed string) By { return By{Kind: KindSchedule, Label: Schedule, Timed: timed} }

// CLIUserAgent starts the User-Agent glowctl sends, so the API records its
// changes as the command line's (CLI) rather than the API's.
const CLIUserAgent = "glowctl"

// What says what kind of change it was.
type What string

// What a change did.
const (
	PutOn      What = "put_on"       // a look went on top
	Change     What = "change"       // a look's settings, place or lifetime changed
	TakeOff    What = "take_off"     // a look came off
	TakeOffAll What = "take_off_all" // every look came off
	Reinstate  What = "reinstate"    // the whole stack went back to an earlier one
	Expire     What = "expire"       // a look's lifetime ended
	Drop       What = "drop"         // a reload dropped a look it can no longer show
	Restore    What = "restore"      // the stack was read from state.json
	Dimmer     What = "dimmer"       // the whole-house or a zone's brightness changed
	SaveLook   What = "save_look"    // a saved look was added or changed
	DeleteLook What = "delete_look"  // a saved look was deleted
	PinLook    What = "pin_look"     // a look was pinned
	UnpinLook  What = "unpin_look"   // a look was unpinned
	SaveShow   What = "save_show"    // a show was saved, changed or restored in the app
	DeleteShow What = "delete_show"  // a show made in the app was deleted
	Place      What = "place"        // a place was renamed or moved, or a group made, changed or deleted
	Travel     What = "travel"       // a travel was saved, renamed, moved, restored or deleted in the app
	MarkOff    What = "mark_off"     // a controller was marked, or no longer marked, as expected to be off
	Calibrate  What = "calibrate"    // calibration saved a measurement
	Timed      What = "timed"        // a timed look was added, changed, switched or removed, or where the house is set
)

// Entry is one change in the history.
type Entry struct {
	// Seq increases by one per recorded change.
	Seq  uint64    `json:"seq"`
	At   time.Time `json:"at"`
	By   By        `json:"by"`
	What What      `json:"what"`
	// IDs are what it changed: layer ids, a zone id ("" for the whole
	// house is left out), a preset id.
	IDs []string `json:"ids,omitempty"`
	// Text is the change as a sentence: "Command line put Solid on Porch".
	Text string `json:"text"`
	// Run, on a timed look's put-on, is the run it put on: its start and
	// end as the schedule worked them out then, which a later change to
	// the timed look does not change.
	Run *Run `json:"run,omitempty"`
	// Looks, on a change to the house's looks, are their names as they
	// were at the change, in the order of IDs' looks.
	Looks []string `json:"looks,omitempty"`
	// Level, on a dimmer's change, is the level it was set to, 0 to 1.
	Level *float64 `json:"level,omitempty"`
}

// Run is a timed look's run (Entry.Run).
type Run struct {
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
}

// MaxEntries is the most entries the history keeps.
const MaxEntries = 5000

// Journal is the bounded history. It's safe for concurrent use.
type Journal struct {
	mu       sync.Mutex
	now      func() time.Time
	entries  ring // oldest first
	max      int  // the most entries kept; 0 is MaxEntries
	next     uint64
	onRecord []func(Entry)

	// ListenerPanicked, if set, is told of an OnRecord listener that
	// panicked; the entry is recorded and the other listeners told.
	ListenerPanicked func(any)
}

// New returns an empty journal.
func New(now func() time.Time) *Journal {
	return &Journal{now: now, next: 1}
}

// OnRecord registers fn to be told of every entry recorded, after it's in
// the history. fn runs on the recording goroutine (which may be the frame
// loop) and must be quick.
func (j *Journal) OnRecord(fn func(Entry)) {
	j.mu.Lock()
	j.onRecord = append(j.onRecord, fn)
	j.mu.Unlock()
}

// Record adds e to the history, filling in Seq (and At, if zero), and
// returns it as recorded.
func (j *Journal) Record(e Entry) Entry {
	j.mu.Lock()
	if e.At.IsZero() {
		e.At = j.now()
	}
	e.IDs = slices.Clone(e.IDs)
	e.Looks = slices.Clone(e.Looks)
	if e.Run != nil {
		r := *e.Run
		e.Run = &r
	}
	if e.Level != nil {
		lvl := *e.Level
		e.Level = &lvl
	}
	e.Seq = j.next
	j.next++
	j.entries.push(e, j.bound())
	fns := slices.Clone(j.onRecord)
	j.mu.Unlock()
	for _, fn := range fns {
		j.tell(fn, e)
	}
	return e
}

// tell runs one listener: one that panics is reported (ListenerPanicked)
// and does not stop the others.
func (j *Journal) tell(fn func(Entry), e Entry) {
	defer func() {
		if p := recover(); p != nil && j.ListenerPanicked != nil {
			j.ListenerPanicked(p)
		}
	}()
	fn(e)
}

// SetMaxEntries is a setup seam for tests, which use it to hold a smaller
// history full: from now on the history keeps at most n entries
// (MaxEntries until it is called), dropping the oldest past it at once.
// n must be positive.
func (j *Journal) SetMaxEntries(n int) {
	if n < 1 {
		panic(fmt.Sprintf("journal: SetMaxEntries(%d): the bound must be positive", n))
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	j.max = n
	if over := j.entries.len() - n; over > 0 {
		j.entries.dropFront(over)
	}
}

// bound is the most entries kept.
func (j *Journal) bound() int { return cmp.Or(j.max, MaxEntries) }

// Entries returns the history, oldest first.
func (j *Journal) Entries() []Entry {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.entries.from(0)
}

// Last returns the newest entry, and false if there is none.
func (j *Journal) Last() (Entry, bool) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.entries.len() == 0 {
		return Entry{}, false
	}
	return *j.entries.at(j.entries.len() - 1), true
}
