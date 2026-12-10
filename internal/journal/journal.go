// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package journal says who changed what. By names the source of a change
// (a screen, the home-automation system, the command line, a timer, …);
// every change to the layer stack, a dimmer or the library carries one.
// Journal keeps the recent changes as a bounded history in history.json in
// the data folder: at most MaxEntries changes, none older than MaxAge.
//
// The journal only records. It knows nothing about layers or dimmers; the
// app turns stack and brightness events into Changes (with their sentence)
// and records them.
package journal

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/storage"
)

// Kind is the kind of source that made a change.
type Kind string

// The kinds of source.
const (
	KindScreen      Kind = "screen"      // a screen of the interface, with its session
	KindAutomation  Kind = "automation"  // a WLED device: the home-automation system
	KindCLI         Kind = "cli"         // glowctl / glowstack ctl
	KindAPI         Kind = "api"         // the native API, from anything else
	KindSchedule    Kind = "schedule"    // a look that starts itself
	KindTimer       Kind = "timer"       // a lifetime ending
	KindCalibration Kind = "calibration" // calibration mode's own layers
	KindSystem      Kind = "system"      // Glowstack itself: a start, a reload
)

// Kinds lists every kind, in the order above.
var Kinds = []Kind{KindScreen, KindAutomation, KindCLI, KindAPI, KindSchedule, KindTimer, KindCalibration, KindSystem}

