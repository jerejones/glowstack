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
// Two effects reach back past a change: a firework's shell grows by the
// travel since it went off (Since), and a chase's tail is where its pulses
// have been (TrailAt). For them an anchor keeps a Track of the travel in time
// and a Trail of where the pattern last was, both bounded by what they
// cover (time and distance), not by how many changes made them: a drag of
// thousands of changes costs no more than a few.
//
// Positions are travel in the age's frame: r·age + Offset.
type Anchor struct {
	Offset float64 `json:"offset"`
	Change float64 `json:"change"`

	// Last is the age of the latest change, and Odo how far the pattern
	// had gone, either way, from the first change to it.
	Last float64 `json:"last"`
	Odo  float64 `json:"odo"`
	// Track is the position at the changes of the last TrackHorizon
	// seconds, ending at Last, at most the first and last of each
	// TrackStep: between them the motion is taken as even, so it is off by
	// no more than how much the rate changed within one step, however many
	// changes there were. Before is
	// the rate before its first point. It is kept in memory only: after a
	// restart, which fades the look in again, a shell already in flight is
	// sized at the current speed.
	Track  []Point `json:"-"`
	Before float64 `json:"-"`
	// Trail is where the pattern last was, as of Last: for each position,
	// the Odo at which it was last there (see Piece). The pieces tile the
	// stretch it has covered, in order; Open says the first (−1) or last
	// (+1) one runs on without end, the way it came from before the first
	// change. Only positions within TrailHorizon of travel, and at most
	// MaxPieces pieces, are kept: the oldest go first.
	Trail []Piece `json:"trail,omitempty"`
	Open  int     `json:"open,omitempty"`
}

// Point is the position At at an Age.
type Point struct {
	Age float64 `json:"age"`
	At  float64 `json:"at"`
}

// Piece is part of a trail: from Lo to Hi the pattern was last at x when
// it had gone C + S·x (S is +1 or −1).
type Piece struct {
	Lo float64 `json:"lo"`
	Hi float64 `json:"hi"`
	C  float64 `json:"c"`
	S  float64 `json:"s"`
}

func (p Piece) at(x float64) float64 { return p.C + p.S*x }

// The bounds of Track and Trail.
const (
	TrackStep    = 0.01   // seconds
	TrackHorizon = 10.0   // seconds
	TrailHorizon = 1000.0 // of travel
	MaxPieces    = 256
)

// lapSlack is how much later than now the latest change may be and still
// be this lap's: the age a change is recorded at and the age a frame at the
// same moment computes differ by rounding at Unix-epoch times. A change
// later than that is from an earlier lap of a looping show, whose cues'
// ages start again each lap: its Track and Trail are not used, and the
// next change starts them again.
const lapSlack = 1e-3

// Anchors are a layer's anchors by parameter path ("speed",
// "gradient.speed", "comets.speed"). Treat them as immutable: Move returns
// a new Anchor, and changing a layer's anchors replaces the map.
type Anchors map[string]Anchor

// Clone returns a copy of the map (the anchors themselves are values).
func (a Anchors) Clone() Anchors { return maps.Clone(a) }

// pos is the position at age, moving at r since the latest change.
func (a Anchor) pos(r, age float64) float64 { return r*age + a.Offset }

// history reports whether the Trail describes the time before age, and
// track whether the Track does.
func (a Anchor) history(age float64) bool {
	return len(a.Trail) > 0 && age >= a.Last-lapSlack
}

func (a Anchor) track(age float64) bool {
	return len(a.Track) > 0 && age >= a.Last-lapSlack
}

// Move returns the anchor after the rate changes from was to now at age.
func (a Anchor) Move(was, now, age float64) Anchor {
	d := was - now
	if d == 0 {
		return a
	}
	p := a.pos(was, age)
	out := Anchor{Offset: a.Offset + d*age, Change: a.Change + d, Last: age}
	if a.track(age) {
		out.Track, out.Before = extendTrack(a.Track, a.Before, age, p)
	} else {
		out.Track, out.Before = []Point{{age, p}}, was
	}
	if !a.history(age) {
		// The first change (or the first of this lap): before it the
		// pattern went one way at was, for as long as anyone knows.
		if was < 0 {
			out.Trail, out.Open = []Piece{{Lo: p, Hi: p, C: p, S: -1}}, 1
		} else {
			out.Trail, out.Open = []Piece{{Lo: p, Hi: p, C: -p, S: 1}}, -1
		}
		return out
	}
	prev := a.pos(was, a.Last)
	out.Odo = a.Odo + math.Abs(p-prev)
	out.Trail, out.Open = sweep(a.Trail, a.Open, prev, p, a.Odo)
	out.Trail, out.Open = trimTrail(out.Trail, out.Open, out.Odo)
	return out
}

