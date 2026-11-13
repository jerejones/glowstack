// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"
)

// "Until a time" (WP7 review 1, R1): the screen sends the time of day the
// person chose, and the server works out its next reading on its own
// clock, in the site's zone, and keeps that moment, which the try-on then
// shows and Put on puts on. A phone whose date is wrong therefore cannot
// leave a look on for years. One case per path: later today, a time that
// has come (tomorrow), the very minute (tomorrow: not later), across the
// spring clock change (the moment the clock jumps over 02:30), a time that
// is not one (refused), and the moment carried onto the house at Put on.
func TestUntilATimeIsTheServersNextReading(t *testing.T) {
	z := siteZone(t)
	s := newSchedRig(t, time.Date(2026, 3, 28, 20, 15, 0, 0, z), docOf(&fictionalSite), rigOptions{})
	a := s.screen("A")
	start := a.do("tryon.start", "", map[string]any{"look": "warm-white", "lifetime": map[string]any{"at": "23:30"}}).must(t)
	var ends *WallEnd
	until := func(v uint64, what string) time.Time {
		m := a.mineAt(v, what, func(m *Mine) bool {
			return m.TryOn != nil && len(m.TryOn.Looks) == 1 && m.TryOn.Looks[0].Lifetime != nil && m.TryOn.Looks[0].Lifetime.Until != nil
		})
		lt := m.TryOn.Looks[0].Lifetime
		if lt.At != "" || lt.For != "" {
			t.Fatalf("%s: kept as %+v, want the moment alone", what, lt)
		}
		ends = m.TryOn.Looks[0].Ends
		return *lt.Until
	}
	// What the screen is sent to show it, read on the site's clock (WP7 review 2, M1): the reading, its
	// words, the site's day, the zone, and a skipped time moved.
	cases := []struct {
		at   string
		want time.Time
		ends WallEnd
	}{
		{"23:30", time.Date(2026, 3, 28, 23, 30, 0, 0, z), WallEnd{Clock: "23:30", Words: "11:30 pm", Day: "today", Date: "2026-03-28", DateWords: "Mar 28", Zone: "Europe/Amsterdam"}},
		{"07:05", time.Date(2026, 3, 29, 7, 5, 0, 0, z), WallEnd{Clock: "07:05", Words: "7:05 am", Day: "tomorrow", Date: "2026-03-29", DateWords: "Mar 29", Zone: "Europe/Amsterdam"}},
		{"20:15", time.Date(2026, 3, 29, 20, 15, 0, 0, z), WallEnd{Clock: "20:15", Words: "8:15 pm", Day: "tomorrow", Date: "2026-03-29", DateWords: "Mar 29", Zone: "Europe/Amsterdam"}},
		// 2:00 CET becomes 3:00 CEST: 02:30 is never read, and the end is the jump, said moved.
		{"02:30", time.Date(2026, 3, 29, 3, 0, 0, 0, z), WallEnd{Clock: "03:00", Words: "3:00 am", Day: "tomorrow", Date: "2026-03-29", DateWords: "Mar 29", Zone: "Europe/Amsterdam", Moved: "02:30"}},
	}
	v := start.V
	for i, c := range cases {
		if i > 0 {
			v = a.do("tryon.change", "", map[string]any{"item": start.Item, "lifetime": map[string]any{"at": c.at}}).must(t).V
		}
		if got := until(v, "until "+c.at); !got.Equal(c.want) {
			t.Errorf("until %s: %v, want %v", c.at, got.In(z), c.want)
		}
		if ends == nil || *ends != c.ends {
			t.Errorf("until %s: shown as %+v, want %+v", c.at, ends, c.ends)
		}
	}
	a.do("tryon.change", "", map[string]any{"item": start.Item, "lifetime": map[string]any{"at": "25:00"}}).refused(t, "bad_request")
	a.do("tryon.change", "", map[string]any{"item": start.Item, "lifetime": map[string]any{"at": "23:30", "for": "1h"}}).refused(t, "bad_request")

	// Put on carries the moment the try-on showed onto the house.
	a.do("tryon.put_on", "", map[string]any{"expect": a.shown(t)}).must(t)
	on := s.a.Stack.List()
	if len(on) != 1 || !on[0].Lifetime.Until.Equal(cases[len(cases)-1].want) {
		t.Fatalf("on the house: %+v", on)
	}
}

// A try-on's settings (WP7 review 1, N1): each sentence carries what its
// settings screens show (its values, its saved look's under its own, and
// the renderer's pitch), a setting changed goes to the try-on and nowhere
// else, and saving it over the look it came from keeps it in the library,
// with the lights unchanged until Put on.
func TestATryOnsSettingsAreItsOwnUntilSaved(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a := r.screen("A")
	start := a.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	m := a.mineAt(start.V, "the try-on's values", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 1 })
	l := m.TryOn.Looks[0]
	if l.Values["color"] == nil || l.Pitch <= 0 {
		t.Fatalf("a sentence carries its values and pitch: %+v", l)
	}
	before := m.TryOn.Version // what the screen showed before the change (WP7 review 2, M2)
	ch := a.do("tryon.change", "", map[string]any{"item": start.Item, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	m = a.mineAt(ch.V, "the changed color", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Values["color"] == "#00ff00" })
	if n := len(r.a.Stack.List()); n != 0 {
		t.Fatalf("a try-on's setting reached the house: %d looks on", n)
	}
	// A save naming the try-on as it was before the change is refused, and saves nothing.
	a.do("looks.save", "", map[string]any{"item": start.Item, "replace": "warm-white", "expect": before}).refused(t, "changed")
	if p, _ := r.a.Current().Config.Preset("warm-white"); p.Params["color"] == "#00ff00" {
		t.Fatal("a refused save kept the color")
	}
	a.do("looks.save", "", map[string]any{"item": start.Item, "replace": "warm-white", "expect": m.TryOn.Version}).must(t)
	p, ok := r.a.Current().Config.Preset("warm-white")
	if !ok || p.Params["color"] != "#00ff00" {
		t.Fatalf("saved over its look: %+v", p.Params)
	}
	if n := len(r.a.Stack.List()); n != 0 {
		t.Fatalf("saving put %d looks on", n)
	}
}