// By is who made a change. Label is what a person reads ("Command line",
// the WLED device's name, a screen's name). Session is set for screens
// only: it is how a screen tells its own changes from another's. It names
// the session in public, never by the secret that is its credential (the
// UI writes its screen name and the server's boot). Step, also for
// screens only, names one step of the screen's undo (a drag of a dimmer,
// say): the history keeps one entry for a step's changes to the same
// thing (Record).
type By struct {
	Kind    Kind   `json:"kind"`
	Label   string `json:"label,omitempty"`
	Session string `json:"session,omitempty"`
	Step    string `json:"step,omitempty"`
	// Timed, for the schedule only, is the timed look that made the
	// change (its id in library.yaml's schedule): the history says which run put a
	// look on and which ended it. Is does not compare it.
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

// Is reports whether b and o are the same source: the same kind, and for
// screens the same session, otherwise the same label. The step is not
// compared.
func (b By) Is(o By) bool {
	if b.Kind != o.Kind {
		return false
	}
	if b.Kind == KindScreen {
		return b.Session == o.Session
	}
	return b.Label == o.Label
}

// Valid reports whether b's kind is one of Kinds.
func (b By) Valid() bool { return slices.Contains(Kinds, b.Kind) }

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

// Screen is a screen of the interface: its session and its name.
func Screen(session, label string) By {
	return By{Kind: KindScreen, Label: label, Session: session}
}

// What says what kind of change it was.
type What string

// What a change did.
const (
	PutOn      What = "put_on"       // a look went on top
	Change     What = "change"       // a look's settings, place or lifetime changed
	TakeOff    What = "take_off"     // a look came off
	TakeOffAll What = "take_off_all" // every look came off
	PutBack    What = "put_back"     // a look came back where it was, with its id and seed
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
	Calibrate  What = "calibrate"    // calibration saved a measurement, or took one back (E6)
	Timed      What = "timed"        // a timed look was added, changed, switched or removed, or where the house is set (E8)
)

// Entry is one change in the history.
type Entry struct {
	// Seq increases by one per recorded change and survives restarts.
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
	// were at the change, in the order of IDs' looks (WP18: what the
	// home-automation system did reads "put on Warm white" from the
	// record, whatever the look is called or whether it is on now).
	Looks []string `json:"looks,omitempty"`
	// Level, on a dimmer's change, is the level it was set to, 0 to 1.
	Level *float64 `json:"level,omitempty"`
}

// Run is a timed look's run (Entry.Run).
type Run struct {
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
}

// Bounds of the history.
const (
	MaxAge     = 7 * 24 * time.Hour
	MaxEntries = 5000
)

// stepWindow is how far back a step's change looks for its entry to
// replace: further than any drag's interleaving reaches.
const stepWindow = 256

// File is the history's file in the data folder.
const File = "history.json"

// SchemaVersion is history.json's schema.
const SchemaVersion = 1

type file struct {
	Schema  int     `json:"schema"`
	Next    uint64  `json:"next"`
	Entries []Entry `json:"entries"`
}

// Journal is the bounded history. It's safe for concurrent use.
type Journal struct {
	mu       sync.Mutex
	now      func() time.Time
	entries  ring // oldest first
	max      int  // the most entries kept; 0 is MaxEntries
	next     uint64
	store    storage.Store
	saver    *storage.Saver
	onRecord []func(Entry)

	// ListenerPanicked, if set, is told of an OnRecord listener that
	// panicked; the entry is recorded and the other listeners told.
	ListenerPanicked func(any)
}

// New returns an empty journal that saves to store (nil: memory only) at
// most once per interval. onErr is told when a save fails.
func New(store storage.Store, now func() time.Time, interval time.Duration, onErr func(error)) *Journal {
	j := &Journal{now: now, next: 1, store: store}
	if store != nil {
		j.saver = storage.NewSaver(interval, j.save, onErr)
	}
	return j
}

// Load reads history.json. A missing file is an empty history; one with an
// unknown schema is an error.
func (j *Journal) Load() error {
	if j.store == nil {
		return nil
	}
	data, err := j.store.Read(File)
	if storage.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var f file
	if err := json.Unmarshal(data, &f); err != nil {
		return fmt.Errorf("%s: %w", File, err)
	}
	if f.Schema != SchemaVersion {
		return fmt.Errorf("%s: schema %d, want %d", File, f.Schema, SchemaVersion)
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	j.entries.set(f.Entries)
	j.next = f.Next
	for _, e := range f.Entries {
		j.next = max(j.next, e.Seq+1)
	}
	j.next = max(j.next, 1)
	j.trim()
	return nil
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
//
// A change in a step (By.Step) replaces the entry of the same step, of the
// same kind and to the same things, among the last stepWindow entries,
// whatever came between: a drag is one entry, saying where it ended, not
// one per position on the way. The entry moves to the end, as the change
// it now says was made last, with a new Seq, and is told to OnRecord, so a
// reader of the history sees it as it is now and a listener hears every
// step.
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
	if e.By.Step != "" {
		for i := j.entries.len() - 1; i >= max(0, j.entries.len()-stepWindow); i-- {
			if x := j.entries.at(i); x.By == e.By && x.What == e.What && slices.Equal(x.IDs, e.IDs) {
				j.entries.remove(i)
				break
			}
		}
	}
	j.entries.push(e, j.bound())
	j.trim()
	fns := slices.Clone(j.onRecord)
	j.mu.Unlock()
	if j.saver != nil {
		j.saver.Trigger()
	}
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
// The trimmed history is saved with the next Record, not by this call.
// n must be positive: zero or less panics (there is no unbounded history,
// and no call to restore MaxEntries; SetMaxEntries(MaxEntries) does).
func (j *Journal) SetMaxEntries(n int) {
	if n < 1 {
		panic(fmt.Sprintf("journal: SetMaxEntries(%d): the bound must be positive", n))
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	j.max = n
	j.trim()
}

// bound is the most entries kept.
func (j *Journal) bound() int { return cmp.Or(j.max, MaxEntries) }

// trim drops entries past the bounds. Called with mu held.
func (j *Journal) trim() {
	cut := max(0, j.entries.len()-j.bound())
	oldest := j.now().Add(-MaxAge)
	for cut < j.entries.len() && j.entries.at(cut).At.Before(oldest) {
		cut++
	}
	if cut > 0 {
		j.entries.dropFront(cut)
	}
}

// Entries returns the history, oldest first, without entries that have
// aged out.
func (j *Journal) Entries() []Entry {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.trim()
	return j.entries.from(0)
}

// After returns the entries recorded at t or later, oldest first: the
// recent end of the history, found from the newest back, without copying
// the rest.
func (j *Journal) After(t time.Time) []Entry {
	j.mu.Lock()
	defer j.mu.Unlock()
	i := j.entries.len()
	for i > 0 && !j.entries.at(i-1).At.Before(t) {
		i--
	}
	return j.entries.from(i)
}

// Backward calls fn with each entry, newest first, until it returns false.
// fn runs with the journal's lock held, so it must not use the journal.
func (j *Journal) Backward(fn func(Entry) bool) {
	j.mu.Lock()
	defer j.mu.Unlock()
	for i := j.entries.len() - 1; i >= 0; i-- {
		if !fn(*j.entries.at(i)) {
			return
		}
	}
}

// Since returns the entries after seq, oldest first.
func (j *Journal) Since(seq uint64) []Entry {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.trim()
	i := sort.Search(j.entries.len(), func(i int) bool { return j.entries.at(i).Seq > seq })
	return j.entries.from(i)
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

// marshal copies the history under the lock and encodes it outside, so a
// Record (perhaps on the frame loop) never waits for the encoding.
func (j *Journal) marshal() ([]byte, error) {
	j.mu.Lock()
	j.trim()
	f := file{Schema: SchemaVersion, Next: j.next, Entries: j.entries.from(0)}
	j.mu.Unlock()
	if f.Entries == nil {
		f.Entries = []Entry{}
	}
	return json.MarshalIndent(f, "", "  ")
}

func (j *Journal) save() error {
	data, err := j.marshal()
	if err != nil {
		return err
	}
	return j.store.Write(File, data)
}

// Flush writes pending changes now, waiting for a save already under way.
func (j *Journal) Flush() error {
	if j.saver == nil {
		return nil
	}
	return j.saver.Flush()
}

// Settle waits until no save of the history's is armed or running (see
// storage.Saver.Settle: the callbacks' work is done, though their
// goroutines may not have exited yet). Tests call it after Flush to read
// a settled state.
func (j *Journal) Settle() {
	if j.saver != nil {
		j.saver.Settle()
	}
}

// Close writes pending changes.
func (j *Journal) Close() error {
	if j.saver == nil {
		return nil
	}
	return j.saver.Close()
}
