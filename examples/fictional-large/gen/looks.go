// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"fmt"
	"strings"
)

// look is a preset. params is a YAML flow mapping, written as is.
type look struct {
	id, name, effect, params string
}

// describes are the looks and shows the config describes (slice E2), by
// id, each a YAML flow mapping: one with every part, one with a line only,
// one with tags only, one with main settings only, and the two shows. The
// other looks are described from their patterns.
var describes = map[string]string{
	"hearth-glow":        `{ line: A steady glow like a banked fire, tags: [Calm, Warm, Cozy], main: [color] }`,
	"peppermint-twist":   `{ line: Red and white stripes that creep along }`,
	"harbor-fireworks":   `{ tags: [Lively, Celebration, New Year, Holidays] }`,
	"lighthouse-sweep":   `{ main: [speed, colors, spacing] }`,
	"night-market":       `{ line: Three acts from dusk to closing, tags: [Lively, Party] }`,
	"almanac":            `{ line: A year in thirty short acts, tags: [Colorful, Party] }`,
	"night-market-act-1": `{ tags: [Calm, Warm] }`,
}

// The longest look name the site carries: exactly 40 characters.
const longLook = "lanterns-past-the-far-cart-gate"

// looks are presets.yaml's: enough for every standard look and more.
var looks = []look{
	{longLook, "Lanterns drifting past the far cart gate", "gradient", `{ palette: ember, span: 6 m, speed: 0.04 m/s }`},
	{"hearth-glow", "Hearth glow", "solid", `{ color: "#ff9a40/c0" }`},
	{"signal-amber", "Signal amber", "solid", `{ color: "#ffb000" }`},
	{"plum-dusk", "Plum dusk", "solid", `{ color: "#5a1a6e" }`},
	{"quiet-blue", "Quiet blue", "solid", `{ color: "#1e3cff" }`},
	{"peppermint-twist", "Peppermint twist", "bands", `{ bands: [{ color: "#ff0000", width: 25 cm physical }, { color: "#ffffff/80", width: 25 cm physical }], edge: soft, speed: -0.05 m/s }`},
	{"lane-markers", "Lane markers", "bands", `{ bands: [{ color: "#ffd000", width: 12 px }, { color: "#000000", width: 18 px }], speed: 1 px/4s }`},
	{"cinder-walk", "Cinder walk", "gradient", `{ palette: ember, span: 4 m, speed: 0.08 m/s }`},
	{"mint-lagoon", "Mint lagoon", "gradient", `{ palette: lagoon, span: 5 m, speed: -0.06 m/s }`},
	{"hoarfrost-twinkle", "Hoarfrost twinkle", "sparkle", `{ density: 3 /m/s, lifetime: 50 ms, decay: 600 ms, palette: frost, blend: over }`},
	{"lighthouse-sweep", "Lighthouse sweep", "chase", `{ width: 10 cm, spacing: 3 m, speed: 1.5 m/s, tail: 1 m, colors: ["#80c0ff", "#ffffff"], overlay: true }`},
	{"northern-veil", "Northern veil", "noise", `{ palette: Aurora, scale: 2 m, speed: 0.05 m/s, evolve: 0.1 /s }`},
	{"tide-breath", "Tide breath", "breathe", `{ color: "#00a0b0", period: 8 s, min: 0.3 }`},
	{"dim-the-rest", "Breathe what is below", "breathe", `{ color: "#ffffff", background: "#000000", period: 6 s, min: 0.4, blend: multiply }`},
	{"firefly-glitter", "Firefly glitter", "firefly-glitter", ""},
	{"harbor-fireworks", "Harbor fireworks", "burst", `{ centers: [{ x: 20 m, y: 4 m, z: 12 m }, { x: 6 m, y: -2 m, z: 6 m }], scatter: 1 m, rate: 0.8 /s, speed: 5 m/s }`},
	{"meadow-crawl", "Meadow crawl", "bands", `{ bands: [{ color: "#3cff00", width: 20 px }, { color: "#ff5a00", width: 3 px }], speed: 1 px/8s }`},
	// A palette of its own, as stops: a look made so, not by a palette's name.
	{"orchard-ember", "Orchard ember", "gradient", `{ palette: [[0, "#401000"], [0.5, "#ff6a00"], [1, "#ffd27a"]], span: 5 m, speed: 0.03 m/s }`},
}

