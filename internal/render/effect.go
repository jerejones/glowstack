// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package render holds the renderer's core types: the frame buffer, the
// Effect interface and registry with its typed parameter schema, resolved
// layers, and the compositor that evaluates the stack into the buffer.
//
// # Writing an effect
//
// An effect is a Def registered under a stable id. Each frame its Render
// method is asked for the colors of some target pixels, given their
// coordinates in the layer's mapping (Context.U, already reversed and
// offset), plan positions, physical size and stretch, the shared frame
// time and its parameter values. It writes one linear-light color with
// alpha per pixel into out. Alpha below 1 lets lower layers show through.
//
// Effects do not need to support arbitrary time-scrubbing or bit-exact seek
// replay; stateful effects (Def.Stateful) are first-class. (Seeking a show
// rehearsal's playhead remains supported, at the show level.)
//
// Stateless effects may be called with any subset of their target
// (pixels already covered by layers above are skipped), so they must not
// assume they see every pixel or that Pixels is the same from frame to
// frame. Stateful effects (Def.Stateful) always get their full target in
// the same order, and keep their state in the Effect value: New is called
// once per layer, and the value survives parameter edits.
//
// Randomness comes from Context.Seed: a stateless effect hashes it with the
// pixel id and time slot, since it cannot know which pixels it was last
// asked for; a stateful one may keep a generator seeded from it.
//
// # Motion
//
// A pattern that moves at a rate (a speed, or a parameter marked
// Param.Moves) reads how far it has gone from Values.Travel, never as
// rate × time by hand: a change of the rate while the layer is on then
// keeps the pattern where it is (clock.Anchor). Without a change, Travel
// is exactly rate × time. An effect that runs parts on clocks of its own
// (a show) says so with Def.PartAge.
package render

import (
	"fmt"
	"slices"
	"sync"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
)

// Coords says which coordinates an effect reads.
type Coords uint8

const (
	CoordU     Coords = 1 << iota // Context.U from the layer's mapping
	CoordXY                       // Context.X, Context.Y, Context.Z positions
	CoordIndex                    // Context.Index/Count (WLED-exact effects; use with the index mapping)
	// CoordPixel reads global pixel ids directly, including pixels outside
	// the mapping's domain. Calibration must reach unassigned pixels too.
	CoordPixel
)

// Effect renders one layer. Implementations hold per-layer state, if any.
type Effect interface {
	Render(ctx *Context, out []color.Color)
}

// Func adapts a function to a stateless Effect.
type Func func(ctx *Context, out []color.Color)

// Render implements Effect.
func (f Func) Render(ctx *Context, out []color.Color) { f(ctx, out) }

// Def declares an effect.
type Def struct {
	ID     string // stable id, e.g. "bands"
	Name   string // display name, e.g. "Bands"
	Coords Coords
	Params []Param
	// Stateful effects keep state from frame to frame, so they get every
	// pixel of their target each frame, in the same order.
	Stateful bool
	WLED     *WLED // optional WLED fx binding
	// Version, for a show, names what it was built from: the show and
	// every show it contains (effects.ShowVersion). A layer that owns a
	// copy of a show (stack.Layer.Show) plays this Def only while its
	// copy's version is this one.
	Version string
	// New returns the Effect for one layer.
	New func() Effect
	// CoordsFor optionally refines Coords from a layer's parameters, for
	// effects that read u or x,y depending on a parameter (noise). nil
	// means Coords.
	CoordsFor func(*Values) Coords
	// Internal effects (calibration's) can be used by id but aren't listed
	// by Registry.All, so catalogs, the map and WLED's effect list leave
	// them out.
	Internal bool
	// Extra names further mappings and areas the effect reads besides the
	// layer's own (shows give each cue its own). The engine solves them
	// and puts them in Geometry.Extra and Geometry.Masks, keyed as here.
	Extra *Extra
	// PartAge is for an effect that runs its parts on a clock of its own
	// (a show runs its cues on the show's time). It returns the age and
	// lap (Context.LayerT, Context.Lap) that the part reading parameter
	// path sees when the layer is age seconds old in lap, with the layer's
	// values v. nil means every parameter is read at the layer's own age
	// and lap. See AgeOf and Reanchor.
	PartAge func(v *Values, age float64, lap uint64, path string) (float64, uint64)
	// Gaps says whether the effect leaves some of its lights transparent,
	// so that what is under it shows there with blend over. The zero
	// value is an effect that paints every light. Ask a look with
	// LeavesGaps, never the rule alone: for some effects the answer
	// depends on the look's settings.
	Gaps Gaps
}

