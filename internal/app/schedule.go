// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
)

// ScheduleGrace is how late a start may be put on: within its minute.
const ScheduleGrace = time.Minute

// runMemory is how far back the runner looks for runs, and how long it
// remembers what a run came to.
const runMemory = 7 * 24 * time.Hour

// scheduleWake is the longest the runner sleeps, so a clock set forward
// or back is noticed within it.
const scheduleWake = 30 * time.Second

// ScheduleHooks are what the runner needs from the screen that owns the
// schedule: the schedule as published, how a run is put on, and how the
// screens are told a status may have moved.
type ScheduleHooks struct {
	// Published is library.yaml's schedule as published now, with where
	// the house is; err when it does not load (nothing then runs).
	Published func() (schedule.Doc, schedule.Site, error)
	// Fire puts one run on and says the look it put on, or why not: code
	// "early" (its start has not come), "changed" (no longer this run) or
	// anything else (missed, with text).
	Fire func(e schedule.Entry, r schedule.Run) (id, code, text string)
	// Mark tells the screens a run's status may have moved.
	Mark func()
}

// Scheduler is the schedule's runner: it ticks through time on the app's
// clock and puts each timed look's run on at its start. What a run came
// to this boot is kept here, so the screens can say it.
type Scheduler struct {
	a     *App
	hooks ScheduleHooks
	ready chan struct{}
	once  sync.Once

	// mu guards the bookkeeping below; memory only, and nothing is taken
	// under it.
	mu sync.Mutex
	// boot is when this run of Glowstack began; since the moment the
	// runner has ticked through.
	boot, since time.Time
	// fired are the runs this boot put on (their look's id), missed the
	// ones it did not (why), by runKey; both let go of a run a week old.
	fired, missed map[string]runNote
	// timedLooks are the looks on the house a run put on, so a change to
	// one marks the screens; a look no longer on is let go at a tick.
	timedLooks map[string]bool
	// tick holds one tick at a time, from working out its runs to putting
	// the last on, so two ticks (the runner's and a test's) never put one
	// run on twice. It is taken before every other lock: a tick takes the
	// data gate and stateMu through its hooks, and mu.
	tick sync.Mutex
}

// runNote is what came of a run this boot: its start, and the look it put
// on or why it did not go on.
type runNote struct {
	start time.Time
	said  string
}

func newScheduler(a *App) *Scheduler {
	return &Scheduler{a: a, ready: make(chan struct{})}
}

// Attach starts the runner's count now, with the screen's hooks. Called
// once, at the mount; RunSchedule waits for it.
func (s *Scheduler) Attach(h ScheduleHooks) {
	s.once.Do(func() {
		s.hooks = h
		now := s.a.Clock.Now()
		s.boot, s.since = now, now
		s.fired, s.missed, s.timedLooks = map[string]runNote{}, map[string]runNote{}, map[string]bool{}
		for _, l := range s.a.Stack.List() {
			if l.Timed != nil {
				s.timedLooks[l.ID] = true
			}
		}
		// Any change to a look a run put on changes that run's status.
		// This runs on the recording goroutine: memory only.
		s.a.Journal.OnRecord(func(e journal.Entry) {
			s.mu.Lock()
			hit := false
			for _, id := range e.IDs {
				hit = hit || s.timedLooks[id]
			}
			s.mu.Unlock()
			if hit {
				h.Mark()
			}
		})
		close(s.ready)
	})
}

// Boot is when the runner began counting.
func (s *Scheduler) Boot() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.boot
}

// Missed is why each run this boot missed, by RunKey.
func (s *Scheduler) Missed() map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]string, len(s.missed))
	for k, v := range s.missed {
		out[k] = v.said
	}
	return out
}

// RunKey names one run of a timed look.
func RunKey(id string, start time.Time) string {
	return id + "@" + start.UTC().Format(time.RFC3339)
}

// RunSchedule is the runner as a Service: once attached, tick, then sleep
// on the clock's timers until the next start or scheduleWake, and again.
func RunSchedule(ctx context.Context, a *App) error {
	s := a.Schedule
	select {
	case <-ctx.Done():
		return nil
	case <-s.ready:
	}
	wake := make(chan struct{}, 1)
	for {
		now := a.Clock.Now()
		s.Tick(now)
		d := max(min(scheduleWake, s.nextStart(now).Sub(now)), 10*time.Millisecond)
		stop := afterFunc(a.Clock, d, func() {
			select {
			case wake <- struct{}{}:
			default:
			}
		})
		select {
		case <-ctx.Done():
			stop()
			return nil
		case <-wake:
		}
	}
}

// timedSource is a clock that keeps its own timers.
type timedSource interface {
	AfterFunc(time.Duration, func()) func() bool
}

