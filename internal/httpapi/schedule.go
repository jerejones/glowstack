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
	if id := api.liveRuns()[app.RunKey(cur.ID, r.Start)]; id != "" {
		return id, "", ""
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
	Date   string                  `json:"date"`
	From   time.Time               `json:"from"`
	To     time.Time               `json:"to"`
	Sunset *time.Time              `json:"sunset"`
	Runs   []TimedRun              `json:"runs"`
	Notes  map[string]ScheduleNote `json:"notes,omitempty"`
}

// ScheduleNote explains a missing run without inventing a start time.
type ScheduleNote struct {
	Status string `json:"status,omitempty" ts:"'switched_off' | 'waiting'"`
	Why    string `json:"why,omitempty"`
}

// TimedRun has no status for a past start with no record this boot.
type TimedRun struct {
	Timed  string     `json:"timed"`
	Date   string     `json:"date"`
	Start  *time.Time `json:"start"`
	End    *time.Time `json:"end"`
	Runs   bool       `json:"runs"`
	Status string     `json:"status,omitempty" ts:"'upcoming' | 'on' | 'off' | 'missed'"`
	Look   string     `json:"look,omitempty"`
	Why    string     `json:"why,omitempty"`
}

func timedRun(id string, r schedule.Run, status string) TimedRun {
	out := TimedRun{Timed: id, Date: r.Date.String(), Runs: r.Runs, Status: status, Why: r.Why}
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
	live, timed := api.liveTimed()
	out := ScheduleState{Entries: doc.Entries, Location: site.Where, TimeZone: site.Zone.String(),
		Night: api.scheduleNight(doc, site, schedule.NightOf(now, site.Zone), now, live, timed), Next: map[string]TimedRun{}}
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
		if r, ok := api.nextRun(e, now, site, live); ok {
			out.Next[e.ID] = timedRun(e.ID, r, "upcoming")
		}
	}
	return out, nil
}

// A tick exactly at the start can already have accounted for it.
func (api *API) nextRun(e schedule.Entry, now time.Time, site schedule.Site, live map[string]string) (schedule.Run, bool) {
	r, ok := e.Next(now, site)
	if ok && r.Start.Equal(now) {
		key := app.RunKey(e.ID, r.Start)
		if fired, missed, _ := api.app.Schedule.Outcome(key); fired || missed || live[key] != "" {
			return e.Next(now.Add(time.Nanosecond), site)
		}
	}
	return r, ok
}

// liveRuns includes timed layers loaded from the saved stack.
func (api *API) liveRuns() map[string]string {
	live, _ := api.liveTimed()
	return live
}

func (api *API) liveTimed() (map[string]string, []stack.Layer) {
	live := map[string]string{}
	var timed []stack.Layer
	for _, l := range api.app.Stack.List() {
		if t := l.Timed; t != nil {
			live[app.RunKey(t.Entry, t.Starts)] = l.ID
			timed = append(timed, l)
		}
	}
	return live, timed
}

// scheduleNight is one night, noon to noon, with its sunset and runs.
func (api *API) scheduleNight(doc schedule.Doc, site schedule.Site, n schedule.Night, now time.Time, live map[string]string, timed []stack.Layer) ScheduleNight {
	out := ScheduleNight{Date: n.Date.String(), From: n.From, To: n.To, Runs: []TimedRun{}, Notes: map[string]ScheduleNote{}}
	if w := site.Where; w != nil {
		if s, ok := schedule.Sunset(n.Date, w.Latitude, w.Longitude, site.Zone); ok {
			out.Sunset = &s
		}
	}
	for _, e := range doc.Entries {
		switch {
		case !e.On:
			out.Notes[e.ID] = ScheduleNote{Status: "switched_off"}
		case e.Start.Sunset != nil && site.Where == nil:
			out.Notes[e.ID] = ScheduleNote{Status: "waiting", Why: schedule.NoLocation}
			for _, l := range timed {
				if t := l.Timed; t != nil && t.Entry == e.ID && !t.Starts.Before(n.From) && t.Starts.Before(n.To) {
					s, end := t.Starts, t.Ends
					out.Runs = append(out.Runs, TimedRun{Timed: e.ID, Date: n.Date.String(), Start: &s, End: &end, Runs: true, Status: "on", Look: l.ID})
				}
			}
			continue
		}
		for _, r := range e.Runs(n, site) {
			key := app.RunKey(e.ID, r.Start)
			run := timedRun(e.ID, r, "")
			fired, missed, why := api.app.Schedule.Outcome(key)
			switch {
			case live[key] != "":
				// Switching off future starts leaves the current layer alone.
				run.Status, run.Look = "on", live[key]
			case !e.On:
				continue
			case fired:
				run.Status = "off"
			case missed:
				run.Status, run.Why = "missed", why
			case !r.Runs:
				out.Notes[e.ID] = ScheduleNote{Why: r.Why}
				continue
			case r.Start.Before(e.Armed):
				if e.Armed.Before(r.End) {
					out.Notes[e.ID] = ScheduleNote{Why: "Saved or switched on after its start."}
				}
				continue
			case !r.Start.Before(now):
				run.Status = "upcoming"
			}
			out.Runs = append(out.Runs, run)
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
	live, timed := api.liveTimed()
	return httpserver.WriteJSON(w, http.StatusOK, api.scheduleNight(doc, site, schedule.NightFor(d, site.Zone), api.app.Clock.Now(), live, timed))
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
	e.On, e.Armed = true, time.Time{}
	now := api.app.Clock.Now()
	if run, ok := e.Next(now, site); ok {
		t := timedRun(body.Timed, run, "upcoming")
		out.First = &t
	}
	for _, k := range e.Skips(schedule.DateOf(now.In(site.Zone)), 365, site) {
		out.Skips = append(out.Skips, TimedSkip{From: k.From.String(), To: k.To.String(), Why: k.Why})
	}
	return httpserver.WriteJSON(w, http.StatusOK, out)
}
