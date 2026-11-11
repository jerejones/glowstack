// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"sync"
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
	topicPower    = "power"
	topicHealth   = "health"
	// topicMine is private: each screen is sent its own (mine.go).
	topicMine = "mine"
)

// allTopics are the topics every screen shares.
var allTopics = []string{topicServer, topicHouse, topicStrips, topicDimmers, topicLooks, topicPresence, topicPower}

// knownTopics are every topic: allTopics, which a socket watches unless it
// says otherwise, and the Workshop's (calibration, and health, decision
// E5.1), which it watches only when it asks.
var knownTopics = append(slices.Clone(allTopics), topicCalibration, topicHealth)

// eventTopics are the topics an event can change: all but power, which
// only a power sample changes (decision E3b.2).
var eventTopics = []string{topicServer, topicHouse, topicStrips, topicDimmers, topicLooks, topicPresence, topicHealth}

// watchable are the topics a screen can watch: the shared ones and its
// own. A new socket watches them all.
var watchable = append(slices.Clone(allTopics), topicMine)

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
	case topicPower:
		return u.powerTopic()
	case topicHealth:
		return u.healthTopic()
	case topicCalibration:
		return u.calibration()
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
	layers := u.app.Stack.List()
	h := House{Looks: make([]HouseLook, 0, len(layers))}
	for _, l := range layers {
		f := u.lookFacts(v, site, l)
		// The saved look it names, while it shows the library's version.
		shown := u.app.Shown(l)
		hl := HouseLook{
			ID: l.ID, Name: u.app.LookName(shown), Look: shown.Preset, Pattern: f.pattern,
			Owner: l.Owner, Started: l.Created, Settings: l.Params, Brightness: f.brightness,
			Place: f.where, Travel: f.travel,
		}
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
		h.Looks = append(h.Looks, hl)
	}
	return h
}

// facts are what the house topic and a try-on say about a look: where it
// is, its pattern, the brightness it asks for and its travel.
type facts struct {
	where      Where
	pattern    string
	brightness float64
	travel     string
}

// lookFacts reads a look's facts on the view v, naming its places as the
// site document does.
func (u *ui) lookFacts(v app.View, site *Site, l stack.Layer) facts {
	// Names come from the app's one rule, which the history's sentences
	// use too and which names places as the site document does.
	ref := func(ids []string) []PlaceRef {
		out := make([]PlaceRef, 0, len(ids))
		for _, id := range ids {
			out = append(out, PlaceRef{ID: id, Name: u.app.PlaceWord(id), Listed: site.listed(id)})
		}
		return out
	}
	f := facts{pattern: l.Effect, brightness: 1,
		where: Where{Targets: ref(l.Areas()), Except: ref(l.Except), Spans: [][2]int32{}, Name: u.app.PlaceName(l)}}
	if pix, err := v.Engine.Pixels(&l); err == nil {
		for _, r := range frames.Ranges(pix) {
			f.where.Spans = append(f.where.Spans, [2]int32(r))
		}
		f.where.Lights = len(pix)
	}
	if effect, params, err := v.Engine.Expand(&l); err == nil {
		f.pattern = effect
		common, _ := render.SplitParams(params)
		if c, err := render.ResolveCommon(common, render.Env{Pitch: 1, Palettes: v.Palettes}); err == nil {
			f.brightness = float64(c.Brightness)
		}
		if m, ok := params[render.ParamMapping].(string); ok && m != "" {
			f.travel = m
		} else if params[render.ParamMapping] != nil {
			f.travel = "custom"
		}
	}
	if f.travel == "" {
		f.travel = v.Engine.Mapping(&l)
	}
	return f
}

// listed reports whether the site document has a place with the id.
func (s *Site) listed(id string) bool {
	return slices.ContainsFunc(s.Places, func(p Place) bool { return p.ID == id })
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
	zones := slices.Clone(cfg.Zones)
	rank := func(z config.Zone) int { return config.Rank(cfg.Places.Order.Zones, z.ID) } // the order given in the app (E7)
	slices.SortStableFunc(zones, func(x, y config.Zone) int { return rank(x) - rank(y) })
	for _, z := range zones {
		out.Zones = append(out.Zones, ZoneDimmer{Zone: z.ID, Name: u.app.ZoneName(z.ID), Dimmer: dimmer(d.Zones[z.ID])})
	}
	return out
}

// library is the saved looks and shows.
func (u *ui) library() Library {
	g := u.gens.get(u.app)
	// The library changes without a reload (a library command): it is read
	// as it is now, not from the generation's copy.
	cfg := u.app.Current().Config
	shows := map[string]bool{}
	for _, p := range g.site.Patterns {
		shows[p.ID] = p.Show
	}
	list := preset.New(cfg.Presets).List()
	out := Library{Looks: make([]LibraryLook, 0, len(list)), Shows: u.libraryShows(cfg)}
	for _, p := range list {
		l := LibraryLook{ID: p.ID, Name: cmpOr(p.Name, names.Humanize(p.ID)), Pattern: p.Effect, Show: shows[p.Effect],
			Favorite: cfg.PresetPins[p.ID], Source: api.SourceConfig}
		if p.Saved {
			l.Source = api.SourceSaved
			if orig, ok := configOriginal(cfg, p.ID); ok {
				l.Shadows = true
				kept := u.lib.original(p.ID)
				l.OriginalChanged = kept != "" && kept != presetHash(orig)
			}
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
	for _, a := range u.others.since(cutoff) {
		p.Others = append(p.Others, Active{By: u.sessions.source(a.by), At: a.at})
	}
	return p
}

// others is when each source other than a screen, a timer or Glowstack
// itself last changed something: what presence lists, kept as changes are
// recorded, so building presence never reads the whole history.
type others struct {
	mu   sync.Mutex
	last map[journal.By]time.Time
}

type lastChange struct {
	by journal.By
	at time.Time
}

// note keeps a change, if its source is one presence lists.
func (o *others) note(e journal.Entry) {
	if k := e.By.Kind; k == journal.KindScreen || k == journal.KindTimer || k == journal.KindSystem {
		return
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.last == nil {
		o.last = map[journal.By]time.Time{}
	}
	if e.At.After(o.last[e.By]) {
		o.last[e.By] = e.At
	}
}

// since is each source that changed something at cutoff or later, the
// latest first; sources older than cutoff are forgotten.
func (o *others) since(cutoff time.Time) []lastChange {
	o.mu.Lock()
	defer o.mu.Unlock()
	var out []lastChange
	for by, at := range o.last {
		if at.Before(cutoff) {
			delete(o.last, by)
			continue
		}
		out = append(out, lastChange{by, at})
	}
	slices.SortFunc(out, func(a, b lastChange) int { return b.at.Compare(a.at) })
	return out
}
