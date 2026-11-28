// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// Travels made here (slice E4; decision E4.1 in docs/architecture.md).
// The commands travel.save, .rename, .delete, .restore, .duplicate and
// .move change the data folder's mappings.saved.yaml, staged as values
// (values.go: travel/<id>, tname/<id>, order/travel), each an undo item
// with its footprint, and written as one replace under the data gate,
// outside the house transaction (app.Held.SetTravels; the build's
// decision 25). Saving, restoring or deleting a
// travel changes every look that moves along it at once, a look on the
// house and a look inside a show included: the engine is given the new
// solve in place of the old. So a command that would change a look that
// uses the travel asks first (needs_confirm), naming every look; a
// rename, a move or a duplicate changes no look. A change names the
// version of the travel the screen showed (decision 19).

// maxTravelName is the longest name a travel takes, in characters.
const maxTravelName = 40

// travelDef is a travel's definition kept here, the value of
// travel/<id>: its fields (a mappings.yaml entry's), or none (Fields nil:
// the config's own, or no travel), or deleted here (Gone).
type travelDef struct {
	Fields map[string]any
	Gone   bool
}

// version is the definition's travel version, "" for none.
func (d travelDef) version() string {
	if d.Fields == nil {
		return ""
	}
	return config.TravelVersion(d.Fields)
}

// isPath reports whether a kind is a path a travel can be saved as: not
// local, index or plan.
func isPath(kind string) bool {
	return kind != config.KindLocal && kind != config.KindIndex && kind != config.KindPlan
}

// travelsNow is the travels file as this command has it: what it staged,
// else the current one.
func (x *run) travelsNow() config.Travels {
	if x.travels != nil {
		return *x.travels
	}
	return x.u.app.Current().Config.Travels
}

// travelName is a travel as a person reads it: the name given it here,
// else its id in words.
func travelName(cfg *config.Config, id string) string {
	if n := cfg.Travels.Names[id]; n != "" {
		return n
	}
	return names.Humanize(id)
}

// listedTravels are the travels the site document lists, in their order:
// the order given here, then the config's (the built-ins, the flows, the
// other kinds). A travel deleted here is not listed.
func listedTravels(cfg *config.Config) []string {
	ids := []string{config.MappingLocal, config.MappingIndex, config.MappingPlan}
	gone := func(id string) bool {
		return slices.Contains(cfg.Travels.Deleted, id) && !cfg.TravelFromConfig(id) && !cfg.TravelSaved(id)
	}
	for _, f := range cfg.Flows {
		ids = append(ids, f.ID)
	}
	for _, m := range cfg.Mappings {
		if !gone(m.ID) {
			ids = append(ids, m.ID)
		}
	}
	slices.SortStableFunc(ids, func(a, b string) int {
		return config.Rank(cfg.Travels.Order, a) - config.Rank(cfg.Travels.Order, b)
	})
	return ids
}

// travelSource is where a travel comes from: "builtin", "config" or
// "saved".
func travelSource(cfg *config.Config, id string) string {
	switch {
	case id == config.MappingLocal || id == config.MappingIndex || id == config.MappingPlan:
		return "builtin"
	case cfg.TravelFromConfig(id):
		return "config"
	}
	return "saved"
}

// buildTravels is the site document's travels and nodes for v.
func buildTravels(v app.View) ([]Travel, []SiteNode) {
	cfg, l := v.Config, v.Layout
	out := []Travel{}
	for _, id := range listedTravels(cfg) {
		mp, ok := v.Mappings.Get(id)
		if !ok {
			continue
		}
		fields := cfg.TravelFields(id)
		kind := defKind(cfg, id, mp)
		t := Travel{ID: id, Name: travelName(cfg, id), Kind: kind, Source: travelSource(cfg, id),
			Renamed: cfg.Travels.Names[id] != "", Path: isPath(kind), Version: config.TravelVersion(fields), Def: fields}
		t.ChangedHere = t.Source == "config" && cfg.TravelSaved(id)
		t.Handle = travelHandle(cfg, l, id, mp)
		if problem := v.Mappings.Fallback(id); problem != "" {
			t.Fallback = &TravelFallback{Kind: mp.Kind, Problem: problem}
			// Its ends are the fallback's, not the definition's: none.
			t.Handle.Near, t.Handle.Far = nil, nil
		}
		out = append(out, t)
	}
	nodes := []SiteNode{}
	for _, n := range l.Nodes {
		nodes = append(nodes, SiteNode{ID: n.ID, At: nodeAt(n)})
	}
	return out, nodes
}

// defKind is the kind travel id's definition has (mp's, for a built-in).
func defKind(cfg *config.Config, id string, mp *layout.Mapping) string {
	if slices.ContainsFunc(cfg.Flows, func(f config.Flow) bool { return f.ID == id }) {
		return config.KindFlow
	}
	for _, m := range cfg.Mappings {
		if m.ID == id {
			return m.Kind
		}
	}
	return mp.Kind
}

