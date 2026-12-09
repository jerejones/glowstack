// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"math"
	"testing"

	"github.com/jerejones/glowstack/internal/color"
)

func TestBulbsLayoutAndRatio(t *testing.T) {
	// 10-bulb strip with 40% warm white, 30% red, 30% green, steady (no twinkle/swaps).
	const pitch = 0.40
	s := newStrip(400, 0.01, 1) // 4.0 m = 10 sockets at 0.40 m pitch
	wCol := lin("#000000/c0")
	rCol := lin("#e81e12")
	gCol := lin("#18b83c")
	out := s.render(t, Bulbs(), map[string]any{
		"width":   "0.04 m",
		"spacing": "0.40 m",
		"twinkle": 0,
		"swaps":   "0 /s",
	}, epoch)

	counts := map[color.Color]int{}
	for k := range 10 {
		// Socket k center is at (k + 0.5) * 0.40 m -> pixel index 40*k + 20.
		centerPx := 40*k + 20
		got := out[centerPx]
		switch {
		case near(got, wCol, 1e-4):
			counts[wCol]++
		case near(got, rCol, 1e-4):
			counts[rCol]++
		case near(got, gCol, 1e-4):
			counts[gCol]++
		default:
			t.Fatalf("socket %d center = %+v, not one of W/R/G", k, got)
		}
		// Midpoint of gap between socket k and k+1 should be black.
		gapPx := 40*k + 2
		if !near(out[gapPx], color.Black, 1e-6) {
			t.Fatalf("socket %d gap pixel %d = %+v, want black", k, gapPx, out[gapPx])
		}
	}
	if counts[wCol] != 4 || counts[rCol] != 3 || counts[gCol] != 3 {
		t.Fatalf("bag color ratio = W:%d R:%d G:%d, want 4/3/3", counts[wCol], counts[rCol], counts[gCol])
	}
}

func TestBulbsTwinkleVariesOverTime(t *testing.T) {
	s := newStrip(60, 0.01, 1) // covers socket 0 center at 0.215 m (px 21)
	raw := map[string]any{
		"colors":  []any{"#000000/ff"},
		"width":   "0.04 m",
		"spacing": "0.43 m",
		"twinkle": 0.7,
		"swaps":   "0 /s",
	}
	minW, maxW := float32(1), float32(0)
	for step := range 80 {
		tm := epoch + float64(step)*0.15
		out := s.render(t, Bulbs(), raw, tm)
		w := out[21].W
		if w < minW {
			minW = w
		}
		if w > maxW {
			maxW = w
		}
	}
	if maxW-minW < 0.15 {
		t.Fatalf("twinkle range too narrow: minW=%.3f maxW=%.3f", minW, maxW)
	}
}

func TestBulbsSwapStylesMoveAndCommit(t *testing.T) {
	// 16 bulbs = 6.4 m at 0.40 m pitch; 640 pixels at 1 cm each.
	s := newStrip(640, 0.01, 1)
	for _, style := range []string{"pass", "tag", "shuffle", "mix"} {
		t.Run(style, func(t *testing.T) {
			raw := map[string]any{
				"width":      "0.04 m",
				"spacing":    "0.40 m",
				"twinkle":    0,
				"swaps":      "0.25 /s", // slotDur = 4.0 s
				"swap_style": style,
				"swap_speed": "1.6 m/s",
			}
			v := resolve(t, Bulbs(), raw, s.pitch)
			fx := Bulbs().New()

			// Walk chronologically through slot 0 (t=0 -> t=3.999) so the test
			// never rewinds a leaf effect: capture t=0, watch for gap light as
			// moving bulbs traverse between sockets, then check committed colors
			// at t=3.999.
			startOut := make([]color.Color, len(s.pixels))
			endOut := make([]color.Color, len(s.pixels))
			frame := make([]color.Color, len(s.pixels))
			sawGapLight := false
			for step := range 80 {
				ts := float64(step) * 0.05
				fx.Render(s.ctx(v, ts), frame)
				if step == 0 {
					copy(startOut, frame)
				}
				if !sawGapLight {
					for k := range 15 {
						midGap := 40*k + 40 // exact boundary between socket k and k+1
						c := frame[midGap]
						if c.R+c.G+c.B+c.W > 0.05 {
							sawGapLight = true
							break
						}
					}
				}
			}
			fx.Render(s.ctx(v, 3.999), endOut)

			if !sawGapLight {
				t.Fatalf("style %s: never saw a running bulb traverse a gap", style)
			}

			// At least two sockets must have visibly changed color after the swap committed.
			changed := 0
			for k := range 16 {
				px := 40*k + 20
				if !near(startOut[px], endOut[px], 1e-3) {
					changed++
				}
			}
			if changed < 2 {
				t.Fatalf("style %s: only %d sockets changed color after slot 0", style, changed)
			}
		})
	}
}

