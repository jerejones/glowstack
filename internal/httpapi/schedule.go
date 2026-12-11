// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"math/rand/v2"
	"net/http"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
)

// attachSchedule hands the app's schedule runner (app.RunSchedule) the
// schedule as library.yaml holds it and the way a run goes on: a layer
// owned by the schedule, ending at the run's end.
func (api *API) attachSchedule() {
	a := api.app
	mark := func() { api.hub.mark("schedule") }
	a.Schedule.Attach(app.ScheduleHooks{
		Published: api.publishedSchedule,
		Fire:      api.fireTimed,
		Mark:      mark,
		Timers:    clock.TimersOf(a.Clock),
	})
	if c, ok := a.Clock.(interface{ OnSet(func()) }); ok {
		c.OnSet(mark)
	}
}

// publishedSchedule is the schedule now, with where the house is: the
// schedule's own location, else glowstack.yaml's.
func (api *API) publishedSchedule() (schedule.Doc, schedule.Site, error) {
	h, unlock := api.app.LockData()
	doc, err := readSchedule(h)
	unlock()
	if err != nil {
		return schedule.Doc{}, schedule.Site{}, err
	}
	where := doc.Location
	if where == nil {
		if c := api.app.Current().Config.Settings.Location; c != nil {
			where = &schedule.Location{Latitude: c.Latitude, Longitude: c.Longitude, TimeZone: c.TimeZone}
		}
	}
	z, err := where.Zone()
	if err != nil {
		z = time.Local
	}
	return doc, schedule.Site{Zone: z, Where: where}, nil
}

// fireTimed puts one run on, if it is still the run that is due now: code
// "changed" when the schedule moved under it, "early" or "late" by the
// clock, anything else with text when it can't go on.
func (api *API) fireTimed(e schedule.Entry, r schedule.Run) (id, code, text string) {
	doc, site, err := api.publishedSchedule()
	cur, i := doc.Find(e.ID)
	if err != nil || i < 0 || !cur.On {
		return "", "changed", "The timed look changed at its start."
	}
	now, ok := cur.RunOn(r.Date, site)
	if !ok || !now.Runs || !now.Start.Equal(r.Start) || !now.End.Equal(r.End) || r.Start.Before(cur.Armed) {
		return "", "changed", "The timed look, or where the house is, changed at its start."
	}
	v := api.app.Current()
	if _, ok := v.Config.Preset(cur.Look); !ok {
		return "", "cannot_run", "Its look, " + cur.Look + ", is not in the library"
	}
	places := []string{cur.Place}
	if _, ok := v.Layout.Area(cur.Place); !ok {
		g := v.Config.Places.Group(cur.Place)
		if g == nil {
			return "", "cannot_run", "Its place, " + cur.Place + ", is not in the config"
		}
		places = g.Places
	}
	zone := site.Zone
	switch t := api.app.Clock.Now(); {
	case t.Before(r.Start):
		return "", "early", "Its start, " + schedule.Words(r.Start.In(zone)) + ", has not come"
	case !t.Before(r.End):
		return "", "late", "Its end, " + schedule.Words(r.End.In(zone)) + ", had come"
	case t.Sub(r.Start) > app.ScheduleGrace:
		return "", "late", "Glowstack couldn't put it on until " + schedule.Words(t.In(zone)) + ", past its minute"
	}
	l := stack.Layer{Owner: stack.OwnerSchedule, Preset: cur.Look, Seed: rand.Uint64() | 1,
		Lifetime: stack.Lifetime{Until: r.End}, Timed: &stack.Timed{Entry: cur.ID, Starts: r.Start, Ends: r.End}}
	if cur.Brightness != nil {
		l.Params = map[string]any{"brightness": *cur.Brightness}
	}
	l.SetPlace(places, nil)
	put, err := api.app.Stack.Push(journal.ScheduleOf(cur.ID), l)
	if err != nil {
		return "", "cannot_run", err.Error()
	}
	return put.ID, "", ""
}

// ScheduleState is the WebSocket's schedule topic: the timed looks, where
// the house is (from "here", the schedule, or "config", glowstack.yaml),
// its clock, tonight's runs and each look's next.
type ScheduleState struct {
	Entries      []schedule.Entry    `json:"entries"`
	Location     *schedule.Location  `json:"location" ts:"{ latitude: number; longitude: number; time_zone?: string } | null"`
	LocationFrom string              `json:"location_from"`
	TimeZone     string              `json:"time_zone"`
	Night        ScheduleNight       `json:"night"`
	Next         map[string]TimedRun `json:"next"`
}

