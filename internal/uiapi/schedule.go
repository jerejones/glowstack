// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math/rand/v2"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// Looks that start themselves (slice E8; decisions E8.1 to E8.9 in
// docs/architecture.md). The schedule is schedule.json in the data
// folder, read strictly at the start and at each reload. Its times are
// internal/schedule's; this file runs them.
//
// The runner (schedRun) wakes at the next start, and at least every
// schedWake, and ticks (schedTick) at the app's clock, which a test
// drives. A tick puts on each run whose start fell after the last tick and
// no later than now, and no more than schedGrace ago: one more than that
// late (the clock jumped, the machine slept) is missed, never made up.
// The first tick of a run of Glowstack counts from its start, so a start
// while it was down is missed, and nothing lights after a restart until
// its time. A run is put on at most once in a run of Glowstack, whatever
// the clock does.
//
// A run goes on through the command transaction like a person's look,
// with no session, as the schedule (journal.ScheduleOf): the deadline at
// the write, the history, the hub, the marks of every screen's undo. It
// is one command per run, in order of start and then of the schedule's
// order, each applied when it arrives: nothing waits for it and it waits
// for nothing but the command lock. It puts the look on top, for the run
// as a lifetime with an end (Until), so the stack ends it like any timed
// look, and Layer.Timed makes that end the schedule's in the history.
//
// The schedule's own commands (schedule.save, switch, remove, locate)
// change only schedule.json: one replace, the deadline checked last
// before it (storage.Replacer), a hand edit since it was read refused.
// They run outside the house transaction, under the data gate (decision
// 25; schedState), and each is a step of the screen's undo with a sticky
// mark (decision 18): another source's change to the same timed look, or
// to where the house is, marks it.

// topicSchedule is the schedule topic, sent only to screens that watch it.
const topicSchedule = "schedule"

// schedGrace is how late a start may be put on: within its minute.
const schedGrace = time.Minute

// schedWake is the longest the runner sleeps, so a clock set forward or
// back is noticed within it.
const schedWake = 30 * time.Second

// schedState is the schedule: the file as last read or written, and what
// this run of Glowstack did with it (decisions E8.9 and 25).
//
// The order of the locks is: the command lock, the data gate
// (App.LockData), the dimmers', the stack's, mu, then markMu. Each is
// taken only after the ones before it.
//
//   - The data gate serializes everything that reads or writes
//     schedule.json: the schedule's commands (do holds it for the whole of
//     a schedule command, undo included, from reading the published
//     document, through its file work and its publication, to the
//     registration of its undo item's mark, and lets it go before anyone
//     is told), and every reload and the mount (loadSchedule takes the
//     gate's proof, app.Held). So a reload comes wholly before or wholly
//     after a write and its mark, and under the gate what is published is
//     what the file holds.
//   - mu is the publication lock. It guards the published document, the
//     bytes it was read from, its error, the site worked out with it (the
//     location and zone, published with the document so the two are never
//     from different moments), the generation, and the runner's
//     bookkeeping (since, fired, missed, timedLooks). It is held for memory
//     work only, never across a file read, write or sync, and nothing but
//     markMu is taken under it. The frame loop's history listener and a due
//     start holding the house's locks take it, and so wait on memory, never
//     on a disk.
//   - gen goes up with every publication that changes what the schedule
//     says (a write, or a reload that changed a timed look, the location or
//     the zone). A due start reads it with the published document and is
//     refused at its commit if it moved.
type schedState struct {
	mu sync.Mutex
	// contended, when set (tests), is told each time a caller finds mu
	// held and waits for it (lock).
	contended atomic.Pointer[func()]
	// doc is schedule.json as published; read its bytes (nil: no file),
	// for the replace's comparison; err why it does not load.
	doc  schedule.Doc
	read []byte
	err  error
	// site is where the house is and its zone, as published with doc;
	// siteFrom whose the location is ("here", "config" or ""); siteKey
	// the two as a key, to tell when a reload moved them.
	site     schedule.Site
	siteFrom string
	siteKey  string
	// gen is the generation (written under mu, read anywhere).
	gen atomic.Uint64
	// boot is when this run of Glowstack began; since is the moment the
	// runner has ticked through.
	boot, since time.Time
	// fired are the runs this boot put on (their look's id), missed the
	// ones it did not (why), by runKey; both let go of a run a week old.
	fired  map[string]runNote
	missed map[string]runNote
	// timedLooks are the looks on the house a run put on, so a change to
	// one marks the topic; a look no longer on is let go at the next tick.
	timedLooks map[string]bool
	// tick holds one tick at a time, from working out its runs to putting
	// the last on, so the runner's tick and a test's never interleave. It
	// is taken before the command lock, and only by a tick.
	tick sync.Mutex
	// timers are the runner's: the app clock's, taken at the mount (as
	// the hub takes its own), so nothing set on the ui later reaches it.
	timers clock.Timers
}

// schedView is the published schedule, as one reading of it.
type schedView struct {
	doc  schedule.Doc
	read []byte
	err  error
	site schedule.Site
	from string
	gen  uint64
}

// published is the schedule as published now: memory only.
func (u *ui) published() schedView {
	st := &u.sched
	st.lock()
	defer st.mu.Unlock()
	return schedView{doc: st.doc.Clone(), read: st.read, err: st.err, site: st.site, from: st.siteFrom, gen: st.gen.Load()}
}

// publish makes doc, read from (or written as) read with err, the
// schedule, with its site worked out now. Called with mu held.
func (st *schedState) publish(doc schedule.Doc, read []byte, err error, site schedule.Site, from string) {
	st.doc, st.read, st.err = doc, read, err
	st.site, st.siteFrom, st.siteKey = site, from, siteKey(site)
}

// runNote is what came of a run this boot: its start, and the look it put
// on or why it did not go on.
type runNote struct {
	start time.Time
	said  string
}

// lock takes mu, telling contended first when it must wait.
func (st *schedState) lock() {
	if st.mu.TryLock() {
		return
	}
	if f := st.contended.Load(); f != nil {
		(*f)()
	}
	st.mu.Lock()
}

// runKey names one run of a timed look.
func runKey(id string, start time.Time) string { return id + "@" + start.UTC().Format(time.RFC3339) }

