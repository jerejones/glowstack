// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/units"
)

// Cue is one cue of a show: an effect that plays from At for For, with
// its own mapping and target.
type Cue struct {
	Name    string      // parameter prefix; default the effect id
	Effect  *render.Def // may be a composite or another show
	At      float64     // seconds from the show's start
	For     float64     // seconds; 0 means to the end of the show
	FadeIn  float64     // seconds
	FadeOut float64     // seconds
	Mapping any         // mapping id or inline mapping; nil means the layer's own
	Target  string      // area id; "" means the layer's own target
	Reverse bool        // flip the cue's u
	Blend   string      // onto the cues below; default over
	Opacity float64     // 0–1
	// Brightness scales the cue's own light before it is blended (WP20b), as a layer's brightness scales its
	// layer's; nil is 1, so a cue made without it is drawn as before.
	Brightness *float64
	Params     map[string]any
}

// ShowSpec is a show's timing.
type ShowSpec struct {
	Length float64 // seconds; 0 means the end of the last cue
	Loop   bool
	// End, for a show that doesn't loop, lets it end at its end (its cues
	// go out, the background is left) instead of holding its last frame.
	End bool
	// Rate is the show's own speed; nil is 1 (as written).
	Rate *float64
	Cues []Cue // bottom first
}

// Show makes a timed sequence of cues into a single effect: a whole light
// show as one layer. Each cue is any effect (a primitive, a composite, or
// another show) with its own parameters, mapping and target area, playing
// from `at` for `for` with fades in and out, blended onto the cues below
// it like a composite's parts. Pixels no cue covers show `background`,
// or the layers below with `overlay`.
//
// The show's clock is the layer's age (Context.LayerT), times `rate`, so a
// show starts when it's pushed, scrubs with the preview clock, and
// continues across a restart; a change of rate carries on from the same
// moment (render.Values.Travel). Each cue's effect sees time counted from
// the cue's start, so its motion begins at phase zero when the cue comes
// in, and a change of a cue's speed is anchored on that clock (PartAge).
// At the end the last frame holds, or with `loop` the show starts over.
//
// Its parameters are every cue's parameters under the cue's name
// (`comet.speed`), plus the cue's `at`, `for`, `fade_in`, `fade_out`,
// `blend`, `opacity` and `reverse`, so a layer or preset can retime or
// retune any cue. Cues get their own seeds, derived from the layer's.
//
// A cue's mapping and target need the engine (render.Def.Extra); the
// mappings are solved once when the layer is built, not per frame.
func Show(id, name string, spec ShowSpec) (*render.Def, error) {
	if len(spec.Cues) == 0 {
		return nil, fmt.Errorf("show %q has no cues", id)
	}
	d := &render.Def{ID: id, Name: name, Coords: render.CoordU | render.CoordXY, Extra: &render.Extra{}}
	d.Params = []render.Param{
		{Name: "length", Type: render.TDuration, Default: dur(spec.Length), Doc: "the show's length; 0 means the end of the last cue"},
		{Name: "loop", Type: render.TBool, Default: spec.Loop, Doc: "start over at the end instead of holding the last frame"},
		{Name: "rate", Type: render.TNumber, Default: rateOf(spec), Min: ptr(0.0), Doc: "playback speed; 1 is real time", Moves: true},
		{Name: "background", Type: render.TColor, Default: "#000000", Doc: "under the cues"},
		{Name: "overlay", Type: render.TBool, Default: false, Doc: "leave uncovered pixels transparent instead of painting background"},
	}
	if spec.End {
		// Only a show that ends has the setting, so every other show's
		// settings are as they always were (the old interfaces list them).
		d.Params = append(d.Params, render.Param{Name: "hold", Type: render.TBool, Default: false, Doc: "at the end, hold the last frame (when it doesn't loop); off lets the cues end"})
	}
	blendParam := render.CommonParams[slices.IndexFunc(render.CommonParams, func(c render.Param) bool { return c.Name == render.ParamBlend })]
	names := map[string]bool{}
	cues := slices.Clone(spec.Cues)
	var mapKeys []string
	for i := range cues {
		c := &cues[i]
		if c.Effect == nil {
			return nil, fmt.Errorf("show %q: cue %d has no effect", id, i)
		}
		if c.Name == "" {
			c.Name = c.Effect.ID
		}
		if names[c.Name] || strings.Contains(c.Name, ".") || slices.ContainsFunc(d.Params, func(p render.Param) bool { return p.Name == c.Name }) {
			return nil, fmt.Errorf("show %q: cue name %q is repeated, reserved or contains a dot", id, c.Name)
		}
		names[c.Name] = true
		if c.Blend == "" {
			c.Blend = render.BlendOver
		}
		if !slices.Contains(blendParam.Enum, c.Blend) {
			return nil, fmt.Errorf("show %q: cue %s: blend %q: want one of %v", id, c.Name, c.Blend, blendParam.Enum)
		}
		if c.Opacity < 0 || c.Opacity > 1 {
			return nil, fmt.Errorf("show %q: cue %s: opacity %v is outside 0–1", id, c.Name, c.Opacity)
		}
		bright := 1.0
		if c.Brightness != nil {
			bright = *c.Brightness
		}
		if bright < 0 || bright > 1 {
			return nil, fmt.Errorf("show %q: cue %s: brightness %v is outside 0–1", id, c.Name, bright)
		}
		if c.At < 0 || c.For < 0 || c.FadeIn < 0 || c.FadeOut < 0 {
			return nil, fmt.Errorf("show %q: cue %s: times can't be negative", id, c.Name)
		}
		for k := range c.Params {
			if _, ok := c.Effect.Param(k); !ok {
				return nil, fmt.Errorf("show %q: cue %s: effect %s has no parameter %q", id, c.Name, c.Effect.ID, k)
			}
		}
		key := ""
		if c.Mapping != nil {
			var err error
			if key, err = render.MappingKey(c.Mapping); err != nil {
				return nil, fmt.Errorf("show %q: cue %s: mapping: %w", id, c.Name, err)
			}
			if !slices.Contains(mapKeys, key) {
				mapKeys = append(mapKeys, key)
				d.Extra.Mappings = append(d.Extra.Mappings, render.ExtraMapping{Key: key, Raw: c.Mapping})
			}
		}
		if c.Target != "" && !slices.Contains(d.Extra.Areas, c.Target) {
			d.Extra.Areas = append(d.Extra.Areas, c.Target)
		}
		bp := blendParam
		bp.Name, bp.Default, bp.Doc = c.Name+".blend", c.Blend, "how "+c.Name+" blends onto the cues below"
		d.Params = append(d.Params, bp,
			render.Param{Name: c.Name + ".opacity", Type: render.TFraction, Default: c.Opacity},
			render.Param{Name: c.Name + ".at", Type: render.TDuration, Default: dur(c.At), Doc: "when " + c.Name + " starts"},
			render.Param{Name: c.Name + ".for", Type: render.TDuration, Default: dur(c.For), Doc: "how long " + c.Name + " plays; 0 means to the end"},
			render.Param{Name: c.Name + ".fade_in", Type: render.TDuration, Default: dur(c.FadeIn)},
			render.Param{Name: c.Name + ".fade_out", Type: render.TDuration, Default: dur(c.FadeOut)},
			render.Param{Name: c.Name + ".reverse", Type: render.TBool, Default: c.Reverse, Doc: "flip " + c.Name + "'s direction"},
		)
		// A cue with a brightness of its own has it as a parameter of the show's; one without has none, and is drawn
		// full (WP20b): so a show written before brightness lists the parameters it always did (the old interface's
		// /api/v1/effects answers as before).
		if c.Brightness != nil {
			d.Params = append(d.Params, render.Param{Name: c.Name + ".brightness", Type: render.TFraction, Default: bright, Doc: "how bright " + c.Name + "'s own light is"})
		}
		for _, q := range c.Effect.Params {
			if v, ok := c.Params[q.Name]; ok {
				q.Default = v
			}
			q.Name = c.Name + "." + q.Name
			d.Params = append(d.Params, q)
		}
		d.Coords |= c.Effect.Coords
		d.Stateful = d.Stateful || c.Effect.Stateful
		if x := c.Effect.Extra; x != nil { // a show inside a show
			for _, em := range x.Mappings {
				if !slices.Contains(mapKeys, em.Key) {
					mapKeys = append(mapKeys, em.Key)
					d.Extra.Mappings = append(d.Extra.Mappings, em)
				}
			}
			for _, a := range x.Areas {
				if !slices.Contains(d.Extra.Areas, a) {
					d.Extra.Areas = append(d.Extra.Areas, a)
				}
			}
		}
	}
	keys := make([]string, len(cues))
	for i := range cues {
		if cues[i].Mapping != nil {
			keys[i], _ = render.MappingKey(cues[i].Mapping)
		}
	}
	// A cue's parameters are read on the show's clock, from the cue's
	// start, so a change of a cue's speed is anchored there.
	d.PartAge = render.PartAge(func(name string) (*render.Def, bool) {
		i := slices.IndexFunc(cues, func(c Cue) bool { return c.Name == name })
		if i < 0 {
			return nil, false
		}
		return cues[i].Effect, true
	}, func(v *render.Values, age float64, lap uint64, name string) (float64, uint64) {
		var timing []cueTiming
		for _, c := range cues {
			timing = append(timing, timingOf(v, c.Name))
		}
		t, _, k := showClock(v, timing, age)
		return t - v.Duration(name+".at"), render.ChildLap(lap, k)
	})
	// With overlay off the background is under every light. With it on, a
	// light is transparent at a moment no cue lights it; a cue on the
	// show's own place (no target), at full opacity with no fades, that
	// leaves no gaps of its own (or replaces) lights all of it while it
	// plays. So the show leaves gaps unless such cues play from its start
	// to its end.
	d.Gaps = render.Gaps{When: "overlay", Func: func(v *render.Values) bool {
		if !v.Bool("overlay") {
			return false
		}
		timing := make([]cueTiming, len(cues))
		for k, c := range cues {
			timing[k] = timingOf(v, c.Name)
		}
		_, length, _ := showClock(v, timing, 0)
		var spans [][2]float64
		for k, c := range cues {
			tm := timing[k]
			if c.Target != "" || v.Fraction(c.Name+".opacity") < 1 || tm.in > 0 || tm.out > 0 {
				continue
			}
			if v.Enum(c.Name+".blend") != render.BlendReplace && c.Effect.LeavesGaps(v.Sub(c.Name)) {
				continue
			}
			end := tm.at + tm.dur
			if tm.dur <= 0 {
				end = length
			}
			spans = append(spans, [2]float64{tm.at, end})
		}
		slices.SortFunc(spans, func(a, b [2]float64) int { return cmp.Compare(a[0], b[0]) })
		reach := 0.0
		for _, sp := range spans {
			if sp[0] > reach {
				break
			}
			reach = math.Max(reach, sp[1])
		}
		return reach < length
	}}
	d.New = func() render.Effect {
		s := &show{cues: cues, keys: keys}
		for _, c := range cues {
			s.fx = append(s.fx, c.Effect.New())
		}
		// The cues' own brightness, made with the show and only for a show that has any (WP20b): a show with none
		// has no such cache and does nothing more per frame than it did.
		if slices.ContainsFunc(cues, func(c Cue) bool { return c.Brightness != nil }) {
			s.bri = make([]float32, len(cues))
		}
		return s
	}
	return d, nil
}

