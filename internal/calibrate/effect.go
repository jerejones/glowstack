// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/units"
)

// EffectID is the calibration layer's effect. It's internal: usable by id,
// but not listed with the other effects.
const EffectID = "calibration"

// Pattern modes.
const (
	ModeRuler = "ruler" // one light white, a solid color either side, the rest of the strip dim
	ModeBands = "bands" // blocks of 100 lights in alternating colors, every 10th white
	ModeGap   = "gap"   // a gap's two lights, green and pink, the rest of their strips dim
	ModeFlash = "flash" // a point just saved: the lights around it white
)

// Pattern colors, authored like any color (decoded with the usual gamma).
var (
	colFocus  = mustColor("#ffffff")
	colBefore = mustColor("#ff0000") // the ruler towards the strip's start
	colAfter  = mustColor("#00ff00") // and towards its end
	colNearB  = mustColor("#600000") // the light just before the focus (ticks only)
	colNearA  = mustColor("#006000") // and just after
	colMark   = mustColor("#ff00ff") // a marked range (dead pixels)
	colHeld   = mustColor("#0060ff") // a point confirmed in a pass, not saved yet
	colGapA   = mustColor("#00ff00") // a gap's first point
	colGapB   = mustColor("#ff00a0") // and its second
	colDim    = mustColor("#404040") // the rest of the strip
	colBlockA = mustColor("#ff6000")
	colBlockB = mustColor("#0050ff")
	// colOff is no light at all: transparent, so what the house's looks
	// give shows through. A calibration lights only its own target
	// (decision E6.11); past the target it draws nothing.
	colOff = color.Color{}
)

func mustColor(s string) color.Color {
	var c units.Color
	if err := c.UnmarshalText([]byte(s)); err != nil {
		panic(err)
	}
	return color.Linear(c)
}

// Effect is the calibration pattern. It works in controller indices, not
// mapping coordinates: calibration is about which physical pixel is which,
// so it's the one effect that reads pixel ids (Context.Pixels) directly.
// A session's layers of it are outside the dimmers (decision E6.1).
//
// Parameters (all controller indices on one controller, whose first global
// id is `base`):
//
//   - mode: ruler | bands | gap | flash
//   - focus: the light lit white (-1: none); also: a second white light
//     (in gap mode, focus is green and also pink)
//   - dir: +1 if the strip counts up from focus, -1 if it counts down; the
//     ruler towards the strip's start is red, towards its end green
//   - reach: how far the ruler's solid colors go either side
//   - ruler: with ticks, a mark every `ruler` lights instead of solid color
//   - lo, hi: outside lo–hi nothing is drawn (-1: no limit), inside dim
//   - beyond: 1 lets the mark show outside lo–hi (the old API extending a
//     run past its config); otherwise it is never drawn there
//   - mark_lo, mark_hi: a range lit magenta (-1: none)
//   - held: lights confirmed in a pass and not saved yet, lit blue
//   - bright: the pattern's brightness, of full (bands: the photo's)
//
// In bands mode, block b (lights 100b to 100b+99 counted from base, which
// is the strip's light 1 in data order) is orange for even b and blue
// for odd, and every 10th light is white, so a photo of a whole wall can
// be read off in lights along each strip.
func Effect() *render.Def {
	i := func(name string, def int, doc string) render.Param {
		return render.Param{Name: name, Type: render.TInt, Default: def, Doc: doc}
	}
	return &render.Def{
		ID:       EffectID,
		Name:     "Calibration",
		Coords:   render.CoordPixel,
		Internal: true,
		Params: []render.Param{
			{Name: "mode", Type: render.TEnum, Default: ModeRuler, Enum: []string{ModeRuler, ModeBands, ModeGap, ModeFlash}},
			i("base", 0, "global id of index 0 (bands: of the strip's light 1)"),
			i("focus", -1, "index lit white"),
			i("also", -1, "a second index lit white"),
			i("dir", 1, "+1: the run's indices count up from focus"),
			i("ruler", 0, "ticks every n lights; 0: solid color"),
			i("reach", 12, "ruler length either side"),
			i("lo", -1, "first index lit dim"),
			i("hi", -1, "last index lit dim"),
			i("mark_lo", -1, "first index of a marked range"),
			i("mark_hi", -1, "last index of a marked range"),
			i("beyond", 0, "1: the mark may show outside lo–hi"),
			{Name: "held", Type: render.TList, Default: []any{}, Fields: []render.Param{i("index", 0, "a held light")}},
			{Name: "bright", Type: render.TFraction, Default: 1.0, Doc: "brightness, of full"},
		},
		New: func() render.Effect { return render.Func(renderPattern) },
	}
}

func renderPattern(ctx *render.Context, out []color.Color) {
	p := ctx.Params
	base := p.Int("base")
	bright := float32(p.Fraction("bright"))
	scale := func(c color.Color) color.Color {
		if bright >= 1 || c == colOff {
			return c
		}
		c = c.Scale(bright)
		c.A = 1
		return c
	}
	lo, hi := p.Int("lo"), p.Int("hi")
	if p.Enum("mode") == ModeBands {
		for i, g := range ctx.Pixels {
			idx := int(g) - base
			switch {
			case lo >= 0 && idx+base < lo || hi >= 0 && idx+base > hi:
				out[i] = colOff
			case idx%10 == 0:
				out[i] = scale(colFocus)
			case (idx/100)%2 == 0:
				out[i] = scale(colBlockA)
			default:
				out[i] = scale(colBlockB)
			}
		}
		return
	}
	mode := p.Enum("mode")
	focus, also, dir := p.Int("focus"), p.Int("also"), p.Int("dir")
	ruler, reach := p.Int("ruler"), p.Int("reach")
	mlo, mhi := p.Int("mark_lo"), p.Int("mark_hi")
	var held map[int]bool
	if list := p.List("held"); len(list) > 0 {
		held = make(map[int]bool, len(list))
		for _, v := range list {
			held[v.Int("index")] = true
		}
	}
	if dir < 0 {
		dir = -1
	} else {
		dir = 1
	}
	beyond := p.Int("beyond") == 1
	for i, g := range ctx.Pixels {
		idx := int(g) - base
		d := (idx - focus) * dir
		c := colDim
		outside := lo >= 0 && idx < lo || hi >= 0 && idx > hi
		if outside {
			// Past the target nothing is drawn, so the looks show; only
			// the old API's mark may go there, to extend a run.
			c = colOff
			if beyond && mode == ModeRuler && (idx == focus || idx == also) {
				c = colFocus
			}
			out[i] = c
			continue
		}
		switch {
		case mode == ModeGap:
			switch idx {
			case focus:
				c = colGapA
			case also:
				c = colGapB
			}
		case mode == ModeFlash:
			if focus >= 0 && d >= -reach && d <= reach {
				c = colFocus
			}
		case idx == focus || idx == also:
			c = colFocus
		case held[idx]:
			c = colHeld
		case mlo >= 0 && idx >= mlo && idx <= mhi:
			c = colMark
		case focus < 0 || d < -reach || d > reach:
		case ruler > 0 && d%ruler == 0, ruler <= 0:
			if d < 0 {
				c = colBefore
			} else {
				c = colAfter
			}
		case d == -1:
			c = colNearB
		case d == 1:
			c = colNearA
		}
		out[i] = scale(c)
	}
}
