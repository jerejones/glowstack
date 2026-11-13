// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package engine turns stack layers into render layers. It expands
// presets, resolves each layer's place to pixels (an area, or a set of
// areas less some), picks its mapping (layer → segment → zone → global
// default), resolves params at the place's pitch and precomputes
// geometry over the whole place, so a look on several places is one
// pattern across them. Resolved layers are cached by id and rebuilt only
// when the layer is edited. The effect instance survives edits, so
// stateful effects keep their state, and so does the geometry when the
// edit leaves everything it is built from alone (a change of speed,
// brightness or color), so a drag costs no more than its parameters.
package engine

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// Engine resolves layers. Resolve is called from the frame loop only;
// Check may be called from any goroutine.
type Engine struct {
	cfg    *config.Config
	layout *layout.Layout
	// mappings are the solved travels. A travel saved, restored or
	// deleted in the app swaps in a new set (SetMappings), and every layer
	// resolved with another set is resolved again, so a look that is on
	// follows its saved path (slice E4).
	mappings atomic.Pointer[layout.Mappings]
	effects  *render.Registry
	palettes *palette.Registry
	pitch    map[string]float64 // per area

	cache map[string]*cached
	seen  map[string]bool

	// Inline mappings solved for layers, by content id. Check (any
	// goroutine) and Resolve share them.
	inlineMu sync.Mutex
	inline   map[string]*layout.Mapping

	// Places that are sets, resolved, by content (placeKey). Check (any
	// goroutine) and Resolve share them.
	placeMu sync.Mutex
	places  map[string]*place

	// OnError is told about layers that fail to resolve at render time
	// (which validation should have prevented). They're skipped.
	OnError func(id string, err error)

	// Copies are shows built from layers' own copies (stack.Layer.Show)
	// whose registered show has moved on, by version. Check (any
	// goroutine) and Resolve share them.
	copyMu sync.Mutex
	copies map[string]*render.Def

	// Catalog, if set, is the library as it is now, which a layer that
	// doesn't own its look yet (one being put on, before the stack gives it
	// its base) takes its look from. The library changes without a new
	// engine (a new-UI library command), so this is not cfg's.
	Catalog func() *config.Config
	// RebuildGeometry, when set (tests), builds a layer's geometry afresh
	// at every change, as before an edit of a value kept it (E2c.1): a
	// test holds the kept geometry to the one built again. Set it before
	// the engine first draws: it is read unlocked on the frame loop. A
	// reload makes a new engine, without it.
	RebuildGeometry bool
}

type cached struct {
	revision uint64
	updated  time.Time
	// ms is the set of mappings it was resolved with.
	ms    *layout.Mappings
	layer *render.Layer
	shape shape // what layer.Geometry was built from
}

// shape is everything a layer's geometry is built from on one engine
// (render.BuildGeometry, Geometry.BuildExtra and BuildMask): the mapping,
// the place's pixels, the coordinates the effect reads, the common
// reverse and offset, and the effect's extra mappings. Its extra areas
// come from the Def and the layout, which an engine and a Def fix. Two
// builds of one Def with equal shapes have equal geometry, so the second
// reuses the first's.
type shape struct {
	mapping *layout.Mapping
	pixels  []int32
	coords  render.Coords
	reverse bool
	offset  float64
	extra   map[string]*layout.Mapping
	// travels are the ids of the named mappings the layer draws with (its
	// own, or its place's default, then its show's cues', in order, each
	// once; an inline one is no named travel), and fell is the default's
	// id when its own is the default and no cue names it too ("" when it
	// names one, is inline, or a cue names the default).
	// Set by every build, a check's included (Travels).
	travels []string
	fell    string
}

// same reports whether s and o build the same geometry. Mappings are
// compared by identity: an engine solves each once (an inline one is
// solved again only after its cache starts over, and then rebuilds).
func (s shape) same(o shape) bool {
	return s.mapping == o.mapping && s.coords == o.coords && s.reverse == o.reverse &&
		s.offset == o.offset && samePixels(s.pixels, o.pixels) && maps.Equal(s.extra, o.extra)
}