// ScheduleNight is tonight, noon to noon, with sunset and its runs.
type ScheduleNight struct {
	Date   string     `json:"date"`
	From   time.Time  `json:"from"`
	To     time.Time  `json:"to"`
	Sunset *time.Time `json:"sunset"`
	Runs   []TimedRun `json:"runs"`
}

// TimedRun is one run of a timed look, or why it does not run.
type TimedRun struct {
	Timed string     `json:"timed"`
	Date  string     `json:"date"`
	Start *time.Time `json:"start"`
	End   *time.Time `json:"end"`
	Runs  bool       `json:"runs"`
	Why   string     `json:"why,omitempty"`
}

func timedRun(id string, r schedule.Run) TimedRun {
	out := TimedRun{Timed: id, Date: r.Date.String(), Runs: r.Runs, Why: r.Why}
	if !r.Start.IsZero() {
		out.Start, out.End = &r.Start, &r.End
	}
	return out
}

func (api *API) scheduleState() (ScheduleState, error) {
	doc, site, err := api.publishedSchedule()
	if err != nil {
		return ScheduleState{}, err
	}
	now := api.app.Clock.Now()
	out := ScheduleState{Entries: doc.Entries, Location: site.Where, TimeZone: site.Zone.String(),
		Night: scheduleNight(doc, site, schedule.NightOf(now, site.Zone)), Next: map[string]TimedRun{}}
	switch {
	case doc.Location != nil:
		out.LocationFrom = "here"
	case site.Where != nil:
		out.LocationFrom = "config"
	}
	if out.Entries == nil {
		out.Entries = []schedule.Entry{}
	}
	for _, e := range out.Entries {
		if r, ok := e.Next(now, site); ok {
			out.Next[e.ID] = timedRun(e.ID, r)
		}
	}
	return out, nil
}

// scheduleNight is one night, noon to noon, with its sunset and runs.
func scheduleNight(doc schedule.Doc, site schedule.Site, n schedule.Night) ScheduleNight {
	out := ScheduleNight{Date: n.Date.String(), From: n.From, To: n.To, Runs: []TimedRun{}}
	if w := site.Where; w != nil {
		if s, ok := schedule.Sunset(n.Date, w.Latitude, w.Longitude, site.Zone); ok {
			out.Sunset = &s
		}
	}
	for _, e := range doc.Entries {
		for _, r := range e.Runs(n, site) {
			out.Runs = append(out.Runs, timedRun(e.ID, r))
		}
	}
	return out
}

// night is GET /api/v1/schedule/night?date=YYYY-MM-DD: that day's night,
// as the schedule topic gives tonight's.
func (api *API) night(w http.ResponseWriter, r *http.Request) error {
	d, err := schedule.ParseDate(r.URL.Query().Get("date"))
	if err != nil {
		return errorf(http.StatusBadRequest, "date: %v", err)
	}
	doc, site, err := api.publishedSchedule()
	if err != nil {
		return err
	}
	return httpserver.WriteJSON(w, http.StatusOK, scheduleNight(doc, site, schedule.NightFor(d, site.Zone)))
}

// ScheduleCheckReply is what Save is told first about a draft timed look:
// its problems, else when it first runs and the dates in the next year it
// does not.
type ScheduleCheckReply struct {
	Problems []string    `json:"problems"`
	First    *TimedRun   `json:"first"`
	Skips    []TimedSkip `json:"skips"`
}

// TimedSkip is a stretch of dates a timed look does not run, and why.
type TimedSkip struct {
	From string `json:"from"`
	To   string `json:"to"`
	Why  string `json:"why"`
}

// checkTimed is POST /api/v1/schedule/check {draft}: the draft checked, without
// saving it.
func (api *API) checkTimed(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Timed string         `json:"timed"`
		Draft schedule.Entry `json:"draft"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return errorf(http.StatusBadRequest, "%v", err)
	}
	e := body.Draft
	out := ScheduleCheckReply{Problems: e.Check(), Skips: []TimedSkip{}}
	if len(out.Problems) > 0 {
		return httpserver.WriteJSON(w, http.StatusOK, out)
	}
	_, site, err := api.publishedSchedule()
	if err != nil {
		return err
	}
	e.On = true
	now := api.app.Clock.Now()
	if run, ok := e.Next(now, site); ok {
		t := timedRun(body.Timed, run)
		out.First = &t
	}
	for _, k := range e.Skips(schedule.DateOf(now.In(site.Zone)), 365, site) {
		out.Skips = append(out.Skips, TimedSkip{From: k.From.String(), To: k.To.String(), Why: k.Why})
	}
	return httpserver.WriteJSON(w, http.StatusOK, out)
}
