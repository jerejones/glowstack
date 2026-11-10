// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"math"
	"math/rand/v2"
	"testing"
)

// piecewise is the true travel of a pattern whose rate changes at given
// ages: rates[i] holds from ages[i-1] (or −∞) to ages[i].
type piecewise struct {
	ages  []float64
	rates []float64 // len(ages)+1
}

// at is the travel by age x, taking the first rate's travel at age 0 plus
// base·rate for the creation offset as an unanchored pattern would have.
func (p piecewise) at(x, base float64) float64 {
	d := p.rates[0] * (x + base)
	for i, a := range p.ages {
		if x > a {
			d += (p.rates[i+1] - p.rates[i]) * (x - a)
		}
	}
	return d
}

func TestAnchorKeepsTravelContinuous(t *testing.T) {
	const base = 1.7e9 // the layer's creation time: the effect reads frame time
	rng := rand.New(rand.NewPCG(1, 2))
	p := piecewise{rates: []float64{0.5}}
	var a Anchor
	age := 0.0
	for range 200 {
		age += rng.Float64() * 0.2
		was := p.rates[len(p.rates)-1]
		now := rng.Float64()*6 - 3 // through zero and negative
		if rng.IntN(10) == 0 {
			now = 0
		}
		before := a.Travel(was, age+base, age)
		a = a.Move(was, now, age)
		after := a.Travel(now, age+base, age)
		if math.Abs(after-before) > 1e-5 {
			t.Fatalf("age %g: %g → %g m/s moved the pattern from %g to %g", age, was, now, before, after)
		}
		p.ages, p.rates = append(p.ages, age), append(p.rates, now)
		// Later on, it is where the true motion puts it.
		later := age + 0.37
		if got, want := a.Travel(now, later+base, later), p.at(later, base); math.Abs(got-want) > 1e-5 {
			t.Fatalf("age %g: travel %g, want %g", later, got, want)
		}
	}
}

func TestAnchorWithoutChangesIsPlainTravel(t *testing.T) {
	var a Anchor
	for _, x := range []struct{ r, t float64 }{{0.5, 1.7e9 + 0.123}, {-3, 12.5}, {0, 99}} {
		if got := a.Travel(x.r, x.t, 4); got != x.r*x.t {
			t.Errorf("Travel(%g, %g) = %g, want exactly %g", x.r, x.t, got, x.r*x.t)
		}
		if got := a.Since(x.r, x.t-2, x.t, 4); got != x.r*(x.t-(x.t-2)) {
			t.Errorf("Since = %g, want exactly %g", got, x.r*2)
		}
	}
	if b := a.Move(2, 2, 10); b.Change != 0 || b.Offset != 0 || b.Track != nil {
		t.Errorf("an unchanged rate moved the anchor: %+v", b)
	}
}

func TestAnchorSinceSpansChanges(t *testing.T) {
	const base = 1000.0
	p := piecewise{rates: []float64{5}}
	var a Anchor
	for i, r := range []float64{8, 2, -1, 0, 4} {
		age := 10 + float64(i)*0.3
		a = a.Move(p.rates[len(p.rates)-1], r, age)
		p.ages, p.rates = append(p.ages, age), append(p.rates, r)
	}
	now := 12.0
	r := p.rates[len(p.rates)-1]
	for _, back := range []float64{0, 0.1, 0.5, 1.2, 2.5, 4} {
		t0 := now - back
		want := p.at(now, base) - p.at(t0, base)
		if got := a.Since(r, t0+base, now+base, now); math.Abs(got-want) > 1e-9 {
			t.Errorf("travel over the last %g s: %g, want %g", back, got, want)
		}
	}
}

// drag is a pattern dragged by many changes, with the true motion kept
// for comparing: pos[i] is the position (in the age's frame) at ages[i],
// the latest change, and the rate after it is rates[i].
type drag struct {
	a     Anchor
	ages  []float64
	pos   []float64
	rates []float64
	r0    float64
}

func newDrag(r0 float64) *drag { return &drag{r0: r0} }

func (d *drag) rate() float64 {
	if len(d.rates) == 0 {
		return d.r0
	}
	return d.rates[len(d.rates)-1]
}

func (d *drag) change(to, age float64) {
	was := d.rate()
	d.a = d.a.Move(was, to, age)
	d.ages = append(d.ages, age)
	d.pos = append(d.pos, d.a.pos(to, age))
	d.rates = append(d.rates, to)
}

// at is the true position at age x (not before the first change).
func (d *drag) at(x float64) float64 {
	i := len(d.ages) - 1
	for i > 0 && d.ages[i] > x {
		i--
	}
	if x < d.ages[0] {
		return d.pos[0] + d.r0*(x-d.ages[0])
	}
	return d.pos[i] + d.rates[i]*(x-d.ages[i])
}