// loadSchedule reads schedule.json at the mount and at each reload
// (App.OnReloadHeld), with the data gate held (h), as every read of a kept
// file is (the build's decision 25). A missing file is an
// empty schedule; one that does not load is kept as its error, runs
// nothing, and is never written over. The file is read without mu; what
// was read is then published under it, with its site. A reload that
// changed a timed look, or where the house is or its zone (the file's or
// the config's), marks every screen's undo items on it (decision 18) and
// moves the generation, in the same hold of mu as the publication.
func (u *ui) loadSchedule(h app.Held, reload bool) {
	if hook := u.hooks.schedReading.Load(); hook != nil {
		(*hook)()
	}
	doc, read := schedule.Doc{Schema: schedule.SchemaVersion, Entries: []schedule.Entry{}}, []byte(nil)
	data, err := h.Read(schedule.File)
	switch {
	case storage.IsNotExist(err):
		err = nil
	case err != nil:
		u.log.Warn("reading "+schedule.File+"; no timed look runs until it reads", "err", err)
	default:
		d, derr := schedule.Decode(data)
		if derr != nil {
			err = derr
			u.log.Warn(schedule.File+" doesn't load; no timed look runs until it is fixed and the config reloaded", "err", err)
			break
		}
		doc, read = d, data
	}
	site, from := u.siteOf(doc)
	st := &u.sched
	st.lock()
	defer st.mu.Unlock()
	was, wasErr, wasKey := st.doc, st.err, st.siteKey
	st.publish(doc, read, err, site, from)
	if !reload {
		return
	}
	things := changedTimed(was, doc)
	if st.siteKey != wasKey {
		things = append(things, "location")
	}
	if len(things) == 0 && (wasErr == nil) == (err == nil) {
		return
	}
	st.gen.Add(1)
	if len(things) > 0 {
		u.marks.touched(touch{by: journal.Reload, what: "schedule", words: "read schedule.json again"}, things)
	}
}

// siteKey is where the house is and its zone, as a key.
func siteKey(s schedule.Site) string {
	if s.Where == nil {
		return "|" + s.Zone.String()
	}
	return fmt.Sprintf("%v|%v|%s", s.Where.Latitude, s.Where.Longitude, s.Zone.String())
}

// changedTimed are the things of the timed looks that differ between two
// documents: each one added, removed or changed in any way.
func changedTimed(a, b schedule.Doc) []string {
	ids := map[string]bool{}
	for _, e := range a.Entries {
		ids[e.ID] = true
	}
	for _, e := range b.Entries {
		ids[e.ID] = true
	}
	var out []string
	for _, id := range slices.Sorted(maps.Keys(ids)) {
		x, i := a.Find(id)
		y, j := b.Find(id)
		if i < 0 || j < 0 || x.Rev() != y.Rev() || x.Order != y.Order {
			out = append(out, "timed:"+id)
		}
	}
	return out
}

// startSchedule is called at the mount, once the hub is made (the
// schedule was read before it, so its first topic is the schedule as
// read): the runner's count started now, and the listeners.
func (u *ui) startSchedule() {
	st := &u.sched
	st.timers = u.timers
	now := u.app.Clock.Now()
	st.boot, st.since = now, now
	st.fired, st.missed, st.timedLooks = map[string]runNote{}, map[string]runNote{}, map[string]bool{}
	for _, l := range u.app.Stack.List() {
		if l.Timed != nil {
			st.timedLooks[l.ID] = true
		}
	}
	// At every reload, with the data gate held (App.OnReloadHeld); the
	// screens are told once the reload is done.
	u.app.OnReloadHeld(func(h app.Held) { u.loadSchedule(h, true) })
	u.app.OnReload(func() { u.hub.mark(topicSchedule) })
	// A test server's clock moved (clock.Settable, --clock-at with
	// --loopback only): what each timed look is doing is said again for the
	// new time. The runner's timer is armed again by the clock itself.
	if c, ok := u.app.Clock.(interface{ OnSet(func()) }); ok {
		c.OnSet(func() { u.hub.mark(topicSchedule) })
	}
	// Any change to a look a run put on changes that run's status. This
	// runs on the recording goroutine (the frame loop's, for an expiry): it
	// waits on mu, memory only.
	u.app.Journal.OnRecord(func(e journal.Entry) {
		st.lock()
		hit := false
		for _, id := range e.IDs {
			hit = hit || st.timedLooks[id]
		}
		st.mu.Unlock()
		if hit {
			u.hub.mark(topicSchedule)
		}
	})
}

// schedRun is the runner: tick, then sleep on the app clock's timers until
// the next start or schedWake, and again.
func (u *ui) schedRun(ctx context.Context) error {
	wake := make(chan struct{}, 1)
	for {
		now := u.app.Clock.Now()
		u.schedTick(now)
		d := max(min(schedWake, u.nextStart(now).Sub(now)), 10*time.Millisecond)
		t := u.sched.timers.AfterFunc(d, func() {
			select {
			case wake <- struct{}{}:
			default:
			}
		})
		select {
		case <-ctx.Done():
			t.Stop()
			return nil
		case <-wake:
		}
	}
}

// siteOf is what working out a document's times needs: the zone, and
// where the house is (the document's own, else glowstack.yaml's), with
// whose it is. It reads the config as it is now: a schedule's site is
// worked out when it is published, and a reload, which may change the
// config's, publishes again.
func (u *ui) siteOf(doc schedule.Doc) (schedule.Site, string) {
	where, from := doc.Location, "here"
	if where == nil {
		if c := u.app.Current().Config.Settings.Location; c != nil {
			where, from = &schedule.Location{Latitude: c.Latitude, Longitude: c.Longitude, TimeZone: c.TimeZone}, "config"
		} else {
			from = ""
		}
	}
	z, err := where.Zone()
	if err != nil {
		z = time.Local // never: both are checked when read
	}
	return schedule.Site{Zone: z, Where: where}, from
}

// nextStart is the earliest start after now of any timed look that is on.
func (u *ui) nextStart(now time.Time) time.Time {
	v := u.published()
	next := now.Add(schedWake)
	for _, e := range v.doc.Entries {
		if !e.On {
			continue
		}
		if r, ok := e.Next(now.Add(time.Second), v.site); ok && r.Start.Before(next) {
			next = r.Start
		}
	}
	return next
}

// dueRun is a run a tick puts on.
type dueRun struct {
	entry schedule.Entry
	run   schedule.Run
}

