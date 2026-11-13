// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package clock

import (
	"encoding/json"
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

// at is the travel by age x of an effect that reads time base + age.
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
		a = a.Move(was, now, age, 0, 0)
		after := a.Travel(now, age+base, age)
		if math.Abs(after-before) > 1e-5 {
			t.Fatalf("age %g: %g → %g m/s moved the pattern from %g to %g", age, was, now, before, after)
		}
		p.ages, p.rates = append(p.ages, age), append(p.rates, now)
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
		if got := a.Since(x.r, x.t-2, x.t, 4, 0); got != x.r*(x.t-(x.t-2)) {
			t.Errorf("Since = %g, want exactly %g", got, x.r*2)
		}
		want := 1.0
		if x.r < 0 {
			want = -1
		}
		if dir, w := a.Way(x.r, 4, 0); dir != want || w != 1 {
			t.Errorf("Way(%g) = %g, %g; want %g, all of it", x.r, dir, w, want)
		}
	}
	if b := a.Move(2, 2, 10, 0, 0); b.Change != 0 || b.Offset != 0 || b.Dir != 0 {
		t.Errorf("an unchanged rate moved the anchor: %+v", b)
	}
}

func TestAnchorWay(t *testing.T) {
	type change struct{ age, to float64 }
	for _, tc := range []struct {
		name    string
		from    float64
		changes []change
		at      float64
		dir, w  float64
	}{
		{"faster", 1, []change{{5, 3}}, 5, 1, 1},
		{"stopped", 1, []change{{5, 0}}, 9, 1, 1},
		{"stopped backwards", -1, []change{{5, 0}}, 9, -1, 1},
		{"turned, at once", 1, []change{{5, -1}}, 5, -1, 0},
		{"turned, half way", 1, []change{{5, -1}}, 5 + TurnTime/2, -1, 0.5},
		{"turned, done", 1, []change{{5, -1}}, 7, -1, 1},
		{"through zero", 1, []change{{5, 0.5}, {6, 0}, {7, -0.5}}, 7 + TurnTime/4, -1, 0.25},
		{"back before done", 1, []change{{5, -1}, {5 + TurnTime/4, 1}}, 5 + TurnTime/4, 1, 0.75},
		{"stopped while turning", 1, []change{{5, -1}, {5 + TurnTime/4, 0}}, 5 + TurnTime/2, -1, 0.5},
	} {
		var a Anchor
		r := tc.from
		for _, c := range tc.changes {
			a, r = a.Move(r, c.to, c.age, 0, 0), c.to
		}
		dir, w := a.Way(r, tc.at, 0)
		if dir != tc.dir || math.Abs(w-tc.w) > 1e-12 {
			t.Errorf("%s: Way = %g, %g; want %g, %g", tc.name, dir, w, tc.dir, tc.w)
		}
	}
}

// tails is what a chase-like effect draws behind its motion: the weight
// each way, up and down.
func tails(a Anchor, r, age float64, lap uint64) (up, down float64) {
	dir, w := a.Way(r, age, lap)
	if dir > 0 {
		return w, 1 - w
	}
	return 1 - w, w
}

// TestAnchorHoldsUpOverTensOfThousandsOfChanges: a finger on the speed for
// six minutes at 120 changes a second (slow swings through zero, held at
// zero with a tremble, reversing, sign flipping every change, fast): at
// every change the travel, the tails and a shell's size are what they were
// just before; between changes the tails change no faster than a turn; and
// the anchor is no bigger at the end than after a minute, its track's
// array included.
func TestAnchorHoldsUpOverTensOfThousandsOfChanges(t *testing.T) {
	const base = 1.7e9
	const every = 1.0 / 120
	rng := rand.New(rand.NewPCG(5, 6))
	finger := func(i int, age float64) float64 {
		switch m := math.Mod(age, 360); {
		case m < 120: // slow swings of 40 s
			return 0.1 * math.Sin(m*2*math.Pi/40)
		case m < 180: // held at zero, a finger that can't keep still
			return 0.004 * (rng.Float64() - 0.5)
		case m < 240: // reversing, 20 s swings
			return 0.5 * math.Sin(m*2*math.Pi/20)
		case m < 300: // flipping every change
			return math.Copysign(0.01+0.01*rng.Float64(), float64(i%2)-0.5)
		default: // fast
			return 25 * math.Sin(m*2*math.Pi/7)
		}
	}
	var a Anchor
	r, age := 0.3, 3.0
	size, tracked, held := 0, 0, 0
	for i := range 360 * 120 {
		age += every
		now := finger(i, age)
		travel := a.Travel(r, base+age, age)
		up, down := tails(a, r, age, 0)
		shell := a.Since(r, base+age-5, base+age, age, 0)
		b := a.Move(r, now, age, 0, 8)
		// Within a few rounding steps of a float64 at that size: at
		// 25 m/s times Unix time a step is 8 µm.
		if d := math.Abs(b.Travel(now, base+age, age) - travel); d > 1e-6+1e-15*base*(math.Abs(r)+math.Abs(now)+math.Abs(a.Change)+math.Abs(b.Change)) {
			t.Fatalf("change %d: travel moved by %g", i, d)
		}
		u2, d2 := tails(b, now, age, 0)
		if math.Abs(u2-up) > 1e-12 || math.Abs(d2-down) > 1e-12 {
			t.Fatalf("change %d (%g → %g): tails %g/%g became %g/%g", i, r, now, up, down, u2, d2)
		}
		if d := math.Abs(b.Since(now, base+age-5, base+age, age, 0) - shell); d > 1e-6 {
			t.Fatalf("change %d: a shell's size moved by %g", i, d)
		}
		if u3, _ := tails(b, now, age+every, 0); math.Abs(u3-u2) > every/TurnTime+1e-12 {
			t.Fatalf("change %d: the tails moved by %g in one frame", i, math.Abs(u3-u2))
		}
		a, r = b, now
		if i == 60*120 {
			size = jsonSize(a)
		}
		tracked = max(tracked, len(a.Track))
		held = max(held, cap(a.Track))
	}
	if end := jsonSize(a); end > size+24 {
		t.Errorf("the anchor grew: %d bytes saved after a minute, %d at the end", size, end)
	}
	// The track covers the reach (8 s, and a second) at two points per
	// step of 10 ms, however many changes there were.
	if tracked > 2*900+4 {
		t.Errorf("%d track points", tracked)
	}
	// Each change copies the track (it is shared by the layer's copies)
	// and adds a point: the array holds at most what an append grows a
	// copy of that many to.
	if held > 2*(2*900+4) {
		t.Errorf("a track array of %d points", held)
	}
	t.Logf("%d changes; %d bytes saved; at most %d track points, in at most %d", 360*120, jsonSize(a), tracked, held)
}