func rateOf(spec ShowSpec) float64 {
	if spec.Rate == nil {
		return 1
	}
	return *spec.Rate
}

func dur(sec float64) string { return fmt.Sprintf("%g s", sec) }

func ptr[T any](v T) *T { return &v }

type show struct {
	cues []Cue
	keys []string // mapping key per cue ("" = the layer's)
	fx   []render.Effect

	params *render.Values // what the per-cue values were made from
	sub    []*render.Values
	timing []cueTiming
	blend  []string
	op     []float32
	bri    []float32 // each cue's own brightness; nil when no cue has one (made in New, never grown in Render)
	rev    []bool

	acc, pc []color.Color
	gather  cueGather
}

type cueTiming struct{ at, dur, in, out float64 }

// cueGather is the scratch geometry of the cue being rendered.
type cueGather struct {
	pix                []int32
	u, x, y, z, dl, st []float32
	spill, gain        []float32
	index              []int32
	at                 []int32 // each pixel's place in the layer's geometry
	src                []int32 // index into the show's own out slice
}

func (s *show) Render(ctx *render.Context, out []color.Color) {
	v := ctx.Params
	if ctx.Params != s.params {
		s.params = ctx.Params
		s.sub, s.timing, s.blend, s.op, s.rev = s.sub[:0], s.timing[:0], s.blend[:0], s.op[:0], s.rev[:0]
		for _, c := range s.cues {
			s.sub = append(s.sub, v.Sub(c.Name))
			s.timing = append(s.timing, timingOf(v, c.Name))
			s.blend = append(s.blend, v.Enum(c.Name+".blend"))
			s.op = append(s.op, float32(v.Fraction(c.Name+".opacity")))
			s.rev = append(s.rev, v.Bool(c.Name+".reverse"))
		}
		if s.bri != nil {
			for k, c := range s.cues {
				s.bri[k] = 1
				if c.Brightness != nil {
					s.bri[k] = float32(v.Fraction(c.Name + ".brightness"))
				}
			}
		}
	}
	t, length, lap := showClock(v, s.timing, ctx.LayerT)

	n := len(out)
	s.acc, s.pc = grow(s.acc, n), grow(s.pc, n)
	clear(s.acc)
	bg := v.Color("background")
	if !v.Bool("overlay") {
		for i := range s.acc {
			s.acc[i] = bg.WithAlpha(1)
		}
	}
	for k, c := range s.cues {
		tm := s.timing[k]
		end := tm.at + tm.dur
		if tm.dur <= 0 {
			end = length
		}
		level := envelope(t, tm.at, end, tm.in, tm.out)
		op := s.op[k] * perceived(level)
		if op <= 0 {
			continue
		}
		child, g := *ctx, s.gatherCue(ctx, k, c)
		if len(g.pix) == 0 {
			continue
		}
		child.Pixels, child.U, child.Dl, child.Stretch, child.Index, child.Count = g.pix, g.u, g.dl, g.st, g.index, len(g.pix)
		child.X, child.Y, child.Z = g.x, g.y, g.z
		child.Spill = g.spill
		// A show inside this one reads its cues' places and mappings from
		// the layer's geometry, which holds them all (Show merges each
		// show's Extra into the one around it): it is handed on, with
		// each of the cue's pixels' place in it, since Index is ranked
		// anew for the cue's own pattern.
		child.Geometry, child.At = ctx.Geometry, g.at
		child.Params, child.Seed = s.sub[k], partSeed(ctx.Seed, k)
		// The cue's effect counts time from the cue's start, so its motion
		// starts at phase zero when the cue comes in. A looped show
		// restarts its cues each lap.
		child.T, child.LayerT = t-tm.at, t-tm.at
		// Each lap is a lap of its own: a change made in one is not
		// drawn again in the next.
		child.Lap = render.ChildLap(ctx.Lap, lap)
		pc := s.pc[:len(g.pix)]
		clear(pc)
		s.fx[k].Render(&child, pc)
		bri := float32(1)
		if s.bri != nil {
			bri = s.bri[k]
		}
		for j, i := range g.src {
			col := pc[j]
			if bri != 1 {
				col = col.Scale(bri) // the cue's own brightness, as the compositor scales a layer's
			}
			if g.gain != nil {
				col.A *= g.gain[j]
			}
			s.acc[i] = render.Blend(s.acc[i], col, s.blend[k], op)
		}
	}
	for i, a := range s.acc {
		if a.A <= 0 {
			out[i] = color.Transparent
			continue
		}
		out[i] = a.Scale(1 / a.A)
	}
}