// samePixels compares two places' pixels: the same slice (a lone area,
// or a set from the cache) at once, else by content.
func samePixels(a, b []int32) bool {
	if len(a) != len(b) {
		return false
	}
	if len(a) == 0 || &a[0] == &b[0] {
		return true
	}
	return slices.Equal(a, b)
}

// New returns an engine.
func New(cfg *config.Config, l *layout.Layout, ms *layout.Mappings, effects *render.Registry, palettes *palette.Registry) *Engine {
	e := &Engine{cfg: cfg, layout: l, effects: effects, palettes: palettes,
		pitch: map[string]float64{}, cache: map[string]*cached{}, seen: map[string]bool{},
		inline: map[string]*layout.Mapping{}, places: map[string]*place{}}
	e.mappings.Store(ms)
	for _, a := range l.Areas {
		e.pitch[a.ID] = e.areaPitch(a.Pixels)
	}
	return e
}

// SetMappings puts ms in use in place of the mappings the engine has: a
// travel saved, restored or deleted in the app (layout.Mappings.Replace,
// which keeps the other mappings as they were). Every layer is resolved
// again at its next frame, keeping its pattern's state, and its geometry
// when its mapping is one that did not change. It may be called from any
// goroutine.
func (e *Engine) SetMappings(ms *layout.Mappings) { e.mappings.Store(ms) }

// Check validates a stack layer: its area, effect or preset, params and
// mapping. Install it as stack.Stack.Validate.
func (e *Engine) Check(l *stack.Layer) error {
	resolved, _, err := e.build(l, nil, false, e.mappings.Load())
	if err != nil {
		return err
	}
	l.ResolvedFades = &stack.Fades{In: -1, Out: -1}
	if resolved.Common.FadeIn >= 0 {
		l.ResolvedFades.In = time.Duration(resolved.Common.FadeIn * float64(time.Second))
	}
	if resolved.Common.FadeOut >= 0 {
		l.ResolvedFades.Out = time.Duration(resolved.Common.FadeOut * float64(time.Second))
	}
	return nil
}

// Resolve turns the stack's active layers (top first) into render layers,
// appending them to dst, with the mappings the engine has now.
func (e *Engine) Resolve(active []stack.Active, dst []*render.Layer) []*render.Layer {
	return e.ResolveWith(e.mappings.Load(), active, dst)
}

// ResolveWith is Resolve with ms, one set of mappings, for every layer of
// the frame: each layer's own mapping, its place's default and a show's
// cue mappings all come from it, so a travel saved while a frame is drawn
// never puts its old and its new path in one frame (WP11 review 1, S1).
// The frame loop passes the set its view was taken with.
func (e *Engine) ResolveWith(ms *layout.Mappings, active []stack.Active, dst []*render.Layer) []*render.Layer {
	clear(e.seen)
	for i := range active {
		a := &active[i]
		e.seen[a.ID] = true
		c := e.cache[a.ID]
		if c == nil || c.revision != a.Revision || !c.updated.Equal(a.Updated) || c.ms != ms {
			L, sh, err := e.build(&a.Layer, c, true, ms)
			if err != nil {
				if e.OnError != nil && (c == nil || c.layer != nil) {
					e.OnError(a.ID, err)
				}
				e.cache[a.ID] = &cached{revision: a.Revision, updated: a.Updated, ms: ms}
				continue
			}
			c = &cached{revision: a.Revision, updated: a.Updated, ms: ms, layer: L, shape: sh}
			e.cache[a.ID] = c
		}
		if c.layer == nil {
			continue
		}
		c.layer.Fade = a.Fade
		dst = append(dst, c.layer)
	}
	for id := range e.cache {
		if !e.seen[id] {
			delete(e.cache, id)
		}
	}
	return dst
}

