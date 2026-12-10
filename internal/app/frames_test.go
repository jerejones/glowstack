// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"maps"
	"math"
	"runtime"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// unchangedFrames are the hashes of frames that looks whose speed never
// changed drew before speed changes kept their place (computed on the
// commit before), at frame times from a few seconds to months after they
// were put on, and recorded again when the fictional site's plan drawing
// gave way to its 3-D scene. A look whose speed never changes must draw
// exactly these.
var unchangedFrames = map[string]string{
	"bands":                "85dae2895c05b882f9cd00ac",
	"bands soft physical":  "d68ec02c03bd34d6f39dd32f",
	"breathe":              "f913658e7c140ed4009540c3",
	"burst":                "3a8b86cc6ad93c7762789f13",
	"chase":                "00c1cd80ee0a488a8a47af5e",
	"chase smooth":         "512e271c128a826e4e0926df",
	"config composite":     "bfad2da8c0a8dea1ce26efed",
	"glitter":              "27b4b6a7cf2e7910f1699fb8",
	"gradient":             "fdd6bd2da1e5d032b9f70c12",
	"gradient physical":    "434fd4f7e10da757db35726f",
	"noise drift":          "7d4d8ccb625faa2bf84dbc07",
	"noise evolve":         "e02598a8c45873e040cf87da",
	"noise xy drift":       "9cbda0b23c56ce298fc9c74e",
	"preset":               "69574054200ea0e56bdeb544",
	"preset aurora-drift":  "07b0b61e7fda4754d9dc37b1",
	"preset breathe-below": "04fa5876948487816644d565",
	"preset candy-stripes": "687cff75ca1e156c53ff7a2f",
	"preset comet-chase":   "69574054200ea0e56bdeb544",
	"preset ember-drift":   "19b4a3f8e78c5b98fd35681f",
	"preset ember-glitter": "b506372ac64f4d24437c173a",
	"preset frost-sparkle": "216e3d3f1641b1de89eff5a8",
	"preset glitter":       "df01d0f2d504d1c1dcf93685",
	"preset slow-breath":   "e50e91dee33635d58dec4715",
	"preset slow-crawl":    "384b53ba4623f4896e975fca",
	"preset warm-white":    "c322733fa8ee72fb904550af",
	"show burst cue":       "b81bba2e27c2906f56bc0c91",
	"show composite cue":   "e6eb1c5f565d25b72ac100f6",
	"show cue":             "b81bba2e27c2906f56bc0c91",
	"show rate":            "b81bba2e27c2906f56bc0c91",
	"show rate then cue":   "c13c12074ed3ed4b3a667f76",
	"spatial-field aurora": "8e63bb9f3db2b27879cc0ee3",
	"spatial-field ember":  "4b14ca087fb80f095e812c10",
	"spatial-field nova":   "654837c01077bee4ed4f0810",
	"spatial-field orbit":  "7abe2f36d65dec6cc377df31",
	"spatial-field tide":   "2a1c409a48f6cdb266ef30c2",
	"spatial-field trace":  "07264dcac230ff4a4019f6df",
	"spatial-field weave":  "03176139057e67cbc6bec1c7",
}

// TestUnchangedLooksDrawAsBefore renders every look of speedCases, never
// changed, and every preset of the fictional site, and compares each
// frame bit for bit with unchangedFrames.
func TestUnchangedLooksDrawAsBefore(t *testing.T) {
	t.Parallel()
	if runtime.GOARCH != "amd64" {
		t.Skip("the hashes are amd64's: other architectures may fuse multiply-adds")
	}
	start := time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)
	looks := map[string]stack.Layer{}
	for _, tc := range speedCases() {
		looks[tc.name] = tc.layer
	}
	for _, id := range []string{"slow-crawl", "glitter", "warm-white", "candy-stripes", "ember-drift", "frost-sparkle",
		"comet-chase", "aurora-drift", "slow-breath", "breathe-below", "ember-glitter"} {
		looks["preset "+id] = stack.Layer{Target: "everything", Preset: id, Seed: 11, Params: map[string]any{"fade_in": "0s"}}
	}
	got := map[string]string{}
	for _, name := range slices.Sorted(maps.Keys(looks)) {
		c := clock.NewManual(start)
		a := newFramer(t, c)
		l := looks[name]
		if l.Params == nil {
			l.Params = map[string]any{}
		}
		if _, err := a.Stack.Push(journal.API, l); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		h := sha256.New()
		for _, d := range []time.Duration{1234 * time.Millisecond, 9876 * time.Millisecond, 45 * time.Second, 57 * time.Second,
			3*time.Hour + 17*time.Millisecond, 61 * 24 * time.Hour} {
			for _, px := range a.frame(t, start.Add(d)) {
				for _, ch := range []float32{px.R, px.G, px.B, px.W, px.A} {
					_ = binary.Write(h, binary.LittleEndian, math.Float32bits(ch))
				}
			}
		}
		got[name] = hex.EncodeToString(h.Sum(nil)[:12])
	}
	if len(unchangedFrames) == 0 {
		for _, name := range slices.Sorted(maps.Keys(got)) {
			t.Logf("%q: %q,", name, got[name])
		}
		t.Fatal("no frames to compare with")
	}
	for name, h := range got {
		if want, ok := unchangedFrames[name]; !ok {
			t.Errorf("%s: no frames to compare with", name)
		} else if h != want {
			t.Errorf("%s: frames differ from before (%s, want %s)", name, h, want)
		}
	}
}