// schedTick puts on every run whose start fell after the last tick and
// no later than now, in order of start and then of the schedule's order
// (its key); a run more than schedGrace late is missed. The runs are
// worked out from the published schedule, under mu (memory only), then
// each is put on as its own command without it, and worked out again
// there.
func (u *ui) schedTick(now time.Time) {
	st := &u.sched
	st.tick.Lock()
	defer st.tick.Unlock()
	st.lock()
	since := st.since
	if now.After(st.since) {
		st.since = now
	}
	var due []dueRun
	// Whether a status may have moved: a start, or the end of its
	// minute, passed, or the night changed. Only then is the topic marked,
	// so a tick with nothing to say raises no version.
	moved := false
	if st.err == nil && now.After(since) {
		site := st.site
		// Runs further back than the history keeps are not looked for: a
		// clock that jumps a month is a month of nothing.
		from := since
		if oldest := now.Add(-journal.MaxAge); from.Before(oldest) {
			from = oldest
		}
		for _, e := range st.doc.Entries {
			if !e.On {
				continue
			}
			for d := schedule.DateOf(from.In(site.Zone)).AddDays(-1); !schedule.DateOf(now.In(site.Zone)).AddDays(1).Before(d); d = d.AddDays(1) {
				r, ok := e.RunOn(d, site)
				if ok && !r.Start.IsZero() && r.Start.Add(schedGrace).After(from.Add(-schedGrace)) && !r.Start.After(now) {
					moved = true
				}
				if !ok || !r.Runs || !r.Start.After(from) || r.Start.After(now) || r.Start.Before(e.Armed) {
					continue
				}
				key := runKey(e.ID, r.Start)
				if _, done := st.fired[key]; done {
					continue
				}
				if _, done := st.missed[key]; done {
					continue
				}
				if now.Sub(r.Start) > schedGrace {
					st.missed[key] = runNote{r.Start, fmt.Sprintf("Glowstack didn't get to it until %s", schedule.Words(now.In(site.Zone)))}
					continue
				}
				due = append(due, dueRun{entry: e.Clone(), run: r})
			}
		}
		moved = moved || schedule.NightOf(since, site.Zone).Date != schedule.NightOf(now, site.Zone).Date
	}
	// What a week-old run came to is let go.
	for _, m := range []map[string]runNote{st.fired, st.missed} {
		maps.DeleteFunc(m, func(_ string, n runNote) bool { return n.start.Before(now.Add(-journal.MaxAge)) })
	}
	looks := slices.Collect(maps.Keys(st.timedLooks))
	st.mu.Unlock()
	// And the looks no longer on: the stack is read without mu (the order
	// of the locks, schedState).
	var gone []string
	for _, id := range looks {
		if _, live := u.app.Stack.Get(id); !live {
			gone = append(gone, id)
		}
	}
	if len(gone) > 0 {
		st.lock()
		for _, id := range gone {
			delete(st.timedLooks, id)
		}
		st.mu.Unlock()
	}
	// The schedule's order is its keys': stable on the start.
	slices.SortStableFunc(due, func(a, b dueRun) int { return a.run.Start.Compare(b.run.Start) })
	for _, d := range due {
		u.fire(d)
	}
	if moved {
		u.hub.mark(topicSchedule) // a start passing changes a run's status
	}
}

// schedFireArgs is the run a command puts on: its timed look, and its
// start and end as the tick worked them out.
type schedFireArgs struct {
	entry string
	run   schedule.Run
}

// fireCommand is the command a run is: never in the table, so it can't be
// sent from outside.
var fireCommand = command{run: schedFire}

// errScheduleMoved refuses a run at its commit: the schedule was
// published again since the run was worked out (schedFire), so it is
// worked out again.
var errScheduleMoved = errors.New("the schedule changed while the run went on")

// timedRefusal refuses a run at its commit by the clock then: "early"
// (the clock is before its start) or "late" (past its minute, or at or
// after its end).
type timedRefusal struct{ code, text string }

func (e *timedRefusal) Error() string { return e.text }

// schedTries is how many times a run is worked out again when the
// schedule moves under it.
const schedTries = 3

// fire puts one run on through the command transaction, as the schedule,
// and keeps what came of it. Every attempt carries the one arrival read
// before the first (so a retry never renews the command's deadline) and
// the run's own start and end (so never its minute).
//
//   - moved: worked out again from the published schedule, outside the
//     house's locks, and put on only if it is still the same run;
//   - early (the clock went back): neither fired nor missed, and since
//     goes back to before its start, so the tick finds it again when its
//     time comes (fired stops a second firing);
//   - late, or moved every time: missed, with why;
//   - changed: no longer this run (a later start is the tick's).
func (u *ui) fire(d dueRun) {
	key := runKey(d.entry.ID, d.run.Start)
	arrived := u.clock.ms()
	var reply []byte
	var refused *ErrorDetail
	for range schedTries {
		reply, refused = u.do(context.Background(), "schedule.fire", fireCommand, CommandRequest{}, &schedFireArgs{entry: d.entry.ID, run: d.run}, "",
			journal.ScheduleOf(d.entry.ID), arrived)
		if refused == nil || refused.Code != "moved" {
			break
		}
	}
	id := ""
	if refused == nil {
		var out CommandReply
		_ = json.Unmarshal(reply, &out)
		if len(out.IDs) > 0 {
			id = out.IDs[0]
		}
	}
	// Bookkeeping only under the publication lock: the log is written
	// after it is let go (a logger can wait on its output, and the frame
	// loop's history listener takes this lock).
	missed := false
	st := &u.sched
	st.lock()
	switch {
	case refused == nil:
		st.fired[key] = runNote{d.run.Start, id}
		st.timedLooks[id] = true
	case refused.Code == "changed":
	case refused.Code == "early":
		if !st.since.Before(d.run.Start) {
			st.since = d.run.Start.Add(-time.Nanosecond)
		}
	default:
		st.missed[key] = runNote{d.run.Start, refused.Text}
		missed = true
	}
	st.mu.Unlock()
	if missed {
		u.log.Info("a timed look did not go on", "timed", d.entry.ID, "why", refused.Text)
	}
}

// schedFire is a run's command. Inside the house transaction it works the
// run out again from the published schedule (memory only) and goes on
// only if that is still the run that was due, at the same start and to
// the same end. Its commit check, in the house guard after every wait the
// command makes and with nothing after it that can wait on a disk, is:
// the generation it was worked out from (else moved); then one reading of
// the app's clock: before its start is early, past its minute or at or
// after its end is late. The look's end is the run's own end.
func schedFire(x *run, a any) (CommandReply, *ErrorDetail) {
	f := a.(*schedFireArgs)
	u := x.u
	x.noUndo = true
	v := u.published()
	changed := &ErrorDetail{Code: "changed", Text: "The timed look, or where the house is, changed at its start."}
	e, i := v.doc.Find(f.entry)
	if v.err != nil || i < 0 || !e.On {
		return CommandReply{}, changed
	}
	r, ok := e.RunOn(f.run.Date, v.site)
	if !ok || !r.Runs || !r.Start.Equal(f.run.Start) || !r.End.Equal(f.run.End) || r.Start.Before(e.Armed) {
		return CommandReply{}, changed
	}
	if bad := u.timedProblem(e); bad != "" {
		return CommandReply{}, &ErrorDetail{Code: "cannot_run", Text: bad}
	}
	st, zone := &u.sched, v.site.Zone
	x.check = func() error {
		if st.gen.Load() != v.gen {
			return errScheduleMoved
		}
		switch now := u.app.Clock.Now(); {
		case now.Before(r.Start):
			return &timedRefusal{"early", "Its start, " + schedule.Words(r.Start.In(zone)) + ", has not come"}
		case !now.Before(r.End):
			return &timedRefusal{"late", "Glowstack couldn't put it on until " + schedule.Words(now.In(zone)) + ", when its end, " + schedule.Words(r.End.In(zone)) + ", had come"}
		case now.Sub(r.Start) > schedGrace:
			return &timedRefusal{"late", "Glowstack couldn't put it on until " + schedule.Words(now.In(zone)) + ", past its minute"}
		}
		return nil
	}
	l := stack.Layer{Owner: ownerOf(x.by), Preset: e.Look, Seed: rand.Uint64() | 1,
		Lifetime: stack.Lifetime{Until: r.End}, Timed: &stack.Timed{Entry: e.ID, Starts: r.Start, Ends: r.End}}
	if e.Brightness != nil {
		l.Params = map[string]any{"brightness": *e.Brightness}
	}
	l.SetPlace(u.expand([]string{e.Place}), nil)
	put, err := x.h.Stack.Push(x.by, l)
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	return CommandReply{IDs: []string{put.ID}, Text: u.app.StackText(x.by, journal.PutOn, put)}, nil
}

