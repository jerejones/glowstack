// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// Looks that start themselves (slice E8; decisions E8.1 to E8.8 in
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
// They run outside the house transaction, as the library's do, and each is
// a step of the screen's undo with a sticky mark (decision 18): another
// source's change to the same timed look, or to where the house is,
// marks it.

// topicSchedule is the schedule topic, sent only to screens that watch it.
const topicSchedule = "schedule"

// schedGrace is how late a start may be put on: within its minute.
const schedGrace = time.Minute

// schedWake is the longest the runner sleeps, so a clock set forward or
// back is noticed within it.
const schedWake = 30 * time.Second

// schedState is the schedule: the file as read, and what this run of
// Glowstack did with it. mu is taken after the command lock, never
// before it.
type schedState struct {
	mu sync.Mutex
	// doc is schedule.json as last read or written; read its bytes (nil:
	// no file), for the replace's comparison; err why it does not load.
	doc  schedule.Doc
	read []byte
	err  error
	// boot is when this run of Glowstack began; since is the moment the
	// runner has ticked through.
	boot, since time.Time
	// fired are the runs this boot put on (their look's id), missed the
	// ones it did not, with why, by runKey.
	fired  map[string]string
	missed map[string]string
	// timedLooks are the looks on the house a run put on, so a change to
	// one marks the topic.
	timedLooks map[string]bool
}

// runKey names one run of a timed look.
func runKey(id string, start time.Time) string { return id + "@" + start.UTC().Format(time.RFC3339) }

// loadSchedule reads schedule.json. A missing file is an empty schedule;
// one that does not load is kept as its error, runs nothing, and is never
// written over.
func (u *ui) loadSchedule() {
	st := &u.sched
	st.mu.Lock()
	defer st.mu.Unlock()
	st.doc, st.read, st.err = schedule.Doc{Schema: schedule.SchemaVersion, Entries: []schedule.Entry{}}, nil, nil
	data, err := u.app.Store.Read(schedule.File)
	if storage.IsNotExist(err) {
		return
	}
	if err != nil {
		st.err = err
		u.log.Warn("reading "+schedule.File+"; no timed look runs until it reads", "err", err)
		return
	}
	doc, err := schedule.Decode(data)
	if err != nil {
		st.err = err
		u.log.Warn(schedule.File+" doesn't load; no timed look runs until it is fixed and the config reloaded", "err", err)
		return
	}
	st.doc, st.read = doc, data
}

