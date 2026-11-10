// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/preset"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// The topics, in the order a first message lists them. Every one is
// watched unless the screen says otherwise.
const (
	topicServer   = "server"
	topicHouse    = "house"
	topicStrips   = "strips"
	topicDimmers  = "dimmers"
	topicLooks    = "looks"
	topicPresence = "presence"
)

var allTopics = []string{topicServer, topicHouse, topicStrips, topicDimmers, topicLooks, topicPresence}

// presenceFor is how long a source that changed something counts as here.
const presenceFor = 10 * time.Minute

// buildTopic returns a topic's content now, read from the app: the stack,
// the dimmers, the library, the history. Nothing is built by counting
// events, so a change that arrives out of order, or one made before the
// hub started listening, is still in it.
func (u *ui) buildTopic(name string) any {
	switch name {
	case topicServer:
		return u.serverInfo()
	case topicHouse:
		return u.house()
	case topicStrips:
		return u.strips()
	case topicDimmers:
		return u.dimmers()
	case topicLooks:
		return u.library()
	case topicPresence:
		return u.presence()
	}
	return nil
}

func (u *ui) serverInfo() ServerInfo {
	return ServerInfo{Version: u.version, Boot: u.boot, Gen: u.app.Current().Gen, Practice: u.practice, Started: u.started}
}

// house is the looks on the house, top first.
func (u *ui) house() House {
	v := u.app.Current()
	site := u.gens.get(u.app).site
	listed := map[string]bool{}
	for _, p := range site.Places {
		listed[p.ID] = true
	}
	stripNames := map[string]string{}
	for _, st := range site.Strips {
		stripNames["run:"+st.ID] = st.Name
	}
	ref := func(ids []string) []PlaceRef {
		out := make([]PlaceRef, 0, len(ids))
		for _, id := range ids {
			r := PlaceRef{ID: id, Listed: listed[id]}
			switch {
			case r.Listed:
				r.Name = placeName(site, id)
			case stripNames[id] != "":
				r.Name = stripNames[id]
			default:
				r.Name = names.Humanize(strings.TrimPrefix(id, "run:"))
			}
			out = append(out, r)
		}
		return out
	}
	layers := u.app.Stack.List()
	h := House{Looks: make([]HouseLook, 0, len(layers))}
	for _, l := range layers {
		on, off := l.Areas(), l.Except
		hl := HouseLook{
			ID: l.ID, Name: u.app.LookName(l), Look: l.Preset, Pattern: l.Effect,
			Owner: l.Owner, Started: l.Created, Settings: l.Params, Brightness: 1,
			Place: Where{Targets: ref(on), Except: ref(off), Spans: [][2]int32{}},
		}
		hl.Place.Name = whereName(hl.Place.Targets, hl.Place.Except)
		if hl.Settings == nil {
			hl.Settings = map[string]any{}
		}
		if zone, ok := strings.CutPrefix(l.Owner, stack.OwnerWLEDPrefix); ok {
			hl.Device, _, _ = strings.Cut(zone, "/")
		}
		if t, ok := l.Lifetime.Expires(l.Created); ok {
			hl.Until = &t
		}
		if !l.ChangedBy.IsZero() {
			src, at := u.sessions.source(l.ChangedBy), l.ChangedAt
			hl.ChangedBy, hl.ChangedAt = &src, &at
		}
		if pix, err := v.Engine.Pixels(&l); err == nil {
			for _, r := range frames.Ranges(pix) {
				hl.Place.Spans = append(hl.Place.Spans, [2]int32(r))
			}
			hl.Place.Lights = len(pix)
		}
		if effect, params, err := v.Engine.Expand(&l); err == nil {
			hl.Pattern = effect
			common, _ := render.SplitParams(params)
			if c, err := render.ResolveCommon(common, render.Env{Pitch: 1, Palettes: v.Palettes}); err == nil {
				hl.Brightness = float64(c.Brightness)
			}
			if m, ok := params[render.ParamMapping].(string); ok && m != "" {
				hl.Travel = m
			} else if params[render.ParamMapping] != nil {
				hl.Travel = "custom"
			}
		}
		if hl.Travel == "" {
			hl.Travel = v.Engine.Mapping(&l)
		}
		h.Looks = append(h.Looks, hl)
	}
	return h
}

// whereName says a place in words with the names its PlaceRefs carry, by
// the rules of app.PlaceName: "Porch", "Porch and Yard", "Shed, except
// Tower". A place taken off that is one of its places is left out of both
// lists, unless that leaves none.
func whereName(targets, except []PlaceRef) string {
	has := func(rs []PlaceRef, id string) bool {
		return slices.ContainsFunc(rs, func(r PlaceRef) bool { return r.ID == id })
	}
	var on, off []string
	for _, r := range targets {
		if !has(except, r.ID) {
			on = append(on, r.Name)
		}
	}
	for _, r := range except {
		if !has(targets, r.ID) {
			off = append(off, r.Name)
		}
	}
	if len(on) == 0 {
		on, off = nil, nil
		for _, r := range targets {
			on = append(on, r.Name)
		}
	}
	text := sayNames(on)
	if len(off) > 0 {
		text += ", except " + sayNames(off)
	}
	return text
}

