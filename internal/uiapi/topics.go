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
	"github.com/jerejones/glowstack/internal/uiapi/claim"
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
	// topicShows is the saved shows with their cues and acts, sent only to
	// a screen that asks for it (the show editor, decision 32): never to
	// the phone, whose watch doesn't name it.
	topicShows = "shows"
)

// allTopics are the topics every screen shares.
var allTopics = []string{topicServer, topicHouse, topicStrips, topicDimmers, topicLooks, topicPresence, topicPower}

// knownTopics are every topic: allTopics, which a socket watches unless it
// says otherwise, and the Workshop's (calibration, health, decision E5.1,
// and the schedule), which it watches only when it asks.
var knownTopics = append(slices.Clone(allTopics), topicCalibration, topicHealth, topicSchedule, topicShows)

// eventTopics are the topics an event can change: all but power, which
// only a power sample changes (decision E3b.2).
var eventTopics = []string{topicServer, topicHouse, topicStrips, topicDimmers, topicLooks, topicPresence, topicHealth, topicShows}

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
	case topicSchedule:
		return u.scheduleTopic()
	case topicShows:
		return u.showsTopic()
	}
	return nil
}

func (u *ui) serverInfo() ServerInfo {
	_, zone := u.siteZone()
	return ServerInfo{Version: u.version, Boot: u.boot, Gen: u.app.Current().Gen, Practice: u.practice, Started: u.started, Zone: zone}
}

// house is the looks on the house, top first.
func (u *ui) house() House {
	h, _ := u.houseDetail()
	return h
}

// houseDetail is the house topic, and for each look (in its order) what
// the light path reads of it.
func (u *ui) houseDetail() (House, []lookPath) {
	v := u.app.Current()
	site := u.gens.get(u.app).site
	layers := u.app.Stack.List()
	h := House{Looks: make([]HouseLook, 0, len(layers))}
	saved := u.described.all()
	cover := make([]coverLook, 0, len(layers))
	for _, l := range layers {
		f := u.lookFacts(v, site, l)
		// The saved look it names, while it shows the library's version.
		shown := u.app.Shown(l)
		hl := HouseLook{
			ID: l.ID, Name: u.app.LookName(shown), Look: shown.Preset, Pattern: f.pattern,
			Owner: l.Owner, Started: l.Created, Settings: l.Params, Brightness: f.brightness,
			Place: f.where, Travel: f.travel, Travels: u.layerTravels(v, l),
		}
		if l.Show != nil {
			hl.ShowVersion = l.Show.Version
		}
		if hl.Settings == nil {
			hl.Settings = map[string]any{}
		}
		hl.Values = f.values
		if hl.Values == nil {
			hl.Values = map[string]any{}
		}
		if zone, ok := strings.CutPrefix(l.Owner, stack.OwnerWLEDPrefix); ok {
			hl.Device, _, _ = strings.Cut(zone, "/")
		}
		if t, ok := l.Lifetime.Expires(l.Created); ok {
			hl.Until = &t
			hl.Ends = u.wallEnd(t, u.app.Clock.Now(), "")
		}
		if !l.ChangedBy.IsZero() {
			src, at := u.sessions.source(l.ChangedBy), l.ChangedAt
			hl.ChangedBy, hl.ChangedAt = &src, &at
		}
		pix := f.pixels
		hl.Values = hl.Settings
		if f.values != nil {
			hl.Values = f.values
		}
		L, err := v.Engine.Inspect(&l)
		if err != nil {
			L = nil
		}
		if L != nil {
			hl.Pitch = L.Pitch
		}
		named, kind := travelOf(v, L, &l)
		hl.About = about(L, hl.Name, travelWord(v.Config, named), kind, describedAs(v.Config, saved, l.Preset, hl.Pattern)...)
		cover = append(cover, coverLook{id: l.ID, name: hl.Name, lights: pix})
		h.Looks = append(h.Looks, hl)
	}
	// What each look did to each light, measured from the last samples of
	// the composition, gives coverage, the covered cells and the amber
	// line (E3a.1, E3c.3).
	g := u.gens.get(u.app)
	win := u.measured.Window(g.view.Gen)
	names := make(map[string]string, len(cover))
	for _, c := range cover {
		names[c.id] = c.name
	}
	path := u.pathNow(g)
	h.Version = path.ver.String()
	paths := make([]lookPath, len(h.Looks))
	shows := make([]shownLook, len(h.Looks))
	for i := range h.Looks {
		shows[i] = shownLook{id: h.Looks[i].ID, lights: cover[i].lights, covers: h.Looks[i].SeeThrough.Mode == "off"}
	}
	h.Places = placeShows(site, len(v.Layout.Pixels), shows)
	// What a show put on now would go over: the whole house, on top (showPutOn; FX4b, TB14).
	h.UnderPutOn = underPlace(nil, cover)
	for i := range h.Looks {
		hl, c := &h.Looks[i], cover[i]
		lm := win.Look(path.ver, layers[i], c.lights)
		paths[i] = lookPath{id: hl.ID, name: hl.Name, place: hl.Place.Name, lights: c.lights,
			rec: lm, ver: path.ver, brightness: hl.Brightness, strength: hl.SeeThrough.Amount}
		// The looks that hide it, top first, from the record: on the
		// house, or still fading out after being taken off.
		hl.HiddenBy = []LookName{}
		paths[i].hidLights = lm.HiddenCounts()
		for _, hider := range lm.HiddenBy() {
			name := u.app.LookName(hider)
			if j := slices.IndexFunc(cover, func(c coverLook) bool { return c.id == hider.ID }); j >= 0 {
				name = cover[j].name
			}
			hl.HiddenBy = append(hl.HiddenBy, LookName{ID: hider.ID, Name: name})
			paths[i].hiddenBy = append(paths[i].hiddenBy, name)
		}
		hl.Showing = claim.Showing(lm)
		hl.Cells, hl.Covered = g.lights.cells(c.lights, lm)
		hl.NotShowing = path.notShowing(paths[i])
		if hl.NotShowing == nil {
			hl.CantLight = path.cantLight(paths[i])
		}
	}
	h.Zones = path.zoneClaims(g.site, paths)
	return h, paths
}