// timedProblem is why a timed look can't go on now: its look is not in
// the library, or its place is gone; "" when it can.
func (u *ui) timedProblem(e schedule.Entry) string {
	cfg := u.app.Current()
	if _, ok := cfg.Config.Preset(e.Look); !ok {
		return "Its look, " + e.Look + ", is not in the library"
	}
	for _, id := range u.expand([]string{e.Place}) {
		if _, ok := cfg.Layout.Area(id); !ok || id == "" {
			return "Its place, " + e.Place + ", is not in the config"
		}
	}
	return ""
}

// The commands.

// timedItem is a step's change to the schedule: one timed look (key
// "timed/<id>", an Entry or nil for none) or where the house is
// ("location", a Location or nil), before and after.
type timedItem struct {
	key           string
	before, after any
	text          string
}

func (t *timedItem) things() []string {
	if t.key == "location" {
		return []string{"location"}
	}
	return []string{"timed:" + strings.TrimPrefix(t.key, "timed/")}
}

// schedCommands are the schedule.* commands, added to the table.
func schedCommands() map[string]command {
	return map[string]command{
		"schedule.save":   {args: func() any { return &ScheduleSave{} }, run: scheduleSave, sched: true},
		"schedule.switch": {args: func() any { return &ScheduleSwitch{} }, run: scheduleSwitch, sched: true},
		"schedule.remove": {args: func() any { return &ScheduleRemove{} }, run: scheduleRemove, sched: true},
		"schedule.locate": {args: func() any { return &ScheduleLocate{} }, run: scheduleLocate, sched: true},
	}
}

// errScheduleUnreadable refuses a change while schedule.json does not load.
func scheduleUnreadable(err error) *ErrorDetail {
	return &ErrorDetail{Code: "schedule_unreadable", Text: "schedule.json doesn't load (" + err.Error() + "), so it isn't written over.",
		Fix: "Fix schedule.json in the data folder, then reload the config."}
}

// toEntry is a draft as an entry, with its id, order key, switch and
// arming.
func toEntry(id string, order int64, d TimedLookDraft, on bool, armed time.Time) schedule.Entry {
	e := schedule.Entry{ID: id, Order: order, Look: d.Look, Place: d.Place, Days: slices.Clone(d.Days), On: on, Armed: armed,
		Start: schedule.Start{At: d.Start.At}, End: schedule.End{At: d.End.At, For: d.End.For}}
	if d.Start.Sunset != nil {
		o := *d.Start.Sunset
		e.Start.Sunset = &o
	}
	if d.Brightness != nil {
		b := *d.Brightness
		e.Brightness = &b
	}
	if e.Days == nil {
		e.Days = []string{}
	}
	return e
}

// draftOf is an entry as a draft.
func draftOf(e schedule.Entry) TimedLookDraft {
	return TimedLookDraft{Look: e.Look, Place: e.Place, Start: TimedStart{At: e.Start.At, Sunset: e.Start.Sunset},
		End: TimedEnd{At: e.End.At, For: e.End.For}, Days: slices.Clone(e.Days), Brightness: e.Brightness}
}

// draftProblems is what is wrong with an entry: its own problems, and
// whether its look and place exist.
func (u *ui) draftProblems(e schedule.Entry) []string {
	bad := e.Check()
	if e.Look != "" && e.Place != "" {
		if p := u.timedProblem(e); p != "" {
			bad = append(bad, p)
		}
	}
	return bad
}

// expectRev refuses a screen's change to a timed look it did not name the
// version of, or whose version moved (decision 19). Without a session the
// version is optional.
func (x *run) expectRev(e schedule.Entry, expect string) *ErrorDetail {
	switch {
	case expect == "" && x.s != nil:
		return &ErrorDetail{Code: "bad_request", Text: "A change to a timed look must say which version it was made to (expect: its rev)."}
	case expect != "" && expect != e.Rev():
		return &ErrorDetail{Code: "changed", Text: "That timed look was changed before your change arrived, so nothing was changed.",
			Fix: "Check it as it is now, and change it again."}
	}
	return nil
}

// timedName is a timed look in words: "the timed Aurora on Porch".
func (u *ui) timedName(e schedule.Entry) string {
	return "the timed " + u.app.LookName(stack.Layer{Preset: e.Look}) + " on " + u.app.PlaceWord(e.Place)
}

// timedText is a timed look's sentence: "Put Aurora on Porch at sunset
// until 11:00 pm".
func (u *ui) timedText(e schedule.Entry) string {
	return fmt.Sprintf("Put %s on %s %s %s", u.app.LookName(stack.Layer{Preset: e.Look}), u.app.PlaceWord(e.Place), e.StartWords(), e.EndWords())
}

// errNotValid is the code of a change refused because the schedule it
// would leave does not load.
const errNotValid = "not_valid"

