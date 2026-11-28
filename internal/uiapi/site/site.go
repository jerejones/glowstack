// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package site builds the UI API's Site document, place/column/group/ladder
// graph, binary geometry table, and structural place coverage.
package site

import (
	"cmp"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/frames"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
	"github.com/jerejones/glowstack/internal/units"
)

// Strip conditions (Strip.Condition). The scene model records a strip's
// condition in its free-text status: "inop" is not wired yet, "repair"
// needs repair and "replace" is to be replaced. A status Glowstack does
// not know is read as not wired yet, as the live map hides it too.
const (
	ConditionWorking  = "working"
	ConditionNotWired = "not_wired"
	ConditionRepair   = "repair"
	ConditionReplace  = "replace"
)

// Condition reads a scene status into a Strip.Condition value.
func Condition(status string) string {
	switch status {
	case "", "working":
		return ConditionWorking
	case "repair":
		return ConditionRepair
	case "replace":
		return ConditionReplace
	default: // "inop", or anything else recorded
		return ConditionNotWired
	}
}

// buildSite makes the site document for v.
func Build(v app.View, effects *render.Registry, travels func(app.View) ([]wire.Travel, []wire.SiteNode)) *wire.Site {
	l := v.Layout
	s := &wire.Site{
		Gen: v.Gen, Lights: len(l.Pixels), DefaultTravel: v.Mappings.Default,
		Places: []wire.Place{}, Zones: []wire.Zone{}, Strips: []wire.Strip{}, Controllers: []wire.Controller{},
		Travels: []wire.Travel{}, Nodes: []wire.SiteNode{}, Patterns: []wire.Pattern{}, Palettes: []wire.Palette{}, Cameras: []wire.Camera{},
		CommonSettings: settings(render.CommonParams),
	}
	siteFades(s.CommonSettings, v.Config)
	g := newPlaceGraph(v.Config, l)
	s.Places = g.places()
	s.Everything = g.everything.id
	s.Columns = g.columns()
	s.Zones = g.zones(s.Columns)
	s.Strips = g.strips(s.Columns)
	s.Groups = g.groups(s.Columns)
	s.NewGroupAfter = g.newGroupAfter(s.Groups)
	for i, c := range l.Controllers {
		cj := wire.Controller{ID: c.ID, Name: names.Run(c.ID), Unassigned: names.Unassigned(c.ID), First: c.Base, Lights: c.Pixels, Strips: []int{}, Outputs: []wire.ControllerOutput{}}
		if v.Config != nil {
			if cc, ok := v.Config.Controller(c.ID); ok {
				for _, o := range cc.Outputs {
					cj.Outputs = append(cj.Outputs, wire.ControllerOutput{Output: o.Number, Start: o.Start, Count: o.Count})
				}
			}
		}
		for k := range l.Runs {
			if l.Runs[k].Controller == i {
				cj.Strips = append(cj.Strips, k)
			}
		}
		for _, p := range l.Plans {
			if p.IsScene() {
				if sc := p.Scene.Controllers[c.ID]; sc != nil {
					cj.At = &wire.Point{X: sc.Point.X, Y: sc.Point.Y, Z: sc.Point.Z}
				}
			}
		}
		s.Controllers = append(s.Controllers, cj)
	}
	if travels != nil {
		s.Travels, s.Nodes = travels(v)
	}
	for _, d := range effects.All() {
		p := wire.Pattern{ID: d.ID, Name: d.Name, Show: d.Extra != nil, Settings: settings(d.Params)}
		p.Gaps, p.GapsWhen = d.GapsRule()
		if w := d.WLED; w != nil {
			p.WLED = &wire.WLEDEffect{FX: w.FX, Name: w.Name}
		}
		s.Patterns = append(s.Patterns, p)
	}
	for _, p := range v.Palettes.All() {
		pj := wire.Palette{ID: p.ID, Name: p.Name, Step: p.Step, Wrap: p.Wrap, Stops: []wire.Stop{}}
		if p.WLED >= 0 {
			id := p.WLED
			pj.WLED = &id
		}
		for _, st := range p.Stops {
			pj.Stops = append(pj.Stops, wire.Stop{At: st.At, Color: st.Color.String()})
		}
		s.Palettes = append(s.Palettes, pj)
	}
	if mv := v.Config.Settings.Map.View; mv != nil {
		s.Cameras = append(s.Cameras, wire.Camera{ID: "home", Name: "Home", From: mv.From, To: mv.To, Direction: mv.Direction, FOV: mv.FOV})
	}
	s.Scene = SceneInfo(v)
	return s
}