// startSchedule is called at the mount: the schedule read, and the
// runner's count started now.
func (u *ui) startSchedule() {
	u.loadSchedule()
	st := &u.sched
	now := u.app.Clock.Now()
	st.boot, st.since = now, now
	st.fired, st.missed, st.timedLooks = map[string]string{}, map[string]string{}, map[string]bool{}
	for _, l := range u.app.Stack.List() {
		if l.Timed != nil {
			st.timedLooks[l.ID] = true
		}
	}
	// A reload reads schedule.json again (a hand edit is taken then).
	u.app.OnReload(func() {
		u.loadSchedule()
		u.hub.mark(topicSchedule)
	})
	// Any change to a look a run put on changes that run's status.
	u.app.Journal.OnRecord(func(e journal.Entry) {
		st.mu.Lock()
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

// schedSleep, when set (tests), replaces the runner's sleep: the test
// ticks the schedule itself, at its own clock.
var schedSleep func(ctx context.Context, d time.Duration) bool

// schedRun is the runner: tick, sleep until the next start or schedWake,
// and again.
func (u *ui) schedRun(ctx context.Context) error {
	for {
		now := u.app.Clock.Now()
		u.schedTick(now)
		d := min(schedWake, max(u.nextStart(now).Sub(now), 0))
		if !u.schedSleep(ctx, d) {
			return nil
		}
	}
}

func (u *ui) schedSleep(ctx context.Context, d time.Duration) bool {
	if schedSleep != nil {
		return schedSleep(ctx, d)
	}
	t := time.NewTimer(max(d, 10*time.Millisecond))
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// site is what working out the schedule's times needs: the zone, and
// where the house is (the schedule's own, else glowstack.yaml's), with
// whose it is. Called with st.mu held.
func (u *ui) site(doc schedule.Doc) (schedule.Site, string) {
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
	st := &u.sched
	st.mu.Lock()
	defer st.mu.Unlock()
	site, _ := u.site(st.doc)
	next := now.Add(schedWake)
	for _, e := range st.doc.Entries {
		if !e.On {
			continue
		}
		if r, ok := e.Next(now.Add(time.Second), site); ok && r.Start.Before(next) {
			next = r.Start
		}
	}
	return next
}

// dueRun is a run a tick puts on.
type dueRun struct {
	index int
	entry schedule.Entry
	run   schedule.Run
}

// schedTick puts on every run whose start fell after the last tick and
// no later than now, in order of start and then of the schedule's order;
// a run more than schedGrace late is missed. The runs are worked out
// with the schedule's lock, then each is put on as its own command
// without it (the command lock comes first).
func (u *ui) schedTick(now time.Time) {
	st := &u.sched
	st.mu.Lock()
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
		site, _ := u.site(st.doc)
		// Runs further back than the history keeps are not looked for: a
		// clock that jumps a month is a month of nothing.
		from := since
		if oldest := now.Add(-journal.MaxAge); from.Before(oldest) {
			from = oldest
		}
		for i, e := range st.doc.Entries {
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
					st.missed[key] = fmt.Sprintf("Glowstack didn't get to it until %s", schedule.Words(now.In(site.Zone)))
					continue
				}
				due = append(due, dueRun{index: i, entry: e, run: r})
			}
		}
		moved = moved || schedule.NightOf(since, site.Zone).Date != schedule.NightOf(now, site.Zone).Date
	}
	st.mu.Unlock()
	slices.SortStableFunc(due, func(a, b dueRun) int {
		if c := a.run.Start.Compare(b.run.Start); c != 0 {
			return c
		}
		return a.index - b.index
	})
	for _, d := range due {
		u.fire(d)
	}
	if moved {
		u.hub.mark(topicSchedule) // a start passing changes a run's status
	}
}

// schedFireArgs is what a run's command puts on.
type schedFireArgs struct {
	entry schedule.Entry
	run   schedule.Run
}

// fireCommand is the command a run is: never in the table, so it can't be
// sent from outside.
var fireCommand = command{run: schedFire}

// fire puts one run on through the command transaction, as the schedule,
// and keeps what came of it.
func (u *ui) fire(d dueRun) {
	key := runKey(d.entry.ID, d.run.Start)
	reply, refused := u.do("schedule.fire", fireCommand, CommandRequest{}, &schedFireArgs{entry: d.entry, run: d.run}, "",
		journal.ScheduleOf(d.entry.ID), u.clock.ms())
	st := &u.sched
	st.mu.Lock()
	defer st.mu.Unlock()
	switch {
	case refused == nil:
		var out CommandReply
		_ = json.Unmarshal(reply, &out)
		id := ""
		if len(out.IDs) > 0 {
			id = out.IDs[0]
		}
		st.fired[key] = id
		st.timedLooks[id] = true
	case refused.Code == "changed":
		// Changed at its start: the change is armed from then, so this
		// run is neither put on nor missed.
	default:
		st.missed[key] = refused.Text
		u.log.Info("a timed look did not go on", "timed", d.entry.ID, "why", refused.Text)
	}
}

// schedFire is a run's command: the timed look as the schedule holds it
// now, if it is still the one that was due, put on top for its run.
func schedFire(x *run, a any) (CommandReply, *ErrorDetail) {
	f := a.(*schedFireArgs)
	u := x.u
	x.noUndo = true
	st := &u.sched
	st.mu.Lock()
	e, i := st.doc.Find(f.entry.ID)
	st.mu.Unlock()
	if i < 0 || !e.On || e.Rev() != f.entry.Rev() {
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "The timed look was changed at its start."}
	}
	if bad := u.timedProblem(e); bad != "" {
		return CommandReply{}, &ErrorDetail{Code: "cannot_run", Text: bad}
	}
	l := stack.Layer{Owner: ownerOf(x.by), Preset: e.Look, Seed: rand.Uint64() | 1,
		Lifetime: stack.Lifetime{Until: f.run.End}, Timed: &stack.Timed{Entry: e.ID, Ends: f.run.End}}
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

// toEntry is a draft as an entry, with its id, switch and arming.
func toEntry(id string, d TimedLookDraft, on bool, armed time.Time) schedule.Entry {
	e := schedule.Entry{ID: id, Look: d.Look, Place: d.Place, Days: slices.Clone(d.Days), On: on, Armed: armed,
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

// schedChange makes the schedule next, at the command's deadline or not at
// all, records each item for undo and marks every other screen's items it
// overlaps. It is the one way the schedule is written (the marking point
// for schedule.json). Called with the command lock held.
func (x *run) schedChange(next schedule.Doc, items []timedItem, text string, ids []string) *ErrorDetail {
	u := x.u
	st := &u.sched
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.err != nil {
		return scheduleUnreadable(st.err)
	}
	r, ok := u.app.Store.(storage.Replacer)
	if !ok {
		return &ErrorDetail{Code: "no_data", Text: "Glowstack was started without a data folder, so a schedule can't be kept.", Fix: "Start it with --data."}
	}
	data := schedule.Encode(next)
	after, err := r.Replace(schedule.File, data, st.read, st.read != nil, x.guard)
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
	st.doc, st.read = next, data
	var things []string
	for _, it := range items {
		things = append(things, it.things()...)
		x.undo = append(x.undo, undoItem{timed: &it})
	}
	u.marks.touched(touch{by: x.by, what: "schedule", words: lowerFirst(text)}, things)
	by := x.by
	x.told = func() {
		u.app.Journal.Record(journal.Entry{By: by, What: journal.Timed, IDs: ids, Text: by.Name() + " " + lowerFirst(text)})
	}
	return nil
}

// current is the schedule as it is now, a copy, or why it can't be
// changed.
func (x *run) current() (schedule.Doc, *ErrorDetail) {
	st := &x.u.sched
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.err != nil {
		return schedule.Doc{}, scheduleUnreadable(st.err)
	}
	return st.doc.Clone(), nil
}

// newTimedID is an id no timed look has.
func newTimedID(doc schedule.Doc) string {
	for n := len(doc.Entries) + 1; ; n++ {
		id := fmt.Sprintf("t%d", n)
		if _, i := doc.Find(id); i < 0 {
			return id
		}
	}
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
		e = toEntry(newTimedID(doc), c.Draft, on, now)
	} else {
		var cur schedule.Entry
		if cur, i = doc.Find(c.Timed); i < 0 {
			return CommandReply{}, &ErrorDetail{Code: "gone", Text: "That timed look isn't in the schedule any more."}
		}
		if bad := x.expectRev(cur, c.Expect); bad != nil {
			return CommandReply{}, bad
		}
		was = entryValue(cur, true)
		e = toEntry(cur.ID, c.Draft, cur.On, now)
	}
	if problems := x.u.draftProblems(e); len(problems) > 0 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: strings.Join(problems, ". ") + "."}
	}
	if i < 0 {
		doc.Entries = append(doc.Entries, e)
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
	return CommandReply{IDs: []string{e.ID}, Text: what + ". " + x.u.firstRuns(doc, e)}, nil
}

// firstRuns says when a timed look first runs: "First runs Fri at 5:32
// pm", or why it does not. Called without the schedule's lock.
func (u *ui) firstRuns(doc schedule.Doc, e schedule.Entry) string {
	site, _ := u.site(doc)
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
	var next *schedule.Location
	if c.Location != nil {
		next = &schedule.Location{Latitude: c.Location.Latitude, Longitude: c.Location.Longitude, TimeZone: c.Location.TimeZone}
		if err := next.Check(); err != nil {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: upperFirst(err.Error()) + "."}
		}
	}
	if (doc.Location == nil && next == nil) || (doc.Location != nil && next != nil && *doc.Location == *next) {
		return CommandReply{IDs: []string{}, Text: "That is already where the house is"}, nil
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
	return CommandReply{IDs: []string{}, Text: what}, nil
}

// scheduleUndo is undo of a step of schedule changes: each timed look and
// the location put back as they were before the step, as one write. It
// asks first when another source has changed any of them since (the
// item's mark, decision 18). A timed look brought back switched on is
// armed from now: a start while it was off or gone is not missed.
func scheduleUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	step := x.s.lastStep()
	switch want := a.(*Undo).Step; {
	case want == "":
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Undo must say which step it means (step: the undo_step this screen was showing)."}
	case step.id != want:
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "What Undo would take back changed before your press arrived, so nothing was undone.",
			Fix: "Check what Undo says now."}
	}
	text := x.u.stepText(step)
	if by := setBy(step); len(by) > 0 && !x.confirm {
		var said []string
		for _, t := range by {
			said = append(said, x.u.sayTouch(t))
		}
		return CommandReply{}, &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(uniq(said)) + ". Undo puts back what you changed as it was before.",
			Fix:  text + " anyway?"}
	}
	doc, bad := x.current()
	if bad != nil {
		return CommandReply{}, bad
	}
	now := x.u.app.Clock.Now()
	var items []timedItem
	ids := []string{}
	for _, it := range slices.Backward(step.items) {
		t := it.timed
		if t.key == "location" {
			was, _ := t.before.(*schedule.Location)
			if !sameLocation(doc.Location, was) {
				items = append(items, timedItem{key: "location", before: doc.Location, after: was})
				doc.Location = was
			}
			continue
		}
		id := strings.TrimPrefix(t.key, "timed/")
		cur, i := doc.Find(id)
		was, _ := t.before.(*schedule.Entry)
		switch {
		case was == nil && i >= 0:
			doc.Entries = slices.Delete(doc.Entries, i, i+1)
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
				doc.Entries = append(doc.Entries, back)
			}
		default:
			continue // already gone
		}
		items = append(items, timedItem{key: t.key, before: entryValue(cur, i >= 0)})
		ids = append(ids, id)
	}
	x.after = func(st []*undoStep) []*undoStep { return st[:len(st)-1] }
	if len(items) == 0 {
		return CommandReply{IDs: ids, Text: "That was already as it was before, so there was nothing to take back"}, nil
	}
	said := x.by.Name() + " undid: " + lowerFirst(text)
	if bad := x.schedChange(doc, items, "undid: "+lowerFirst(text), ids); bad != nil {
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
	st := &u.sched
	st.mu.Lock()
	doc, loadErr := st.doc.Clone(), st.err
	site, from := u.site(doc)
	st.mu.Unlock()
	now := u.app.Clock.Now()
	out := ScheduleTopic{LocationFrom: from, TimeZone: site.Zone.String(), Timed: []TimedLook{}}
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

// night is one noon-to-noon day of the schedule, with every run's status
// from what the history recorded: the run's put-on (the schedule's, for
// that timed look, within its minute), then whether the look it put on is
// on, or how it came off.
func (u *ui) night(d schedule.Date, doc schedule.Doc, site schedule.Site, now time.Time, entries []journal.Entry) ScheduleNight {
	n := schedule.NightFor(d, site.Zone)
	out := ScheduleNight{Date: d.String(), From: n.From, To: n.To, Runs: []TimedRun{}}
	if w := site.Where; w != nil {
		if s, ok := schedule.Sunset(d, w.Latitude, w.Longitude, site.Zone); ok {
			out.Sunset = &s
		}
	}
	st := &u.sched
	st.mu.Lock()
	missed := make(map[string]string, len(st.missed))
	for k, v := range st.missed {
		missed[k] = v
	}
	boot := st.boot
	st.mu.Unlock()
	var oldest time.Time
	if len(entries) > 0 {
		oldest = entries[0].At
	}
	for _, e := range doc.Entries {
		for _, r := range e.Runs(n, site) {
			out.Runs = append(out.Runs, u.runStatus(e, r, site, now, boot, oldest, missed, entries))
		}
	}
	// A run that was put on is shown, whatever has happened to its timed
	// look since; one that was not is shown only if it was armed.
	out.Runs = slices.DeleteFunc(out.Runs, func(r TimedRun) bool { return r.Status == "" })
	return out
}

// runStatus is a run's status (TimedRun.Status); "" for a run not to
// show (armed after its start, and never put on).
func (u *ui) runStatus(e schedule.Entry, r schedule.Run, site schedule.Site, now, boot, oldest time.Time,
	missed map[string]string, entries []journal.Entry) TimedRun {
	if r.Start.IsZero() {
		if r.Kind == schedule.KindNoLocation {
			return runOf(e, r, "waiting", site)
		}
		return runOf(e, r, "does_not_run", site)
	}
	// The run's own put-on, within its minute.
	for i, en := range entries {
		if en.By.Kind != journal.KindSchedule || en.By.Timed != e.ID || en.What != journal.PutOn ||
			en.At.Before(r.Start) || !en.At.Before(r.Start.Add(schedGrace+time.Second)) || len(en.IDs) == 0 {
			continue
		}
		id := en.IDs[0]
		if _, live := u.app.Stack.Get(id); live {
			out := runOf(e, r, "on", site)
			out.Look = id
			return out
		}
		out := runOf(e, r, "off", site)
		out.Look = id
		for _, later := range entries[i+1:] {
			if !slices.Contains(later.IDs, id) {
				continue
			}
			switch later.What {
			case journal.TakeOff, journal.TakeOffAll, journal.Expire, journal.Drop, journal.Reinstate:
				out.Off = &TimedOff{At: later.At, By: u.sessions.source(later.By), What: string(later.What), Text: later.Text}
			}
		}
		return out
	}
	switch {
	case !e.On:
		return runOf(e, r, "switched_off", site)
	case r.Start.Before(e.Armed):
		return TimedRun{}
	case !r.Runs:
		return runOf(e, r, "does_not_run", site)
	}
	out := runOf(e, r, "missed", site)
	why, ok := missed[runKey(e.ID, r.Start)]
	switch {
	case ok:
		out.Why = why
	case !r.Start.Before(now):
		out.Status = "upcoming"
	case r.Start.Before(now.Add(-journal.MaxAge)) || len(entries) >= journal.MaxEntries && r.Start.Before(oldest):
		// The history has let go of that time: whether it went on is
		// not known.
		out.Status, out.Why = "unknown", "The record doesn't go back that far"
	case r.Start.Before(boot):
		out.Why = "Glowstack was not running at " + schedule.Words(r.Start.In(site.Zone))
	case now.Sub(r.Start) <= schedGrace:
		out.Status = "upcoming" // its tick is on its way
	default:
		out.Why = "Glowstack didn't get to it in its minute"
	}
	return out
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
	st := &u.sched
	st.mu.Lock()
	doc := st.doc.Clone()
	site, _ := u.site(doc)
	st.mu.Unlock()
	writeJSON(w, http.StatusOK, u.night(d, doc, site, u.app.Clock.Now(), u.app.Journal.Entries()))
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
	st := &u.sched
	st.mu.Lock()
	doc := st.doc.Clone()
	site, _ := u.site(doc)
	st.mu.Unlock()
	now := u.app.Clock.Now()
	id := c.Timed
	if id == "" {
		id = newTimedID(doc)
	}
	e := toEntry(id, c.Draft, true, now)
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
	writeJSON(w, http.StatusOK, out)
}