// schedChange makes the schedule next, at the command's deadline or not at
// all, records each item for undo and marks every other screen's items it
// overlaps. It is the one way the schedule is written (the marking point
// for schedule.json). Called with the command lock and the data gate held
// (do takes the gate for a schedule command), so what is published is
// what the file holds and nobody else can publish until the gate goes.
// In order: what it replaces is read from the published schedule; the
// whole document it would leave is read as the loader reads it, and one
// Glowstack can't load is refused; then one Keep (app.Held.Keep, the
// shared piece every kept file is written through): the file replaced
// (the deadline, then decision 16's comparison, then the rename) with no
// lock but the gate held; then, under mu, memory only, the new schedule
// published and the items of other screens it overlaps marked; then the
// command's own undo item registered, still under the gate.
func (x *run) schedChange(next schedule.Doc, items []timedItem, text string, ids []string) *ErrorDetail {
	u := x.u
	st := &u.sched
	if hook := u.hooks.schedWriting.Load(); hook != nil {
		(*hook)()
	}
	v := u.published()
	if v.err != nil {
		return scheduleUnreadable(v.err)
	}
	if _, ok := u.app.Store.(storage.Replacer); !ok {
		return &ErrorDetail{Code: "no_data", Text: "Glowstack was started without a data folder, so a schedule can't be kept.", Fix: "Start it with --data."}
	}
	// The keys and ids of the timed looks it replaces stay given, so one
	// this change removes is never given to another while an undo may
	// bring it back.
	for _, e := range append(v.doc.Entries, next.Entries...) {
		next.OrderMark = max(next.OrderMark, e.Order, idSerial(e.ID))
	}
	data := schedule.Encode(next)
	if _, err := schedule.Decode(data); err != nil {
		return &ErrorDetail{Code: errNotValid, Text: "That would leave a schedule Glowstack can't load (" + strings.TrimPrefix(err.Error(), schedule.File+": ") + "), so nothing changed."}
	}
	site, from := u.siteOf(next)
	var things []string
	n := len(x.undo)
	x.did = didText(x.by, text) // its step's words, before it registers
	for _, it := range items {
		things = append(things, it.things()...)
		x.undo = append(x.undo, undoItem{timed: &it})
	}
	// Published under mu, memory only, with the other screens' items it
	// overlaps marked in the same hold; then this command's own item is
	// registered (x.register), with the gate still held (Keep).
	publish := func() {
		st.lock()
		st.publish(next, data, nil, site, from)
		st.gen.Add(1)
		u.marks.touched(touch{by: x.by, what: "schedule", words: names.LowerFirst(text)}, things)
		st.mu.Unlock()
	}
	after, err := x.held.Keep(schedule.File, v.read, data, x.guard, publish, x.register)
	if err != nil {
		x.undo = x.undo[:n]
	}
	switch {
	case errors.Is(err, errTooLate):
		return &errLateAtChange
	case errors.Is(err, storage.ErrChanged):
		return &ErrorDetail{Code: "schedule_changed", Text: "schedule.json was changed by hand since Glowstack read it, so it wasn't written over.",
			Fix: "Reload the config to read it, then try again."}
	case err != nil:
		return &ErrorDetail{Code: "not_saved", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed."}
	}
	// Replaced: the commit. Nothing from here fails it.
	if after != nil {
		u.log.Warn(schedule.File+" was replaced, but not all of it was kept safe", "problem", after)
	}
	by := x.by
	x.told = func() {
		u.app.Journal.Record(journal.Entry{By: by, What: journal.Timed, IDs: ids, Text: by.Name() + " " + names.LowerFirst(text)})
	}
	return nil
}

// current is the published schedule, a copy, or why it can't be changed.
// Under the data gate it is what the file holds.
func (x *run) current() (schedule.Doc, *ErrorDetail) {
	v := x.u.published()
	if v.err != nil {
		return schedule.Doc{}, scheduleUnreadable(v.err)
	}
	return v.doc, nil
}

// newTimed gives a new timed look its order key and its id, "t" and the
// same key: a serial never given before (schedule.Doc.NextOrder), so a
// removed timed look's id, like its key, is never given to another while
// an undo or the history may still name it. A key whose id a timed look
// already has (one written by hand) is passed over.
func newTimed(doc *schedule.Doc) (id string, order int64) {
	for {
		order = doc.NextOrder()
		id = fmt.Sprintf("t%d", order)
		if _, i := doc.Find(id); i < 0 {
			return id, order
		}
	}
}

// idSerial is the serial in a generated id ("t12" is 12), 0 for another.
func idSerial(id string) int64 {
	n, err := strconv.ParseInt(strings.TrimPrefix(id, "t"), 10, 64)
	if err != nil || !strings.HasPrefix(id, "t") || n < 0 {
		return 0
	}
	return n
}

func entryValue(e schedule.Entry, ok bool) any {
	if !ok {
		return (*schedule.Entry)(nil)
	}
	c := e.Clone()
	return &c
}

// scheduleSave is schedule.save.
func scheduleSave(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ScheduleSave)
	doc, bad := x.current()
	if bad != nil {
		return CommandReply{}, bad
	}
	now := x.u.app.Clock.Now()
	var e schedule.Entry
	var was any = (*schedule.Entry)(nil)
	i := -1
	if c.Timed == "" {
		if len(doc.Entries) >= schedule.MaxEntries {
			return CommandReply{}, &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("A schedule holds at most %d timed looks.", schedule.MaxEntries)}
		}
		on := c.On == nil || *c.On
		id, order := newTimed(&doc)
		e = toEntry(id, order, c.Draft, on, now)
	} else {
		var cur schedule.Entry
		if cur, i = doc.Find(c.Timed); i < 0 {
			return CommandReply{}, &ErrorDetail{Code: "gone", Text: "That timed look isn't in the schedule any more."}
		}
		if bad := x.expectRev(cur, c.Expect); bad != nil {
			return CommandReply{}, bad
		}
		was = entryValue(cur, true)
		e = toEntry(cur.ID, cur.Order, c.Draft, cur.On, now)
	}
	if problems := x.u.draftProblems(e); len(problems) > 0 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: strings.Join(problems, ". ") + "."}
	}
	if i < 0 {
		doc.Insert(e)
	} else {
		doc.Entries[i] = e
	}
	what := "Added " + x.u.timedName(e)
	undoText := "Remove " + x.u.timedName(e)
	if i >= 0 {
		what, undoText = "Changed "+x.u.timedName(e), "Put "+x.u.timedName(e)+" back as it was"
	}
	if bad := x.schedChange(doc, []timedItem{{key: "timed/" + e.ID, before: was, after: entryValue(e, true), text: undoText}}, what, []string{e.ID}); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{e.ID}, Text: what + ". " + x.u.firstRuns(doc, e), Wrote: &Wrote{Rev: e.Rev()}}, nil
}

// firstRuns says when a timed look first runs: "First runs Fri at 5:32
// pm", or why it does not, for the document doc (worked out with the
// config as it is now: under the data gate, as it will be published).
func (u *ui) firstRuns(doc schedule.Doc, e schedule.Entry) string {
	site, _ := u.siteOf(doc)
	if !e.On {
		return "It is switched off"
	}
	if e.Start.Sunset != nil && site.Where == nil {
		return "It waits: " + schedule.NoLocation
	}
	r, ok := e.Next(e.Armed, site)
	if !ok {
		return "It does not run in the next year"
	}
	return "First runs " + u.dayWords(r.Start, e.Armed, site.Zone)
}