// Reanchor sets l.Phase so that a live layer changing from was to l at
// now keeps its patterns where they are: install it as
// stack.Stack.Reanchor. The rates that changed (speeds, and the
// parameters marked render.Param.Moves) get their anchors moved
// (render.Reanchor); the others keep theirs. A layer whose effect changes
// starts again without anchors. If either can't be resolved, l keeps the
// anchors it has. It may be called from any goroutine.
func (e *Engine) Reanchor(was stack.Layer, l *stack.Layer, now time.Time) {
	e.reanchor(e, was, l, now)
}

// ReanchorFrom is Reanchor for a layer that is unchanged but now resolves
// differently, after a reload replaced old with e (a look's speed changed
// in the library). It reports whether l's anchors changed.
func (e *Engine) ReanchorFrom(old *Engine, l *stack.Layer, now time.Time) bool {
	before := l.Phase
	e.reanchor(old, *l, l, now)
	return !maps.EqualFunc(before, l.Phase, func(a, b clock.Anchor) bool {
		return a.Offset == b.Offset && a.Change == b.Change && a.Last == b.Last
	})
}

// reanchor resolves was with old and l with e and moves l's anchors from
// was's.
func (e *Engine) reanchor(old *Engine, was stack.Layer, l *stack.Layer, now time.Time) {
	a, _, err := old.build(&was, nil, false, old.mappings.Load())
	if err != nil {
		return
	}
	b, _, err := e.build(l, nil, false, e.mappings.Load())
	if err != nil {
		return
	}
	// By id: an effect registered again (a reload) is the same effect.
	if a.Def.ID != b.Def.ID {
		l.Phase = nil
		return
	}
	l.Phase = render.Reanchor(a.Def, a.Params, b.Params, now.Sub(l.Created).Seconds())
}

// Travels are the travels a layer draws with, by id, as the renderer
// chooses them (the same build): its own mapping, or, when it names none
// (missing, or ""), its segment's, zone's or the global default; then each
// mapping its show's cues name, a show inside it included. An inline
// mapping is no named travel and is left out. fell is the default's id
// when its own is the default, "" otherwise, so a reader that has no
// place in mind (the library) can leave it out. It may be called from any
// goroutine.
func (e *Engine) Travels(l *stack.Layer) (travels []string, fell string, err error) {
	_, sh, err := e.build(l, nil, false, e.mappings.Load())
	return sh.travels, sh.fell, err
}

// Inspect resolves a layer's effect, params and common params, without
// geometry or an effect instance, for reporting them (the WLED devices
// read slider positions back from it). It may be called from any
// goroutine.
func (e *Engine) Inspect(l *stack.Layer) (*render.Layer, error) {
	L, _, err := e.build(l, nil, false, e.mappings.Load())
	return L, err
}

// Expand returns a layer's effect id and full raw params, expanding a
// preset and applying the layer's overrides.
func (e *Engine) Expand(l *stack.Layer) (effect string, params map[string]any, err error) {
	if l.Preset == "" {
		return l.Effect, l.Params, nil
	}
	// A layer owns the look it was given (stack.Layer.Base): it shows that,
	// whatever the library holds now.
	if b := l.Base; b != nil && b.Preset == l.Preset {
		params = maps.Clone(b.Params)
		if params == nil {
			params = map[string]any{}
		}
		maps.Copy(params, l.Params)
		return b.Effect, params, nil
	}
	cfg := e.cfg
	if e.Catalog != nil {
		cfg = e.Catalog()
	}
	p, ok := cfg.Preset(l.Preset)
	if !ok {
		return "", nil, fmt.Errorf("no preset %q", l.Preset)
	}
	params = maps.Clone(p.Params)
	if params == nil {
		params = map[string]any{}
	}
	maps.Copy(params, l.Params)
	return p.Effect, params, nil
}

// Mapping returns the id of the mapping a layer uses when it doesn't name
// one: its WLED segment's, then its zone's, then the global default.
func (e *Engine) Mapping(l *stack.Layer) string { return e.defaultMapping(l, e.mappings.Load()) }