// timingOf reads cue name's timing from the show's values.
func timingOf(v *render.Values, name string) cueTiming {
	return cueTiming{v.Duration(name + ".at"), v.Duration(name + ".for"),
		v.Duration(name + ".fade_in"), v.Duration(name + ".fade_out")}
}

// showClock is the show's time when the layer is age seconds old, the
// show's length (+Inf for one that never ends), and which lap of a loop it
// is in (0 for the first, and for a show that doesn't loop). The time runs
// at `rate` (Travel, so a change of rate carries on from where the show
// was), and at the end wraps with `loop` or holds the last frame.
func showClock(v *render.Values, timing []cueTiming, age float64) (t, length float64, lap int64) {
	length = v.Duration("length")
	if length <= 0 {
		for _, tm := range timing {
			end := tm.at + tm.dur
			if tm.dur <= 0 {
				end = tm.at
			}
			length = math.Max(length, end)
		}
	}
	if length <= 0 {
		// Only open-ended cues: the show never ends.
		length = math.Inf(1)
	}
	age = math.Max(0, age)
	// Never before its start: a change of speed made just after the start
	// leaves travel a hair below zero at age 0, and a frame's age, worked
	// out from Unix-epoch seconds, can round to exactly 0.
	t = math.Max(0, v.Travel("rate", age, age))
	switch {
	case v.Bool("loop") && !math.IsInf(length, 1):
		lap = int64(math.Floor(t / length))
		t = wrap(t, length)
	case !v.Has("hold") || v.Bool("hold"):
		t = math.Min(t, length) // hold the last frame
	}
	return t, length, lap
}