// siteFades gives the fades every look has the site's own fade as their
// default (FX1, D1): the engine leaves fade_in and fade_out blank so that
// a look without one takes the site's, and a screen shows the effective
// value of every setting, so the site document says what blank means.
func siteFades(common []wire.Setting, c *config.Config) {
	if c == nil {
		return
	}
	for i := range common {
		var d *units.Duration
		switch common[i].Name {
		case render.ParamFadeIn:
			d = c.Settings.Fade.In
		case render.ParamFadeOut:
			d = c.Settings.Fade.Out
		}
		if d != nil {
			common[i].Default = d.String()
		}
	}
}

// settings converts a parameter schema.
func settings(ps []render.Param) []wire.Setting {
	out := make([]wire.Setting, len(ps))
	for i, p := range ps {
		out[i] = wire.Setting{Name: p.Name, Type: string(p.Type), Default: p.Default, Doc: p.Doc, Enum: p.Enum,
			Min: p.Min, Max: p.Max}
		if p.Type == render.TLength {
			out[i].Measure = string(cmp.Or(p.Measure, render.MeasureFlow))
		}
		if len(p.Fields) > 0 {
			out[i].Fields = settings(p.Fields)
		}
	}
	return out
}

// SceneInfo says what GET /scene serves for v.
func SceneInfo(v app.View) wire.Scene {
	l := v.Layout
	sc := wire.Scene{Kind: "none", Layers: []wire.SceneLayer{}, Plans: []wire.Plan{}, AutoRotate: v.Config.Settings.Map.AutoRotate}
	url := "scene?gen=" + strconv.FormatUint(v.Gen, 10)
	if i := SceneIndex(l); i >= 0 {
		sc.Kind, sc.URL = "model", url
		styles := v.Config.Settings.Map.Layers
		for _, ly := range l.Plans[i].Scene.Layers {
			st := styles[ly.Name]
			sc.Layers = append(sc.Layers, wire.SceneLayer{Name: ly.Name, Kind: ly.Kind, Color: st.Color, Opacity: st.Opacity, Visible: st.Visible})
		}
		return sc
	}
	for i, p := range l.Plans {
		pj := wire.Plan{URL: url + "&plan=" + strconv.Itoa(i), Scale: p.Scale, Z: p.Z}
		if i == 0 {
			pj.URL = url
		}
		if p.Drawing != nil {
			pj.ViewBox = p.Drawing.ViewBox
		}
		sc.Plans = append(sc.Plans, pj)
	}
	if len(sc.Plans) > 0 {
		sc.Kind, sc.URL = "plan", url
	}
	return sc
}

// sceneIndex is the index of the scene model in l.Plans, or -1.
func SceneIndex(l *layout.Layout) int {
	return slices.IndexFunc(l.Plans, func(p layout.Plan) bool { return p.IsScene() })
}

// placeGraph works out how the places, strips and zones relate, from
// their lights.
type placeGraph struct {
	cfg   *config.Config
	l     *layout.Layout
	runs  []stripInfo
	areas []*areaInfo // the named places, in config order
	byID  map[string]*areaInfo
	// zs are the config's zones, in order, with their areas' lights.
	zs []zoneInfo
	// everything is the place that is every strip: a named area with
	// exactly those lights, or "all".
	everything *areaInfo
}