func TestBulbsEpochBoundaryContinuous(t *testing.T) {
	// Verify zero color discontinuity across half-epoch A -> B and B -> A boundaries
	// (where tileShift flips between 0 and 8).
	s := newStrip(960, 0.01, 1) // 9.6 m = 24 bulbs, spanning multiple tiles
	raw := map[string]any{
		"width":      "0.04 m",
		"spacing":    "0.40 m",
		"twinkle":    0.55,
		"swaps":      "0.25 /s", // slotDur = 4 s
		"swap_style": "mix",
		"swap_speed": "1.6 m/s",
	}
	v := resolve(t, Bulbs(), raw, s.pitch)
	fx := Bulbs().New()
	before := make([]color.Color, len(s.pixels))
	after := make([]color.Color, len(s.pixels))

	slotDur := 4.0
	for _, slotBoundary := range []int64{int64(2 * bulbHalfK), int64(4 * bulbHalfK)} {
		boundaryT := float64(slotBoundary) * slotDur
		fx.Render(s.ctx(v, boundaryT-1e-4), before)
		fx.Render(s.ctx(v, boundaryT+1e-4), after)
		for i := range before {
			if !near(before[i], after[i], 1e-3) {
				t.Fatalf("discontinuity at slot %d (t=%.4f) pixel %d: before=%+v after=%+v",
					slotBoundary, boundaryT, i, before[i], after[i])
			}
		}
	}
}

func TestBulbsOverlayAndNegativeU(t *testing.T) {
	s := newStrip(100, 0.01, 1)
	for i := range s.u {
		s.u[i] -= 1.0 // negative coordinates
	}
	out := s.render(t, Bulbs(), map[string]any{
		"width":   "0.04 m",
		"spacing": "0.40 m",
		"twinkle": 0,
		"swaps":   "0 /s",
		"overlay": true,
	}, epoch)

	var lit, clear int
	for _, c := range out {
		if c.A == 0 {
			clear++
		} else if c.A > 0.99 {
			lit++
		}
	}
	if lit == 0 || clear == 0 {
		t.Fatalf("overlay negative-u: lit=%d clear=%d, want both > 0", lit, clear)
	}
}

func TestBulbsConsistentTwoLEDWidth(t *testing.T) {
	// At 60 LEDs/m and spacing 0.43 m (25.8 px pitch), every stationary bulb
	// must light strictly 2 LEDs across unstretched and stretched runs alike.
	for _, stretch := range []float64{1.0, 0.98, 1.37} {
		s := newStrip(1500, 1.0/60, stretch) // ~25 m, ~50+ bulbs
		out := s.render(t, Bulbs(), map[string]any{
			"width":   "2 px physical",
			"spacing": "0.43 m",
			"twinkle": 0.65,
			"swaps":   "0 /s",
		}, epoch)

		// Count each contiguous lit run (ignoring the very first/last pixel edges).
		runs := 0
		i := 1
		for i < len(out)-1 {
			lit := out[i].R+out[i].G+out[i].B+out[i].W > 0
			if !lit {
				i++
				continue
			}
			start := i
			for i < len(out)-1 && out[i].R+out[i].G+out[i].B+out[i].W > 0 {
				i++
			}
			// Skip if touching strip boundary
			if start == 1 || i == len(out)-1 {
				continue
			}
			width := i - start
			if width != 2 {
				t.Fatalf("stretch %.2f: lit bulb at px [%d..%d) is %d LEDs wide, want strictly 2", stretch, start, i, width)
			}
			runs++
		}
		if runs < 25 {
			t.Fatalf("stretch %.2f: only found %d bulbs", stretch, runs)
		}
	}
}