// notAPath refuses changing or copying a travel that isn't a path, in
// words for where it comes from.
func notAPath(t Travel, verb string) *ErrorDetail {
	if t.Source == "builtin" {
		return &ErrorDetail{Code: "not_a_path", Text: t.Name + " is built in, so it isn't " + verb + ".", Fix: "Save a new travel instead."}
	}
	return &ErrorDetail{Code: "not_a_path", Text: t.Name + " travels each strip by itself or in a fixed order, not along a path, so it isn't " + verb + " here.",
		Fix: "Save a new travel instead."}
}

// nodeAt is where a node is, or nil.
func nodeAt(n layout.Node) *Point {
	if n.Plan < 0 || math.IsNaN(n.X) || math.IsNaN(n.Y) {
		return nil
	}
	return &Point{X: n.X, Y: n.Y, Z: n.Z}
}

// travelPoint is a point reference as a handle draws it.
func travelPoint(l *layout.Layout, p *config.PointRef) *TravelPoint {
	if p == nil {
		return nil
	}
	tp := &TravelPoint{Node: p.Node}
	if x, y, z, _, err := l.Point(p); err == nil {
		tp.At = &Point{X: x, Y: y, Z: z}
	}
	return tp
}

// travelHandle is what the studio's handle for travel id (solved as mp)
// needs: by its kind, what to draw and drag, and its two directions in
// words.
func travelHandle(cfg *config.Config, l *layout.Layout, id string, mp *layout.Mapping) TravelHandle {
	var f *config.Flow
	var m *config.Mapping
	for i := range cfg.Flows {
		if cfg.Flows[i].ID == id {
			f = &cfg.Flows[i]
		}
	}
	for i := range cfg.Mappings {
		if cfg.Mappings[i].ID == id {
			m = &cfg.Mappings[i]
		}
	}
	if f == nil && m == nil {
		// A built-in (local, index, plan): its kind is the solve's.
		m = &config.Mapping{ID: id, Kind: mp.Kind}
	}
	return handleFor(l, f, m, mp)
}

// handleFor is the handle of a travel defined as flow f or mapping m (one
// of the two), solved as mp: travelHandle's, and the Travel view's for a
// definition not saved (views.go).
func handleFor(l *layout.Layout, f *config.Flow, m *config.Mapping, mp *layout.Mapping) TravelHandle {
	h := TravelHandle{Kind: "none"}
	switch {
	case f != nil:
		h.Kind, h.Forward, h.Backward = "path", "Away from the start", "Toward the start"
		h.Start = travelPoint(l, &config.PointRef{Node: f.Origin})
	case m.Kind == config.KindLocal:
		h.Forward, h.Backward = "Along each strip", "Back along each strip"
		return h
	case m.Kind == config.KindIndex:
		h.Forward, h.Backward = "In wiring order", "Against wiring order"
		return h
	case m.Kind == config.KindPlan:
		h.Forward, h.Backward = "Across the plan", "Back across the plan"
		return h
	case m.Kind == config.KindAxis:
		h.Kind = "arrow"
		d := axisDirection(l, m)
		h.Direction = &Point{X: d[0], Y: d[1], Z: d[2]}
		across := math.Hypot(d[0], d[1])
		h.Upright = math.Abs(d[2]) > across
		if across > 1e-9 {
			deg := math.Atan2(d[1], d[0]) * 180 / math.Pi
			h.Heading = &deg
		}
		switch {
		case h.Upright && d[2] < 0:
			h.Forward, h.Backward = "Down", "Up"
		case h.Upright:
			h.Forward, h.Backward = "Up", "Down"
		default:
			h.Forward, h.Backward = "The way the arrow points", "Against the arrow"
		}
	case m.Kind == config.KindRadial:
		h.Kind, h.Forward, h.Backward = "pin", "Out from the pin", "In toward the pin"
		h.Start, h.Horizontal = travelPoint(l, m.Center), m.Horizontal
	case m.Kind == config.KindAngular:
		h.Kind, h.Forward, h.Backward = "around", "Counter-clockwise, seen from above", "Clockwise, seen from above"
		h.Start = travelPoint(l, m.Center)
		if m.Lap != nil {
			h.Lap = m.Lap.Value
		}
		if m.Angle != nil {
			h.Angle = m.Angle.Degrees()
		}
	case m.Kind == config.KindRoute:
		h.Kind, h.Forward, h.Backward = "route", "In the order drawn", "Against the order drawn"
		h.Closed = m.Closed == nil || *m.Closed
		var at [][3]float64
		for i := range m.Points {
			p := travelPoint(l, &m.Points[i])
			h.Points = append(h.Points, *p)
			if p.At != nil {
				at = append(at, [3]float64{p.At.X, p.At.Y, p.At.Z})
			}
		}
		if m.Lap != nil {
			h.Lap = m.Lap.Value
		} else {
			h.Lap = pathLength(at, h.Closed)
		}
	}
	h.Near, h.Far = travelEnds(l, mp)
	return h
}