// defaultMapping is Mapping with the set ms.
func (e *Engine) defaultMapping(l *stack.Layer, ms *layout.Mappings) string {
	zone, seg := e.ownerSegment(l.Owner)
	if zone == nil {
		zone, seg = e.zoneFor(l.Target)
	}
	if seg != nil && seg.Mapping != "" {
		return seg.Mapping
	}
	if zone != nil && zone.Mapping != "" {
		return zone.Mapping
	}
	return ms.Default
}

// ownerSegment finds the zone and segment of a "wled-device:<zone>/<n>"
// owner.
func (e *Engine) ownerSegment(owner string) (*config.Zone, *config.Segment) {
	rest, ok := strings.CutPrefix(owner, stack.OwnerWLEDPrefix)
	if !ok {
		return nil, nil
	}
	zid, sn, _ := strings.Cut(rest, "/")
	for i := range e.cfg.Zones {
		z := &e.cfg.Zones[i]
		if z.ID != zid {
			continue
		}
		if n, err := strconv.Atoi(sn); err == nil && n >= 0 && n < len(z.Segments) {
			return z, &z.Segments[n]
		}
		return z, nil
	}
	return nil, nil
}

// zoneFor finds the first zone with a segment on area, or else the first
// zone whose own area is area.
func (e *Engine) zoneFor(area string) (*config.Zone, *config.Segment) {
	for i := range e.cfg.Zones {
		z := &e.cfg.Zones[i]
		for j := range z.Segments {
			if z.Segments[j].Area == area {
				return z, &z.Segments[j]
			}
		}
	}
	for i := range e.cfg.Zones {
		if e.cfg.Zones[i].Area == area {
			return &e.cfg.Zones[i], nil
		}
	}
	return nil, nil
}

// build resolves l and reports what its geometry is built from. With prev
// (the layer as last resolved) and the same effect, the effect instance
// is kept, and so is the geometry when the shape is the same. Without
// full, it only validates: no geometry and no effect instance.
func (e *Engine) build(l *stack.Layer, prev *cached, full bool, ms *layout.Mappings) (*render.Layer, shape, error) {
	where, err := e.place(l)
	if err != nil {
		return nil, shape{}, err
	}
	effectID, raw, err := e.Expand(l)
	if err != nil {
		return nil, shape{}, err
	}
	def, err := e.def(l, effectID, prev)
	if err != nil {
		return nil, shape{}, err
	}
	env := render.Env{Pitch: where.pitch, Palettes: e.palettes}
	commonRaw, effectRaw := render.SplitParams(raw)
	common, err := render.ResolveCommon(commonRaw, env)
	if err != nil {
		return nil, shape{}, err
	}
	fell := common.Inline == nil && common.Mapping == ""
	m, err := e.mapping(l, &common, ms)
	if err != nil {
		return nil, shape{}, err
	}
	var travels []string
	used := func(c render.Common) {
		if c.Inline == nil && !slices.Contains(travels, c.Mapping) {
			travels = append(travels, c.Mapping)
		}
	}
	used(common)
	defaulted := ""
	if fell {
		defaulted = common.Mapping
	}
	values, err := render.Resolve(def.Params, effectRaw, env)
	if err != nil {
		return nil, shape{}, fmt.Errorf("effect %s: %w", def.ID, err)
	}
	values.SetAnchors(l.Phase)
	L := &render.Layer{
		ID: l.ID, Def: def, Params: values, Common: common, Seed: l.Seed,
		Created: clock.Seconds(l.Created), Pitch: env.Pitch,
		// Calibration's own light is outside the dimmers (decision E6.1):
		// only a calibration session's layers of an internal effect.
		Ungated: l.Owner == stack.OwnerCalibration && def.Internal,
	}
	// Extra mappings and areas (shows): check them always, solve them
	// when building geometry.
	var extraMaps map[string]*layout.Mapping
	var extraAreas map[string][]int32
	if def.Extra != nil {
		extraMaps, extraAreas = map[string]*layout.Mapping{}, map[string][]int32{}
		for _, em := range def.Extra.Mappings {
			xc, xm, err := e.extraMapping(em.Raw, env, ms)
			if err != nil {
				return nil, shape{}, fmt.Errorf("effect %s: mapping %s: %w", def.ID, em.Key, err)
			}
			used(xc)
			if xc.Inline == nil && xc.Mapping == defaulted {
				defaulted = "" // a cue names it too: the look uses it wherever it is
			}
			extraMaps[em.Key] = xm
		}
		for _, id := range def.Extra.Areas {
			a, ok := e.layout.Area(id)
			if !ok {
				return nil, shape{}, fmt.Errorf("effect %s: no area %q", def.ID, id)
			}
			extraAreas[id] = a.Pixels
		}
	}
	if !full {
		return L, shape{travels: travels, fell: defaulted}, nil
	}
	sh := shape{mapping: m, pixels: where.pixels, coords: def.CoordsOf(values),
		reverse: common.Reverse, offset: common.Offset, extra: extraMaps, travels: travels, fell: defaulted}
	var was *render.Layer
	if prev != nil && prev.layer != nil && prev.layer.Def == def {
		was = prev.layer
		L.Effect = was.Effect
	} else {
		L.Effect = def.New()
	}
	if was != nil && prev.shape.same(sh) && !e.RebuildGeometry {
		L.Geometry = was.Geometry
		return L, sh, nil
	}
	L.Geometry = render.BuildGeometry(e.layout, m, where.pixels, sh.coords, common)
	if def.Extra != nil {
		L.Geometry.Extra, L.Geometry.Masks = map[string]*render.ExtraCoords{}, map[string][]bool{}
		for k, xm := range extraMaps {
			L.Geometry.Extra[k] = L.Geometry.BuildExtra(xm)
		}
		for id, pix := range extraAreas {
			L.Geometry.Masks[id] = L.Geometry.BuildMask(pix)
		}
	}
	return L, sh, nil
}