var _ timedSource = (*clock.Settable)(nil)

// afterFunc runs f once d has passed on c: on c's own time when it keeps
// timers (a Settable, which a Set moves), else the system's.
func afterFunc(c clock.Source, d time.Duration, f func()) (stop func() bool) {
	if t, ok := c.(timedSource); ok {
		return t.AfterFunc(d, f)
	}
	return time.AfterFunc(d, f).Stop
}

// nextStart is the earliest start after now of any timed look that is on.
func (s *Scheduler) nextStart(now time.Time) time.Time {
	doc, site, _ := s.hooks.Published()
	next := now.Add(scheduleWake)
	for _, e := range doc.Entries {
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
	entry schedule.Entry
	run   schedule.Run
}

// Tick puts on every run whose start fell after the last tick and no
// later than now, in order of start and then of the schedule's order; a
// run more than ScheduleGrace late is missed. Each run is put on through
// the Fire hook, without the runner's lock.
func (s *Scheduler) Tick(now time.Time) {
	s.tick.Lock()
	defer s.tick.Unlock()
	doc, site, err := s.hooks.Published()
	s.mu.Lock()
	since := s.since
	if now.After(s.since) {
		s.since = now
	}
	var due []dueRun
	// Whether a status may have moved: a start, or the end of its minute,
	// passed, or the night changed. Only then are the screens told.
	moved := false
	if err == nil && now.After(since) {
		// Runs further back than the history keeps are not looked for: a
		// clock that jumps a month is a month of nothing.
		from := since
		if oldest := now.Add(-runMemory); from.Before(oldest) {
			from = oldest
		}
		for _, e := range doc.Entries {
			if !e.On {
				continue
			}
			for d := schedule.DateOf(from.In(site.Zone)).AddDays(-1); !schedule.DateOf(now.In(site.Zone)).AddDays(1).Before(d); d = d.AddDays(1) {
				r, ok := e.RunOn(d, site)
				if ok && !r.Start.IsZero() && r.Start.Add(ScheduleGrace).After(from.Add(-ScheduleGrace)) && !r.Start.After(now) {
					moved = true
				}
				if !ok || !r.Runs || !r.Start.After(from) || r.Start.After(now) || r.Start.Before(e.Armed) {
					continue
				}
				key := RunKey(e.ID, r.Start)
				if _, done := s.fired[key]; done {
					continue
				}
				if _, done := s.missed[key]; done {
					continue
				}
				if now.Sub(r.Start) > ScheduleGrace {
					s.missed[key] = runNote{r.Start, fmt.Sprintf("Glowstack didn't get to it until %s", schedule.Words(now.In(site.Zone)))}
					continue
				}
				due = append(due, dueRun{entry: e.Clone(), run: r})
			}
		}
		moved = moved || schedule.NightOf(since, site.Zone).Date != schedule.NightOf(now, site.Zone).Date
	}
	// What a week-old run came to is let go, and the looks no longer on.
	for _, m := range []map[string]runNote{s.fired, s.missed} {
		maps.DeleteFunc(m, func(_ string, n runNote) bool { return n.start.Before(now.Add(-runMemory)) })
	}
	looks := slices.Collect(maps.Keys(s.timedLooks))
	s.mu.Unlock()
	var gone []string
	for _, id := range looks {
		if _, live := s.a.Stack.Get(id); !live {
			gone = append(gone, id)
		}
	}
	if len(gone) > 0 {
		s.mu.Lock()
		for _, id := range gone {
			delete(s.timedLooks, id)
		}
		s.mu.Unlock()
	}
	// The schedule's order is its keys': stable on the start.
	slices.SortStableFunc(due, func(a, b dueRun) int { return a.run.Start.Compare(b.run.Start) })
	for _, d := range due {
		s.Fire(d.entry, d.run)
	}
	if moved {
		s.hooks.Mark()
	}
}

// Fire puts one run on and keeps what came of it: early (the clock went
// back) is neither fired nor missed, and since goes back before its start
// so a later tick finds it again; changed is no longer this run; anything
// else refused is missed, with why.
func (s *Scheduler) Fire(e schedule.Entry, r schedule.Run) {
	key := RunKey(e.ID, r.Start)
	id, code, text := s.hooks.Fire(e, r)
	missed := false
	s.mu.Lock()
	switch code {
	case "":
		s.fired[key] = runNote{r.Start, id}
		s.timedLooks[id] = true
	case "changed":
	case "early":
		if !s.since.Before(r.Start) {
			s.since = r.Start.Add(-time.Nanosecond)
		}
	default:
		s.missed[key] = runNote{r.Start, text}
		missed = true
	}
	s.mu.Unlock()
	if missed {
		s.a.Log.Info("a timed look did not go on", "timed", e.ID, "why", text)
	}
}