// dayWords is a moment as a person reads it from now: "at 5:32 pm" on the
// same calendar day, "Fri at 5:32 pm" within a week, "Nov 20 at 5:32 pm"
// later.
func (u *ui) dayWords(t, now time.Time, z *time.Location) string {
	at := schedule.Words(t.In(z))
	switch d := schedule.DateOf(t.In(z)); {
	case d == schedule.DateOf(now.In(z)):
		return "at " + at
	case d.Before(schedule.DateOf(now.In(z)).AddDays(7)):
		return t.In(z).Format("Mon") + " at " + at
	default:
		return d.Words() + " at " + at
	}
}

// scheduleSwitch is schedule.switch.
func scheduleSwitch(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ScheduleSwitch)
	doc, bad := x.current()
	if bad != nil {
		return CommandReply{}, bad
	}
	cur, i := doc.Find(c.Timed)
	if i < 0 {
		return CommandReply{}, &ErrorDetail{Code: "gone", Text: "That timed look isn't in the schedule any more."}
	}
	if bad := x.expectRev(cur, c.Expect); bad != nil {
		return CommandReply{}, bad
	}
	if cur.On == c.On {
		return CommandReply{IDs: []string{cur.ID}, Text: "It was already switched " + onOff(c.On)}, nil
	}
	e := cur.Clone()
	e.On = c.On
	if c.On {
		e.Armed = x.u.app.Clock.Now()
	}
	doc.Entries[i] = e
	what := "Switched " + x.u.timedName(e) + " " + onOff(c.On)
	undo := "Switch " + x.u.timedName(e) + " back " + onOff(!c.On)
	if bad := x.schedChange(doc, []timedItem{{key: "timed/" + e.ID, before: entryValue(cur, true), after: entryValue(e, true), text: undo}}, what, []string{e.ID}); bad != nil {
		return CommandReply{}, bad
	}
	text := what + ". Nothing on the house was changed"
	if c.On {
		text = what + ". " + x.u.firstRuns(doc, e)
	}
	return CommandReply{IDs: []string{e.ID}, Text: text}, nil
}

func onOff(on bool) string {
	if on {
		return "on"
	}
	return "off"
}

// scheduleRemove is schedule.remove.
func scheduleRemove(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ScheduleRemove)
	doc, bad := x.current()
	if bad != nil {
		return CommandReply{}, bad
	}
	cur, i := doc.Find(c.Timed)
	if i < 0 {
		return CommandReply{}, &ErrorDetail{Code: "gone", Text: "That timed look isn't in the schedule any more."}
	}
	if bad := x.expectRev(cur, c.Expect); bad != nil {
		return CommandReply{}, bad
	}
	doc.Entries = slices.Delete(doc.Entries, i, i+1)
	what := "Removed " + x.u.timedName(cur)
	if bad := x.schedChange(doc, []timedItem{{key: "timed/" + cur.ID, before: entryValue(cur, true), after: entryValue(cur, false),
		text: "Bring back " + x.u.timedName(cur)}}, what, []string{cur.ID}); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{cur.ID}, Text: what + ". Nothing on the house was changed"}, nil
}

// scheduleLocate is schedule.locate.
func scheduleLocate(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ScheduleLocate)
	doc, bad := x.current()
	if bad != nil {
		return CommandReply{}, bad
	}
	if c.Expect != nil {
		var here *SiteLocation
		if w := x.u.published().site.Where; w != nil {
			here = &SiteLocation{Latitude: w.Latitude, Longitude: w.Longitude, TimeZone: w.TimeZone}
		}
		shown := c.Expect.Location
		if (here == nil) != (shown == nil) || (here != nil && *here != *shown) {
			return CommandReply{}, &ErrorDetail{Code: "changed", Text: "Where the house is was changed on another screen since this screen showed it, so nothing was changed.",
				Fix: "Look at it again, and save again if you still want it."}
		}
	}
	var next *schedule.Location
	if c.Location != nil {
		next = &schedule.Location{Latitude: c.Location.Latitude, Longitude: c.Location.Longitude, TimeZone: c.Location.TimeZone}
		if err := next.Check(); err != nil {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: upperFirst(err.Error()) + "."}
		}
	}
	if (doc.Location == nil && next == nil) || (doc.Location != nil && next != nil && *doc.Location == *next) {
		return CommandReply{IDs: []string{}, Text: "That is already where the house is", Wrote: &Wrote{Location: x.u.shownLocation(doc)}}, nil
	}
	was := doc.Location
	doc.Location = next
	what, undo := "Set where the house is", "Set where the house is back as it was"
	if next == nil {
		what = "Forgot where the house is"
	}
	if was == nil {
		undo = "Forget where the house is"
	}
	if bad := x.schedChange(doc, []timedItem{{key: "location", before: was, after: next, text: undo}}, what, []string{}); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Text: what, Wrote: &Wrote{Location: x.u.shownLocation(doc)}}, nil
}

// shownLocation is where the house is with the schedule document doc, as
// the schedule's topic shows it: its own location, else the config's
// (FX5c review 4, S1); nil for nowhere.
func (u *ui) shownLocation(doc schedule.Doc) *SiteLocation {
	site, _ := u.siteOf(doc)
	w := site.Where
	if w == nil {
		return nil
	}
	return &SiteLocation{Latitude: w.Latitude, Longitude: w.Longitude, TimeZone: w.TimeZone}
}