// Gaps is an effect's rule for whether it leaves gaps: always (Sparkle
// paints only its sparkles), when one on-or-off setting is on (Chase's
// overlay), or by a function of the values (a composite asks its parts).
type Gaps struct {
	Always bool
	// When names a TBool parameter: the effect leaves gaps when it is on.
	When string
	// Func, when set, decides from the values; Always and When are then
	// what a catalog says of it ("depends").
	Func func(v *Values) bool
}

// LeavesGaps reports whether the effect, with the values v, leaves some
// lights transparent in a frame (decision E2.1 in docs/architecture.md):
// the answer for a look, from its pattern and its settings.
func (d *Def) LeavesGaps(v *Values) bool {
	if v == nil { // nothing to ask: only a fixed answer is sure
		return d.Gaps.Always || d.Gaps.Func != nil
	}
	switch g := d.Gaps; {
	case g.Func != nil:
		return g.Func(v)
	case g.Always:
		return true
	case g.When != "":
		return v.Bool(g.When)
	}
	return false
}

// GapsRule says the rule in one word, for a catalog: "never", "always",
// "setting" (when the setting GapsRule names is on) or "depends" (ask the
// look).
func (d *Def) GapsRule() (rule, setting string) {
	switch g := d.Gaps; {
	case g.Func != nil:
		return "depends", ""
	case g.Always:
		return "always", ""
	case g.When != "":
		return "setting", g.When
	}
	return "never", ""
}

// Extra is what a Def asks the engine for beyond the layer's own mapping
// and target: more mappings (by id or inline, keyed by MappingKey) and
// areas (by id), each aligned with the layer's geometry.
type Extra struct {
	Mappings []ExtraMapping
	Areas    []string
}

// ExtraMapping is one extra mapping: its raw value (an id or an inline
// mapping object) and the key it's filed under.
type ExtraMapping struct {
	Key string
	Raw any
}

// MappingKey is the key an extra mapping is filed under in
// Geometry.Extra: the id for a named mapping, the inline id (a content
// hash) for an inline one.
func MappingKey(raw any) (string, error) {
	switch m := raw.(type) {
	case string:
		if m == "" {
			return "", fmt.Errorf("empty mapping id")
		}
		return m, nil
	case map[string]any:
		im, err := config.ParseInlineMapping(m)
		if err != nil {
			return "", err
		}
		return im.ID, nil
	}
	return "", fmt.Errorf("want a mapping id or an inline mapping object")
}

// CoordsOf returns the coordinates a layer of this effect with params v
// reads.
func (d *Def) CoordsOf(v *Values) Coords {
	if d.CoordsFor != nil && v != nil {
		return d.CoordsFor(v)
	}
	return d.Coords
}

// Context is everything an effect gets for one frame. The per-pixel slices
// are aligned with Pixels and must not be modified or retained.
type Context struct {
	T      float64 // frame time: seconds since the Unix epoch, shared by all layers
	LayerT float64 // seconds since the layer was created
	// Lap tells apart the laps of a looping show: a show gives each lap of
	// a cue its own (ChildLap). 0 outside a show.
	Lap    uint64
	Dt     float64 // seconds since the previous frame
	Frame  uint64  // frame sequence number
	Seed   uint64  // the layer's seed
	Params *Values
	Pitch  float64 // meters per px for this layer (already applied to px parameters)
	Smooth bool    // sub-pixel rendering wanted (common param `smooth`)

	Pixels  []int32   // global pixel ids to render
	U       []float32 // mapping coordinate (reverse and offset applied); meters, or 0–1 for index
	X, Y, Z []float32 // position, meters, Z up; only with CoordXY
	Dl      []float32 // physical size of each pixel, meters
	Stretch []float32 // dl/du: >1 where the flow is stretched
	Spill   []float32 // meters off a route's path (0 on it); nil unless the mapping is a route
	Index   []int32   // rank in the layer's full target, in mapping order
	Count   int       // size of the layer's full target

	// Geometry is the layer's full geometry, for effects that read
	// Def.Extra mappings and masks: Geometry.Extra[key].U[At[i]] is
	// pixel i's coordinate in that mapping. Only set when the Def has Extra.
	Geometry *Geometry
	// At is each pixel's place in Geometry; nil means Index, which it is
	// for a layer's own effect. A show sets it for a show inside it, whose
	// pixels are a cue's, ranked anew in Index, but whose places and
	// mappings are still the layer's geometry's.
	At []int32
}