// MaxCopies is how many shows built from layers' own copies an engine
// keeps. Past it the cache starts again; layers already built keep theirs.
const MaxCopies = 32

// def is the Def a layer plays: the registered effect, unless the layer
// owns a copy of a show (stack.Layer.Show) whose version the registered
// show no longer has, or that is not registered (deleted, or a screen's
// draft): then the show built from its copy, the same Def for the same
// version.
func (e *Engine) def(l *stack.Layer, effectID string, prev *cached) (*render.Def, error) {
	def, ok := e.effects.Get(effectID)
	c := l.Show
	if c == nil || c.Effect != effectID || ok && def.Version == c.Version {
		if !ok {
			return nil, fmt.Errorf("no effect %q", effectID)
		}
		return def, nil
	}
	if prev != nil && prev.layer != nil && prev.layer.Def.ID == effectID && prev.layer.Def.Version == c.Version {
		return prev.layer.Def, nil // the one it already plays
	}
	e.copyMu.Lock()
	defer e.copyMu.Unlock()
	if d, ok := e.copies[c.Version]; ok && d.ID == effectID {
		return d, nil
	}
	defs, _, errs := effects.BuildShows(e.effects.Get, c.Shows)
	d, ok := defs[effectID]
	if !ok {
		if len(errs) > 0 {
			return nil, fmt.Errorf("show %s as this look has it: %w", effectID, errs.Err())
		}
		return nil, fmt.Errorf("show %s as this look has it isn't there", effectID)
	}
	if d.Version != c.Version {
		return nil, fmt.Errorf("show %s as this look has it doesn't match its version", effectID)
	}
	if e.copies == nil || len(e.copies) >= MaxCopies {
		e.copies = map[string]*render.Def{}
	}
	e.copies[c.Version] = d
	return d, nil
}

// place is a layer's place resolved: its pixels (global ids, sorted,
// unique) and the pitch its px parameters use.
type place struct {
	pixels []int32
	pitch  float64
}

// MaxPlaces is how many resolved sets of areas an engine keeps. Past it
// the cache starts again; layers already resolved keep their geometry.
const MaxPlaces = 64

// Pixels returns the pixels of a layer's place: the union of its areas
// less the union of the areas taken off, sorted. It may be called from
// any goroutine; the slice is shared and must not be changed.
func (e *Engine) Pixels(l *stack.Layer) ([]int32, error) {
	p, err := e.place(l)
	return p.pixels, err
}

