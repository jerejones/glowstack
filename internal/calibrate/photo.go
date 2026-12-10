// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"slices"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// Wall photo mode (decision E6.8): whole strips lit in blocks of 100
// lights, counted along each strip from where its data comes in, over the
// strip the session is on, a zone, or Everything, at a brightness of full
// (40% to begin with) whatever the dimmers are set to. Only strips that
// can light are lit. The looks under them are covered, not taken off.
// Turning the blocks off puts the session back where it was; it ends with
// the session's lease like the rest.

// photoBright is wall photo mode's first brightness.
const photoBright = 0.4

type photoScope struct {
	scope  string // "strip", "zone" or "everything"
	id     string // the strip's run id or the zone's id
	bright float64
	was    bool // the session was lighting before
}

// PhotoOptions say what wall photo mode lights.
type PhotoOptions struct {
	// Scope is "strip" (the strip the session is on, or Run), "zone" (Zone)
	// or "everything"; "" keeps the scope, or starts on the strip.
	Scope string `json:"scope,omitempty"`
	Run   string `json:"run,omitempty"`
	Zone  string `json:"zone,omitempty"`
	// Bright is the brightness, 0 to 1 of full; nil keeps it.
	Bright *float64 `json:"bright,omitempty"`
	// Off turns the blocks off.
	Off bool `json:"off,omitempty"`
}

// PhotoState is wall photo mode as the screens show it.
type PhotoState struct {
	Scope  string       `json:"scope"`
	ID     string       `json:"id,omitempty"`
	Name   string       `json:"name"`
	Bright float64      `json:"bright"`
	Strips []PhotoStrip `json:"strips"`
}

// PhotoStrip is one strip lit in blocks.
type PhotoStrip struct {
	Run    string `json:"run"`
	Name   string `json:"name"`
	Lights int    `json:"lights"`
	Blocks int    `json:"blocks"` // whole blocks of 100
	Rest   int    `json:"rest"`   // lights after the last whole block
}

// Photo turns wall photo mode on, changes what it lights, or turns it off.
// Turning it on lights the real house.
func (o Op) Photo(opts PhotoOptions) (State, error) {
	m := o.m
	return o.do(func() error {
		if opts.Off {
			if m.photo == nil {
				return nil
			}
			if err := o.check(); err != nil {
				return err
			}
			m.lighting = m.photo.was
			m.photo = nil
			m.message = "the blocks are off"
			return nil
		}
		ps := photoScope{scope: "strip", bright: photoBright, was: m.lighting}
		if m.photo != nil {
			ps = *m.photo
		}
		if opts.Bright != nil {
			if *opts.Bright < 0 || *opts.Bright > 1 {
				return invalidf("bright: want 0 to 1, not %g", *opts.Bright)
			}
			ps.bright = *opts.Bright
		}
		l := m.view.Layout
		switch {
		case opts.Scope == "" && m.photo != nil:
		case opts.Scope == "" || opts.Scope == "strip":
			run := opts.Run
			if run == "" {
				if si := m.stripInfo(); si != nil {
					run = si.Run
				}
			}
			if run == "" {
				return refused("no_target", "wall photo mode starts on the strip being measured; aim at one, or give a zone or Everything")
			}
			if _, err := findRun(l, run); err != nil {
				return err
			}
			ps.scope, ps.id = "strip", run
		case opts.Scope == "zone":
			if !slices.ContainsFunc(m.view.Config.Dimmers(), func(z *config.Zone) bool { return z.ID == opts.Zone }) {
				return notFound("no zone %q", opts.Zone)
			}
			ps.scope, ps.id = "zone", opts.Zone
		case opts.Scope == "everything":
			ps.scope, ps.id = "everything", ""
		default:
			return invalidf("scope: want strip, zone or everything, not %q", opts.Scope)
		}
		if err := o.check(); err != nil {
			return err
		}
		m.photo = &ps
		m.lightUp()
		m.flash = nil
		m.message = "wall photo mode: " + m.photoName()
		return nil
	})
}