// axisDirection is an axis travel's direction as a unit vector, as the
// solver takes it: its direction, its angle across the ground, or from
// one point toward another.
func axisDirection(l *layout.Layout, m *config.Mapping) [3]float64 {
	var d [3]float64
	switch {
	case len(m.Direction) == 3:
		d = [3]float64{m.Direction[0], m.Direction[1], m.Direction[2]}
	case m.Angle != nil:
		r := float64(*m.Angle)
		d = [3]float64{math.Cos(r), math.Sin(r), 0}
	case m.From != nil && m.To != nil:
		x0, y0, z0, z0ok, err0 := l.Point(m.From)
		x1, y1, z1, z1ok, err1 := l.Point(m.To)
		if err0 == nil && err1 == nil {
			d = [3]float64{x1 - x0, y1 - y0, 0}
			if z0ok && z1ok {
				d[2] = z1 - z0
			}
		}
	}
	n := math.Sqrt(d[0]*d[0] + d[1]*d[1] + d[2]*d[2])
	if n == 0 {
		return [3]float64{1, 0, 0}
	}
	return [3]float64{d[0] / n, d[1] / n, d[2] / n}
}

// pathLength is the length of the path through at, back to its start
// when closed.
func pathLength(at [][3]float64, closed bool) float64 {
	total := 0.0
	seg := func(a, b [3]float64) float64 {
		return math.Sqrt((b[0]-a[0])*(b[0]-a[0]) + (b[1]-a[1])*(b[1]-a[1]) + (b[2]-a[2])*(b[2]-a[2]))
	}
	for i := 1; i < len(at); i++ {
		total += seg(at[i-1], at[i])
	}
	if closed && len(at) > 2 {
		total += seg(at[len(at)-1], at[0])
	}
	return total
}

// travelEnds are the lights a travel reaches first and last: the
// smallest and the largest distance along it, a tie going to the first
// light in the house's order (W5a's rule for ties).
func travelEnds(l *layout.Layout, mp *layout.Mapping) (near, far *TravelLight) {
	lo, hi := -1, -1
	for i, u := range mp.U {
		if u != u { // NaN: not on it
			continue
		}
		if lo < 0 || u < mp.U[lo] {
			lo = i
		}
		if hi < 0 || u > mp.U[hi] {
			hi = i
		}
	}
	light := func(i int) *TravelLight {
		if i < 0 {
			return nil
		}
		t := &TravelLight{Light: int32(i), Distance: float64(mp.U[i])}
		if p := l.Pixels[i]; p.HasPlan() {
			t.At = &Point{X: float64(p.X), Y: float64(p.Y), Z: float64(p.Z)}
		}
		return t
	}
	return light(lo), light(hi)
}

// isShow reports whether a pattern is a show.
func (u *ui) isShow(effect string) bool {
	d, ok := u.app.Effects.Get(effect)
	return ok && d.Extra != nil
}

// layerTravels are the travels a look on the house draws with, as the
// renderer chooses them (engine.Engine.Travels): its own or its place's
// default, and its show's cues'.
func (u *ui) layerTravels(v app.View, l stack.Layer) []string {
	travels, _, err := v.Engine.Travels(&l)
	if err != nil || travels == nil {
		return []string{}
	}
	return travels
}

// libraryTravels are the travels a look of the library (a saved look, or a
// show by its pattern) names: what the renderer would draw it with on
// everything, less the default it falls to, since a look not on the house
// has no place of its own.
func (u *ui) libraryTravels(v app.View, preset, effect string) []string {
	l := stack.Layer{Preset: preset, Effect: effect, Target: layout.AreaAll}
	travels, fell, err := v.Engine.Travels(&l)
	out := []string{}
	if err != nil {
		return out
	}
	for _, id := range travels {
		if id != fell {
			out = append(out, id)
		}
	}
	return out
}

// travelUse is one look that moves along a travel.
type travelUse struct {
	name string
	show bool
	on   bool // on the house now
}

// travelUses are the looks that move along travel id: each look on the
// house that does, from what it holds itself (its own copy of its look,
// decision 17, which outlives the library's entry and does not follow
// it), named as the house names it; then each look and show of the
// library that does and is not that copy. A library entry stands for a
// look on the house only while it is exactly what the house shows
// (app.Shown names it then), so a deleted or since-changed entry never
// hides the copy that will change (WP11 review 1, M1). layers are the
// looks on the house (inside a command, its transaction's).
func (u *ui) travelUses(id string, layers []stack.Layer) []travelUse {
	v := u.app.Current()
	cfg := v.Config
	// Every show in effect: the config's, each in the app's version where
	// it was changed here, and those made here (shows.saved.yaml).
	shows := cfg.ShowsInEffect()
	var out []travelUse
	livePreset, liveShow := map[string]bool{}, map[string]bool{}
	for _, l := range layers {
		if !slices.Contains(u.layerTravels(v, l), id) {
			continue
		}
		shown := u.app.Shown(l)
		effect, _, _ := v.Engine.Expand(&l)
		switch {
		case shown.Preset != "":
			livePreset[shown.Preset] = true
		case l.Preset == "" && slices.ContainsFunc(shows, func(s config.Show) bool { return s.ID == effect }):
			liveShow[effect] = true
		default:
			out = append(out, travelUse{name: u.app.LookName(shown), show: u.isShow(effect), on: true})
		}
	}
	var lib []travelUse
	for _, p := range cfg.Presets {
		// A copy on the house is what the library holds: its travels are the same.
		if livePreset[p.ID] || slices.Contains(u.libraryTravels(v, p.ID, ""), id) {
			lib = append(lib, travelUse{name: cmp.Or(p.Name, names.Humanize(p.ID)), show: u.isShow(p.Effect), on: livePreset[p.ID]})
		}
	}
	for _, s := range shows {
		if liveShow[s.ID] || slices.Contains(u.libraryTravels(v, "", s.ID), id) {
			lib = append(lib, travelUse{name: cmp.Or(s.Name, names.Humanize(s.ID)), show: true, on: liveShow[s.ID]})
		}
	}
	return append(lib, out...)
}