// Showing reports how many of area's pixels are in a layer's place (on)
// out of the area's own (of). on < of after AddArea means part of the area
// is still covered by something in Except; on == 0 before TakeOffArea
// means the look isn't there to take off. It may be called from any
// goroutine.
func (e *Engine) Showing(l *stack.Layer, area string) (on, of int, err error) {
	a, ok := e.layout.Area(area)
	if !ok {
		return 0, 0, fmt.Errorf("no area %q", area)
	}
	p, err := e.place(l)
	if err != nil {
		return 0, 0, err
	}
	for _, px := range a.Pixels {
		if _, found := slices.BinarySearch(p.pixels, px); found {
			on++
		}
	}
	return on, len(a.Pixels), nil
}

// LitFirst returns a layer's targets with those its place still lights
// first (each group in its order). SetPlace moves a target behind the
// others only when that same area is taken off; a target covered by a
// different area taken off (a bigger place around it, or its strips one by
// one) stays first. After a take-off, a caller passes LitFirst's order to
// SetPlace, so Target, the default travel and old readers name a place the
// look is on.
func (e *Engine) LitFirst(l *stack.Layer) ([]string, error) {
	var lit, dark []string
	for _, a := range l.Areas() {
		on, _, err := e.Showing(l, a)
		if err != nil {
			return nil, err
		}
		if on > 0 {
			lit = append(lit, a)
		} else {
			dark = append(dark, a)
		}
	}
	return append(lit, dark...), nil
}

// place resolves l's place. A lone area is the area itself, at its own
// pitch, as before places were sets. A set is resolved once per content
// and kept: its pixels are the union of its areas less the areas taken
// off, and its pitch is the most common among those pixels (areaPitch),
// so the pattern's coordinates and px parameters are the whole set's. A
// set that leaves no pixels is stack.ErrEmptyPlace.
func (e *Engine) place(l *stack.Layer) (place, error) {
	if !l.IsSet() {
		area, ok := e.layout.Area(l.Target)
		if !ok {
			return place{}, fmt.Errorf("no area %q", l.Target)
		}
		pitch, ok := e.pitch[area.ID]
		if !ok { // an implicit run:<id>, controller:<id> or all area
			pitch = e.implicitPitch(area.ID, area.Pixels)
		}
		return place{area.Pixels, pitch}, nil
	}
	key := placeKey(l.Targets, l.Except)
	e.placeMu.Lock()
	defer e.placeMu.Unlock()
	if p, ok := e.places[key]; ok {
		return *p, nil
	}
	in := make([]bool, len(e.layout.Pixels))
	for _, id := range l.Targets {
		a, ok := e.layout.Area(id)
		if !ok {
			return place{}, fmt.Errorf("no area %q", id)
		}
		for _, p := range a.Pixels {
			in[p] = true
		}
	}
	for _, id := range l.Except {
		a, ok := e.layout.Area(id)
		if !ok {
			return place{}, fmt.Errorf("no area %q to take off", id)
		}
		for _, p := range a.Pixels {
			in[p] = false
		}
	}
	var pixels []int32
	for p, ok := range in {
		if ok {
			pixels = append(pixels, int32(p))
		}
	}
	if len(pixels) == 0 && len(l.Except) > 0 {
		return place{}, fmt.Errorf("%q less %q: %w", l.Targets, l.Except, stack.ErrEmptyPlace)
	}
	p := &place{pixels: pixels, pitch: e.areaPitch(pixels)}
	if len(e.places) >= MaxPlaces {
		clear(e.places)
	}
	e.places[key] = p
	return *p, nil
}

// placeKey is a set's content as a cache key. Area ids are config ids
// (no control characters), so the separators can't clash.
func placeKey(targets, except []string) string {
	return strings.Join(targets, "\x1f") + "\x1e" + strings.Join(except, "\x1f")
}