type composite struct {
	id, name string
	layers   []string // each a YAML flow mapping
}

var composites = []composite{
	{"firefly-glitter", "Firefly glitter", []string{
		`{ name: base, effect: gradient, params: { palette: meadow, span: 4 m, speed: 0.05 m/s } }`,
		`{ name: sparks, effect: sparkle, blend: over, params: { density: 6 /m/s, color: "#e0ff60" } }`,
	}},
}

type palette struct {
	id, name, stops string
}

var palettes = []palette{
	{"ember", "Ember", `[[0.0, "#ff2000"], [0.6, "#ff8000"], [1.0, "#ffd060"]]`},
	{"frost", "", `[[0.0, "#0040ff/00"], [0.5, "#80c0ff/20"], [1.0, "#ffffff/ff"]]`},
	{"lagoon", "Lagoon", `[[0.0, "#003040"], [0.5, "#00c0a0"], [1.0, "#a0ffe0"]]`},
	{"meadow", "Meadow", `[[0.0, "#103000"], [0.5, "#60c020"], [1.0, "#f0f080"]]`},
	{"dusk", "Dusk", `[[0.0, "#200040"], [0.4, "#a02060"], [0.8, "#ff8030"], [1.0, "#200040"]]`},
}

// cue is one cue of a show.
type cue struct {
	name, effect, at, dur, target, params string
}

type show struct {
	id, name, length string
	cues             []cue
	// acts are the show's named spans (slice E9a), written unless bare.
	acts []act
}

// act is one act of a show: a name for a span of its time.
type act struct{ name, at, dur string }

// shows are a three-act show and a thirty-act one. The night market's
// acts are shows of their own that the whole show plays as cues (a show
// inside a show), and named as acts too; the almanac's are its acts, each
// a span of four or five cues named by act. The almanac stays one show:
// thirty shows would take more than WLED's sixteen custom effect ids,
// which only the first sixteen get.
func shows() []show {
	var out []show
	marketActs := []string{"Lanterns up", "The stalls open", "Closing bells"}
	add := func(prefix, title string, n int, actLen int, name func(int) string, body func(int) []cue) {
		var cues []cue
		var acts []act
		for i := 1; i <= n; i++ {
			id := fmt.Sprintf("%s-act-%d", prefix, i)
			out = append(out, show{id: id, name: name(i), length: fmt.Sprintf("%d s", actLen), cues: body(i)})
			cues = append(cues, cue{name: fmt.Sprintf("act-%d", i), effect: id,
				at: fmt.Sprintf("%d s", (i-1)*actLen), dur: fmt.Sprintf("%d s", actLen)})
			acts = append(acts, act{marketActs[i-1], fmt.Sprintf("%d s", (i-1)*actLen), fmt.Sprintf("%d s", actLen)})
		}
		out = append(out, show{id: prefix, name: title, length: fmt.Sprintf("%d s", n*actLen), cues: cues, acts: acts})
	}

	add("night-market", "Night market", 3, 40,
		func(i int) string { return "Night market, act " + fmt.Sprint(i) + ": " + marketActs[i-1] },
		func(i int) []cue {
			switch i {
			case 1:
				return []cue{
					{"dusk", "solid", "", "40 s", "", `{ color: "#1a0800" }`},
					{"lanterns", "gradient", "5 s", "35 s", "porch", `{ palette: ember, span: 3 m, speed: 0.1 m/s }`},
					{"beacon", "breathe", "10 s", "30 s", "tower-crown", `{ color: "#ffb000", period: 4 s, min: 0.2 }`},
				}
			case 2:
				return []cue{
					{"stalls", "bands", "", "40 s", "west-fence", `{ bands: [{ color: "#ff3000", width: 30 px }, { color: "#ffd000", width: 30 px }], speed: 0.2 m/s }`},
					{"crowd", "sparkle", "", "40 s", "everything", `{ density: 4 /m/s, color: "#fff0c0" }`},
					{"sweep", "chase", "8 s", "30 s", "shed", `{ colors: ["#ffffff", "#ffb347"], width: 0.3 m, spacing: 6 m, tail: 2 m, speed: 3 m/s, overlay: true }`},
				}
			default:
				return []cue{
					{"bells", "burst", "", "30 s", "", `{ centers: [{ x: 20 m, y: 4 m, z: 12 m }], scatter: 1 m, rate: 1 /s, speed: 5 m/s }`},
					{"lamps-out", "firefly-glitter", "26 s", "14 s", "", ""},
				}
			}
		})

	targets := []string{"shed", "tower", "west-fence", "east-fence", "porch", "awning", "north-fence", "all-gates", "loft-and-ridge", "tower-rings"}
	colors := []string{"#ff3000", "#ffb000", "#40ff40", "#00c0ff", "#4040ff", "#c040ff", "#ff40a0", "#ffffff"}
	grounds := []string{"#200800", "#201400", "#082008", "#001820", "#080820", "#180820", "#200814", "#141414"}
	const acts, actLen = 30, 12
	var almanac []cue
	var almanacActs []act
	months := []string{"Frost", "Thaw", "Rain", "Bloom", "Midsummer", "Leaf fall"}
	for i := 1; i <= acts; i++ {
		almanacActs = append(almanacActs, act{fmt.Sprintf("%s %d", months[(i-1)/5], (i-1)%5+1),
			fmt.Sprintf("%d s", (i-1)*actLen), fmt.Sprintf("%d s", actLen)})
		t := targets[i%len(targets)]
		c1, c2 := grounds[i%len(grounds)], colors[(i+3)%len(colors)]
		at := func(s int) string { return fmt.Sprintf("%d s", (i-1)*actLen+s) }
		p := fmt.Sprintf("act-%02d-", i)
		almanac = append(almanac,
			cue{p + "ground", "solid", at(0), "12 s", "", fmt.Sprintf(`{ color: "%s" }`, c1)},
			cue{p + "wave", "gradient", at(1), "10 s", t, `{ palette: dusk, span: 3 m, speed: 0.2 m/s }`},
			cue{p + "run", "chase", at(3), "8 s", targets[(i+4)%len(targets)], fmt.Sprintf(`{ colors: ["%s"], width: 0.5 m, spacing: 5 m, tail: 1.5 m, speed: 2 m/s, overlay: true }`, c2)},
			cue{p + "spark", "sparkle", at(6), "6 s", "", fmt.Sprintf(`{ density: 2 /m/s, color: "%s" }`, c2)})
		if i == 15 {
			// A long name on a short cue.
			almanac = append(almanac, cue{p + "every-lantern-flashes-at-once", "solid", at(9), "1.5 s", "", `{ color: "#fff4d6" }`})
		}
	}
	out = append(out, show{id: "almanac", name: "Almanac", length: fmt.Sprintf("%d s", acts*actLen), cues: almanac, acts: almanacActs})
	return out
}

