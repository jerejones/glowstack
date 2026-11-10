// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package engine turns stack layers into render layers. It expands
// presets, resolves each layer's place to pixels (an area, or a set of
// areas less some), picks its mapping (layer → segment → zone → global
// default), resolves params at the place's pitch and precomputes
// geometry over the whole place, so a look on several places is one
// pattern across them. Resolved layers are cached by id and rebuilt only when the
// layer is edited. The effect instance survives edits, so stateful
// effects keep their state.
package engine

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// Engine resolves layers. Resolve is called from the frame loop only;
// Check may be called from any goroutine.
type Engine struct {
	cfg      *config.Config
	layout   *layout.Layout
	mappings *layout.Mappings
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
}

type cached struct {
	revision uint64
	updated  time.Time
	layer    *render.Layer
}

// New returns an engine.
func New(cfg *config.Config, l *layout.Layout, ms *layout.Mappings, effects *render.Registry, palettes *palette.Registry) *Engine {
	e := &Engine{cfg: cfg, layout: l, mappings: ms, effects: effects, palettes: palettes,
		pitch: map[string]float64{}, cache: map[string]*cached{}, seen: map[string]bool{},
		inline: map[string]*layout.Mapping{}, places: map[string]*place{}}
	for _, a := range l.Areas {
		e.pitch[a.ID] = e.areaPitch(a.Pixels)
	}
	return e
}

// Check validates a stack layer: its area, effect or preset, params and
// mapping. Install it as stack.Stack.Validate.
func (e *Engine) Check(l *stack.Layer) error {
	resolved, err := e.build(l, nil, false)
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
// appending them to dst.
func (e *Engine) Resolve(active []stack.Active, dst []*render.Layer) []*render.Layer {
	clear(e.seen)
	for i := range active {
		a := &active[i]
		e.seen[a.ID] = true
		c := e.cache[a.ID]
		if c == nil || c.revision != a.Revision || !c.updated.Equal(a.Updated) {
			var prev *render.Layer
			if c != nil {
				prev = c.layer
			}
			L, err := e.build(&a.Layer, prev, true)
			if err != nil {
				if e.OnError != nil && (c == nil || c.layer != nil) {
					e.OnError(a.ID, err)
				}
				e.cache[a.ID] = &cached{revision: a.Revision, updated: a.Updated}
				continue
			}
			c = &cached{revision: a.Revision, updated: a.Updated, layer: L}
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
	a, err := old.build(&was, nil, false)
	if err != nil {
		return
	}
	b, err := e.build(l, nil, false)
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

// Inspect resolves a layer's effect, params and common params, without
// geometry or an effect instance, for reporting them (the WLED devices
// read slider positions back from it). It may be called from any
// goroutine.
func (e *Engine) Inspect(l *stack.Layer) (*render.Layer, error) { return e.build(l, nil, false) }

// Expand returns a layer's effect id and full raw params, expanding a
// preset and applying the layer's overrides.
func (e *Engine) Expand(l *stack.Layer) (effect string, params map[string]any, err error) {
	if l.Preset == "" {
		return l.Effect, l.Params, nil
	}
	p, ok := e.cfg.Preset(l.Preset)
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
func (e *Engine) Mapping(l *stack.Layer) string {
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
	return e.mappings.Default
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

// build resolves l. With prev set and the same effect, the effect
// instance is kept. Without full, it only validates: no geometry and no
// effect instance.
func (e *Engine) build(l *stack.Layer, prev *render.Layer, full bool) (*render.Layer, error) {
	where, err := e.place(l)
	if err != nil {
		return nil, err
	}
	effectID, raw, err := e.Expand(l)
	if err != nil {
		return nil, err
	}
	def, ok := e.effects.Get(effectID)
	if !ok {
		return nil, fmt.Errorf("no effect %q", effectID)
	}
	env := render.Env{Pitch: where.pitch, Palettes: e.palettes}
	commonRaw, effectRaw := render.SplitParams(raw)
	common, err := render.ResolveCommon(commonRaw, env)
	if err != nil {
		return nil, err
	}
	m, err := e.mapping(l, &common)
	if err != nil {
		return nil, err
	}
	values, err := render.Resolve(def.Params, effectRaw, env)
	if err != nil {
		return nil, fmt.Errorf("effect %s: %w", def.ID, err)
	}
	values.SetAnchors(l.Phase)
	L := &render.Layer{
		ID: l.ID, Def: def, Params: values, Common: common, Seed: l.Seed,
		Created: clock.Seconds(l.Created), Pitch: env.Pitch,
	}
	// Extra mappings and areas (shows): check them always, solve them
	// when building geometry.
	var extraMaps map[string]*layout.Mapping
	var extraAreas map[string][]int32
	if def.Extra != nil {
		extraMaps, extraAreas = map[string]*layout.Mapping{}, map[string][]int32{}
		for _, em := range def.Extra.Mappings {
			xm, err := e.extraMapping(em.Raw, env)
			if err != nil {
				return nil, fmt.Errorf("effect %s: mapping %s: %w", def.ID, em.Key, err)
			}
			extraMaps[em.Key] = xm
		}
		for _, id := range def.Extra.Areas {
			a, ok := e.layout.Area(id)
			if !ok {
				return nil, fmt.Errorf("effect %s: no area %q", def.ID, id)
			}
			extraAreas[id] = a.Pixels
		}
	}
	if !full {
		return L, nil
	}
	L.Geometry = render.BuildGeometry(e.layout, m, where.pixels, def.CoordsOf(values), common)
	if def.Extra != nil {
		L.Geometry.Extra, L.Geometry.Masks = map[string]*render.ExtraCoords{}, map[string][]bool{}
		for k, xm := range extraMaps {
			L.Geometry.Extra[k] = L.Geometry.BuildExtra(xm)
		}
		for id, pix := range extraAreas {
			L.Geometry.Masks[id] = L.Geometry.BuildMask(pix)
		}
	}
	if prev != nil && prev.Def == def {
		L.Effect = prev.Effect
	} else {
		L.Effect = def.New()
	}
	return L, nil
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
			pitch = e.areaPitch(area.Pixels)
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
func (e *Engine) extraMapping(raw any, env render.Env) (*layout.Mapping, error) {
	v, err := render.Resolve([]render.Param{{Name: render.ParamMapping, Type: render.TMapping, Default: ""}},
		map[string]any{render.ParamMapping: raw}, env)
	if err != nil {
		return nil, err
	}
	c := render.Common{Mapping: v.Mapping(render.ParamMapping), Inline: v.InlineMapping(render.ParamMapping)}
	if c.Inline == nil && c.Mapping == "" {
		return nil, fmt.Errorf("empty mapping")
	}
	return e.mapping(nil, &c)
}

// mapping finds a layer's mapping: an inline one, a named one or the
// default (setting common.Mapping to the default's id).
func (e *Engine) mapping(l *stack.Layer, common *render.Common) (*layout.Mapping, error) {
	if common.Inline != nil {
		return e.Inline(common.Inline)
	}
	if common.Mapping == "" {
		common.Mapping = e.Mapping(l)
	}
	m, ok := e.mappings.Get(common.Mapping)
	if !ok {
		return nil, fmt.Errorf("no mapping %q (mappings: %s)", common.Mapping, strings.Join(e.mappings.IDs(), ", "))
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
	_, err := e.mapping(nil, &c)
	return err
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