// askFirst is the question a command that would change the looks on a
// travel asks first, naming every one, and saying which are on the house
// now and will change at once; nil when no look uses it or the person
// already said yes. after says what happens to them.
func (x *run) askFirst(id, verb, after string) *ErrorDetail {
	uses := x.u.travelUses(id, x.house())
	if len(uses) == 0 || x.confirm {
		return nil
	}
	var all, on []string
	for _, use := range uses {
		w := use.name
		if use.show {
			w += " (a show)"
		}
		all = append(all, w)
		if use.on {
			on = append(on, use.name)
		}
	}
	name := travelName(x.u.app.Current().Config, id)
	text := fmt.Sprintf("%s travel along %s: %s. %s", countWord(len(uses), "look"), name, joinAnd(all), after)
	if len(on) == 1 {
		text += " " + on[0] + " is on the house now, and will change at once."
	} else if len(on) > 1 {
		text += " " + joinAnd(on) + " are on the house now, and will change at once."
	}
	return &ErrorDetail{Code: "needs_confirm", Text: text, Fix: verb + " anyway?"}
}

// countWord is "1 look" or "3 looks".
func countWord(n int, word string) string {
	if n == 1 {
		return "1 " + word
	}
	return strconv.Itoa(n) + " " + word + "s"
}

// findTravel is a travel the site document lists, or a refusal.
func (x *run) findTravel(id string) (Travel, *ErrorDetail) {
	for _, t := range x.site().Travels {
		if t.ID == id {
			return t, nil
		}
	}
	return Travel{}, &ErrorDetail{Code: "not_found", Text: "There is no travel " + id + "."}
}

// checkVersion refuses a change of a travel the screen showed as another
// version than it is now (decision 19). A screen must say which; the API
// and the command line may leave it out.
func (x *run) checkVersion(t Travel, want string) *ErrorDetail {
	if want == "" {
		if x.s != nil {
			return &ErrorDetail{Code: "bad_request", Text: "A screen's change to a travel must say which version of it the screen showed (version)."}
		}
		return nil
	}
	if want != t.Version {
		return &ErrorDetail{Code: "changed", Text: t.Name + " changed since this screen showed it, so nothing was saved.",
			Fix: "Look at it again, and save again if you still want it."}
	}
	return nil
}

// checkTravelName refuses a name a travel cannot take: empty, too long,
// or another travel's.
func (x *run) checkTravelName(self, name string) *ErrorDetail {
	if name == "" {
		return &ErrorDetail{Code: "bad_name", Text: "A name needs at least one character."}
	}
	if utf8.RuneCountInString(name) > maxTravelName {
		return &ErrorDetail{Code: "bad_name", Text: fmt.Sprintf("A name is at most %d characters.", maxTravelName)}
	}
	for _, t := range x.site().Travels {
		if t.ID != self && strings.EqualFold(t.Name, name) {
			return &ErrorDetail{Code: "name_taken", Text: "Another travel is called " + t.Name + ".", Fix: "Choose another name."}
		}
	}
	return nil
}

// newTravelID is an id for a new travel named name that nothing has had:
// not a travel's, not one deleted here, and not a built-in.
func (x *run) newTravelID(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case b.Len() > 0 && !strings.HasSuffix(b.String(), "-"):
			b.WriteByte('-')
		}
	}
	cfg := x.u.app.Current().Config
	t := x.travelsNow()
	taken := func(id string) bool {
		return !config.ValidTravelID(id) || slices.Contains(cfg.MappingIDs(), id) || cfg.TravelFromConfig(id) ||
			t.Find(id) >= 0 || slices.Contains(t.Deleted, id)
	}
	base := cmp.Or(strings.Trim(b.String(), "-"), "travel")
	id := base
	for n := 2; taken(id); n++ {
		id = base + "-" + strconv.Itoa(n)
	}
	return id
}

