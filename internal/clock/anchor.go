// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"maps"
	"math"
)

// Anchor keeps a moving pattern where it is when the rate it moves at
// changes: a speed, a show's playback rate, a breath's period.
//
// Without one, a pattern moving at rate r has moved r·t by time t, where t
// is the time its effect reads (the frame time, or the layer's age). That
// keeps every layer of a look in step across strips and controllers, but a
// change of r moves the pattern at once by the change times t. An anchor
// adds back what each change would have moved: after changes at ages
// a₁…aₙ, each by Δᵢ (the rate before less the rate after),
//
//	travel(t) = r·t + Offset + (t − age)·Change
//	Offset = Σ Δᵢ·aᵢ    Change = Σ Δᵢ
//
// where age is the layer's age, as the effect sees it, at t. t − age is a
// constant: the layer's creation time for an effect that reads the frame
// time, 0 for one that reads its age. Changes are recorded at ages, not
// wall times, because a show's cues read the show's own clock, which the
// show's rate drives (render.Def.PartAge).
//
// A layer whose rates never changed has no anchors, and moves exactly as
// r·t did before anchors existed: in step with every other layer of the
// same look. Two layers whose rates were changed separately are each kept
// where they were, so they are no longer in step.
type Anchor struct {
	Offset float64 `json:"offset"`
	Change float64 `json:"change"`
	// Steps are the latest changes, oldest first, so that Since can
	// measure travel from a time before one of them (a firework launched
	// before the change) and Turn can find where the pattern last turned
	// round. Only changes within StepHorizon seconds of the
	// newest, and at most MaxSteps, are kept; every change is in Offset
	// and Change as well, which is all travel after it needs. A step at
	// an age later than now is from an earlier lap of a looping show,
	// whose cues' ages start again each lap: it is ignored, and dropped at
	// the next change.
	Steps []Step `json:"steps,omitempty"`
}

// Step is one change of rate, at Age, from From to To.
type Step struct {
	Age  float64 `json:"age"`
	From float64 `json:"from"`
	To   float64 `json:"to"`
}

// StepHorizon and MaxSteps bound Anchor.Steps.
const (
	StepHorizon = 60.0 // seconds
	MaxSteps    = 128
)

// lapSlack is how much later than now a step may be and still be this
// lap's: the age a change is recorded at and the age a frame at the same
// moment computes differ by rounding at Unix-epoch times.
const lapSlack = 1e-3

// Anchors are a layer's anchors by parameter path ("speed",
// "gradient.speed", "comets.speed"). Treat them as immutable: Move returns
// a new Anchor, and changing a layer's anchors replaces the map.
type Anchors map[string]Anchor

// Clone returns a copy of the map (the anchors themselves are values).
func (a Anchors) Clone() Anchors { return maps.Clone(a) }

// Move returns the anchor after the rate changes from was to now at age.
func (a Anchor) Move(was, now, age float64) Anchor {
	d := was - now
	if d == 0 {
		return a
	}
	out := Anchor{Offset: a.Offset + d*age, Change: a.Change + d}
	for _, s := range a.Steps {
		if s.Age >= age-StepHorizon && s.Age <= age+lapSlack {
			out.Steps = append(out.Steps, s)
		}
	}
	if n := len(out.Steps) - (MaxSteps - 1); n > 0 {
		out.Steps = out.Steps[n:]
	}
	out.Steps = append(out.Steps, Step{Age: age, From: was, To: now})
	return out
}

// Travel is how far a pattern moving at rate r has gone by time t, when
// the layer's age at t is age.
func (a Anchor) Travel(r, t, age float64) float64 {
	return r*t + a.Offset + (t-age)*a.Change
}

// Since is how far a pattern moving at rate r went between t0 and t, when
// the layer's age at t is age: r·(t − t0), corrected for the changes
// between the two that Steps still holds.
func (a Anchor) Since(r, t0, t, age float64) float64 {
	return a.between(r, age-(t-t0), age, age)
}

// between is how far the pattern went from age a0 to age a1, given that
// it moves at r now, at age now: the rate before each step is its From.
func (a Anchor) between(r, a0, a1, now float64) float64 {
	d := r * (a1 - a0)
	for _, s := range a.Steps {
		if s.Age > a0 && s.Age <= now+lapSlack {
			d += (s.From - s.To) * (min(s.Age, a1) - a0)
		}
	}
	return d
}

// Leg is part of a pattern's motion that went one way: Dir is +1 or −1,
// Len how far it went.
type Leg struct{ Dir, Len float64 }

// Legs is the motion of a pattern moving at rate r, now that the layer is
// age seconds old, newest first, cut where it turned round. A rate of 0
// doesn't turn it: it carries on the way it last moved (+1 if it never
// has). The oldest leg is as far back as Steps reach and is +Inf long:
// nothing is known before it. For an effect that draws behind the motion
// (a chase's tail).
func (a Anchor) Legs(r, age float64) []Leg {
	sign := func(x float64) float64 {
		if x < 0 {
			return -1
		}
		return 1
	}
	var dir float64
	if r != 0 {
		dir = sign(r)
	}
	var legs []Leg
	end := age
	for i := len(a.Steps) - 1; i >= 0; i-- {
		s := a.Steps[i]
		switch {
		case s.Age > age+lapSlack: // an earlier lap's
		case s.From == 0:
		case dir == 0:
			dir = sign(s.From)
		case sign(s.From) != dir:
			legs = append(legs, Leg{dir, math.Abs(a.between(r, s.Age, end, age))})
			dir, end = -dir, s.Age
		}
	}
	if dir == 0 {
		dir = 1
	}
	return append(legs, Leg{dir, math.Inf(1)})
}