// extraMapping resolves a Def.Extra mapping value: a mapping id or an
// inline mapping object.
// It returns the value resolved too, which names the travel.
func (e *Engine) extraMapping(raw any, env render.Env, ms *layout.Mappings) (render.Common, *layout.Mapping, error) {
	v, err := render.Resolve([]render.Param{{Name: render.ParamMapping, Type: render.TMapping, Default: ""}},
		map[string]any{render.ParamMapping: raw}, env)
	if err != nil {
		return render.Common{}, nil, err
	}
	c := render.Common{Mapping: v.Mapping(render.ParamMapping), Inline: v.InlineMapping(render.ParamMapping)}
	if c.Inline == nil && c.Mapping == "" {
		return c, nil, fmt.Errorf("empty mapping")
	}
	m, err := e.mapping(nil, &c, ms)
	return c, m, err
}

// mapping finds a layer's mapping: an inline one, a named one or the
// default (setting common.Mapping to the default's id).
func (e *Engine) mapping(l *stack.Layer, common *render.Common, ms *layout.Mappings) (*layout.Mapping, error) {
	if common.Inline != nil {
		return e.Inline(common.Inline)
	}
	if common.Mapping == "" {
		common.Mapping = e.defaultMapping(l, ms)
	}
	m, ok := ms.Get(common.Mapping)
	if !ok {
		return nil, fmt.Errorf("no mapping %q (mappings: %s)", common.Mapping, strings.Join(ms.IDs(), ", "))
	}
	return m, nil
}

// MaxInline is how many solved inline mappings an engine keeps. Past it
// the cache starts again; layers already resolved keep their geometry.
const MaxInline = 32

// Inline solves an inline mapping on the engine's layout, or returns the
// solve of an equal one from before. Errors (an unknown node, a loop
// under `loops: error`) say what's wrong without file positions.
func (e *Engine) Inline(im *config.InlineMapping) (*layout.Mapping, error) {
	e.inlineMu.Lock()
	defer e.inlineMu.Unlock()
	if m, ok := e.inline[im.ID]; ok {
		return m, nil
	}
	var m *layout.Mapping
	var err error
	if im.Flow != nil {
		f := *im.Flow
		m, _, err = layout.SolveFlow(e.layout, &f)
	} else {
		mp := *im.Mapping
		m, err = layout.SolveSpatial(e.layout, &mp)
	}
	if err != nil {
		return nil, config.InlineError(err)
	}
	if len(e.inline) >= MaxInline {
		clear(e.inline)
	}
	e.inline[im.ID] = m
	return m, nil
}

// CheckMapping checks a mapping parameter's value as a preset or layer
// gives it: a known id, or an inline mapping that solves. "" (the
// default) is fine.
func (e *Engine) CheckMapping(c render.Common) error {
	if c.Inline == nil && c.Mapping == "" {
		return nil
	}
	_, err := e.mapping(nil, &c, e.mappings.Load())
	return err
}

// implicitPitch is areaPitch of an implicit area (a strip's own, a
// controller's, all of the house), worked out once per engine and kept
// with the sets (Everything's, on a large house, is every light).
func (e *Engine) implicitPitch(id string, pixels []int32) float64 {
	key := "area\x00" + id
	e.placeMu.Lock()
	defer e.placeMu.Unlock()
	if p, ok := e.places[key]; ok {
		return p.pitch
	}
	p := &place{pixels: pixels, pitch: e.areaPitch(pixels)}
	if len(e.places) >= MaxPlaces {
		clear(e.places)
	}
	e.places[key] = p
	return p.pitch
}

// areaPitch is the most common pitch among the runs of pixels: px
// parameters on a layer use it.
func (e *Engine) areaPitch(pixels []int32) float64 {
	count := map[int32]int{}
	for _, p := range pixels {
		if r := e.layout.Pixels[p].Run; r >= 0 {
			count[r]++
		}
	}
	best, bestN := e.layout.Pitch, 0
	for r, n := range count {
		pitch := e.layout.Runs[r].Pitch
		if n > bestN || n == bestN && pitch < best {
			best, bestN = pitch, n
		}
	}
	return best
}