// sayNames is "A", "A and B", "A, B and C".
func sayNames(ns []string) string {
	if len(ns) < 2 {
		return strings.Join(ns, "")
	}
	return strings.Join(ns[:len(ns)-1], ", ") + " and " + ns[len(ns)-1]
}

// placeName is a listed place's name in the site document.
func placeName(site *Site, id string) string {
	for _, p := range site.Places {
		if p.ID == id {
			return p.Name
		}
	}
	return names.Humanize(id)
}

// strips is each strip's condition and output now.
func (u *ui) strips() Strips {
	g := u.gens.get(u.app)
	var health map[string]output.ControllerHealth
	for _, x := range []any{u.app.Sink(), u.app.Stage()} {
		if h, ok := x.(output.HealthReporter); ok {
			health = h.Health()
			break
		}
	}
	out := Strips{Gen: g.site.Gen, Strips: make([]StripState, 0, len(g.site.Strips))}
	for _, st := range g.site.Strips {
		s := StripState{ID: st.ID, Condition: st.Condition}
		if st.Controller >= 0 && st.Controller < len(g.site.Controllers) {
			c := g.site.Controllers[st.Controller]
			if h, ok := health[c.ID]; ok && !c.Unassigned {
				s.Answers = h.Reachable
				s.Sending = h.Sending
			}
		}
		out.Strips = append(out.Strips, s)
	}
	return out
}

// dimmers is each dimmer's level and who set it. A setter that is not
// known (a hard stop lost it, or nobody set it here) is null, never a
// guess.
func (u *ui) dimmers() Dimmers {
	d := u.app.Dimmers()
	cfg := u.app.Current().Config
	dimmer := func(x app.Dimmer) Dimmer {
		out := Dimmer{Level: x.Level}
		if !x.By.IsZero() {
			src, at := u.sessions.source(x.By), x.At
			out.By, out.At = &src, &at
		}
		return out
	}
	out := Dimmers{House: dimmer(d.Master), Zones: make([]ZoneDimmer, 0, len(cfg.Zones))}
	for _, z := range cfg.Zones {
		out.Zones = append(out.Zones, ZoneDimmer{Zone: z.ID, Name: names.Zone(z.ID, z.Device.Name), Dimmer: dimmer(d.Zones[z.ID])})
	}
	return out
}

// library is the saved looks and shows.
func (u *ui) library() Library {
	g := u.gens.get(u.app)
	cfg := g.view.Config
	shows := map[string]bool{}
	for _, p := range g.site.Patterns {
		shows[p.ID] = p.Show
	}
	list := preset.New(cfg.Presets).List()
	out := Library{Looks: make([]LibraryLook, 0, len(list))}
	for _, p := range list {
		l := LibraryLook{ID: p.ID, Name: cmpOr(p.Name, names.Humanize(p.ID)), Pattern: p.Effect, Show: shows[p.Effect],
			Favorite: cfg.PresetPins[p.ID], Source: api.SourceConfig}
		if p.Saved {
			l.Source = api.SourceSaved
			l.Shadows = slices.ContainsFunc(cfg.Presets, func(q config.Preset) bool { return q.ID == p.ID && !q.Saved })
		}
		if m, ok := p.Params[render.ParamMapping].(string); ok {
			l.Travel = m
		}
		def, _ := json.Marshal(struct {
			E string
			P map[string]any
		}{p.Effect, p.Params})
		l.Thumb = "looks/" + url.PathEscape(p.ID) + "/thumb.png?v=" + version(def)
		out.Looks = append(out.Looks, l)
	}
	return out
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// presence is who is here: the screens with a socket open, and the other
// hands that changed something in the last ten minutes. A timer running
// out or Glowstack itself is nobody's hand, so neither is listed.
func (u *ui) presence() Presence {
	p := Presence{Screens: u.sessions.connected(), Others: []Active{}}
	cutoff := u.app.Clock.Now().Add(-presenceFor)
	seen := map[journal.By]bool{}
	entries := u.app.Journal.Entries()
	for _, e := range slices.Backward(entries) {
		if e.At.Before(cutoff) {
			break
		}
		if k := e.By.Kind; k == journal.KindScreen || k == journal.KindTimer || k == journal.KindSystem || seen[e.By] {
			continue
		}
		seen[e.By] = true
		p.Others = append(p.Others, Active{By: u.sessions.source(e.By), At: e.At})
	}
	return p
}