// gatherCue collects the pixels cue k covers (its target's, inside its
// mapping's domain) with their coordinates in the cue's mapping.
func (s *show) gatherCue(ctx *render.Context, k int, c Cue) *cueGather {
	g := &s.gather
	g.pix, g.u, g.x, g.y, g.z, g.dl, g.st = g.pix[:0], g.u[:0], g.x[:0], g.y[:0], g.z[:0], g.dl[:0], g.st[:0]
	g.spill, g.gain, g.index, g.src, g.at = g.spill[:0], g.gain[:0], g.index[:0], g.src[:0], g.at[:0]
	var xc *render.ExtraCoords
	var mask []bool
	if ctx.Geometry != nil {
		if s.keys[k] != "" {
			xc = ctx.Geometry.Extra[s.keys[k]]
		}
		if c.Target != "" {
			mask = ctx.Geometry.Masks[c.Target]
		}
	}
	if s.keys[k] != "" && xc == nil || c.Target != "" && mask == nil {
		return g // the engine didn't supply it; the cue is dark
	}
	sign := float32(1)
	if s.rev[k] {
		sign = -1
	}
	hasXYZ := ctx.X != nil
	for i, p := range ctx.Pixels {
		gi := ctx.GeometryAt(i)
		if mask != nil && !mask[gi] {
			continue
		}
		u, st := ctx.U[i], float32(1)
		if ctx.Stretch != nil {
			st = ctx.Stretch[i]
		}
		var spill, gain float32 = 0, 1
		hasSpill := ctx.Spill != nil
		if hasSpill {
			spill = ctx.Spill[i]
		}
		if xc != nil {
			u, st = xc.U[gi], xc.Stretch[gi]
			if xc.Spill != nil {
				spill, hasSpill = xc.Spill[gi], true
			}
			if xc.Gain != nil {
				gain = xc.Gain[gi]
			}
		}
		if u != u { // NaN: outside the cue's mapping
			continue
		}
		g.pix = append(g.pix, p)
		g.u = append(g.u, sign*u)
		g.dl = append(g.dl, ctx.Dl[i])
		g.st = append(g.st, st)
		g.index = append(g.index, int32(len(g.pix)-1))
		g.at = append(g.at, gi)
		g.src = append(g.src, int32(i))
		if hasXYZ {
			g.x, g.y, g.z = append(g.x, ctx.X[i]), append(g.y, ctx.Y[i]), append(g.z, ctx.Z[i])
		}
		if hasSpill {
			g.spill = append(g.spill, spill)
		}
		if xc != nil && xc.Gain != nil {
			g.gain = append(g.gain, gain)
		}
	}
	if !hasXYZ {
		g.x, g.y, g.z = nil, nil, nil
	}
	if len(g.spill) == 0 {
		g.spill = nil
	}
	if len(g.gain) == 0 {
		g.gain = nil
	}
	return g
}