func TestBulbsMotionFadeNeverExtendsBehindStart(t *testing.T) {
	// Inverse cubic easing round-trip check.
	for _, u := range []float64{0, 0.05, 0.2, 0.5, 0.8, 0.95, 1} {
		got := invEaseInOutCubic(easeInOutCubic(u))
		if math.Abs(got-u) > 1e-12 {
			t.Fatalf("invEaseInOutCubic(easeInOutCubic(%v)) = %v", u, got)
		}
	}

	const halfW = 0.0167
	const persistDur = 0.08
	const runDur = 0.6

	for _, tc := range []struct {
		name         string
		startU, endU float64
	}{
		{"forward", 1.0, 2.29},
		{"backward", 2.29, 1.0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := signFloat(tc.endU - tc.startU)
			for _, prog := range []float64{0.01, 0.05, 0.1, 0.2, 0.5, 0.9, 1.05} {
				e := 1.0
				if prog < 1 {
					e = easeInOutCubic(prog)
				}
				mv := &bulbMover{
					posU:    lerpFloat(tc.startU, tc.endU, e),
					startU:  tc.startU,
					endU:    tc.endU,
					progU:   prog,
					runDur:  runDur,
					hasFade: true,
				}
				// Sample 20 cm behind the starting socket: must be strictly 0!
				for k := 1; k <= 20; k++ {
					behindStart := tc.startU - dir*(halfW+float64(k)*0.01)
					if cov := bulbMotionFadeCov(behindStart, mv, halfW, persistDur); cov != 0 {
						t.Fatalf("prog=%.2f: pixel %.3fm behind startU had cov=%v, want 0", prog, float64(k)*0.01, cov)
					}
				}
			}

			// At mid-travel (prog=0.5), a point 5 cm behind the bulb's current
			// trailing edge (inside [startU, posU]) must have positive fade coverage.
			mid := lerpFloat(tc.startU, tc.endU, 0.5)
			mv := &bulbMover{
				posU:    mid,
				startU:  tc.startU,
				endU:    tc.endU,
				progU:   0.5,
				runDur:  runDur,
				hasFade: true,
			}
			visited := mid - dir*(halfW+0.05)
			if cov := bulbMotionFadeCov(visited, mv, halfW, persistDur); cov <= 0 {
				t.Fatalf("visited pixel behind mid-travel bulb had cov=%v, want > 0", cov)
			}
		})
	}
}