// parseDef checks a definition a command was given as the travel id.
func parseDef(id string, def map[string]any) (config.SavedTravel, *ErrorDetail) {
	if len(def) == 0 {
		return config.SavedTravel{}, &ErrorDetail{Code: "bad_request", Text: "A travel needs its definition (def)."}
	}
	st, err := config.ParseTravel(id, def)
	if err != nil {
		return st, &ErrorDetail{Code: "bad_travel", Text: "That isn't a travel: " + strings.TrimPrefix(err.Error(), "inline mapping: ") + "."}
	}
	kind := config.KindFlow
	if st.Mapping != nil {
		kind = st.Mapping.Kind
	}
	if !isPath(kind) {
		return st, &ErrorDetail{Code: "not_a_path", Text: "Each strip by itself, the wiring's order and the plan's are not paths, so they aren't saved.",
			Fix: "Draw a path along the roofline, across the property, out from a point, around the house or along a route."}
	}
	return st, nil
}

// stageTravel stages a travel's definition, solved first so a definition
// that doesn't fit the house is refused before anything changes. A new
// travel (made) was, before, a travel deleted: undoing its making deletes
// it, so a look that took it up meanwhile travels each strip by itself
// and never names a travel that isn't there.
func (x *run) stageTravel(id string, st config.SavedTravel, text string, made bool) *ErrorDetail {
	if _, err := x.u.app.SolveTravel(st); err != nil {
		return &ErrorDetail{Code: "doesnt_fit", Text: "That travel doesn't fit the house: " + strings.TrimPrefix(err.Error(), app.ErrTravelFit.Error()+": ") + "."}
	}
	key, after := "travel/"+id, travelDef{Fields: st.Fields}
	if !made {
		x.change(key, after, text)
		return nil
	}
	before := travelDef{Gone: true}
	x.setValueOf(key, after)
	x.touches(key, before, after)
	x.recordValue(key, before, after, text)
	return nil
}

// travelSave is travel.save: a new travel, or a travel's new definition.
func travelSave(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TravelSave)
	x.discrete()
	cfg := x.u.app.Current().Config
	if c.Travel == "" {
		name := strings.TrimSpace(c.Name)
		if bad := x.checkTravelName("", name); bad != nil {
			return CommandReply{}, bad
		}
		id := x.newTravelID(name)
		st, bad := parseDef(id, c.Def)
		if bad != nil {
			return CommandReply{}, bad
		}
		if bad := x.stageTravel(id, st, "Delete the travel "+name, true); bad != nil {
			return CommandReply{}, bad
		}
		x.change("tname/"+id, name, "")
		if bad := x.tryOnTravel(c.Item, c.Expect, id, st); bad != nil {
			return CommandReply{}, bad
		}
		x.endDraft(c.Ends)
		x.travelsText = fmt.Sprintf("%s saved the travel %s", x.by.Name(), name)
		return CommandReply{IDs: []string{id}, Text: x.travelsText}, nil
	}
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	if !t.Path {
		return CommandReply{}, notAPath(t, "changed")
	}
	if bad := x.checkVersion(t, c.Version); bad != nil {
		return CommandReply{}, bad
	}
	st, bad := parseDef(t.ID, c.Def)
	if bad != nil {
		return CommandReply{}, bad
	}
	if config.TravelVersion(st.Fields) == t.Version {
		if bad := x.tryOnTravel(c.Item, c.Expect, t.ID, st); bad != nil {
			return CommandReply{}, bad
		}
		x.endDraft(c.Ends)
		return CommandReply{IDs: []string{t.ID}, Text: t.Name + " is already that."}, nil
	}
	if bad := x.askFirst(t.ID, "Save, and change them", "Saving changes how they move."); bad != nil {
		return CommandReply{}, bad
	}
	value := st
	if _, _, orig, ok := cfg.TravelOriginal(t.ID); ok && config.TravelVersion(orig) == config.TravelVersion(st.Fields) {
		value.Fields = nil // the config's own again: not changed here
	}
	if value.Fields == nil {
		x.change("travel/"+t.ID, travelDef{}, "Change "+t.Name+" back as it was")
	} else if bad := x.stageTravel(t.ID, value, "Change "+t.Name+" back as it was", false); bad != nil {
		return CommandReply{}, bad
	}
	if bad := x.tryOnTravel(c.Item, c.Expect, t.ID, st); bad != nil {
		return CommandReply{}, bad
	}
	x.endDraft(c.Ends)
	x.travelsText = fmt.Sprintf("%s saved %s", x.by.Name(), t.Name)
	return CommandReply{IDs: []string{t.ID}, Text: x.travelsText}, nil
}

