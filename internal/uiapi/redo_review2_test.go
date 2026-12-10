// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
)

// E-redo review 2, S3: a redo's words for a look's setting, built from
// the inverse it holds, read as the screens do: the setting by the name
// the screens show (SettingLabels, the one dictionary), and its value as
// the house says it where it has a word for it, else not at all. Never a
// raw value or an id. One case for every kind of setting the fictional
// looks have, and the common settings every look has.
func TestARedosSettingWordsAreTheScreens(t *testing.T) {
	t.Parallel()
	r, _, _ := d32(t)
	u := r.uiOf()
	cfg := r.a.Current().Config
	rainbow, ok := r.a.Current().Palettes.Get("Rainbow")
	if !ok {
		t.Fatal("no Rainbow palette")
	}
	for _, c := range []struct {
		kind, effect, setting string
		value                 any
		want                  string
	}{
		// The common settings.
		{"fraction", "solid", "brightness", 0.7, "Brightness 70%"},
		{"fraction, written", "solid", "brightness", "35%", "Brightness 35%"},
		{"mapping", "solid", "mapping", "porch-local", "Travel " + travelName(cfg, "porch-local")},
		{"mapping, the place's own", "solid", "mapping", "", "Travel its place's own"},
		{"enum, blend", "solid", "blend", "add", "See-through"},
		{"fraction, opacity", "solid", "opacity", 0.5, "See-through"},
		{"enum", "solid", "white", "none", "White LED"},
		{"bool", "solid", "reverse", true, "Runs the other way"},
		{"length", "solid", "offset", "1 m", "Shifted along by"},
		{"duration", "solid", "fade_in", "2 s", "Fades in over 2 s"},
		{"color", "solid", "color", "#0000ff", "Color blue"},
		// A composite's parts (glitter).
		{"palette", "glitter", "gradient.palette", rainbow.ID, "Palette " + rainbow.Name},
		{"color, a part's", "glitter", "sparkle.color", "#ff0000", "Color red"},
		{"seed", "glitter", "sparkle.seed", 7.0, "Seed"},
		{"colors", "glitter", "gradient.colors", []any{"#ff0000", "#00ff00"}, "Colors"},
		{"length, a part's", "glitter", "gradient.span", "2 m", "Palette repeats every"},
		{"density", "glitter", "sparkle.density", "3 /m/s", "Sparkles"},
		{"duration, a part's", "glitter", "sparkle.lifetime", "2 min", "Each one stays lit for 2 min"},
		{"duration a line would round", "glitter", "sparkle.lifetime", "90 s", "Each one stays lit for"},
		{"fraction, a part's opacity", "glitter", "gradient.opacity", 0.5, "See-through"},
		// The others.
		{"number", "chase", "spill_tail", 2.0, "Tail on a spill, times"},
		{"bool, a pattern's", "chase", "overlay", true, "Leaves gaps"},
		{"rate", "noise", "evolve", "0.2 /s", "Changes in place"},
		{"list", "bands", "bands", []any{map[string]any{"color": "#ff0000"}}, "Bands"},
		{"speed", "bands", "speed", "0.1 m/s", "Speed"},
		{"enum, a pattern's", "bands", "edge", "hard", "Edges"},
	} {
		l := stack.Layer{Effect: c.effect, Params: map[string]any{c.setting: c.value}}
		if got := u.valueText(l, "settings/"+c.setting); got != c.want {
			t.Errorf("%s (%s %s = %v): %q, want %q", c.kind, c.effect, c.setting, c.value, got, c.want)
		}
	}
	// A setting the look no longer sets itself.
	if got := u.valueText(stack.Layer{Effect: "solid", Params: map[string]any{}}, "settings/brightness"); got != "Brightness as the look has it" {
		t.Errorf("an absent setting: %q", got)
	}
}

// Through the commands: A sets Solid's brightness to 50%, B to 70%; A's
// confirmed undo puts the full brightness back over B's. The redo is
// offered, and says it applied, as the screens would say it.
func TestARedoOfABrightnessSaysItAsTheScreensDo(t *testing.T) {
	t.Parallel()
	r, _, a := d32(t)
	b := r.screen("B")
	id := r.push("porch", "#ff0000")
	a.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.7}}).must(t)
	u := a.do("undo", "", map[string]any{"confirm": true}).must(t)
	const want = "Change Solid on Porch: Brightness 70%"
	if got := redoSaid(t, a, u); got != want {
		t.Fatalf("redo offered as %q, want %q", got, want)
	}
	if d := a.redo(nil).must(t); d.Text != "Phone 1 redid: "+app.LowerFirst(want) {
		t.Fatalf("redo said %q", d.Text)
	}
	if l, _ := r.a.Stack.Get(id); l.Params["brightness"] != 0.7 {
		t.Fatalf("redo set %v", l.Params["brightness"])
	}
}
