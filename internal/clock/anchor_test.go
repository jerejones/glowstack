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
	if len(a.Steps) > MaxSteps {
		t.Errorf("%d steps kept, at most %d", len(a.Steps), MaxSteps)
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
	if b := a.Move(2, 2, 10); b.Change != 0 || b.Offset != 0 || b.Steps != nil {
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

func TestAnchorStepsAreBounded(t *testing.T) {
	var a Anchor
	for i := range 3 * MaxSteps {
		a = a.Move(float64(i), float64(i+1), float64(i)*0.01)
	}
	if len(a.Steps) != MaxSteps {
		t.Errorf("%d steps, want %d", len(a.Steps), MaxSteps)
	}
	a = a.Move(0, 1, 1000)
	if len(a.Steps) != 1 {
		t.Errorf("steps older than %g s kept: %d", StepHorizon, len(a.Steps))
	}
}

func TestAnchorLegs(t *testing.T) {
	inf := math.Inf(1)
	type change struct{ age, to float64 }
	for _, tc := range []struct {
		name    string
		from    float64
		changes []change
		age     float64
		legs    []Leg
	}{
		{"never changed", 2, nil, 10, []Leg{{1, inf}}},
		{"never changed backwards", -2, nil, 10, []Leg{{-1, inf}}},
		{"faster", 1, []change{{5, 3}}, 10, []Leg{{1, inf}}},
		{"stopped", 1, []change{{5, 0}}, 10, []Leg{{1, inf}}},
		{"stopped backwards", -1, []change{{5, 0}}, 10, []Leg{{-1, inf}}},
		{"reversed", 1, []change{{5, -1}}, 7, []Leg{{-1, 2}, {1, inf}}},
		{"through zero", 1, []change{{5, 0.5}, {6, 0}, {7, -0.5}, {8, -2}}, 9, []Leg{{-1, 2.5}, {1, inf}}},
		{"there and back", 1, []change{{5, -1}, {6, 0}, {9, 2}}, 10, []Leg{{1, 2}, {-1, 1}, {1, inf}}},
		{"stopped after turning", 1, []change{{5, -1}, {6, 0}}, 10, []Leg{{-1, 1}, {1, inf}}},
	} {
		var a Anchor
		r := tc.from
		for _, c := range tc.changes {
			a, r = a.Move(r, c.to, c.age), c.to
		}
		got := a.Legs(r, tc.age)
		ok := len(got) == len(tc.legs)
		for i := 0; ok && i < len(got); i++ {
			ok = got[i].Dir == tc.legs[i].Dir && (got[i].Len == tc.legs[i].Len || math.Abs(got[i].Len-tc.legs[i].Len) < 1e-12)
		}
		if !ok {
			t.Errorf("%s: Legs = %v, want %v", tc.name, got, tc.legs)
		}
	}
}

func TestAnchorStepsOfAnEarlierLapAreIgnored(t *testing.T) {
	// A cue of a looping show: changed at cue age 8, then the show
	// looped, and now the cue is 3 s into its next lap.
	var a Anchor
	a = a.Move(1, -1, 8)
	if got := a.Since(-1, 100, 102, 3); got != -2 {
		t.Errorf("Since across the lap = %g, want -2", got)
	}
	if legs := a.Legs(-1, 3); len(legs) != 1 || legs[0].Dir != -1 {
		t.Errorf("Legs across the lap = %v, want one leg backwards", legs)
	}
	if b := a.Move(-1, 2, 3); len(b.Steps) != 1 || b.Steps[0].Age != 3 {
		t.Errorf("the earlier lap's step was kept: %+v", b.Steps)
	}
}