// tryOnTravel makes the look item of this screen's try-on, which carries
// the travel st unsaved (an inline mapping of the same fields), travel
// along the saved travel id instead, at the commit. Nothing to do for no
// item.
func (x *run) tryOnTravel(item, expect, id string, st config.SavedTravel) *ErrorDetail {
	if item == "" {
		return nil
	}
	if x.s == nil {
		return &ErrorDetail{Code: "needs_session", Text: "A try-on is one screen's own, so making one of its looks use a travel needs that screen's session."}
	}
	t := x.s.try.Load()
	if !t.has() {
		return &errNoTryOn
	}
	cur := x.u.synced(x.eng(), t, t.load(), x.house())
	// The try-on the screen showed (decision 19): its own counter, which every change of it moves. A change of
	// the travel that landed after the press (a drag's released value) refuses the save, which then keeps nothing.
	if expect == "" {
		return &ErrorDetail{Code: "bad_request", Text: "Saving a try-on's travel must say which version of the try-on the screen showed (expect)."}
	}
	if own, _, _ := strings.Cut(expect, "."); own != fmt.Sprintf("t%d", cur.version) {
		return &ErrorDetail{Code: "changed", Text: "The try-on changed since this screen showed it, so the travel wasn't saved.", Fix: "Look at it again, and save again if you still want it."}
	}
	i := cur.find(item)
	if i < 0 {
		return &errNoItem
	}
	it := cur.items[i]
	inline, _ := it.layer.Params[render.ParamMapping].(map[string]any)
	if inline == nil || config.TravelVersion(inline) != config.TravelVersion(st.Fields) {
		return &ErrorDetail{Code: "bad_request", Text: x.u.app.LookName(it.layer) + " isn't trying this travel on, so it was left as it is."}
	}
	// Not checked by the engine: the travel it names is in use only from
	// the commit, when this is put in place. Its path is the same.
	l := it.layer
	l.Params = maps.Clone(l.Params)
	l.Params[render.ParamMapping] = id
	l.Revision = t.revs.Add(1)
	l.Updated = x.u.app.Clock.Now()
	it.layer = l
	if it.set != nil {
		it.set = maps.Clone(it.set)
		it.set["settings/"+render.ParamMapping] = true
	}
	items := slices.Clone(cur.items)
	items[i] = it
	x.stage(t, cur.with(items))
	return nil
}

// travelRename is travel.rename. No look changes.
func travelRename(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TravelRename)
	x.discrete()
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	name := strings.TrimSpace(c.Name)
	configName := names.Humanize(t.ID)
	if name == "" {
		if !t.Renamed {
			return CommandReply{}, &ErrorDetail{Code: "not_renamed", Text: t.Name + " already has its own name."}
		}
		name = configName
	} else if bad := x.checkTravelName(t.ID, name); bad != nil {
		return CommandReply{}, bad
	}
	if name == t.Name {
		return CommandReply{IDs: []string{t.ID}, Text: t.Name + " is already called that."}, nil
	}
	value := name
	if name == configName {
		value = ""
	}
	x.change("tname/"+t.ID, value, "Rename "+name+" back to "+t.Name)
	x.travelsText = fmt.Sprintf("%s renamed %s to %s", x.by.Name(), t.Name, name)
	return CommandReply{IDs: []string{t.ID}, Text: x.travelsText}, nil
}

// travelDelete is travel.delete: a travel made here goes; the looks on it
// travel each strip by itself.
func travelDelete(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TravelID)
	x.discrete()
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	switch t.Source {
	case "builtin":
		return CommandReply{}, &ErrorDetail{Code: "from_config", Text: t.Name + " is built in, so it has no Delete."}
	case "config":
		e := &ErrorDetail{Code: "from_config", Text: t.Name + " comes from the config files, so it has no Delete."}
		if t.ChangedHere {
			e.Fix = "Restore original puts it back as the config files have it."
		}
		return CommandReply{}, e
	}
	if bad := x.checkVersion(t, c.Version); bad != nil {
		return CommandReply{}, bad
	}
	if bad := x.askFirst(t.ID, "Delete it", "They will travel each strip by itself."); bad != nil {
		return CommandReply{}, bad
	}
	x.change("travel/"+t.ID, travelDef{Gone: true}, bringBackTravel+t.Name)
	x.change("tname/"+t.ID, "", "")
	if order := x.valueOf("order/travel").([]string); slices.Contains(order, t.ID) {
		x.change("order/travel", slices.DeleteFunc(slices.Clone(order), func(id string) bool { return id == t.ID }), "")
	}
	x.endDraft(c.Ends)
	x.travelsText = fmt.Sprintf("%s deleted the travel %s", x.by.Name(), t.Name)
	return CommandReply{IDs: []string{t.ID}, Text: x.travelsText}, nil
}

// bringBackTravel is how a delete's undo item says itself, before the
// travel's name as it was; undoOf reads the exact name from it.
const bringBackTravel = "Bring back the travel "

// travelRestore is travel.restore: a config travel changed here goes back
// to the config's.
func travelRestore(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TravelID)
	x.discrete()
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	if !t.ChangedHere {
		return CommandReply{}, &ErrorDetail{Code: "not_changed", Text: t.Name + " is as the config files have it, so there is nothing to restore."}
	}
	if bad := x.checkVersion(t, c.Version); bad != nil {
		return CommandReply{}, bad
	}
	if bad := x.askFirst(t.ID, "Restore it, and change them", "Restoring changes how they move."); bad != nil {
		return CommandReply{}, bad
	}
	x.change("travel/"+t.ID, travelDef{}, "Change "+t.Name+" back as it was here")
	x.endDraft(c.Ends)
	x.travelsText = fmt.Sprintf("%s restored %s as the config files have it", x.by.Name(), t.Name)
	return CommandReply{IDs: []string{t.ID}, Text: x.travelsText}, nil
}