// savedLooks are the 200 looks in the data folder's library.yaml's presets,
// as the app would have saved them: every color with every pattern.
func savedLooks() []look {
	shades := []struct{ name, color string }{
		{"Amber", "#ffb000"}, {"Cobalt", "#0047ab"}, {"Velvet", "#7a1f3d"}, {"Juniper", "#3a7d5c"},
		{"Saffron", "#f4c430"}, {"Mossy", "#6b8e23"}, {"Coral", "#ff6f61"}, {"Indigo", "#4b0082"},
		{"Pewter", "#96a8a1"}, {"Lilac", "#c8a2c8"}, {"Copper", "#b87333"}, {"Teal", "#008080"},
		{"Ivory", "#fffff0"}, {"Russet", "#80461b"}, {"Cerulean", "#2a52be"}, {"Marigold", "#eaa221"},
		{"Slate", "#708090"}, {"Orchid", "#da70d6"}, {"Thistle", "#d8bfd8"}, {"Peony", "#e7a4c4"},
	}
	pals := []string{"ember", "lagoon", "meadow", "dusk", "Ocean", "Forest", "Sunset", "Lava"}
	patterns := []struct {
		name, effect string
		params       func(color, pal string) string
	}{
		{"tide", "gradient", func(_, p string) string { return fmt.Sprintf(`{ palette: %s, span: 5 m, speed: 0.05 m/s }`, p) }},
		{"haze", "noise", func(_, p string) string {
			return fmt.Sprintf(`{ palette: %s, scale: 2 m, speed: 0.03 m/s, evolve: 0.05 /s }`, p)
		}},
		{"ripple", "bands", func(c, _ string) string {
			return fmt.Sprintf(`{ bands: [{ color: "%s", width: 15 px }, { color: "#000000", width: 15 px }], edge: soft, speed: 0.1 m/s }`, c)
		}},
		{"flicker", "sparkle", func(c, _ string) string {
			return fmt.Sprintf(`{ density: 5 /m/s, color: "%s", decay: 400 ms }`, c)
		}},
		{"cascade", "chase", func(c, _ string) string {
			return fmt.Sprintf(`{ colors: ["%s"], width: 20 cm, spacing: 2 m, tail: 1 m, speed: 1 m/s }`, c)
		}},
		{"lantern", "solid", func(c, _ string) string { return fmt.Sprintf(`{ color: "%s" }`, c) }},
		{"spiral", "bands", func(c, _ string) string {
			return fmt.Sprintf(`{ bands: [{ color: "%s", width: 40 cm physical }, { color: "#ffffff/40", width: 10 cm physical }], speed: 0.3 m/s }`, c)
		}},
		{"meadow", "noise", func(_, p string) string {
			return fmt.Sprintf(`{ palette: %s, scale: 4 m, speed: 0.01 m/s, evolve: 0.02 /s }`, p)
		}},
		{"pulse", "breathe", func(c, _ string) string { return fmt.Sprintf(`{ color: "%s", period: 5 s, min: 0.2 }`, c) }},
		{"glimmer", "glitter", func(_, p string) string {
			return fmt.Sprintf(`{ gradient.palette: %s, gradient.span: 3 m, sparkle.density: 4 /m/s }`, p)
		}},
	}
	var out []look
	for i, s := range shades {
		for j, p := range patterns {
			pal := pals[(i+j)%len(pals)]
			out = append(out, look{
				id:     strings.ToLower(s.name) + "-" + p.name,
				name:   s.name + " " + p.name,
				effect: p.effect,
				params: p.params(s.color, pal),
			})
		}
	}
	return out
}