// GeometryAt is pixel i's place in c.Geometry.
func (c *Context) GeometryAt(i int) int32 {
	if c.At != nil {
		return c.At[i]
	}
	return c.Index[i]
}

// Len returns the number of pixels to render.
func (c *Context) Len() int { return len(c.Pixels) }

// WLED binds an effect to a WLED fx id and maps WLED's sliders onto its
// physical parameters. The physical value is canonical; sliders are a view.
type WLED struct {
	FX       int
	Name     string // WLED's effect name, for /json/eff
	Bindings []Binding
}

// Slider names a WLED control.
type Slider string

const (
	SliderSpeed     Slider = "sx"
	SliderIntensity Slider = "ix"
	SliderC1        Slider = "c1"
	SliderC2        Slider = "c2"
	SliderC3        Slider = "c3"
	SliderO1        Slider = "o1"
	SliderO2        Slider = "o2"
	SliderO3        Slider = "o3"
	SliderPalette   Slider = "pal"
	SliderColor0    Slider = "col0"
	SliderColor1    Slider = "col1"
	SliderColor2    Slider = "col2"
)

// Curve shapes a slider binding.
type Curve string

const (
	CurveLinear Curve = "linear"
	CurveExp    Curve = "exp" // fine control at the low end; see Curve.Value
	CurveLog    Curve = "log" // fine control at the high end
)

// Binding maps one WLED control to a parameter. For sliders, Min and Max
// are the raw parameter values at 0 and 255 (e.g. "0 m/s", "2 m/s"). For
// colors and palettes they're unused. See SetWLED and GetWLED.
type Binding struct {
	Slider Slider
	// Param is a parameter path: a name ("speed"), dotted for composites
	// ("sparkle.density"), then an element index for colors and list
	// parameters and a field for list elements ("colors.0",
	// "bands.1.width").
	Param string
	Curve Curve
	Min   any
	Max   any
}

// Common parameters every layer takes, whatever its effect.
const (
	ParamMapping    = "mapping"
	ParamReverse    = "reverse"
	ParamOffset     = "offset"
	ParamBrightness = "brightness"
	ParamOpacity    = "opacity"
	ParamBlend      = "blend"
	ParamWhite      = "white"
	ParamSmooth     = "smooth"
	ParamFadeIn     = "fade_in"
	ParamFadeOut    = "fade_out"
)

// Blend modes.
const (
	BlendReplace  = "replace"
	BlendOver     = "over"
	BlendAdd      = "add"
	BlendMax      = "max"
	BlendMultiply = "multiply"
)

// White modes.
const (
	WhiteExplicit = "explicit"
	WhiteNone     = "none"
	WhiteBrighter = "brighter"
	WhiteAccurate = "accurate"
)

// CommonParams is the schema of the common parameters. fade_in and
// fade_out default to the config's fade settings, so they have no default
// here.
var CommonParams = []Param{
	{Name: ParamMapping, Type: TMapping, Default: "", Doc: "which coordinates to use; default the zone's mapping"},
	{Name: ParamReverse, Type: TBool, Default: false, Doc: "flip direction"},
	{Name: ParamOffset, Type: TLength, Default: "0", Doc: "shift along the lights"},
	{Name: ParamBrightness, Type: TFraction, Default: 1.0, Doc: "layer brightness"},
	{Name: ParamOpacity, Type: TFraction, Default: 1.0, Doc: "blend amount"},
	{Name: ParamBlend, Type: TEnum, Default: BlendOver, Enum: []string{BlendReplace, BlendOver, BlendAdd, BlendMax, BlendMultiply}},
	{Name: ParamWhite, Type: TEnum, Default: WhiteExplicit, Enum: []string{WhiteExplicit, WhiteNone, WhiteBrighter, WhiteAccurate}},
	{Name: ParamSmooth, Type: TBool, Default: true, Doc: "sub-pixel rendering for slow motion"},
	{Name: ParamFadeIn, Type: TDuration, Doc: "fade-in time; blank uses the site's default"},
	{Name: ParamFadeOut, Type: TDuration, Doc: "fade-out time; blank uses the site's default"},
}