// scheduleUndo is undo of a step of schedule changes: each timed look and
// the location put back as they were before the step, as one write. It
// asks first when another source has changed any of them since (the
// item's mark, decision 18). A timed look brought back switched on is
// armed from now: a start while it was off or gone is not missed.
func scheduleUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	// The command path holds the data gate from here to the registration
	// of the marks (do): a reload, which needs the gate, and its marking
	// come wholly before (and are asked about) or after.
	x.noUndo = true
	step, text, bad := x.judgeStep(a, "Undo puts back what you changed as it was before.")
	if bad != nil {
		return CommandReply{}, bad
	}
	w := x.words()
	doc, bad := x.current()
	if bad != nil {
		return CommandReply{}, bad
	}
	now := x.u.app.Clock.Now()
	var items []timedItem
	var inv []undoItem // what it replaced: the step that takes it back (decision 33)
	ids := []string{}
	for _, it := range slices.Backward(step.items) {
		t := it.timed
		if t.key == "location" {
			was, _ := t.before.(*schedule.Location)
			if !sameLocation(doc.Location, was) {
				items = append(items, timedItem{key: "location", before: doc.Location, after: was})
				inv = append(inv, undoItem{timed: &timedItem{key: "location", before: doc.Location, after: was, text: t.text}})
				doc.Location = was
			}
			continue
		}
		id := strings.TrimPrefix(t.key, "timed/")
		cur, i := doc.Find(id)
		was, _ := t.before.(*schedule.Entry)
		var wrote any // what it leaves there: the entry put back, or none
		switch {
		case was == nil && i >= 0:
			doc.Entries = slices.Delete(doc.Entries, i, i+1)
			wrote = (*schedule.Entry)(nil)
		case was != nil:
			back := was.Clone()
			if now, _ := t.after.(*schedule.Entry); now != nil && i >= 0 {
				// Only what the step changed goes back: another hand's
				// change to its other fields stays (as a look's values).
				back = revertFields(cur, *was, *now)
			}
			if back.On {
				back.Armed = now
			}
			if i >= 0 {
				doc.Entries[i] = back
			} else {
				doc.Insert(back) // at its own key: between the same neighbors
			}
			wrote = entryValue(back, true)
		default:
			continue // already gone
		}
		items = append(items, timedItem{key: t.key, before: entryValue(cur, i >= 0)})
		inv = append(inv, undoItem{timed: &timedItem{key: t.key, before: entryValue(cur, i >= 0), after: wrote, text: t.text}})
		ids = append(ids, id)
	}
	x.consume()
	x.inverse(step, text, inv)
	if len(items) == 0 {
		return CommandReply{IDs: ids, Text: w.already}, nil
	}
	said := x.by.Name() + " " + w.verb + ": " + names.LowerFirst(text)
	if bad := x.schedChange(doc, items, w.verb+": "+names.LowerFirst(text), ids); bad != nil {
		x.unconsume()
		x.pushUndo, x.pushRedo = nil, nil
		if bad.Code == errNotValid {
			// Said as what refused it: Undo, or Redo (E-redo review 1, S2).
			return CommandReply{}, &ErrorDetail{Code: "cannot_" + strings.ToLower(w.button), Text: w.button + " would leave a schedule Glowstack can't load (" +
				strings.TrimSuffix(strings.TrimPrefix(bad.Text, "That would leave a schedule Glowstack can't load ("), "), so nothing changed.") +
				"), so nothing was " + w.done + ".", Fix: "Change the timed look as you want it instead."}
		}
		return CommandReply{}, bad
	}
	x.undo = nil // an undo is no step of its own
	return CommandReply{IDs: ids, Text: said}, nil
}

// revertFields is cur with each field the step changed (from before to
// after) put back as it was before.
func revertFields(cur, before, after schedule.Entry) schedule.Entry {
	out := cur.Clone()
	b, a := before.Clone(), after.Clone()
	if b.Look != a.Look {
		out.Look = b.Look
	}
	if b.Place != a.Place {
		out.Place = b.Place
	}
	if !reflect.DeepEqual(b.Start, a.Start) {
		out.Start = b.Start
	}
	if b.End != a.End {
		out.End = b.End
	}
	if !slices.Equal(b.Days, a.Days) {
		out.Days = b.Days
	}
	if !reflect.DeepEqual(b.Brightness, a.Brightness) {
		out.Brightness = b.Brightness
	}
	if b.On != a.On {
		out.On = b.On
	}
	return out
}

func sameLocation(a, b *schedule.Location) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// The topic and the reads.

// scheduleTopic is the schedule topic now.
func (u *ui) scheduleTopic() ScheduleTopic {
	v := u.published()
	doc, loadErr, site, from := v.doc, v.err, v.site, v.from
	now := u.app.Clock.Now()
	zone, zoneFrom := serverZoneName(site.Zone, u.app.Clock.Now())
	out := ScheduleTopic{LocationFrom: from, TimeZone: zone, TimeZoneFrom: zoneFrom, Timed: []TimedLook{}}
	if w := site.Where; w != nil {
		out.Location = &SiteLocation{Latitude: w.Latitude, Longitude: w.Longitude, TimeZone: w.TimeZone}
	}
	if loadErr != nil {
		out.Problem = scheduleUnreadable(loadErr)
	}
	for _, e := range doc.Entries {
		tl := TimedLook{ID: e.ID, Rev: e.Rev(), TimedLookDraft: draftOf(e), On: e.On, Armed: e.Armed,
			LookName: u.app.LookName(stack.Layer{Preset: e.Look}), PlaceName: u.app.PlaceWord(e.Place), Text: u.timedText(e)}
		tl.Problem = u.timedProblem(e)
		if tl.Problem == "" && e.Start.Sunset != nil && site.Where == nil {
			tl.Problem = schedule.NoLocation
		}
		if e.On {
			from := now
			if e.Armed.After(now) {
				from = e.Armed
			}
			if r, ok := e.Next(from, site); ok {
				run := runOf(e, r, "upcoming", site)
				tl.Next = &run
			}
			if r, ok := insideRun(e, site, now); ok {
				run := runOf(e, r, "does_not_run", site)
				tl.Inside = &run
			}
		}
		out.Timed = append(out.Timed, tl)
	}
	entries := u.app.Journal.Entries()
	if len(entries) > 0 {
		at := entries[0].At
		out.RecordFrom = &at
	}
	out.Night = u.night(schedule.NightOf(now, site.Zone).Date, doc, site, now, entries)
	return out
}

// insideRun is the entry's run whose hours hold now and that does not run
// because the entry was armed after its start (runStatus leaves it out of
// the night): saved or switched on inside its own hours. A run starts on
// the day of its start or the day before at most (a length is under a day).
func insideRun(e schedule.Entry, site schedule.Site, now time.Time) (schedule.Run, bool) {
	d := schedule.DateOf(now.In(site.Zone))
	for _, day := range []schedule.Date{d.AddDays(-1), d} {
		r, ok := e.RunOn(day, site)
		if ok && r.Runs && r.Start.Before(e.Armed) && !now.Before(r.Start) && now.Before(r.End) {
			return r, true
		}
	}
	return schedule.Run{}, false
}

// runOf is a run on the wire.
func runOf(e schedule.Entry, r schedule.Run, status string, site schedule.Site) TimedRun {
	out := TimedRun{Timed: e.ID, Date: r.Date.String(), Status: status}
	if !r.Start.IsZero() {
		s, en := r.Start, r.End
		out.Start, out.End = &s, &en
	}
	if !r.Runs {
		out.Why = r.Why
	}
	return out
}