// travel is a mapping: a flow or another kind, as one YAML flow mapping.
type travel struct {
	flow bool
	body string
}

var travels = []travel{
	{true, `{ id: yard-sweep, origin: shed-sw, warp: linear, loops: meet, unreached: local }`},
	{true, `{ id: fence-run, origin: fence-post-00, loops: meet, unreached: dark }`},
	{true, `{ id: tower-climb, origin: tower-leg-sw-foot, orient: [{ edge: [tower-peak, spire-tip], into: spire-tip }], unreached: local }`},
	{false, `{ id: each-strip, kind: local }`},
	{false, `{ id: wiring-order, kind: index }`},
	{false, `{ id: west-to-east, kind: axis, angle: 0 deg }`},
	{false, `{ id: rising, kind: axis, direction: [0, 0, 1] }`},
	{false, `{ id: from-the-tower, kind: radial, center: tower-peak, horizontal: true }`},
	{false, `{ id: fence-walk, kind: route, points: [fence-post-00, fence-nw, fence-ne, fence-post-20], closed: false }`},
	{false, `{ id: flat-plan, kind: plan }`},
	{false, `{ id: around-the-tower, kind: angular, center: [20, 4], lap: 30 m }`},
}

// busyLook is one of the twelve looks `--busy` puts on, bottom first.
type busyLook struct {
	id, area, preset string
	extra            string // more k=v for glowctl push
	why              string
}

var busy = []busyLook{
	{"busy-01", "everything", longLook, "", "the 40-character name, at the bottom"},
	{"busy-02", "lower-rings", "signal-amber", "", "fully covered by busy-06"},
	{"busy-03", "shed", "hearth-glow", "", ""},
	{"busy-04", "west-fence", "lighthouse-sweep", "", ""},
	{"busy-05", "east-fence", "mint-lagoon", "", "on strips that are not wired yet"},
	{"busy-06", "tower", "northern-veil", "", ""},
	{"busy-07", "porch-rail", "peppermint-twist", "owner=wled-device:porch/1", "owned by the porch's WLED device, segment 1"},
	{"busy-08", "awning", "plum-dusk", "", "on the controller that stops on request"},
	{"busy-09", "loft-and-ridge", "tide-breath", "for=2h", "timed"},
	{"busy-10", "all-gates", "lane-markers", "", "on a place that crosses zones"},
	{"busy-11", "north-fence", "cinder-walk", "", ""},
	{"busy-12", "awning", "hoarfrost-twinkle", "", "see-through"},
}