// travelDuplicate is travel.duplicate: a new travel made here with a
// travel's definition. No look uses it.
func travelDuplicate(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TravelDuplicate)
	x.discrete()
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	if !t.Path {
		return CommandReply{}, notAPath(t, "copied")
	}
	name := strings.TrimSpace(c.Name)
	if name == "" {
		for n := 2; ; n++ {
			name = t.Name + " " + strconv.Itoa(n)
			if utf8.RuneCountInString(name) > maxTravelName {
				name = string([]rune(t.Name)[:maxTravelName-1-len(strconv.Itoa(n))]) + " " + strconv.Itoa(n)
			}
			if x.checkTravelName("", name) == nil {
				break
			}
		}
	}
	if bad := x.checkTravelName("", name); bad != nil {
		return CommandReply{}, bad
	}
	id := x.newTravelID(name)
	st, bad := parseDef(id, t.Def)
	if bad != nil {
		return CommandReply{}, bad
	}
	if bad := x.stageTravel(id, st, "Delete the travel "+name, true); bad != nil {
		return CommandReply{}, bad
	}
	x.change("tname/"+id, name, "")
	for i := len(x.undo) - 1; i >= 0; i-- {
		if v := x.undo[i].value; v != nil && v.key == "travel/"+id {
			v.made = "copied from " + t.Name // what its label says of it
		}
	}
	x.travelsText = fmt.Sprintf("%s copied %s as %s", x.by.Name(), t.Name, name)
	return CommandReply{IDs: []string{id}, Text: x.travelsText}, nil
}

// travelMove is travel.move: a travel goes before another, or last. No
// look changes.
func travelMove(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TravelMove)
	x.discrete()
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	if c.Before == c.Travel {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A travel can't go before itself."}
	}
	var listed []string
	for _, s := range x.site().Travels {
		listed = append(listed, s.ID)
	}
	if c.Before != "" && !slices.Contains(listed, c.Before) {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no travel " + c.Before + "."}
	}
	order := slices.DeleteFunc(slices.Clone(listed), func(id string) bool { return id == t.ID })
	at := len(order)
	if c.Before != "" {
		at = slices.Index(order, c.Before)
	}
	order = slices.Insert(order, at, t.ID)
	if slices.Equal(order, listed) {
		return CommandReply{IDs: []string{t.ID}, Text: t.Name + " is already there."}, nil
	}
	where := "last"
	if c.Before != "" {
		where = "before " + travelName(x.u.app.Current().Config, c.Before)
	}
	x.change("order/travel", order, "Move "+t.Name+" back")
	x.movedIs("order/travel", t.ID)
	x.travelsText = fmt.Sprintf("%s moved %s %s", x.by.Name(), t.Name, where)
	return CommandReply{IDs: []string{t.ID}, Text: x.travelsText}, nil
}

// discrete makes a travel command a step of its own: it never joins a
// group (a drag is this screen's own until Save), so no undo step holds
// both a travel and a place, whose files are written apart.
func (x *run) discrete() {
	x.group = ""
	x.by.Step = ""
}

// travelValue is a travel value as this command finds it now (valueOf).
func (x *run) travelValue(kind, id string) any {
	t := x.travelsNow()
	switch kind {
	case "travel":
		if i := t.Find(id); i >= 0 {
			return travelDef{Fields: maps.Clone(t.Saved[i].Fields)}
		}
		return travelDef{Gone: slices.Contains(t.Deleted, id)}
	case "tname":
		return t.Names[id]
	}
	return slices.Clone(t.Order) // order/travel
}

// setTravelValue stages a travel value (setValueOf).
func (x *run) setTravelValue(kind, id string, v any) {
	t := x.travelsNow().Clone()
	switch kind {
	case "travel":
		d := v.(travelDef)
		t.Deleted = slices.DeleteFunc(t.Deleted, func(s string) bool { return s == id })
		i := t.Find(id)
		switch {
		case d.Fields != nil:
			st, err := config.ParseTravel(id, d.Fields)
			if err != nil {
				panic("a travel staged that doesn't parse: " + err.Error()) // checked before it is staged
			}
			if i >= 0 {
				t.Saved[i] = st
			} else {
				t.Saved = append(t.Saved, st)
			}
		case i >= 0:
			t.Saved = slices.Delete(t.Saved, i, i+1)
		}
		if d.Gone {
			t.Deleted = append(t.Deleted, id)
		}
		if len(t.Deleted) == 0 {
			t.Deleted = nil
		}
	case "tname":
		if n := v.(string); n != "" {
			if t.Names == nil {
				t.Names = map[string]string{}
			}
			t.Names[id] = n
		} else {
			delete(t.Names, id)
		}
		if len(t.Names) == 0 {
			t.Names = nil
		}
	default: // order/travel
		t.Order = slices.Clone(v.([]string))
		if len(t.Order) == 0 {
			t.Order = nil
		}
	}
	x.travels = &t
	if !slices.Contains(x.travelsIDs, id) && id != "" {
		x.travelsIDs = append(x.travelsIDs, id)
	}
}