func TestBulbsSwapCueModes(t *testing.T) {
	red := lin("#e81e12")

	// Unit checks on bulbCueMover curves for each mode.
	t.Run("halo_bloom_and_refocus", func(t *testing.T) {
		mid := bulbCueMover(1.0, red, 0.5, 0.5, cueKindHalo)
		if mid.halo < 0.8 {
			t.Fatalf("halo mid-cue = %.3f, want >= 0.8", mid.halo)
		}
		end := bulbCueMover(1.0, red, 0.5, 1.0, cueKindHalo)
		if end.halo > 1e-6 {
			t.Fatalf("halo at launch = %.3f, want 0", end.halo)
		}
	})

	t.Run("crouch_dip_then_white_pop", func(t *testing.T) {
		dip := bulbCueMover(1.0, red, 0.7, 0.27, cueKindCrouch)
		if dip.bright > 0.12 {
			t.Fatalf("crouch dip bright = %.3f, want <= 0.12", dip.bright)
		}
		pop := bulbCueMover(1.0, red, 0.7, 0.52, cueKindCrouch)
		if pop.bright < 0.99 {
			t.Fatalf("crouch pop bright = %.3f, want 1.0", pop.bright)
		}
		if pop.col.W <= red.W+0.35 {
			t.Fatalf("crouch pop W = %.3f, want warm-white spark above base %.3f", pop.col.W, red.W)
		}
		end := bulbCueMover(1.0, red, 0.7, 1.0, cueKindCrouch)
		if math.Abs(float64(end.col.W-red.W)) > 1e-5 {
			t.Fatalf("crouch end W = %.3f, want settled back to %.3f", end.col.W, red.W)
		}
	})

	t.Run("wink_two_dips", func(t *testing.T) {
		dip1 := bulbCueMover(1.0, red, 0.7, 0.27, cueKindWink)
		between := bulbCueMover(1.0, red, 0.7, 0.45, cueKindWink)
		dip2 := bulbCueMover(1.0, red, 0.7, 0.63, cueKindWink)
		end := bulbCueMover(1.0, red, 0.7, 0.90, cueKindWink)
		if dip1.bright > 0.2 || dip2.bright > 0.2 {
			t.Fatalf("wink dips not deep enough: dip1=%.3f dip2=%.3f", dip1.bright, dip2.bright)
		}
		if between.bright < 0.99 || end.bright < 0.99 {
			t.Fatalf("wink peaks not full bright: between=%.3f end=%.3f", between.bright, end.bright)
		}
	})

	// End-to-end render check: halo lights 4 LEDs on a 2 px physical bulb during anticipation,
	// and swap_cue_time="0 s" skips anticipation cleanly without NaN or missed swaps.
	t.Run("halo_renders_four_leds_on_strip", func(t *testing.T) {
		s := newStrip(600, 1.0/60, 1) // 10 m, 60 LEDs/m
		raw := map[string]any{
			"width":         "2 px physical",
			"spacing":       "0.43 m",
			"twinkle":       0,
			"swaps":         "0.25 /s", // slotDur = 4 s
			"swap_style":    "pass",
			"swap_cue":      "halo",
			"swap_cue_time": "1 s",
			"swap_speed":    "4 m/s",
			"tail":          "0 m",
		}
		v := resolve(t, Bulbs(), raw, s.pitch)
		fx := Bulbs().New()
		frame := make([]color.Color, len(s.pixels))
		sawFourLEDs := false
		for step := range 80 {
			fx.Render(s.ctx(v, float64(step)*0.05), frame)
			i := 1
			for i < len(frame)-1 {
				if frame[i].R+frame[i].G+frame[i].B+frame[i].W <= 0 {
					i++
					continue
				}
				start := i
				for i < len(frame)-1 && frame[i].R+frame[i].G+frame[i].B+frame[i].W > 0 {
					i++
				}
				if i-start == 4 {
					sawFourLEDs = true
					break
				}
			}
			if sawFourLEDs {
				break
			}
		}
		if !sawFourLEDs {
			t.Fatalf("halo cue never expanded a 2-LED bulb to 4 LEDs")
		}
	})

	t.Run("zero_duration_disables_cue_cleanly", func(t *testing.T) {
		s := newStrip(640, 0.01, 1)
		raw := map[string]any{
			"width":         "0.04 m",
			"spacing":       "0.40 m",
			"twinkle":       0,
			"swaps":         "0.25 /s",
			"swap_style":    "pass",
			"swap_cue":      "crouch",
			"swap_cue_time": "0 s",
			"swap_speed":    "2 m/s",
		}
		v := resolve(t, Bulbs(), raw, s.pitch)
		fx := Bulbs().New()
		startOut := make([]color.Color, len(s.pixels))
		endOut := make([]color.Color, len(s.pixels))
		fx.Render(s.ctx(v, 0.0), startOut)
		fx.Render(s.ctx(v, 3.999), endOut)
		for i, c := range endOut {
			if math.IsNaN(float64(c.R)) || math.IsNaN(float64(c.W)) {
				t.Fatalf("NaN at pixel %d with 0 s cue duration", i)
			}
		}
		changed := 0
		for k := range 16 {
			px := 40*k + 20
			if !near(startOut[px], endOut[px], 1e-3) {
				changed++
			}
		}
		if changed < 2 {
			t.Fatalf("0 s cue duration: only %d sockets swapped, want >= 2", changed)
		}
	})
}

func BenchmarkBulbs22k(b *testing.B) {
	s := newStrip(22000, 1.0/60, 1)
	v := resolve(b, Bulbs(), map[string]any{}, s.pitch)
	fx := Bulbs().New()
	out := make([]color.Color, len(s.pixels))
	ctx := s.ctx(v, epoch+1.23)
	b.ResetTimer()
	for i := range b.N {
		ctx.T = epoch + float64(i)*0.025
		fx.Render(ctx, out)
	}
	if math.IsNaN(float64(out[0].R)) {
		b.Fatal("NaN output")
	}
}