// IsCommon reports whether name is a common parameter.
func IsCommon(name string) bool {
	return slices.ContainsFunc(CommonParams, func(p Param) bool { return p.Name == name })
}

// SplitParams separates a layer's raw params into common and effect ones.
func SplitParams(raw map[string]any) (common, effect map[string]any) {
	common, effect = map[string]any{}, map[string]any{}
	for k, v := range raw {
		if IsCommon(k) {
			common[k] = v
		} else {
			effect[k] = v
		}
	}
	return common, effect
}

// Registry holds effect definitions. It is safe for use from any
// goroutine: a show saved in the app is registered, replaced or removed
// while the frame loop and the API read it (slice E9b). A Def, once
// registered, is never changed; Replace puts a new one in its place.
type Registry struct {
	mu   sync.RWMutex
	defs []*Def
	byID map[string]*Def
}

// NewRegistry returns an empty registry.
func NewRegistry() *Registry { return &Registry{byID: map[string]*Def{}} }

// Register adds an effect after checking its definition.
func (r *Registry) Register(d *Def) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, dup := r.byID[d.ID]; dup {
		return fmt.Errorf("effect %q registered twice", d.ID)
	}
	if err := r.check(d, ""); err != nil {
		return err
	}
	r.defs = append(r.defs, d)
	r.byID[d.ID] = d
	return nil
}

// check checks d's definition and its WLED binding (an fx id another
// effect than except holds is refused; a negative one is no binding).
func (r *Registry) check(d *Def, except string) error {
	if d.ID == "" || d.New == nil {
		return fmt.Errorf("effect %q: needs an id and New", d.ID)
	}
	if err := checkSchema(d.Params, true); err != nil {
		return fmt.Errorf("effect %q: %w", d.ID, err)
	}
	for _, p := range d.Params {
		if IsCommon(p.Name) {
			return fmt.Errorf("effect %q: parameter %q is a common layer parameter", d.ID, p.Name)
		}
	}
	if d.WLED != nil && d.WLED.FX < 0 {
		d.WLED = nil // out of ids: no binding, as nextFX's callers mean
	}
	if d.WLED != nil {
		if other, ok := r.byWLED(d.WLED.FX); ok && other.ID != except {
			return fmt.Errorf("effect %q: WLED fx %d already bound to %q", d.ID, d.WLED.FX, other.ID)
		}
	}
	if d.Name == "" {
		d.Name = d.ID
	}
	return nil
}

// Replace puts d in place of the effect with its id, which must be
// registered, in the same place in the order. Layers already built keep
// the Def they were built with.
func (r *Registry) Replace(d *Def) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	i := slices.IndexFunc(r.defs, func(x *Def) bool { return x.ID == d.ID })
	if i < 0 {
		return fmt.Errorf("effect %q isn't registered", d.ID)
	}
	if err := r.check(d, d.ID); err != nil {
		return err
	}
	r.defs = slices.Clone(r.defs)
	r.defs[i] = d
	r.byID[d.ID] = d
	return nil
}

// Remove takes the effect id out, if it is there. Layers already built
// keep the Def they were built with.
func (r *Registry) Remove(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.defs = slices.DeleteFunc(slices.Clone(r.defs), func(x *Def) bool { return x.ID == id })
	delete(r.byID, id)
}

// MustRegister is Register that panics, for init-time registration.
func (r *Registry) MustRegister(d *Def) {
	if err := r.Register(d); err != nil {
		panic(err)
	}
}

// Get returns the effect with the given id.
func (r *Registry) Get(id string) (*Def, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	d, ok := r.byID[id]
	return d, ok
}

// ByWLED returns the effect bound to a WLED fx id.
func (r *Registry) ByWLED(fx int) (*Def, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.byWLED(fx)
}

func (r *Registry) byWLED(fx int) (*Def, bool) {
	for _, d := range r.defs {
		if d.WLED != nil && d.WLED.FX == fx {
			return d, true
		}
	}
	return nil, false
}

// All lists the effects that aren't Internal, in registration order.
func (r *Registry) All() []*Def {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return slices.DeleteFunc(slices.Clone(r.defs), func(d *Def) bool { return d.Internal })
}

func init() {
	if err := checkSchema(CommonParams, false); err != nil {
		panic(err)
	}
}