func jsonSize(a Anchor) int {
	b, _ := json.Marshal(a)
	return len(b)
}

// TestAnchorSinceSpansChanges: a shell's travel across changes, against
// the true motion, after many changes at frame rate.
func TestAnchorSinceSpansChanges(t *testing.T) {
	const base = 1000.0
	p := piecewise{rates: []float64{2}}
	var a Anchor
	age := 10.0
	for range 6000 {
		age += 1.0 / 60
		r := 2 + 1.5*math.Sin(age*math.Pi/3)
		a = a.Move(p.rates[len(p.rates)-1], r, age, 0, 8)
		p.ages, p.rates = append(p.ages, age), append(p.rates, r)
	}
	r := p.rates[len(p.rates)-1]
	for _, back := range []float64{0, 0.1, 0.5, 2.5, 6, 8} {
		want := p.at(age, base) - p.at(age-back, base)
		if got := a.Since(r, base+age-back, base+age, age, 0); math.Abs(got-want) > 1e-6 {
			t.Errorf("travel over the last %g s: %g, want %g", back, got, want)
		}
	}
}

// TestAnchorLapsAreTheirOwn: a cue of a looping show, changed in one lap,
// starts the next as the look now is, and keeps to it through the age at
// which the change was made.
func TestAnchorLapsAreTheirOwn(t *testing.T) {
	var a Anchor
	a = a.Move(1, -1, 8, 7, 8) // turned round at cue age 8 in lap 7
	for _, age := range []float64{0, 7.999, 8, 8.2, 12} {
		if dir, w := a.Way(-1, age, 8); dir != -1 || w != 1 {
			t.Errorf("lap 8, age %g: Way = %g, %g; want -1, 1", age, dir, w)
		}
		if got := a.Since(-1, 100-2, 100, age, 8); got != -2 {
			t.Errorf("lap 8, age %g: Since = %g, want -2", age, got)
		}
	}
	if dir, w := a.Way(-1, 8+TurnTime/2, 7); dir != -1 || w != 0.5 {
		t.Errorf("lap 7: Way = %g, %g; want the turn half way", dir, w)
	}
	if b := a.Move(-1, 2, 3, 8, 8); len(b.Track) != 1 || b.Lap != 8 {
		t.Errorf("the earlier lap's track was kept: %+v", b)
	}
}

// TestAnchorAppliesToAFrameStampedEarly: a frame stamped up to Slack
// before the latest change, drawn after it, gets the state the change left
// (holding a turn at its start), not the state of no change at all.
func TestAnchorAppliesToAFrameStampedEarly(t *testing.T) {
	var a Anchor
	a = a.Move(1, -1, 10, 0, 8)   // turned round
	a = a.Move(-1, 1, 10.2, 0, 8) // and back, 0.2 s in
	for _, early := range []float64{0.005, 0.03, Slack * 0.99} {
		dir, w := a.Way(1, 10.2-early, 0)
		if dir != 1 || math.Abs(w-0.6) > 1e-12 {
			t.Errorf("%g s early: Way = %g, %g; want the turn back at its start (1, 0.6)", early, dir, w)
		}
	}
	if dir, w := a.Way(1, 10.2-Slack*1.01, 0); dir != 1 || w != 1 {
		t.Errorf("further back than Slack: Way = %g, %g; want no turn (1, 1)", dir, w)
	}
}
