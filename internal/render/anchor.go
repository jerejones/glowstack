// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package render

import (
	"math"
	"strings"

	"github.com/jerejones/glowstack/internal/clock"
)

// moves reports whether the parameter is a rate the pattern moves at:
// every speed, and the parameters marked Moves.
func (p Param) moves() bool { return p.Type == TSpeed || p.Moves }

// SetAnchors gives the values a layer's anchors (by parameter path), so
// that Travel keeps its patterns where they were when their rates
// changed. The engine sets them; the map is shared, not copied.
func (v *Values) SetAnchors(a clock.Anchors) { v.anchors = a }

// Anchors returns the anchors SetAnchors gave (by parameter path).
func (v *Values) Anchors() clock.Anchors { return v.anchors }

// Anchored reports whether the rate parameter name has changed while the
// layer was on (it has an anchor).
func (v *Values) Anchored(name string) bool {
	_, ok := v.anchors[name]
	return ok
}

// rate returns the rate a moving parameter stands for, per second: a
// speed in meters (of u) per second, a TRate or TNumber as it is, and a
// TDuration's inverse (a breath's period is one breath per period; 0 for
// a period of 0 or less, which doesn't move). ok is false for any other
// parameter.
func (v *Values) rate(name string) (r float64, ok bool) {
	for _, p := range v.params {
		if p.Name != name || !p.moves() {
			continue
		}
		if _, has := v.vals[name]; !has {
			return 0, false
		}
		switch p.Type {
		case TSpeed:
			if p.Unsigned {
				return math.Abs(v.Speed(name)), true
			}
			return v.Speed(name), true
		case TRate:
			return v.Rate(name), true
		case TNumber:
			return v.Number(name), true
		case TDuration:
			if d := v.Duration(name); d > 0 {
				return 1 / d, true
			}
			return 0, true
		}
	}
	return 0, false
}

// Travel is how far the rate parameter name has carried the pattern by
// time t: rate × t for a layer whose rate never changed (exactly as it
// was computed before anchors), and otherwise that plus the layer's
// anchor, so the pattern carries on from where each change found it. age
// is the layer's age at t as the effect reads it (Context.LayerT), so t −
// age is the constant between the two times: an effect that reads
// Context.T passes Context.T and Context.LayerT, one that reads its age
// passes the age twice.
//
// For a TDuration (a period), the travel is in periods.
func (v *Values) Travel(name string, t, age float64) float64 {
	r, _ := v.rate(name)
	a, ok := v.anchors[name]
	if !ok {
		return r * t
	}
	return a.Travel(r, t, age)
}

// TravelSince is how far the rate parameter name carried the pattern
// between t0 and t, on Context.T's scale or the age's, as for Travel: rate
// × (t − t0) for a layer whose rate never changed, and otherwise the
// travel at the rates in force over that time (a firework launched before
// a change of speed keeps the size it had).
func (v *Values) TravelSince(name string, t0, t, age float64) float64 {
	r, _ := v.rate(name)
	a, ok := v.anchors[name]
	if !ok {
		return r * (t - t0)
	}
	return a.Since(r, t0, t, age)
}

// Legs is for an effect that draws behind its motion (a chase's tail):
// the legs of the motion that the speed name has given the pattern, newest
// first, cut where it turned round (clock.Anchor.Legs). ok is false for a
// layer whose speed never changed: it has always gone one way, the
// speed's sign (+1 at 0).
func (v *Values) Legs(name string, age float64) (legs []clock.Leg, ok bool) {
	a, ok := v.anchors[name]
	if !ok {
		return nil, false
	}
	r, _ := v.rate(name)
	return a.Legs(r, age), true
}

// AgeOf returns the age at which the part of the effect that reads
// parameter path sees time, when the layer is age seconds old: age itself,
// unless the effect runs that part on a clock of its own (Def.PartAge).
func (d *Def) AgeOf(v *Values, age float64, path string) float64 {
	if d.PartAge == nil {
		return age
	}
	return d.PartAge(v, age, path)
}

// Reanchor returns the anchors that keep a layer of effect d where its
// patterns are when its values change from was to now with the layer age
// seconds old. was carries the anchors before the change (SetAnchors).
// Each moving parameter (a speed, or one marked Moves) whose rate differs
// gets its anchor moved, at the age its part of the effect reads
// (Def.AgeOf), so a cue inside a show keeps its place on the show's
// clock. The others are kept. It returns nil when there are none.
func Reanchor(d *Def, was, now *Values, age float64) clock.Anchors {
	out := was.anchors.Clone()
	for _, p := range d.Params {
		if !p.moves() {
			continue
		}
		r0, ok0 := was.rate(p.Name)
		r1, ok1 := now.rate(p.Name)
		if !ok0 || !ok1 || r0 == r1 {
			continue
		}
		if out == nil {
			out = clock.Anchors{}
		}
		out[p.Name] = out[p.Name].Move(r0, r1, d.AgeOf(was, age, p.Name))
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// PartAge is Def.PartAge for an effect made of named parts that may run
// on clocks of their own: path's first element names a part, whose
// effect's AgeOf is asked with the rest of the path and the part's
// values, at the age partClock gives for that part (nil: the layer's). Parameters with no part
// name, and unknown parts, are read at the layer's age.
func PartAge(parts func(name string) (*Def, bool), partClock func(v *Values, age float64, part string) float64) func(*Values, float64, string) float64 {
	return func(v *Values, age float64, path string) float64 {
		name, rest, ok := strings.Cut(path, ".")
		if !ok {
			return age
		}
		d, ok := parts(name)
		if !ok {
			return age
		}
		if partClock != nil {
			age = partClock(v, age, name)
		}
		return d.AgeOf(v.Sub(name), age, rest)
	}
}
