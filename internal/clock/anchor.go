// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"maps"
	"math"
	"slices"
	"sort"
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
//
// An anchor is the state the pattern is in now, carried forward from
// change to change, never a list of the changes: what a frame draws
// depends on that state and the rate, so no drag, however long or however
// many changes it makes, can outrun it. The one exception is Track, which
// covers a window of time (a firework's life), not a number of changes.
type Anchor struct {
	Offset float64 `json:"offset"`
	Change float64 `json:"change"`

	// Last is the age of the latest change, and Lap the lap of a looping
	// show it was made in (0 outside a show; see render.ChildLap). The way
	// and the track below describe that lap only: a later lap of the show
	// draws the look as it now is, from the start.
	Last float64 `json:"last"`
	Lap  uint64  `json:"lap,omitempty"`

	// Dir is the way the pattern goes (+1 or −1; at a rate of 0, the way
	// it last went). For an effect that draws behind its motion (a
	// chase's tail): when the pattern turned round, at age Turned, what it
	// draws behind it the new way had weight From, and it grows over
	// TurnTime to all of it, the old way's fading as it does. See Way.
	Dir    float64 `json:"dir"`
	Turned float64 `json:"turned"`
	From   float64 `json:"from"`

	// Track is for an effect that reads how far the pattern went since a
	// time in the past (a firework's shell, over its life): the position
	// (r·age + Offset) at the changes within Reach seconds of the latest,
	// at most the first and last change of each Reach/1000 seconds (or
	// 10 ms), and Before the rate before the first point. Only a rate
	// whose parameter names a reach keeps one (render.Param.Reach). It is
	// in memory only: after a restart, which fades the look in, a shell
	// already in flight is sized at the current speed.
	Track  []Point `json:"-"`
	Before float64 `json:"-"`
	Reach  float64 `json:"-"`
}

// Point is the position At at an Age.
type Point struct{ Age, At float64 }

// TurnTime is how long, in seconds of the age, what a pattern draws behind
// it takes to change sides when it turns round.
const TurnTime = 0.5

// Slack is how much later than a frame's age the latest change may be and
// the state still apply to that frame. The frame loop stamps a frame's
// time and then reads the stack, so a change can land in a frame stamped
// a little before it, and a frame's age differs from a change's by
// rounding at Unix-epoch times. Within Slack before a change, the way and
// the track are already continuous (Way holds the turn at its start), so
// such a frame differs from the one drawn before the change only by the
// change of rate over its lead. A clock moved back further than that
// past a change (a rehearsal's playhead) draws the look with no turn and no track until they pass
// it again.
const Slack = 0.25

// Anchors are a layer's anchors by parameter path ("speed",
// "gradient.speed", "comets.speed"). Treat them as immutable: Move returns
// a new Anchor, and changing a layer's anchors replaces the map.
type Anchors map[string]Anchor

// Clone returns a copy of the map (the anchors themselves are values).
func (a Anchors) Clone() Anchors { return maps.Clone(a) }

// pos is the position at age, moving at r since the latest change.
func (a Anchor) pos(r, age float64) float64 { return r*age + a.Offset }

// current reports whether the state describes the time at age in lap: the
// lap the latest change was made in, from that change on.
func (a Anchor) current(age float64, lap uint64) bool {
	return a.Dir != 0 && lap == a.Lap && age >= a.Last-Slack
}

func sign(x float64) float64 {
	if x < 0 {
		return -1
	}
	return 1
}

// Way is which way a pattern moving at r goes at age in lap, and w, the
// weight (0 to 1) of what it draws behind it that way; the other way's has
// 1 − w. Without a turn round in this lap, w is 1 and the way is r's (at a
// rate of 0, the way it last went, or +1).
func (a Anchor) Way(r, age float64, lap uint64) (dir, w float64) {
	if !a.current(age, lap) {
		return a.fresh(r), 1
	}
	return a.Dir, min(1, max(0, a.From+max(0, age-a.Turned)/TurnTime))
}