// describedAs are the descriptions given for a look, most binding first:
// what looks.describe saved for its look (or show), the look's describe
// in the config, and its show's.
func describedAs(cfg *config.Config, saved map[string]config.Describe, look, pattern string) []*config.Describe {
	var out []*config.Describe
	for _, id := range []string{look, pattern} {
		if d, ok := saved[id]; ok && id != "" {
			out = append(out, &d)
		}
	}
	if p, ok := cfg.Preset(look); ok && look != "" {
		out = append(out, p.Describe)
	}
	for _, s := range cfg.ShowsInEffect() { // the app's version, where changed here
		if s.ID == pattern {
			out = append(out, s.Describe)
		}
	}
	return out
}

// facts are what the house topic and a try-on say about a look: where it
// is, its pattern, the brightness it asks for and its travel.
type facts struct {
	where      Where
	pattern    string
	brightness float64
	travel     string
	// values are the settings it plays with: its saved look's, with its own over them.
	values map[string]any
	// pixels are its lights, in order (nil when they can't be read).
	pixels []int32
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
	f := facts{pattern: l.Effect, brightness: 1, values: l.Params,
		where: Where{Targets: ref(l.Areas()), Except: ref(l.Except), Spans: [][2]int32{}, Name: u.app.PlaceName(l)}}
	if pix, err := v.Engine.Pixels(&l); err == nil {
		f.pixels = pix
		for _, r := range frames.Ranges(pix) {
			f.where.Spans = append(f.where.Spans, [2]int32(r))
		}
		f.where.Lights = len(pix)
	}
	if effect, params, err := v.Engine.Expand(&l); err == nil {
		f.pattern = effect
		if params != nil {
			f.values = params
		}
		common, _ := render.SplitParams(params)
		if c, err := render.ResolveCommon(common, render.Env{Pitch: 1, Palettes: v.Palettes}); err == nil {
			f.brightness = float64(c.Brightness)
		}
		// The travel it moves along, as the renderer chooses it (engine.Engine.Travels: its own, or its place's when
		// it names none, "" included); "custom" for one of its own not saved (an inline mapping).
		if _, inline := params[render.ParamMapping].(map[string]any); inline {
			f.travel = "custom"
		} else if ts, _, err := v.Engine.Travels(&l); err == nil && len(ts) > 0 {
			f.travel = ts[0]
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

// lastAnswered is when each controller last answered a check, by id, from
// the health the strips read (FX1b, P12).
func (u *ui) lastAnswered() map[string]time.Time {
	out := map[string]time.Time{}
	for _, x := range []any{u.app.Sink(), u.app.Stage()} {
		if h, ok := x.(output.HealthReporter); ok {
			for id, c := range h.Health() {
				if c.LastSeen != nil {
					out[id] = *c.LastSeen
				}
			}
			break
		}
	}
	return out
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

// library is the saved looks and shows: every look (preset), then every
// show of the config that no look of the same id stands for, each
// described (slice E2).
func (u *ui) library() Library {
	g := u.gens.get(u.app)
	// The library changes without a reload (a library command): it is read
	// as it is now, not from the generation's copy.
	v := u.app.Current()
	cfg := v.Config
	shows := map[string]bool{}
	for _, p := range g.site.Patterns {
		shows[p.ID] = p.Show
	}
	saved := u.described.all()
	// A look is described as it would be put on Everything.
	describeLook := func(l stack.Layer, name string) About {
		l.Target = g.site.Everything
		L, err := v.Engine.Inspect(&l)
		if err != nil {
			L = nil
		}
		named, kind := travelOf(v, L, &l)
		effect := l.Effect
		if p, ok := cfg.Preset(l.Preset); ok {
			effect = p.Effect
		}
		return about(L, name, travelWord(cfg, named), kind, describedAs(cfg, saved, l.Preset, effect)...)
	}
	list := preset.New(cfg.Presets).List()
	out := Library{Looks: make([]LibraryLook, 0, len(list)+len(cfg.Shows)+len(cfg.SavedShows.Shows)), Shows: u.libraryShows(cfg)}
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
		l.Travels = u.libraryTravels(v, p.ID, "")
		def, _ := json.Marshal(struct {
			E string
			P map[string]any
		}{p.Effect, p.Params})
		l.Thumb = "looks/" + url.PathEscape(p.ID) + "/thumb.png?v=" + version(def)
		l.About = describeLook(stack.Layer{Preset: p.ID}, l.Name)
		out.Looks = append(out.Looks, l)
	}
	for _, s := range cfg.ShowsInEffect() { // saved here too (E9b)
		if slices.ContainsFunc(list, func(p config.Preset) bool { return p.ID == s.ID }) {
			continue
		}
		def, _ := json.Marshal(s)
		l := LibraryLook{ID: s.ID, Name: cmpOr(s.Name, names.Humanize(s.ID)), Pattern: s.ID, Show: true, Source: api.SourceConfig,
			Thumb: "looks/" + url.PathEscape(s.ID) + "/thumb.png?v=" + version(def), Travels: u.libraryTravels(v, "", s.ID)}
		l.About = describeLook(stack.Layer{Effect: s.ID}, l.Name)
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
	by := e.By
	by.Timed = "" // the schedule is one source, whichever timed look
	if e.At.After(o.last[by]) {
		o.last[by] = e.At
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