// envelope is a cue's level at time t: 0 outside [start, end], rising over
// `in` after start and falling over `out` before end. Fades longer than
// the cue are shortened to meet in the middle.
func envelope(t, start, end, in, out float64) float64 {
	if end <= start || t < start || t > end {
		return 0
	}
	if in+out > end-start {
		k := (end - start) / (in + out)
		in, out = in*k, out*k
	}
	level := 1.0
	if in > 0 {
		level = math.Min(level, (t-start)/in)
	}
	if out > 0 {
		level = math.Min(level, (end-t)/out)
	}
	return math.Max(0, math.Min(1, level))
}

// RegisterShows adds shows (presets.yaml `shows:`, then the app's in
// shows.saved.yaml) to r. A cue may use any registered effect, including
// composites and shows registered earlier (so RegisterComposites comes
// first), and shows may use each other in any order; a cycle is an error.
// Each gets a WLED fx id from FXCustom upwards while there are any (an
// effect past the sixteenth has no WLED binding) and automatic slider
// bindings. A show that can't be built is reported and the rest are
// registered.
func RegisterShows(r *render.Registry, shows []config.Show) error {
	defs, order, errs := BuildShows(r.Get, shows)
	for _, id := range order {
		def := defs[id]
		if _, taken := r.Get(id); taken {
			s := showByID(shows, id)
			errs = append(errs, config.Errorf(s.Pos, "show %s: an effect with that id already exists", id))
			continue
		}
		BindWLED(r, def)
		if err := r.Register(def); err != nil {
			errs = append(errs, config.Errorf(showByID(shows, id).Pos, "%v", err))
		}
	}
	return errs.Err()
}

