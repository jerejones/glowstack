// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"math"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// A level in words (review 9 of WP2, M2), written out at the boundaries.
func TestLevelWords(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		v     float64
		words string
	}{
		{0, "0%"}, {1, "100%"}, {0.5, "50%"}, {0.404, "40.4%"}, {0.002, "0.2%"}, {0.001, "0.1%"},
		{0.0005, "0.1%"}, {0.000499, "under 0.1%"}, {1e-9, "under 0.1%"}, {math.SmallestNonzeroFloat64, "under 0.1%"},
		{0.999, "99.9%"}, {0.9994999, "99.9%"}, {0.9995, "over 99.9%"}, {0.999999999, "over 99.9%"},
		{0.404000004, "40.4%"}, {1.0 / 255, "0.4%"}, {101.0 / 255, "39.6%"}, {102.0 / 255, "40%"},
	} {
		if got := levelWords(c.v); got != c.words {
			t.Errorf("%v: %q, want %q", c.v, got, c.words)
		}
	}
}

// Every level the dimmers can be set to by the screens, the WLED devices
// and a raise, walked (review 9 of WP2, M2): every positive level reads
// other than 0%, every level below full other than 100%; on the grid a
// raise offers (tenths of a percent), no two levels read the same, and
// the words read back as the level; and the level a raise offers for any
// of them reads as exactly what it sets.
func TestEveryLevelReadsAsItIs(t *testing.T) {
	t.Parallel()
	var levels []float64
	for k := 0; k <= 1000; k++ {
		levels = append(levels, float64(k)/1000) // the grid; whole percents among them
	}
	for k := 0; k <= 255; k++ {
		levels = append(levels, float64(k)/255) // a WLED device's bri
	}
	levels = append(levels, 1e-9, 0.0004999, 0.0005, 0.404000004, 0.9994999, 0.9995, 0.999999999)
	seen := map[string]float64{}
	for _, v := range levels {
		w := levelWords(v)
		if v > 0 && (w == "0%" || w == "0.0%") {
			t.Errorf("%v reads %q", v, w)
		}
		if v < 1 && w == "100%" {
			t.Errorf("%v reads %q", v, w)
		}
		offered := offerLevel(v)
		ow := levelWords(offered)
		if got, ok := levelOf(ow); !ok || got != offered {
			t.Errorf("a raise for %v offers %v, worded %q, which reads back as %v (%v)", v, offered, ow, got, ok)
		}
		if (v > 0) != (offered > 0) || (v < 1) != (offered < 1) {
			t.Errorf("a raise for %v offers %v", v, offered)
		}
	}
	for k := 0; k <= 1000; k++ {
		v := float64(k) / 1000
		w := levelWords(v)
		if prev, ok := seen[w]; ok {
			t.Errorf("%v and %v both read %q", prev, v, w)
		}
		seen[w] = v
		if got, ok := levelOf(w); !ok || got != v {
			t.Errorf("%q reads back as %v, not %v", w, got, v)
		}
	}
}

// A look that lights part of what is asked about is said to, in part
// (review 9 of WP2, M1): a still Chase with a black background on the
// porch lights 18 of its 90 lights. Alone, it sends no light to the other
// 72, not "to these lights"; over a white look, it makes those 72 black,
// not "what is sent to these lights". Asked of the look and of the porch;
// and the same Chase on Everything, across strips, asked of the look.
func TestALookPartlyLitIsSaidToBe(t *testing.T) {
	t.Parallel()
	chase := map[string]any{"colors": []any{"#ff0000"}, "speed": "0 m/s", "width": "0.2 m", "spacing": "1 m", "fade_in": "0 s", "fade_out": "0 s"}
	whole := []string{"what is sent to these lights is black", "sends no light here", "to these lights over", "darkens these lights"}
	for _, c := range []struct {
		name, place string
		base        bool
		want        string // in the look step's text, with the counts
	}{
		{"alone", "porch", false, "would not have changed what was sent to 72 of these 90 lights"},
		{"over white", "porch", true, "72 of these 90 lights are sent black"},
		{"across strips", "everything", true, "lights are sent black"},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRig(t, false)
			if c.base {
				r.put(t, c.place, "#ffffff", nil)
			}
			l, err := r.a.Stack.Push(journal.API, stack.Layer{Effect: "chase", Target: c.place, Params: chase})
			if err != nil {
				t.Fatal(err)
			}
			seq := uint64(0)
			sent := r.samples(t, &seq, r.clock.Now())
			w, _ := r.u.whyLook(g8(r), l.ID)
			steps := []WhyStep{w.Steps[0]}
			if c.place == "porch" {
				if lit := r.litIn(sent, "porch"); lit != 18 {
					t.Fatalf("the fakes' porch has %d lit", lit)
				}
				steps = append(steps, r.why("porch").Steps[0])
			}
			for _, s := range steps {
				for _, bad := range whole {
					if strings.Contains(s.Title+" "+s.Text, bad) {
						t.Errorf("part said as all: %q / %q", s.Title, s.Text)
					}
				}
				if !strings.Contains(s.Text, c.want) {
					t.Errorf("without its count: %q, want %q", s.Text, c.want)
				}
			}
		})
	}
}
