// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
)

// Each change of the calibration session a screen sees is listed on the
// wire with who made it and what it touched (decision 34; WP17 review 3,
// N1), in the message that first holds its value: a screen's Start (the
// session, its seq); a Stop through doEnd (the light, by the screen that
// stopped it, with its seq); the lease running out (the light, by
// Calibration, no screen); and a reload (the anchors, by the system).
func TestCalibratesChangesAreListedByWhoMadeThem(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk, live: true})
	phone, desk := r.screen("Phone"), r.screen("Desk")
	if err := desk.c.send(WatchMessage{Type: "watch", Topics: []string{topicCalibration}}); err != nil {
		t.Fatal(err)
	}
	desk.c.until("watching", func() bool { return len(desk.c.watch) > 0 })

	// listed waits for desk's socket to list a write of thing that ok
	// accepts, and returns it with whether the session was lighting in the
	// newest calibration topic sent up to and including its message.
	listed := func(what, thing string, ok func(Touch) bool) (Touch, bool) {
		t.Helper()
		var w Touch
		var lighting, late bool
		start := time.Now()
		desk.c.until(what, func() bool {
			if time.Since(start) > 10*time.Second { // names a write never listed; nothing waits on it when the code is right
				late = true
				return true
			}
			lit := false
			for i, s := range desk.c.states {
				var m struct {
					Topics struct {
						Calibration *CalibrationTopic `json:"calibration"`
					} `json:"topics"`
				}
				if err := json.Unmarshal(desk.c.raws[i], &m); err == nil && m.Topics.Calibration != nil {
					lit = m.Topics.Calibration.Session.Lighting
				}
				for _, x := range s.msg.Touched {
					if slices.Contains(x.Things, thing) && ok(x) {
						w, lighting = x, lit
						return true
					}
				}
			}
			return false
		})
		if late {
			t.Fatalf("%s: no write of %s was listed", what, thing)
		}
		return w, lighting
	}
	ps, ds := phone.session.Screen, desk.session.Screen

	phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	if w, lit := listed("the phone's Start", calibrate.ThingSession, func(x Touch) bool { return x.By.Screen == ps }); w.Seq != phone.seq || !lit {
		t.Errorf("the phone's Start: listed %+v, lighting %v; want its seq %d, with the session lit", w, lit, phone.seq)
	}

	desk.do("cal.stop", "", map[string]any{}).must(t)
	w, lit := listed("the desk's Stop", calibrate.ThingLight, func(x Touch) bool { return x.By.Screen == ds })
	if w.Seq != desk.seq || w.By.Kind != "screen" || lit {
		t.Errorf("the desk's Stop: listed %+v, lighting %v; want the desk's seq %d, with the session not lit", w, lit, desk.seq)
	}

	phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	clk.Advance(calibrate.Lease + time.Second)
	if err := r.cal().Keep(); err != nil {
		t.Fatal(err)
	}
	w, lit = listed("the lease", calibrate.ThingLight, func(x Touch) bool { return x.By.Kind == "calibration" })
	if w.By.Screen != "" || w.Seq != 0 || lit {
		t.Errorf("the lease running out: listed %+v, lighting %v; want Calibration's, no screen, with the session not lit", w, lit)
	}

	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	w, _ = listed("the reload", calibrate.ThingAnchors, func(x Touch) bool { return x.By.Kind == "system" })
	if w.By.Screen != "" || w.Seq != 0 {
		t.Errorf("the reload: listed %+v; want the system's, no screen", w)
	}
}