// BindWLED gives def a WLED fx id from FXCustom upwards, if one is free,
// and the automatic slider bindings; with none free it has no binding.
func BindWLED(r *render.Registry, def *render.Def) {
	def.WLED = nil
	if fx := nextFX(r); fx >= 0 {
		def.WLED = &render.WLED{FX: fx, Name: def.Name, Bindings: autoBindings(def)}
	}
}

// BindWLEDAt binds def to WLED fx id fx, with the automatic slider
// bindings: a show replaced in place keeps its id.
func BindWLEDAt(def *render.Def, fx int) {
	def.WLED = &render.WLED{FX: fx, Name: def.Name, Bindings: autoBindings(def)}
}

func showByID(shows []config.Show, id string) *config.Show {
	for i := range shows {
		if shows[i].ID == id {
			return &shows[i]
		}
	}
	return &config.Show{ID: id}
}

// BuildShows makes the Defs of shows, which may contain each other in any
// order, taking every other effect a cue names from get. It registers
// nothing: the registry, a layer's own copy of a show (stack.Layer.Show)
// and a screen's draft (slice E9a) are all built with it. order is the
// order they were built in, each after the shows it contains. Each Def's
// Version is ShowVersion over shows.
func BuildShows(get func(string) (*render.Def, bool), shows []config.Show) (defs map[string]*render.Def, order []string, errs config.Errors) {
	byID := map[string]*config.Show{}
	for i := range shows {
		byID[shows[i].ID] = &shows[i]
	}
	all := map[string]config.Show{}
	for _, s := range shows {
		all[s.ID] = s
	}
	defs = map[string]*render.Def{}
	state := map[string]int{} // 1 = in progress, 2 = done
	lookup := func(id string) (*render.Def, bool) {
		if d, ok := defs[id]; ok {
			return d, true
		}
		if _, mine := byID[id]; mine {
			return nil, false // one of these that didn't build
		}
		return get(id)
	}
	var visit func(s *config.Show, path []string) bool
	visit = func(s *config.Show, path []string) bool {
		switch state[s.ID] {
		case 1:
			errs = append(errs, config.Errorf(s.Pos, "show %s is part of itself: %s", s.ID, strings.Join(append(path, s.ID), " → ")))
			return false
		case 2:
			_, ok := defs[s.ID]
			return ok
		}
		state[s.ID] = 1
		ok := true
		for _, c := range s.Cues {
			if dep, isShow := byID[c.Effect]; isShow && !visit(dep, append(path, s.ID)) {
				ok = false
			}
		}
		state[s.ID] = 2
		if !ok {
			return false
		}
		def, err := buildShow(lookup, s)
		if err != nil {
			errs = append(errs, err...)
			return false
		}
		def.Version = ShowVersion(all, s.ID)
		defs[s.ID] = def
		order = append(order, s.ID)
		return true
	}
	for i := range shows {
		visit(&shows[i], nil)
	}
	return defs, order, errs
}