// speedCase is a look and a rate of it to change: each of to in turn.
type speedCase struct {
	name   string
	layer  stack.Layer
	path   string        // the parameter changed
	after  time.Duration // how long the look is on before the first change
	to     []any
	stills bool // whether its frames stand still at a rate of 0
}

// speedCases are every built-in effect with a speed or another rate it
// moves at, a composite, a config composite, a show (a cue's speed, a
// cue inside a composite cue, and the show's own rate) and a preset.
// Speeds go through zero to negative.
func speedCases() []speedCase {
	look := func(effect string, params map[string]any) stack.Layer {
		p := map[string]any{"fade_in": "0s", "fade_out": "0s"}
		maps.Copy(p, params)
		return stack.Layer{Target: "everything", Effect: effect, Seed: 7, Params: p}
	}
	speeds := []any{"2 m/s", "0 m/s", "-1.5 m/s", "0.25 m/s"}
	burst := map[string]any{"centers": []any{map[string]any{"x": "6 m", "y": "-4 m", "z": "0 m"}},
		"rate": "3 /s", "life": "2.5 s", "speed": "5 m/s", "width": "1 m"}
	cases := []speedCase{
		{name: "chase", layer: look("chase", map[string]any{"speed": "0.5 m/s", "tail": "1 m"}), path: "speed", to: speeds, stills: true},
		{name: "chase smooth", layer: look("chase", map[string]any{"speed": "0.5 m/s", "tail": "1 m", "smooth": true, "colors": []any{"#ff0000", "#00ff00"}}), path: "speed", to: speeds, stills: true},
		{name: "bands", layer: look("bands", map[string]any{"speed": "0.4 m/s"}), path: "speed", to: speeds, stills: true},
		{name: "bands soft physical", layer: look("bands", map[string]any{"speed": "0.4 m/s", "edge": "soft", "smooth": true,
			"bands": []any{map[string]any{"color": "#ff0000", "width": "30 cm physical"}, map[string]any{"color": "#0000ff", "width": "0.5 m"}}}),
			path: "speed", to: speeds, stills: true},
		{name: "gradient", layer: look("gradient", map[string]any{"speed": "0.3 m/s"}), path: "speed", to: speeds, stills: true},
		{name: "gradient physical", layer: look("gradient", map[string]any{"speed": "0.3 m/s", "span": "1 m physical"}), path: "speed", to: speeds, stills: true},
		{name: "noise drift", layer: look("noise", map[string]any{"speed": "0.5 m/s", "evolve": "0 /s"}), path: "speed", to: speeds, stills: true},
		{name: "noise xy drift", layer: look("noise", map[string]any{"speed": "0.5 m/s", "evolve": "0 /s", "space": "xy"}), path: "speed", to: speeds, stills: true},
		{name: "noise evolve", layer: look("noise", map[string]any{"evolve": "0.5 /s"}), path: "evolve", to: []any{"2 /s", "0 /s", "0.1 /s"}, stills: true},
		{name: "breathe", layer: look("breathe", map[string]any{"period": "4 s"}), path: "period", to: []any{"1 s", "9 s", "0.5 s"}},
		{name: "burst", layer: look("burst", burst), path: "speed", to: []any{"9 m/s", "1 m/s", "0 m/s", "-3 m/s"}},
		{name: "glitter", layer: look("glitter", map[string]any{"gradient.speed": "0.5 m/s", "sparkle.density": "0 /m/s"}), path: "gradient.speed", to: speeds, stills: true},
		{name: "config composite", layer: stack.Layer{Target: "everything", Preset: "ember-glitter", Seed: 7,
			Params: map[string]any{"fade_in": "0s", "sparks.density": "0 /m/s"}}, path: "base.speed", to: speeds, stills: true},
		{name: "preset", layer: stack.Layer{Target: "everything", Preset: "comet-chase", Seed: 7, Params: map[string]any{"fade_in": "0s"}},
			path: "speed", to: speeds, stills: true},
		{name: "show cue", layer: look("evening", nil), path: "comets.speed", after: 9 * time.Second, to: speeds},
		{name: "show burst cue", layer: look("evening", nil), path: "fireworks.speed", after: 44 * time.Second, to: []any{"9 m/s", "1 m/s"}},
		{name: "show composite cue", layer: look("evening", map[string]any{"home.sparkle.density": "0 /m/s"}), path: "home.gradient.speed",
			after: 57 * time.Second, to: speeds},
		{name: "show rate", layer: look("evening", nil), path: "rate", after: 9 * time.Second, to: []any{2.0, 0.0, 0.5}},
		{name: "show rate then cue", layer: look("evening", map[string]any{"rate": 0.5}), path: "comets.speed", after: 18 * time.Second, to: speeds},
	}
	for _, mode := range []string{"trace", "tide", "aurora", "orbit", "weave", "nova", "ember"} {
		cases = append(cases, speedCase{name: "spatial-field " + mode,
			layer: look("spatial-field", map[string]any{"mode": mode, "speed": "1 m/s", "origin_x": 10, "origin_y": -8}), path: "speed", after: 2 * time.Second, to: speeds})
	}
	return cases
}