// behind is the true distance gone since the pattern was last at y
// (relative to where it is at age): walking the motion back.
func (d *drag) behind(y, age float64) float64 {
	now := d.at(age)
	x := now + y
	gone := 0.0
	end := now
	for i := len(d.ages) - 1; i >= 0; i-- {
		start := d.pos[i]
		if x >= min(start, end) && x <= max(start, end) {
			return gone + math.Abs(end-x)
		}
		gone += math.Abs(end - start)
		end = start
	}
	// Before the first change it went one way at r0 forever.
	if dir := math.Copysign(1, d.r0); d.r0 == 0 || (x-end)*dir <= 0 {
		if d.r0 == 0 && x > end {
			return math.Inf(1)
		}
		return gone + math.Abs(end-x)
	}
	return math.Inf(1)
}

// TestAnchorTrailAndTrackAcrossThousandsOfChanges: a slow drag about zero
// at 120 changes a second, a wandering drag, and a fast swing, each of
// thousands of changes: Trail is where the pattern has truly been, and
// Since the travel truly made, however many changes there were.
func TestAnchorTrailAndTrackAcrossThousandsOfChanges(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	for _, tc := range []struct {
		name  string
		rate  func(i int, age float64) float64
		n     int
		every float64
	}{
		{"slow sine about zero", func(_ int, age float64) float64 { return 0.3 * math.Sin(age*math.Pi/2) }, 4000, 1.0 / 120},
		{"hovering at zero", func(_ int, _ float64) float64 { return (rng.Float64() - 0.5) * 0.02 }, 5000, 1.0 / 60},
		{"wandering", func(_ int, age float64) float64 { return math.Sin(age) + (rng.Float64()-0.5)*0.5 }, 4000, 1.0 / 60},
		{"fast swing", func(_ int, age float64) float64 { return 4 * math.Sin(age*3) }, 3000, 1.0 / 120},
	} {
		d := newDrag(0.5)
		age := 5.0
		worstJump := 0.0
		for i := range tc.n {
			age += tc.every
			// A shell launched up to 6 s ago is the same size just after
			// the change as just before it.
			was := d.rate()
			before := []float64{}
			for _, back := range []float64{0.5, 2.5, 6} {
				before = append(before, d.a.Since(was, 1e9+age-back, 1e9+age, age))
			}
			d.change(tc.rate(i, age), age)
			for k, back := range []float64{0.5, 2.5, 6} {
				if len(d.ages) > 1 {
					worstJump = max(worstJump, math.Abs(d.a.Since(d.rate(), 1e9+age-back, 1e9+age, age)-before[k]))
				}
			}
			if i%97 != 0 && i != tc.n-1 {
				continue
			}
			look := age + tc.every/2 // between changes
			tr := d.a.TrailAt(d.rate(), look)
			for y := -4.0; y <= 4; y += 0.0625 {
				want := d.behind(y, look)
				got := tr.Behind(y)
				if math.IsInf(want, 1) != math.IsInf(got, 1) || !math.IsInf(want, 1) && math.Abs(got-want) > 1e-9 {
					t.Fatalf("%s, change %d: behind %g is %g, want %g", tc.name, i, y, got, want)
				}
			}
			for _, back := range []float64{0, 0.3, 1, 2.5, 6, 20} {
				want := d.at(look) - d.at(look-back)
				if back > TrackHorizon {
					continue
				}
				if got := d.a.Since(d.rate(), 1e9+look-back, 1e9+look, look); math.Abs(got-want) > 1e-3 {
					t.Fatalf("%s, change %d: travel over the last %g s is %g, want %g", tc.name, i, back, got, want)
				}
			}
		}
		t.Logf("%s: worst jump of a shell's size %g", tc.name, worstJump)
		if worstJump > 1e-5 {
			t.Errorf("%s: a change moved a shell's size by %g", tc.name, worstJump)
		}
		if len(d.a.Track) > 2*int(TrackHorizon/TrackStep)+2 || len(d.a.Trail) > MaxPieces {
			t.Errorf("%s: %d track points and %d trail pieces kept", tc.name, len(d.a.Track), len(d.a.Trail))
		}
		t.Logf("%s: %d changes, %d track points, %d trail pieces", tc.name, tc.n, len(d.a.Track), len(d.a.Trail))
	}
}

func TestAnchorHistoryOfAnEarlierLapIsIgnored(t *testing.T) {
	// A cue of a looping show: changed at cue age 8, then the show
	// looped, and now the cue is 3 s into its next lap.
	var a Anchor
	a = a.Move(1, -1, 8)
	if got := a.Since(-1, 100, 102, 3); got != -2 {
		t.Errorf("Since across the lap = %g, want -2", got)
	}
	tr := a.TrailAt(-1, 3)
	if tr.Behind(1) != 1 || !math.IsInf(tr.Behind(-1), 1) {
		t.Errorf("the trail across the lap isn't one way, backwards: %g, %g", tr.Behind(1), tr.Behind(-1))
	}
	if b := a.Move(-1, 2, 3); len(b.Track) != 1 || b.Track[0].Age != 3 || b.Odo != 0 {
		t.Errorf("the earlier lap's history was kept: %+v", b)
	}
}