type stripInfo struct {
	run    *layout.Run
	pixels []int32 // sorted
}

type areaInfo struct {
	id     string
	order  int     // config order; -1 for one made here
	pixels []int32 // sorted
	// per[k] is how many of strip k's lights it has.
	per map[int]int
	// whole is set when it is a union of whole strips.
	whole bool
}

type zoneInfo struct {
	cfg  *config.Zone
	area *areaInfo
}

func newPlaceGraph(cfg *config.Config, l *layout.Layout) *placeGraph {
	g := &placeGraph{cfg: cfg, l: l, byID: map[string]*areaInfo{}}
	for i := range l.Runs {
		a, _ := l.Area(layout.AreaRunPrefix + l.Runs[i].ID)
		g.runs = append(g.runs, stripInfo{run: &l.Runs[i], pixels: a.Pixels})
	}
	for i, a := range l.Areas {
		if names.InternalArea(a.ID) {
			continue
		}
		ai := g.info(a.ID, i, a.Pixels)
		g.areas = append(g.areas, ai)
		g.byID[a.ID] = ai
	}
	all, _ := l.Area(layout.AreaAll)
	for _, a := range g.areas {
		if slices.Equal(a.pixels, all.Pixels) {
			g.everything = a
			break
		}
	}
	if g.everything == nil {
		g.everything = g.info(layout.AreaAll, -1, all.Pixels)
	}
	for i := range cfg.Zones {
		z := &cfg.Zones[i]
		a := g.byID[z.Area]
		if a == nil { // a zone on a bookkeeping area
			ar, _ := l.Area(z.Area)
			a = g.info(z.Area, -1, ar.Pixels)
		}
		g.zs = append(g.zs, zoneInfo{cfg: z, area: a})
	}
	return g
}

func (g *placeGraph) info(id string, order int, pixels []int32) *areaInfo {
	ai := &areaInfo{id: id, order: order, pixels: pixels, per: map[int]int{}, whole: true}
	for _, p := range pixels {
		if r := g.l.Pixels[p].Run; r >= 0 {
			ai.per[int(r)]++
		} else {
			ai.whole = false // lights on no strip
		}
	}
	for k, n := range ai.per {
		if n != g.runs[k].run.Count {
			ai.whole = false
		}
	}
	return ai
}