// night is one noon-to-noon day of the schedule. What ran is read from
// the record, whatever has happened to its timed look since: each run a
// timed look put on is the history's put-on with the run's own start and
// end (journal.Entry.Run), and whether the look it put on is on (the
// house topic says whether it shows) or how it came off. What did not run
// and what is to come is worked out from the timed looks as they are now
// (decision E8.7).
func (u *ui) night(d schedule.Date, doc schedule.Doc, site schedule.Site, now time.Time, entries []journal.Entry) ScheduleNight {
	n := schedule.NightFor(d, site.Zone)
	out := ScheduleNight{Date: d.String(), From: n.From, To: n.To, Runs: []TimedRun{}}
	if w := site.Where; w != nil {
		if s, ok := schedule.Sunset(d, w.Latitude, w.Longitude, site.Zone); ok {
			out.Sunset = &s
		}
	}
	st := &u.sched
	st.lock()
	missed := make(map[string]string, len(st.missed))
	for k, v := range st.missed {
		missed[k] = v.said
	}
	boot := st.boot
	st.mu.Unlock()
	ran := map[string]bool{}
	for i, en := range entries {
		if en.What != journal.PutOn || en.By.Kind != journal.KindSchedule || en.Run == nil || len(en.IDs) == 0 ||
			en.Run.Start.Before(n.From) || !en.Run.Start.Before(n.To) {
			continue
		}
		ran[runKey(en.By.Timed, en.Run.Start)] = true
		start, end := en.Run.Start, en.Run.End
		r := TimedRun{Timed: en.By.Timed, Date: schedule.DateOf(start.In(site.Zone)).String(), Start: &start, End: &end, Look: en.IDs[0]}
		r.Status, r.Off = "on", nil
		if _, live := u.app.Stack.Get(r.Look); !live {
			r.Status = "off"
			for _, later := range entries[i+1:] {
				if !slices.Contains(later.IDs, r.Look) {
					continue
				}
				switch later.What {
				case journal.TakeOff, journal.TakeOffAll, journal.Expire, journal.Drop, journal.Reinstate:
					r.Off = &TimedOff{At: later.At, By: u.sessions.source(later.By), What: string(later.What), Text: later.Text}
				}
			}
		}
		out.Runs = append(out.Runs, r)
	}
	out.Automation = automationIn(entries, n.From, n.To, now)
	var oldest time.Time
	if len(entries) > 0 {
		oldest = entries[0].At
	}
	full := len(entries) >= journal.MaxEntries
	for _, e := range doc.Entries {
		for _, r := range e.Runs(n, site) {
			if !r.Start.IsZero() && ran[runKey(e.ID, r.Start)] {
				continue
			}
			if tr, show := runStatus(e, r, site, now, boot, oldest, full, missed); show {
				out.Runs = append(out.Runs, tr)
			}
		}
	}
	return out
}

// automationIn is what the home-automation system did from from to to,
// before now, as the history recorded it (slice W7; the plan's R4): each
// change to the house's looks or a dimmer made through a WLED device, in
// the order recorded, edits included. Nothing here is worked out from
// what was planned or from the house as it is now.
func automationIn(entries []journal.Entry, from, to, now time.Time) []AutomationChange {
	out := []AutomationChange{}
	for _, e := range entries {
		if e.By.Kind != journal.KindAutomation || e.At.Before(from) || !e.At.Before(to) || e.At.After(now) {
			continue
		}
		switch e.What {
		case journal.PutOn, journal.Change, journal.TakeOff, journal.TakeOffAll, journal.PutBack, journal.Dimmer:
		default:
			continue
		}
		c := AutomationChange{At: e.At, What: string(e.What), Text: e.Text, Looks: e.Looks, Level: e.Level} // Looks null when the record has none
		if e.What == journal.Dimmer && len(e.IDs) > 0 {
			c.Zone = e.IDs[0]
		}
		out = append(out, c)
	}
	return out
}

// runStatus is the status of a run nothing recorded going on, from the
// timed look as it is now; false for a run not to show (armed after its
// start).
func runStatus(e schedule.Entry, r schedule.Run, site schedule.Site, now, boot, oldest time.Time, full bool, missed map[string]string) (TimedRun, bool) {
	switch {
	case r.Start.IsZero() && r.Kind == schedule.KindNoLocation:
		return runOf(e, r, "waiting", site), true
	case r.Start.IsZero():
		return runOf(e, r, "does_not_run", site), true
	case !e.On:
		return runOf(e, r, "switched_off", site), true
	case r.Start.Before(e.Armed):
		return TimedRun{}, false
	case !r.Runs:
		return runOf(e, r, "does_not_run", site), true
	}
	out := runOf(e, r, "missed", site)
	at := schedule.Words(r.Start.In(site.Zone))
	why, ok := missed[runKey(e.ID, r.Start)]
	switch {
	case ok:
		out.Why = why
	case !r.Start.Before(now):
		out.Status = "upcoming"
	case r.Start.Before(now.Add(-journal.MaxAge)) || full && r.Start.Before(oldest):
		// The history has let go of that time: whether it went on is not
		// known.
		out.Status, out.Why = "unknown", "The record doesn't go back that far"
	case r.Start.Before(boot):
		// What came of a start before this run of Glowstack is not kept,
		// only what went on: it did not, and why is not known.
		out.Why = fmt.Sprintf("It didn't go on at %s, and why wasn't kept: Glowstack has restarted since", at)
	case now.Sub(r.Start) <= schedGrace:
		out.Status = "upcoming" // its tick is on its way
	default:
		out.Why = "Glowstack didn't get to it in its minute"
	}
	return out, true
}

// scheduleNight is GET schedule/night?date=YYYY-MM-DD: one noon-to-noon
// day of the schedule. A past day is as the history recorded it, which
// keeps a week.
func (u *ui) scheduleNight(w http.ResponseWriter, r *http.Request) {
	d, err := schedule.ParseDate(r.URL.Query().Get("date"))
	if err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: upperFirst(err.Error()) + "."})
		return
	}
	v := u.published()
	_ = httpserver.WriteJSON(w, http.StatusOK, u.night(d, v.doc, v.site, u.app.Clock.Now(), u.app.Journal.Entries()))
}

// scheduleCheck is POST schedule/check: what Save is told before it saves.
func (u *ui) scheduleCheck(w http.ResponseWriter, r *http.Request) {
	var c ScheduleCheck
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&c); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "The check isn't a draft: " + err.Error()})
		return
	}
	v := u.published()
	doc, site := v.doc, v.site
	now := u.app.Clock.Now()
	id, order := newTimed(&doc)
	if c.Timed != "" {
		id = c.Timed
	}
	e := toEntry(id, order, c.Draft, true, now)
	out := ScheduleCheckReply{Problems: u.draftProblems(e), Skips: []TimedSkip{}}
	if out.Problems == nil {
		out.Problems = []string{}
	}
	if len(e.Check()) == 0 {
		out.Text = u.timedText(e)
		if rn, ok := e.Next(now, site); ok {
			run := runOf(e, rn, "upcoming", site)
			run.Timed = c.Timed // "" for a new one, which has no id yet
			out.First = &run
		}
		for _, k := range e.Skips(schedule.DateOf(now.In(site.Zone)), 365, site) {
			out.Skips = append(out.Skips, TimedSkip{From: k.From.String(), To: k.To.String(), Why: k.Why})
		}
	}
	_ = httpserver.WriteJSON(w, http.StatusOK, out)
}