// photoRuns are the strips wall photo mode lights.
func (m *Manager) photoRuns() []*layout.Strip {
	l := m.view.Layout
	var out []*layout.Strip
	var zone *layout.Area
	if m.photo.scope == "zone" {
		for _, z := range m.view.Config.Dimmers() {
			if z.ID == m.photo.id {
				zone, _ = l.Area(z.Area)
			}
		}
	}
	for i := range l.Strips {
		r := &l.Strips[i]
		if !canLight(l, r) {
			continue
		}
		switch m.photo.scope {
		case "strip":
			if r.ID != m.photo.id {
				continue
			}
		case "zone":
			if zone == nil || !touches(l, r, zone) {
				continue
			}
		}
		out = append(out, r)
	}
	return out
}

// touches reports whether any light of r is in area a.
func touches(l *layout.Layout, r *layout.Strip, a *layout.Area) bool {
	for _, g := range r.Pixels {
		if _, found := slices.BinarySearch(a.Pixels, g); found {
			return true
		}
	}
	return false
}

func (m *Manager) photoSpecs() []spec {
	l := m.view.Layout
	var out []spec
	for _, r := range m.photoRuns() {
		// Bands count global ids from the strip's light 1, so they number
		// the stretch that light is on.
		ctl, idx := ledAt(r, 1)
		g, _ := l.PixelID(ctl, idx)
		base := int(g)
		out = append(out, spec{layout.AreaRunPrefix + r.ID, map[string]any{"mode": ModeBands, "base": base, "bright": m.photo.bright}})
	}
	return out
}

func (m *Manager) photoName() string {
	switch m.photo.scope {
	case "strip":
		return m.stripName(m.photo.id)
	case "zone":
		for _, z := range m.view.Config.Dimmers() {
			if z.ID == m.photo.id {
				return m.app.PlaceWord(z.Area)
			}
		}
	}
	return "Everything"
}

func (m *Manager) photoState() *PhotoState {
	if m.photo == nil {
		return nil
	}
	s := &PhotoState{Scope: m.photo.scope, ID: m.photo.id, Name: m.photoName(), Bright: m.photo.bright, Strips: []PhotoStrip{}}
	for _, r := range m.photoRuns() {
		n := r.Count
		s.Strips = append(s.Strips, PhotoStrip{Run: r.ID, Name: m.stripName(r.ID), Lights: n, Blocks: n / 100, Rest: n % 100})
	}
	return s
}

// flashSpec is the flash after a point is saved (O8): the lights around
// it white, for a moment.
type flashSpec struct {
	spec  spec
	until time.Time
}

// startFlash flashes the light target t was saved at, on its strip, and
// keeps the lights in step when the flash is over.
func (m *Manager) startFlash(t Target, cs []Cursor) {
	if !m.lighting {
		return
	}
	l := m.view.Layout
	var run, ctl string
	idx := -1
	switch {
	case len(cs) > 0 && cs[0].Run != "":
		run, ctl, idx = cs[0].Run, cs[0].Controller, cs[0].Index
	case t.Kind == KindAnchor:
		r, err := findRun(l, t.Run)
		if err != nil {
			return
		}
		if a, ok := anchorOn(l, r, t.Node); ok {
			run, ctl, idx = r.ID, l.Controllers[a.Controller].ID, a.Index
		}
	}
	r, err := findRun(l, run)
	if err != nil || idx < 0 {
		return
	}
	st := stretchOf(l, r, lightAt(r, ctl, idx))
	c := l.Controllers[st.Controller]
	area := layout.AreaRunPrefix + r.ID
	if t.Kind == KindEnd {
		area = layout.AreaControllerPrefix + c.ID
	}
	m.flash = &flashSpec{spec: spec{area, map[string]any{"mode": ModeFlash, "base": int(c.Base), "focus": idx, "dir": st.Step(), "reach": 2,
		"lo": min(st.First, st.Last), "hi": max(st.First, st.Last)}}, until: m.now().Add(flashFor)}
	m.timers.AfterFunc(flashFor+50*time.Millisecond, func() { _ = m.Keep() })
}
