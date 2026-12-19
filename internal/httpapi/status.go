// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"errors"
	"math"
	"net/http"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/schedule"
)

// Status is GET /api/v1/status.
type Status struct {
	Started time.Time `json:"started"`
	Uptime  string    `json:"uptime"`
	Frames  uint64    `json:"frames"`
	// FPS is the target frame rate; MeasuredFPS what the loop achieves.
	FPS         float64 `json:"fps"`
	MeasuredFPS float64 `json:"measured_fps"`
	// FrameMS is the smoothed time to render and send a frame, and
	// MaxFrameMS the longest in the last few seconds, in milliseconds.
	FrameMS    float64 `json:"frame_ms"`
	MaxFrameMS float64 `json:"max_frame_ms"`
	// LateFrames counts frames that started after the next was due.
	LateFrames uint64         `json:"late_frames"`
	Layers     int            `json:"layers"`
	Dimmers    app.Brightness `json:"dimmers"`
	// Power is the latest frame's estimate; nil when the output stage
	// doesn't limit power.
	Power       *Power        `json:"power,omitempty"`
	Undo        app.UndoState `json:"undo"`
	Calibrating bool          `json:"calibrating"`
	// Next is the next timed look to start or end, if any.
	Next  *NextTimed `json:"next,omitempty"`
	Solve Solve      `json:"solve"`
	// Health includes every configured controller, even with output disabled.
	Health Health `json:"health"`
	// ConfigGen counts config reloads.
	ConfigGen uint64 `json:"config_gen"`
}

// NextTimed is the schedule's next event.
type NextTimed struct {
	ID     string    `json:"id"`
	Preset string    `json:"preset"`
	Zone   string    `json:"zone"`
	Start  time.Time `json:"start"`
	End    time.Time `json:"end,omitzero"`
}

// Solve summarises the solved layout.
type Solve struct {
	Lights      int `json:"lights"`
	Controllers int `json:"controllers"`
	Zones       int `json:"zones"`
	// Dimmers counts the zones with a dimmer.
	Dimmers int `json:"dimmers"`
	Travels int `json:"travels"`
	// Anchors counts interior anchors by source (measured, estimated).
	Anchors  Anchors  `json:"anchors"`
	Strips   []Strip  `json:"strips"`
	Warnings []string `json:"warnings"`
}

// Anchors counts anchors by where they came from.
type Anchors struct {
	Measured  int `json:"measured"`
	Estimated int `json:"estimated"`
}

// Strip is one strip in the solve summary.
type Strip struct {
	ID         string  `json:"id"`
	Controller string  `json:"controller"`
	Lights     int     `json:"lights"`
	Length     float64 `json:"length_m"`
	// Drawn is the strip's length on the plan in meters (0 without a
	// drawing), and Mismatch drawn/physical − 1.
	Drawn    float64 `json:"drawn_m,omitempty"`
	Mismatch float64 `json:"mismatch,omitempty"`
	Anchors  Anchors `json:"anchors"`
}

func (api *API) status(w http.ResponseWriter, r *http.Request) error {
	a := api.app
	v := a.Current()
	st := a.Stats()
	s := Status{
		Started:     api.started.UTC(),
		Uptime:      time.Since(api.started).Round(time.Second).String(),
		Frames:      st.Frames,
		FPS:         a.Ticker.FPS(),
		MeasuredFPS: round(st.FPS, 2),
		FrameMS:     round(st.FrameTime.Seconds()*1000, 3),
		MaxFrameMS:  round(st.MaxFrame.Seconds()*1000, 3),
		LateFrames:  a.Ticker.Late(),
		Layers:      len(a.Stack.List()),
		Dimmers:     a.Brightness(),
		Power:       api.powerSummary(),
		Undo:        a.UndoState(),
		Calibrating: api.cal.State().Active,
		Next:        api.nextTimed(v),
		Solve:       solve(v),
		Health:      api.health(v),
		ConfigGen:   v.Gen,
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, s)
}

func solve(v app.Snapshot) Solve {
	l := v.Layout
	s := Solve{Lights: len(l.Pixels), Controllers: len(l.Controllers), Zones: len(l.Areas),
		Dimmers: len(v.Config.Dimmers()), Travels: len(v.Mappings.IDs()), Strips: []Strip{}, Warnings: []string{}}
	for i := range l.Strips {
		r := &l.Strips[i]
		out := Strip{ID: r.ID, Controller: l.Controllers[r.Controller].ID, Lights: r.Count,
			Length: round(r.Length, 3), Drawn: round(r.DrawnLength, 3), Mismatch: round(r.LengthMismatch, 3)}
		for _, an := range r.Anchors {
			switch an.Source {
			case layout.SourceMeasured:
				out.Anchors.Measured++
			case layout.SourceEstimated:
				out.Anchors.Estimated++
			}
		}
		s.Anchors.Measured += out.Anchors.Measured
		s.Anchors.Estimated += out.Anchors.Estimated
		s.Strips = append(s.Strips, out)
	}
	for _, e := range l.Warnings {
		s.Warnings = append(s.Warnings, e.Error())
	}
	for _, e := range v.Mappings.Warnings {
		s.Warnings = append(s.Warnings, e.Error())
	}
	return s
}

// nextTimed is the timed look that starts next, from now.
func (api *API) nextTimed(v app.Snapshot) *NextTimed {
	h, unlock := api.app.LockData()
	d, err := readSchedule(h)
	unlock()
	if err != nil {
		return nil
	}
	where := d.Location
	if where == nil {
		if c := v.Config.Settings.Location; c != nil {
			where = &schedule.Location{Latitude: c.Latitude, Longitude: c.Longitude, TimeZone: c.TimeZone}
		}
	}
	zone, err := where.Zone()
	if err != nil {
		zone = time.Local
	}
	site := schedule.Site{Zone: zone, Where: where}
	now := api.app.Clock.Now()
	live := api.liveRuns()
	var next *NextTimed
	for _, e := range d.Entries {
		r, ok := api.nextRun(e, now, site, live)
		if ok && !r.Start.IsZero() && (next == nil || r.Start.Before(next.Start)) {
			next = &NextTimed{ID: e.ID, Preset: e.Look, Zone: e.Place, Start: r.Start, End: r.End}
		}
	}
	return next
}

func round(x float64, places int) float64 {
	k := math.Pow(10, float64(places))
	return math.Round(x*k) / k
}

func hasZone(cfg *config.Config, id string) bool {
	for _, z := range cfg.Dimmers() {
		if z.ID == id {
			return true
		}
	}
	return false
}

func (api *API) reload(w http.ResponseWriter, r *http.Request) error {
	res, err := api.app.Reload()
	if err != nil {
		var cerrs config.Errors
		if errors.As(err, &cerrs) {
			return configError(cerrs)
		}
		return &APIError{Status: http.StatusUnprocessableEntity, Message: "reload failed; nothing was changed: " + err.Error()}
	}
	res.Dropped, res.Warnings = nonNil(res.Dropped), nonNil(res.Warnings)
	return httpserver.WritePrettyJSON(w, http.StatusOK, res)
}