// fresh is the way of a pattern moving at r with no turn round to go by.
func (a Anchor) fresh(r float64) float64 {
	if r == 0 && a.Dir != 0 {
		return a.Dir
	}
	return sign(r)
}

// Move returns the anchor after the rate changes from was to now at age,
// in lap. reach is how far back an effect reads the travel (0 for none):
// see Track.
func (a Anchor) Move(was, now, age float64, lap uint64, reach float64) Anchor {
	d := was - now
	if d == 0 {
		return a
	}
	out := Anchor{Offset: a.Offset + d*age, Change: a.Change + d, Last: age, Lap: lap, Reach: reach}
	dir, w := a.Way(was, age, lap)
	out.Dir, out.Turned, out.From = dir, age, w
	if a.current(age, lap) && w < 1 {
		out.Turned, out.From = a.Turned, a.From // still turning
	}
	if now != 0 && sign(now) != dir {
		// Turned round: the two ways swap weights, so nothing moves now,
		// and the new way's grows from there.
		out.Dir, out.Turned, out.From = sign(now), age, 1-w
	}
	if reach > 0 {
		p := a.pos(was, age)
		if a.current(age, lap) && len(a.Track) > 0 {
			out.Track, out.Before = extendTrack(a.Track, a.Before, age, p, reach)
		} else {
			out.Track, out.Before = []Point{{age, p}}, was
		}
	}
	return out
}

// extendTrack adds the change at age, where the pattern now is at p. A
// step (reach/1000, at least 10 ms) keeps its first and last change only:
// the changes between are taken as even, which is off by no more than a
// quarter of the step times how much the rate changed within it. Points
// older than the reach (and a second) are dropped, the last of them kept
// so the track still reaches that far.
func extendTrack(t []Point, before, age, p, reach float64) ([]Point, float64) {
	stepLen := max(0.01, reach/1000)
	step := func(x float64) float64 { return math.Floor(x / stepLen) }
	out := slices.Clone(t)
	if n := len(out); n >= 2 && step(out[n-2].Age) == step(age) && step(out[n-1].Age) == step(age) {
		out = out[:n-1]
	}
	out = append(out, Point{age, p})
	i := sort.Search(len(out), func(i int) bool { return out[i].Age >= age-reach-1 })
	if i > 1 {
		before = (out[i-1].At - out[i-2].At) / max(out[i-1].Age-out[i-2].Age, 1e-9)
		out = out[i-1:]
	}
	return out, before
}

func lerpAt(p, q Point, age float64) float64 {
	if q.Age <= p.Age {
		return q.At
	}
	return p.At + (q.At-p.At)*(age-p.Age)/(q.Age-p.Age)
}

// Travel is how far a pattern moving at rate r has gone by time t, when
// the layer's age at t is age.
func (a Anchor) Travel(r, t, age float64) float64 {
	return r*t + a.Offset + (t-age)*a.Change
}

// Since is how far a pattern moving at rate r went between t0 and t, when
// the layer's age at t is age in lap: from the Track, so a change within
// the reach is counted at the time it was made.
func (a Anchor) Since(r, t0, t, age float64, lap uint64) float64 {
	return a.posAt(r, age, lap, age) - a.posAt(r, age, lap, age-(t-t0))
}

// posAt is the position at age x, now that the layer is age seconds old
// in lap and moving at r.
func (a Anchor) posAt(r, age float64, lap uint64, x float64) float64 {
	if !a.current(age, lap) || len(a.Track) == 0 || x >= a.Last {
		return a.pos(r, x)
	}
	t := a.Track
	i := sort.Search(len(t), func(i int) bool { return t[i].Age > x })
	if i == 0 {
		return t[0].At + a.Before*(x-t[0].Age)
	}
	if i == len(t) {
		return a.pos(r, x)
	}
	return lerpAt(t[i-1], t[i], x)
}
