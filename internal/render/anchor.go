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
// between t0 and t, on Context.T's scale or the age's, as for Travel, in
// lap (Context.Lap): rate × (t − t0) for a layer whose rate never changed,
// and otherwise the travel at the rates in force over that time, so a
// firework launched before a change of speed keeps the size it had. It
// looks back as far as the parameter's Reach.
func (v *Values) TravelSince(name string, t0, t, age float64, lap uint64) float64 {
	r, _ := v.rate(name)
	a, ok := v.anchors[name]
	if !ok {
		return r * (t - t0)
	}
	return a.Since(r, t0, t, age, lap)
}

// Way is for an effect that draws behind its motion (a chase's tail):
// which way the speed name moves the pattern at age in lap, and the weight
// w (0 to 1) of what it draws behind it that way, the other way's being
// 1 − w (clock.Anchor.Way). ok is false for a layer whose speed never
// changed: it goes the speed's way (+1 at 0), all of it.
func (v *Values) Way(name string, age float64, lap uint64) (dir, w float64, ok bool) {
	a, ok := v.anchors[name]
	if !ok {
		return 0, 1, false
	}
	r, _ := v.rate(name)
	dir, w = a.Way(r, age, lap)
	return dir, w, true
}

// AgeOf returns the age, and the lap, at which the part of the effect
// that reads parameter path sees time when the layer is age seconds old in
// lap: age and lap themselves, unless the effect runs that part on a clock
// of its own (Def.PartAge).
func (d *Def) AgeOf(v *Values, age float64, lap uint64, path string) (float64, uint64) {
	if d.PartAge == nil {
		return age, lap
	}
	return d.PartAge(v, age, lap, path)
}

// Reanchor returns the anchors that keep a layer of effect d where its
// patterns are when its values change from was to now with the layer age
// seconds old. was carries the anchors before the change (SetAnchors).
// Each moving parameter (a speed, or one marked Moves) whose rate differs
// gets its anchor moved, at the age and lap its part of the effect reads
// (Def.AgeOf), so a cue inside a show keeps its place on the show's
// clock, in the lap it is in. The others are kept. It returns nil when
// there are none.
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
		reach := 0.0
		if p.Reach != "" {
			// A sibling: "fireworks.speed" reaches by "fireworks.life".
			sib := p.Reach
			if i := strings.LastIndex(p.Name, "."); i >= 0 {
				sib = p.Name[:i+1] + p.Reach
			}
			reach = max(was.Duration(sib), now.Duration(sib))
		}
		partAge, lap := d.AgeOf(was, age, 0, p.Name)
		out[p.Name] = out[p.Name].Move(r0, r1, partAge, lap, reach)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// ChildLap is the lap of a part that a looping effect (a show) starts
// again for the k-th time, inside lap: every lap of every nesting has its
// own, so a change made in one lap is not drawn in another.
func ChildLap(lap uint64, k int64) uint64 {
	h := lap ^ (uint64(k) + 0x9e3779b97f4a7c15)
	h = (h ^ h>>30) * 0xbf58476d1ce4e5b9
	h = (h ^ h>>27) * 0x94d049bb133111eb
	return h ^ h>>31
}

// PartAge is Def.PartAge for an effect made of named parts that may run
// on clocks of their own: path's first element names a part, whose
// effect's AgeOf is asked with the rest of the path and the part's values,
// at the age and lap partClock gives for that part (nil: the layer's).
// Parameters with no part name, and unknown parts, are read at the
// layer's age and lap.
func PartAge(parts func(name string) (*Def, bool), partClock func(v *Values, age float64, lap uint64, part string) (float64, uint64)) func(*Values, float64, uint64, string) (float64, uint64) {
	return func(v *Values, age float64, lap uint64, path string) (float64, uint64) {
		name, rest, ok := strings.Cut(path, ".")
		if !ok {
			return age, lap
		}
		d, ok := parts(name)
		if !ok {
			return age, lap
		}
		if partClock != nil {
			age, lap = partClock(v, age, lap, name)
		}
		return d.AgeOf(v.Sub(name), age, lap, rest)
	}
}