// stripList is the strips a place has lights on, in strip order.
func (a *areaInfo) stripList() []int {
	out := make([]int, 0, len(a.per))
	for k := range a.per {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// holds reports whether a has every light of strip k.
func (g *placeGraph) holds(a *areaInfo, k int) bool { return a.per[k] == g.runs[k].run.Count }

// zoneOf is strip k's zone: the smallest zone it is wholly in (ties in
// config order), else the smallest zone with some of its lights (a zone
// that is part of a strip), or nil.
func (g *placeGraph) zoneOf(k int) *zoneInfo {
	var best *zoneInfo
	for _, whole := range []bool{true, false} {
		for i := range g.zs {
			z := &g.zs[i]
			in := z.area.per[k] > 0
			if whole {
				in = g.holds(z.area, k)
			}
			if in && (best == nil || len(z.area.pixels) < len(best.area.pixels)) {
				best = z
			}
		}
		if best != nil {
			return best
		}
	}
	return nil
}

// zoneFor is the zone whose place is a, or nil.
func (g *placeGraph) zoneFor(a *areaInfo) *zoneInfo {
	for i := range g.zs {
		if g.zs[i].area == a {
			return &g.zs[i]
		}
	}
	return nil
}

// name is what a place is called: "Everything", a zone's name, or its
// id made into words.
func (g *placeGraph) name(a *areaInfo) string {
	if n := g.given(a.id); n != "" && a != g.everything {
		return n // named in the app (E7)
	}
	return g.configName(a)
}

func (g *placeGraph) places() []wire.Place {
	list := []*areaInfo{g.everything}
	for _, a := range g.areas {
		if a != g.everything {
			list = append(list, a)
		}
	}
	out := make([]wire.Place, 0, len(list))
	for _, a := range list {
		p := wire.Place{ID: a.id, Name: g.name(a), Everything: a == g.everything, Lights: len(a.pixels),
			Spans: Spans(a.pixels), Strips: a.stripList(), Partial: []int{}, Zones: []string{}}
		if z := g.zoneFor(a); z != nil {
			p.Zone = z.cfg.ID
		}
		for _, k := range p.Strips {
			if !g.holds(a, k) {
				p.Partial = append(p.Partial, k)
			}
		}
		for _, z := range g.zs {
			if Overlaps(a.pixels, z.area.pixels) {
				p.Zones = append(p.Zones, z.cfg.ID)
			}
		}
		if g.given(a.id) != "" && a != g.everything {
			p.Renamed, p.ConfigName = true, g.configName(a)
		}
		p.Also = slices.Clone(g.cfg.Places.Also[a.id])
		out = append(out, p)
	}
	g.sortPlaces(out)
	return out
}

// zones are the config's zones, each with the columns of cols that have
// strips in it.
func (g *placeGraph) zones(cols []wire.Column) []wire.Zone {
	out := make([]wire.Zone, 0, len(g.zs))
	for _, z := range g.zs {
		zj := wire.Zone{ID: z.cfg.ID, Name: cmp.Or(g.given(z.area.id), names.Zone(z.cfg.ID, z.cfg.Device.Name)), Place: z.area.id, Travel: z.cfg.Mapping,
			Strips: z.area.stripList(), Columns: []wire.Column{}}
		for _, c := range cols {
			if firstIn(c.Strips, z.area.per) >= 0 {
				zj.Columns = append(zj.Columns, c)
			}
		}
		slices.SortStableFunc(zj.Columns, func(x, y wire.Column) int {
			return cmp.Or(cmp.Compare(g.rankPlace(x.Place), g.rankPlace(y.Place)), cmp.Compare(firstIn(x.Strips, z.area.per), firstIn(y.Strips, z.area.per)))
		})
		out = append(out, zj)
	}
	slices.SortStableFunc(out, func(x, y wire.Zone) int { return cmp.Compare(g.rankZone(x.ID), g.rankZone(y.ID)) })
	return out
}

// columns divide the house's strips among the smallest named places, for
// the stack's columns; each zone shows the ones with strips in it. The
// candidates are the named places made of whole strips that hold none of
// the zones they touch whole. Taken smallest first, a candidate is a
// column unless it shares a strip with one already taken: places inside
// one zone before places that span zones, then fewer strips, fewer
// lights, config order. Each strip left over is a column of its own.
// One division for the whole house means a place that spans zones is a
// column under every zone it touches, or under none. They are in order of
// their first strip.
func (g *placeGraph) columns() []wire.Column {
	type cand struct {
		a     *areaInfo
		spans bool
	}
	var cands []cand
	for _, a := range g.areas {
		if !a.whole || len(a.per) == 0 {
			continue
		}
		c, keep := cand{a: a}, true
		touched := 0
		for _, z := range g.zs {
			if !Overlaps(a.pixels, z.area.pixels) {
				continue
			}
			touched++
			if Subset(z.area.stripList(), a.stripList()) {
				keep = false // it holds a whole zone: a zone or more, not a column
			}
		}
		c.spans = touched > 1
		if keep {
			cands = append(cands, c)
		}
	}
	slices.SortStableFunc(cands, func(x, y cand) int {
		if x.spans != y.spans {
			if x.spans {
				return 1
			}
			return -1
		}
		return cmp.Or(cmp.Compare(len(x.a.per), len(y.a.per)), cmp.Compare(len(x.a.pixels), len(y.a.pixels)),
			cmp.Compare(x.a.order, y.a.order))
	})
	taken := map[int]bool{}
	cols := []wire.Column{}
	// The overlay's columns first (E7.3), then the rule for the rest.
	for _, a := range g.fixedColumns() {
		cands = slices.Insert(cands, 0, cand{a: a})
	}
	for _, c := range cands {
		strips := c.a.stripList()
		if slices.ContainsFunc(strips, func(k int) bool { return taken[k] }) {
			continue
		}
		for _, k := range strips {
			taken[k] = true
		}
		cols = append(cols, wire.Column{Place: c.a.id, Name: g.name(c.a), Strips: strips})
	}
	for k := range g.runs {
		if !taken[k] {
			id, name := g.stripPlace(k)
			cols = append(cols, wire.Column{Place: id, Name: name, Strips: []int{k}})
		}
	}
	slices.SortStableFunc(cols, func(x, y wire.Column) int { return cmp.Compare(x.Strips[0], y.Strips[0]) })
	g.sortColumns(cols)
	return cols
}

// firstIn is the first of strips that is in the zone.
func firstIn(strips []int, in map[int]int) int {
	for _, k := range strips {
		if in[k] > 0 {
			return k
		}
	}
	return -1
}

// stripPlace is the target that is exactly strip k, and its name: the
// first named place with the same lights, or "run:<id>".
func (g *placeGraph) stripPlace(k int) (string, string) {
	for _, a := range g.areas {
		if slices.Equal(a.pixels, g.runs[k].pixels) {
			return a.id, g.name(a)
		}
	}
	r := g.runs[k].run
	return layout.AreaRunPrefix + r.ID, g.stripName(k)
}

// strips are the strips, each with its ladder; cols are the house's
// columns.
func (g *placeGraph) strips(cols []wire.Column) []wire.Strip {
	l := g.l
	out := make([]wire.Strip, 0, len(g.runs))
	for k, si := range g.runs {
		r := si.run
		c := l.Controllers[r.Controller]
		place, _ := g.stripPlace(k)
		st := wire.Strip{
			ID: r.ID, Name: g.stripName(k), Renamed: g.given(layout.AreaRunPrefix+r.ID) != "", Unassigned: names.Unassigned(r.ID), Place: place, Controller: r.Controller,
			First: c.Base + int32(min(r.First, r.Last)), Last: c.Base + int32(max(r.First, r.Last)),
			Reversed: r.Step < 0, Lights: r.Count, Length: r.Length, Condition: ConditionWorking,
		}
		for _, p := range si.pixels {
			if l.Pixels[p].Dead {
				st.Dead++
			}
		}
		st.Drawn = len(si.pixels) > 0 && l.Pixels[si.pixels[0]].HasPlan()
		if r.Plan >= 0 && r.PlanPath != nil && l.Plans[r.Plan].Scene != nil {
			if sr := l.Plans[r.Plan].Scene.Runs[r.PlanPath.ID]; sr != nil {
				st.Condition = Condition(sr.Status)
			}
		}
		z := g.zoneOf(k)
		if z != nil {
			st.Zone = z.cfg.ID
		}
		// The strip's column, when it is a named place inside its zone,
		// must be a rung.
		var col *areaInfo
		for _, c := range cols {
			if a := g.byID[c.Place]; a != nil && slices.Contains(c.Strips, k) && (z == nil || Subset(a.pixels, z.area.pixels)) {
				col = a
			}
		}
		st.Ladder = g.ladder(k, z, col)
		out = append(out, st)
	}
	numberSameNames(out)
	return out
}

// ladder is strip k's ladder in zone z (nil for none): the strip, the
// named places made of whole strips that hold all of it (inside z, when
// it has one), the zone, then everything, smallest first, each holding
// every light of the rung before: a place that overlaps a smaller rung
// without holding it is left out, so each tap only widens. Places with
// the same lights are one rung, named for the zone, else the first named
// place, else the strip.
// A zone that holds the strip's zone is a rung after it.
// col, when not nil, is the strip's column, a named place inside its
// zone: only places inside it or holding it are rungs, so the chain goes
// through it and a tap on a strip reaches the place it is drawn under.
func (g *placeGraph) ladder(k int, z *zoneInfo, col *areaInfo) []wire.Rung {
	type rung struct {
		pixels []int32
		places []*areaInfo // named places with these lights, config order
		strip  bool
	}
	var rungs []*rung
	add := func(pixels []int32, a *areaInfo, strip bool) {
		for _, r := range rungs {
			if slices.Equal(r.pixels, pixels) {
				r.strip = r.strip || strip
				if a != nil && !slices.Contains(r.places, a) {
					r.places = append(r.places, a)
				}
				return
			}
		}
		r := &rung{pixels: pixels, strip: strip}
		if a != nil {
			r.places = []*areaInfo{a}
		}
		rungs = append(rungs, r)
	}
	add(g.runs[k].pixels, nil, true)
	for _, a := range g.areas {
		if a.whole && g.holds(a, k) && (z == nil || Subset(a.pixels, z.area.pixels)) &&
			(col == nil || Subset(a.pixels, col.pixels) || Subset(col.pixels, a.pixels)) {
			add(a.pixels, a, false)
		}
	}
	if z != nil && z.area.whole {
		add(z.area.pixels, z.area, false)
		// Zones that hold its zone: a zone inside a zone widens to it.
		for _, outer := range g.zs {
			if outer.area.whole && outer.area != z.area && Subset(z.area.pixels, outer.area.pixels) {
				add(outer.area.pixels, outer.area, false)
			}
		}
	}
	add(g.everything.pixels, g.everything, false)
	slices.SortStableFunc(rungs, func(x, y *rung) int { return cmp.Compare(len(x.pixels), len(y.pixels)) })
	// Keep a chain: each rung holds the one before.
	chain := rungs[:1]
	for _, r := range rungs[1:] {
		if Subset(chain[len(chain)-1].pixels, r.pixels) {
			chain = append(chain, r)
		}
	}
	rungs = chain

	out := make([]wire.Rung, 0, len(rungs))
	for _, r := range rungs {
		slices.SortStableFunc(r.places, func(x, y *areaInfo) int { return cmp.Compare(x.order, y.order) })
		rj := wire.Rung{Strip: r.strip, Lights: len(r.pixels), Also: []string{}}
		var lead *areaInfo
		for _, a := range r.places {
			if zf := g.zoneFor(a); zf != nil && rj.Zone == "" {
				rj.Zone, lead = zf.cfg.ID, a
			}
			if a == g.everything {
				rj.Everything = true
			}
		}
		if lead == nil && len(r.places) > 0 {
			lead = r.places[0]
		}
		if lead != nil {
			rj.Place, rj.Name = lead.id, g.name(lead)
		} else {
			rj.Place, rj.Name = g.stripPlace(k)
		}
		// A named place, by its identity: the strip's own rung is the run's place (FX3a review 1, S3).
		rj.Named = !strings.HasPrefix(rj.Place, layout.AreaRunPrefix)
		for _, a := range r.places {
			if a != lead && a.order >= 0 {
				rj.Also = append(rj.Also, a.id)
			}
		}
		out = append(out, rj)
	}
	return out
}

// spans are sorted, unique ids as inclusive ranges.
func Spans(ids []int32) [][2]int32 {
	out := [][2]int32{}
	for _, r := range frames.Ranges(ids) {
		out = append(out, [2]int32(r))
	}
	return out
}

// subset reports whether sorted a is a subset of sorted b.
func Subset[T cmp.Ordered](a, b []T) bool {
	j := 0
	for _, p := range a {
		for j < len(b) && b[j] < p {
			j++
		}
		if j == len(b) || b[j] != p {
			return false
		}
	}
	return true
}

// overlaps reports whether sorted a and b share an element.
func Overlaps[T cmp.Ordered](a, b []T) bool {
	i, j := 0, 0
	for i < len(a) && j < len(b) {
		switch {
		case a[i] == b[j]:
			return true
		case a[i] < b[j]:
			i++
		default:
			j++
		}
	}
	return false
}