// buildShow makes one show's Def, its cues' effects from get.
func buildShow(get func(string) (*render.Def, bool), s *config.Show) (*render.Def, config.Errors) {
	var errs config.Errors
	spec := ShowSpec{Loop: s.Loop, End: !s.Holds()}
	spec.Rate = s.Speed
	if s.Length != "" {
		d, err := units.ParseDuration(s.Length)
		if err != nil {
			errs = append(errs, config.Errorf(s.Pos, "show %s: length: %v", s.ID, err))
		}
		spec.Length = d.Seconds()
	}
	for _, c := range s.Cues {
		def, found := get(c.Effect)
		if !found {
			errs = append(errs, config.Errorf(c.Pos, "show %s: no effect %q", s.ID, c.Effect))
			continue
		}
		cue := Cue{Name: c.Name, Effect: def, Mapping: c.Mapping, Target: c.Target, Reverse: c.Reverse, Blend: c.Blend, Opacity: 1, Brightness: c.Brightness, Params: c.Params}
		if c.Opacity != nil {
			cue.Opacity = *c.Opacity
		}
		for _, f := range []struct {
			name string
			raw  string
			dst  *float64
		}{{"at", c.At, &cue.At}, {"for", c.For, &cue.For}, {"fade_in", c.FadeIn, &cue.FadeIn}, {"fade_out", c.FadeOut, &cue.FadeOut}} {
			if f.raw == "" {
				continue
			}
			d, err := units.ParseDuration(f.raw)
			if err != nil {
				errs = append(errs, config.Errorf(c.Pos, "show %s: %s: %v", s.ID, f.name, err))
				continue
			}
			*f.dst = d.Seconds()
		}
		spec.Cues = append(spec.Cues, cue)
	}
	if len(errs) > 0 {
		return nil, errs
	}
	def, err := Show(s.ID, cmp.Or(s.Name, s.ID), spec)
	if err != nil {
		return nil, config.Errors{config.Errorf(s.Pos, "%v", err)}
	}
	return def, nil
}

// ShowClosure is show id and every show it contains, at any depth, from
// shows by id, ordered by id: what a copy of the show must hold to be
// built again as it is.
func ShowClosure(shows map[string]config.Show, id string) []config.Show {
	seen := map[string]bool{}
	var walk func(id string)
	walk = func(id string) {
		s, ok := shows[id]
		if !ok || seen[id] {
			return
		}
		seen[id] = true
		for _, c := range s.Cues {
			walk(c.Effect)
		}
	}
	walk(id)
	out := make([]config.Show, 0, len(seen))
	for _, k := range slices.Sorted(maps.Keys(seen)) {
		out = append(out, shows[k])
	}
	return out
}

// ShowVersion names show id as shows have it, with every show it
// contains: two shows with the same version draw the same.
func ShowVersion(shows map[string]config.Show, id string) string {
	return ClosureVersion(ShowClosure(shows, id))
}

// ClosureVersion names a closure (ShowClosure): a hash of its shows as
// they are written, positions and where each came from left out.
func ClosureVersion(closure []config.Show) string {
	h := sha256.New()
	for _, s := range closure {
		s.Pos, s.Saved = config.Pos{}, false
		s.Acts = nil // they draw nothing
		s.Cues = slices.Clone(s.Cues)
		for i := range s.Cues {
			s.Cues[i].Pos = config.Pos{}
		}
		b, _ := json.Marshal(s)
		h.Write(b)
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil)[:12])
}

// ShowTime is the time a show whose top-level cues are named cues shows
// when its layer is age seconds old, with its resolved values v, and its
// length (+Inf for one that never ends): what a screen's rehearsal clock
// says (slice E9a).
func ShowTime(v *render.Values, cues []string, age float64) (t, length float64) {
	timing := make([]cueTiming, len(cues))
	for i, c := range cues {
		timing[i] = timingOf(v, c)
	}
	t, length, _ = showClock(v, timing, age)
	return t, length
}