// isTravelKey reports whether a value's key is a travel's (values.go).
func isTravelKey(key string) bool {
	return strings.HasPrefix(key, "travel/") || strings.HasPrefix(key, "tname/") || key == "order/travel"
}

// travelThings are what a travel value's change touches, and its
// inverse covers: a definition, a name, the travels' order; making or
// deleting a travel covers all of it and the order.
func travelThings(kind, id string, before, after any) []string {
	switch kind {
	case "travel":
		b, a := before.(travelDef), after.(travelDef)
		if b.Gone || a.Gone {
			return []string{"travel:" + id, "travel:" + id + "/*", "order:travel"}
		}
		return []string{"travel:" + id, "travel:" + id + "/def"}
	case "tname":
		return []string{"travel:" + id + "/name"}
	}
	return []string{"order:travel"}
}

// travelSaid is what changing a travel value did, in words, for a
// screen whose undo it marks.
func (x *run) travelSaid(kind, id string, before, after any) string {
	name := travelName(x.u.app.Current().Config, id)
	switch kind {
	case "travel":
		b, a := before.(travelDef), after.(travelDef)
		switch {
		case a.Gone:
			return "deleted the travel " + name
		case b.Gone:
			return "made the travel " + name
		}
		return "changed the travel " + name
	case "tname":
		return "renamed the travel " + name
	}
	return "changed the order of the travels"
}

// travelPath is GET /travels/path?def=<a definition, JSON>: what the studio
// draws along a path that travels along the roofline (a flow, D6; review 3,
// S1), for a definition saved or not: each strip the path reaches, from its
// end the pattern reaches first to its other, and each gap the pattern
// crosses in step, from its nearer end. It is solved on the layout in use,
// as the try-on's engine solves the same definition, and changes nothing.
func (u *ui) travelPath(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("def")
	// A definition is a few fields: one far longer is refused before it is parsed (review 4, N1).
	if len(raw) > maxPathDef {
		writeError(w, http.StatusRequestEntityTooLarge, ErrorDetail{Code: "too_large", Text: "A travel's definition is at most " + strconv.Itoa(maxPathDef) + " bytes."})
		return
	}
	var def map[string]any
	if err := json.Unmarshal([]byte(raw), &def); err != nil || len(def) == 0 {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "Give the travel's definition as def, a JSON object."})
		return
	}
	st, err := config.ParseTravel("path", def)
	if err != nil || st.Flow == nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "not_a_flow", Text: "Only a path along the roofline has a path to draw."})
		return
	}
	// One layout, read once, is solved on and drawn from, and its generation said (review 4, S2): a reload between
	// the two changes neither.
	v := u.app.Current()
	m, err := app.SolveTravelOn(v.Layout, st)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, ErrorDetail{Code: "doesnt_fit", Text: "That travel doesn't fit the house: " + strings.TrimPrefix(err.Error(), app.ErrTravelFit.Error()+": ") + "."})
		return
	}
	if f := u.hooks.pathSolved.Load(); f != nil {
		(*f)()
	}
	p := flowPath(v.Layout, m)
	p.Gen = v.Gen
	_ = httpserver.WriteJSON(w, http.StatusOK, p)
}

// maxPathDef is the longest definition GET /travels/path reads, in bytes.
const maxPathDef = 4 << 10

// flowPath is a solved flow's pieces and gaps, oriented the way the pattern
// moves (toward the larger distance). An edge with an end the path does not
// reach, or an end with no position, is left out.
func flowPath(l *layout.Layout, m *layout.Mapping) TravelPath {
	out := TravelPath{Pieces: []TravelPiece{}, Gaps: []TravelGap{}}
	if m.Flow == nil {
		return out
	}
	at := func(n int) *Point {
		nd := l.Nodes[n]
		if nd.Plan < 0 || math.IsNaN(nd.X) || math.IsNaN(nd.Y) {
			return nil
		}
		return &Point{X: nd.X, Y: nd.Y, Z: nd.Z}
	}
	for _, e := range l.Edges {
		if e.Kind == layout.Link {
			continue
		}
		ua, ub := m.Flow.NodeU[e.From], m.Flow.NodeU[e.To]
		if math.IsNaN(ua) || math.IsNaN(ub) {
			continue
		}
		from, to := e.From, e.To
		if ub < ua {
			from, to, ua, ub = to, from, ub, ua
		}
		a, b := at(from), at(to)
		if a == nil || b == nil {
			continue
		}
		if e.Kind == layout.Gap {
			out.Gaps = append(out.Gaps, TravelGap{From: *a, To: *b, Length: e.Length})
			continue
		}
		out.Pieces = append(out.Pieces, TravelPiece{Strip: e.Run, From: *a, To: *b, Rises: ub-ua > 1e-6})
	}
	return out
}