// extendTrack adds the change at age, where the pattern now is at p. A
// step of TrackStep keeps its first and last change only: the changes
// between them are taken as even, which is off by no more than a quarter
// of the step times how much the rate changed within it. Points older
// than TrackHorizon are dropped, the last of them kept so the track still
// reaches that far.
func extendTrack(t []Point, before, age, p float64) ([]Point, float64) {
	out := slices.Clone(t)
	step := func(x float64) float64 { return math.Floor(x / TrackStep) }
	if n := len(out); n >= 2 && step(out[n-2].Age) == step(age) && step(out[n-1].Age) == step(age) {
		out = out[:n-1]
	}
	out = append(out, Point{age, p})
	i := sort.Search(len(out), func(i int) bool { return out[i].Age >= age-TrackHorizon })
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

// sweep returns the trail after the pattern went from a0 (at odometer
// odo) to b: the stretch between them was last visited on the way.
func sweep(trail []Piece, open int, a0, b, odo float64) ([]Piece, int) {
	if a0 == b {
		return slices.Clone(trail), open
	}
	lo, hi := min(a0, b), max(a0, b)
	np := Piece{Lo: lo, Hi: hi, C: odo - a0, S: 1}
	if b < a0 {
		np.C, np.S = odo+a0, -1
	}
	var out []Piece
	placed := false
	for i, p := range trail {
		pLo, pHi := p.Lo, p.Hi
		if i == 0 && open == -1 {
			pLo = math.Inf(-1)
		}
		if i == len(trail)-1 && open == 1 {
			pHi = math.Inf(1)
		}
		if pLo < lo {
			q := p
			q.Lo, q.Hi = min(p.Lo, lo), min(pHi, lo)
			out = append(out, q)
		}
		if pHi > hi {
			if !placed {
				out, placed = append(out, np), true
			}
			q := p
			q.Lo, q.Hi = max(pLo, hi), max(p.Hi, hi)
			out = append(out, q)
		}
	}
	if !placed {
		out = append(out, np)
	}
	return join(out, open), open
}

// join merges neighboring pieces that are one line (the pattern carried
// on the same way across a change) and drops empty inner ones, so a
// trail has a piece per turn round that still matters, not per change.
func join(t []Piece, open int) []Piece {
	out := t[:0]
	for i, p := range t {
		edge := i == 0 && open == -1 || i == len(t)-1 && open == 1
		if p.Hi <= p.Lo && !edge {
			continue
		}
		if n := len(out); n > 0 {
			q := &out[n-1]
			if q.S == p.S && math.Abs(q.C-p.C) <= 1e-9*max(1, math.Abs(p.C)) {
				q.Hi = max(q.Hi, p.Hi)
				continue
			}
		}
		out = append(out, p)
	}
	return out
}

// trimTrail drops the outer pieces last visited more than TrailHorizon
// ago, then the older outer one while there are more than MaxPieces. The
// newest visit of an outer piece is at its inner end.
func trimTrail(t []Piece, open int, odo float64) ([]Piece, int) {
	first := func() float64 { return odo - t[0].at(t[0].Hi) }
	last := func() float64 { return odo - t[len(t)-1].at(t[len(t)-1].Lo) }
	for len(t) > 1 {
		switch {
		case first() > TrailHorizon || len(t) > MaxPieces && first() >= last():
			t = t[1:]
			if open == -1 {
				open = 0
			}
		case last() > TrailHorizon || len(t) > MaxPieces:
			t = t[:len(t)-1]
			if open == 1 {
				open = 0
			}
		default:
			return t, open
		}
	}
	return t, open
}

// Travel is how far a pattern moving at rate r has gone by time t, when
// the layer's age at t is age.
func (a Anchor) Travel(r, t, age float64) float64 {
	return r*t + a.Offset + (t-age)*a.Change
}

// Since is how far a pattern moving at rate r went between t0 and t, when
// the layer's age at t is age.
func (a Anchor) Since(r, t0, t, age float64) float64 {
	return a.posAt(r, age, age) - a.posAt(r, age, age-(t-t0))
}

// posAt is the position at age x, now that the layer is age seconds old
// and moving at r: from the Track before the latest change.
func (a Anchor) posAt(r, age, x float64) float64 {
	if !a.track(age) || x >= a.Last {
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

// Trail is where a pattern has been, as seen at one moment: Behind says
// how far it has gone since it was at a position.
type Trail struct {
	a           *Anchor
	now, prev   float64 // the position now, and at the latest change
	odo         float64 // the odometer now
	oneWay, dir float64 // no history: it has always gone dir
}

// TrailAt is where the pattern moving at r has been, now that the layer
// is age seconds old. Without history (no change yet, or a new lap) it has
// always gone one way: r's (forward at 0).
func (a *Anchor) TrailAt(r, age float64) Trail {
	if !a.history(age) {
		dir := 1.0
		if r < 0 {
			dir = -1
		}
		return Trail{oneWay: 1, dir: dir}
	}
	now, prev := a.pos(r, age), a.pos(r, a.Last)
	return Trail{a: a, now: now, prev: prev, odo: a.Odo + math.Abs(now-prev)}
}

// Behind is how far the pattern has gone since it was last at y, relative
// to where it is now (y < 0 is behind a pattern moving up): +Inf if it
// hasn't been there, or not within TrailHorizon.
func (t Trail) Behind(y float64) float64 {
	if t.oneWay != 0 {
		if y*t.dir <= 0 {
			return math.Abs(y)
		}
		return math.Inf(1)
	}
	x := t.now + y
	if x >= min(t.prev, t.now) && x <= max(t.prev, t.now) {
		return math.Abs(t.now - x) // on the way since the latest change
	}
	tr, a := t.a.Trail, t.a
	i := sort.Search(len(tr), func(i int) bool { return tr[i].Hi >= x })
	switch {
	case i < len(tr) && (x >= tr[i].Lo || i == 0 && a.Open == -1):
	case i == len(tr) && a.Open == 1 && len(tr) > 0:
		i--
	default:
		return math.Inf(1)
	}
	return t.odo - tr[i].at(x)
}
