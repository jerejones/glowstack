// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
)

// The runner against a model of a few lines. Ticks come at the clock a
// sequence sets: a little forward, onto a start exactly, within and past
// its minute, a day forward, back an hour, back past a start already put
// on. The model: a run goes on, once, at the first tick t with
// latest < start ≤ t and t − start ≤ schedGrace, where latest is the
// latest moment ticked before (the mount's at first); it never goes on
// later. Every run put on is checked against it from the history: which
// timed look, which start, at which tick, and in that order. The starts
// include two timed looks in the same minute and a run across the
// autumn clock change.
func TestTheRunnerAgainstAModel(t *testing.T) {
	z := siteZone(t)
	boot := time.Date(2026, 10, 24, 12, 0, 0, 0, z)
	es := []schedule.Entry{
		timed("a", "aurora-drift", "porch", "18:00", "3 min"),
		timed("b", "glitter", "yard", "18:00", "3 min"), // the same minute
		timed("c", "warm-white", "shed", "18:02", "3 min"),
		timed("d", "comet-chase", "porch", "02:30", "3 min"), // twice on the 25th
		timed("e", "ember-drift", "yard", "sunset", "3 min"),
	}
	seqs, steps := 40, 40
	if raceDetector {
		seqs, steps = 8, 25 // fewer sequences, each shorter
	}
	for seq := range seqs {
		t.Run(fmt.Sprint(seq), func(t *testing.T) {
			rng := rand.New(rand.NewPCG(uint64(seq), 7))
			s := newSchedRig(t, boot, docOf(&fictionalSite, es...), rigOptions{})
			site := schedule.Site{Zone: z, Where: &fictionalSite}
			var starts []struct {
				id    string
				start time.Time
			}
			for _, e := range es {
				for d := schedule.DateOf(boot).AddDays(-1); d.Before(schedule.DateOf(boot).AddDays(6)); d = d.AddDays(1) {
					if r, ok := e.RunOn(d, site); ok && r.Runs {
						starts = append(starts, struct {
							id    string
							start time.Time
						}{e.ID, r.Start})
					}
				}
			}
			type put struct {
				id      string
				at      time.Time
				startAt time.Time
			}
			var want []put
			done := map[string]bool{}
			latest, now := boot, boot
			for range steps {
				// The next tick.
				switch k := rng.IntN(10); {
				case k < 3:
					now = now.Add(time.Duration(rng.IntN(90)) * time.Second)
				case k < 6: // onto a start, or a little after it
					st := starts[rng.IntN(len(starts))].start
					if st.Before(now.Add(-2*time.Hour)) || st.After(now.Add(3*24*time.Hour)) {
						continue
					}
					now = st.Add(time.Duration(rng.IntN(3)) * 40 * time.Second)
				case k < 8 && now.Before(boot.Add(5*24*time.Hour)): // the history keeps a week
					now = now.Add(time.Duration(rng.IntN(26)) * time.Hour)
				case k < 8:
					continue
				default:
					now = now.Add(-time.Duration(rng.IntN(3)+1) * time.Hour)
				}
				// The model, then the runner.
				var due []put
				for _, st := range starts {
					key := runKey(st.id, st.start)
					if done[key] || !st.start.After(latest) || st.start.After(now) {
						continue
					}
					done[key] = true // put on now, or missed for good
					if now.Sub(st.start) <= schedGrace {
						due = append(due, put{st.id, now, st.start})
					}
				}
				slices.SortStableFunc(due, func(a, b put) int {
					if c := a.startAt.Compare(b.startAt); c != 0 {
						return c
					}
					return slices.IndexFunc(es, func(e schedule.Entry) bool { return e.ID == a.id }) -
						slices.IndexFunc(es, func(e schedule.Entry) bool { return e.ID == b.id })
				})
				want = append(want, due...)
				if now.After(latest) {
					latest = now
				}
				s.tick(now)
			}
			var got []put
			for _, e := range s.history() {
				if e.What == journal.PutOn && e.By.Kind == journal.KindSchedule {
					l, _ := s.a.Stack.Get(e.IDs[0])
					started := time.Time{}
					if l.Timed != nil {
						started = l.Timed.Ends.Add(-3 * time.Minute)
					}
					got = append(got, put{e.By.Timed, e.At, started})
				}
			}
			if len(got) != len(want) {
				t.Fatalf("%d runs put on, the model %d:\n%v\n%v", len(got), len(want), got, want)
			}
			for i := range want {
				if got[i].id != want[i].id || !got[i].at.Equal(want[i].at) ||
					!got[i].startAt.IsZero() && !got[i].startAt.Equal(want[i].startAt) {
					t.Fatalf("run %d: %v, the model %v", i, got[i], want[i])
				}
			}
		})
	}
}
