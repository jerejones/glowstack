// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package describe says what a look is like in a person's words: one line
// about how it moves, tags for mood and occasion, its main settings (at
// most three) and how it combines with what is under it (See-through).
// It is the derived default a look gets when its config has no
// `describe` (docs/architecture.md, decisions E2.2 to E2.4), worked out
// from the look's pattern, its settings and its travel. Nothing here
// names an engine type to a person: a tag is never a pattern or a kind
// of travel.
package describe

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
)

// MaxMain is how many main settings a look shows.
const MaxMain = 3

// Look is what a description is worked out from.
type Look struct {
	// Name is the look's name, read for holiday words.
	Name string
	// Def and Values are its pattern and the pattern's settings as the
	// look sets them. Values may be nil when they do not resolve.
	Def    *render.Def
	Values *render.Values
	// Common are the settings every look has (blend, opacity).
	Common render.Common
	// Travel is the name of the travel it names, "" for its place's own;
	// TravelKind is the kind of the travel it moves along either way.
	Travel     string
	TravelKind string
}

// Description is a look described.
type Description struct {
	// Line is one plain line about how it moves: "Drifts along Yard
	// sweep", "Still warm white", "Sparkle on rainbow", "Show · 6 min".
	Line string
	// Tags are moods and occasions: "Calm", "Lively", "Sparkly", "Warm",
	// "Cool", "Colorful", "White", and a holiday with "Holidays".
	Tags []string
	// Main are its main settings, at most MaxMain, by name (a setting of
	// the pattern, dotted for a composite's part).
	Main []string
	// Moves is false for a look that holds still.
	Moves bool
}

// Derive describes a look from its pattern, settings, travel and name.
func Derive(l Look) Description {
	d := Description{Main: Main(l.Def), Tags: []string{}}
	if l.Def == nil {
		d.Line = "A look"
		return d
	}
	if l.Def.Extra != nil { // a show
		d.Moves = true
		d.Line = "Show"
		if n := ShowLength(l.Def, l.Values); n > 0 && !math.IsInf(n, 1) {
			d.Line += " · " + Duration(n)
		}
		d.Tags = append(d.Tags, "Lively")
		d.Tags = append(d.Tags, holidays(l.Name)...)
		return d
	}
	m := measure(l.Def, l.Values)
	d.Moves = m.moves
	d.Line = line(l, m)
	switch {
	case m.sparkly || m.fast:
		d.Tags = append(d.Tags, "Lively")
	case !m.moves || m.slow || m.speed == 0:
		// Still, drifting, or moving with no speed (breathing).
		d.Tags = append(d.Tags, "Calm")
	}
	if m.sparkly {
		d.Tags = append(d.Tags, "Sparkly")
	}
	d.Tags = append(d.Tags, colorTags(m.colors, m.palette)...)
	d.Tags = append(d.Tags, holidays(l.Name)...)
	if len(d.Tags) == 0 {
		// Every look has a mood: one moving at a middling speed with no
		// color to speak of reads as lively.
		d.Tags = append(d.Tags, map[bool]string{true: "Lively", false: "Calm"}[m.moves])
	}
	return d
}

// motion is what Derive reads from a look's settings.
type motion struct {
	moves, slow, fast bool
	speed             float64 // the fastest speed setting, m/s
	sparkly           bool    // it lights points that come and go
	colors            []color.Color
	palette           string // its palette's name, when it has one
}

// slowSpeed and fastSpeed bound "drifts" and "races", in meters a second.
const (
	slowSpeed = 0.1
	fastSpeed = 1.0
)

func measure(def *render.Def, v *render.Values) motion {
	var m motion
	if v == nil {
		return m
	}
	for _, p := range def.Params {
		if !v.Has(p.Name) {
			continue
		}
		switch p.Type {
		case render.TSpeed:
			if s := math.Abs(v.Speed(p.Name)); s > 0 {
				m.moves = true
				m.speed = math.Max(m.speed, s)
			}
		case render.TDensity:
			if v.Density(p.Name) > 0 {
				m.moves, m.sparkly = true, true
			}
		case render.TRate:
			if v.Rate(p.Name) > 0 {
				m.moves = true
			}
		case render.TDuration:
			// A period: Breathe's and the like.
			if strings.HasSuffix(p.Name, "period") && v.Duration(p.Name) > 0 {
				m.moves = true
			}
		case render.TColor:
			if !strings.Contains(p.Name, "background") {
				m.colors = append(m.colors, v.Color(p.Name))
			}
		case render.TColors:
			m.colors = append(m.colors, v.Colors(p.Name)...)
		case render.TPalette:
			if pal := v.Palette(p.Name); pal != nil && m.palette == "" && pal.Special == palette.SpecialNone {
				m.palette = pal.Name
				for _, st := range pal.Stops {
					m.colors = append(m.colors, color.Linear(st.Color))
				}
			}
		case render.TList:
			for _, e := range v.List(p.Name) {
				for _, f := range p.Fields {
					if f.Type == render.TColor && e.Has(f.Name) {
						m.colors = append(m.colors, e.Color(f.Name))
					}
				}
			}
		}
	}
	m.slow = m.moves && m.speed > 0 && m.speed < slowSpeed
	m.fast = m.speed >= fastSpeed
	return m
}

// line is a look's one line.
func line(l Look, m motion) string {
	color := colorWord(m.colors, m.palette)
	if !m.moves {
		switch {
		case color == "":
			return "Holds still"
		case l.Def.ID == "solid" || l.Def.ID == "gradient":
			return "Still " + color
		default:
			return "Still " + color + " " + strings.ToLower(l.Def.Name)
		}
	}
	if parts := parts(l.Def); len(parts) >= 2 {
		// A composite: its top part over its bottom one ("Sparkle on
		// rainbow").
		bottom := measure(parts[0].def, l.Values.Sub(parts[0].name))
		under := colorWord(bottom.colors, bottom.palette)
		top := parts[len(parts)-1].def.Name
		if under == "" {
			return top + " on " + strings.ToLower(parts[0].def.Name)
		}
		return top + " on " + under
	}
	switch l.Def.ID {
	case "sparkle":
		if color != "" {
			return "Sparkles in " + color
		}
		return "Sparkles"
	case "burst":
		return "Bursts across the house"
	case "breathe":
		if color != "" {
			return "Breathes " + color
		}
		return "Breathes"
	}
	return verb(l.TravelKind, m) + " " + where(l)
}

// verb says how a moving look moves, by the kind of its travel and its
// speed.
func verb(kind string, m motion) string {
	switch kind {
	case "axis":
		return "Sweeps"
	case "radial":
		return "Spreads"
	case "angular":
		return "Turns"
	}
	switch {
	case m.fast:
		return "Races"
	case m.slow || m.speed == 0:
		return "Drifts"
	}
	return "Rolls"
}

// where says where a moving look goes.
func where(l Look) string {
	if l.Travel != "" {
		return "along " + l.Travel
	}
	switch l.TravelKind {
	case "axis":
		return "across the house"
	case "radial":
		return "out from the middle"
	case "angular":
		return "around"
	}
	return "along its place"
}

// part is a composite's part, bottom first.
type part struct {
	name string
	def  *render.Def
}

// parts are a composite's parts, read from its settings: each part has a
// "<name>.blend" setting. A pattern that is not a composite has none.
func parts(def *render.Def) []part {
	var out []part
	for _, p := range def.Params {
		name, ok := strings.CutSuffix(p.Name, ".blend")
		if !ok || strings.Contains(name, ".") || def.Extra != nil {
			continue
		}
		// The part's own settings follow its blend and opacity; its pattern
		// is not recorded in the schema, so it is known by its settings.
		out = append(out, part{name: name, def: partDef(def, name)})
	}
	return out
}

// partDef is a stand-in Def for a composite's part: its settings, named
// as the part's own, and its name from the part's (a part is usually
// named for its pattern).
func partDef(def *render.Def, name string) *render.Def {
	d := &render.Def{ID: name, Name: Title(name)}
	for _, p := range def.Params {
		if rest, ok := strings.CutPrefix(p.Name, name+"."); ok && rest != "blend" && rest != "opacity" && !strings.Contains(rest, ".") {
			p.Name = rest
			d.Params = append(d.Params, p)
		}
	}
	return d
}

// Title is a name made from an id: "sparks" → "Sparks".
func Title(id string) string {
	id = strings.NewReplacer("-", " ", "_", " ").Replace(id)
	if id == "" {
		return id
	}
	return strings.ToUpper(id[:1]) + id[1:]
}

// Main is a pattern's main settings, at most MaxMain: the ones Home
// Assistant's WLED controls reach (its color, speed, intensity and
// palette, in that order), else its settings by kind (colors first, then
// speed). A background color is never one: it is what the look is not.
// A show's are its playback speed and whether it loops.
func Main(def *render.Def) []string {
	out := []string{}
	if def == nil {
		return out
	}
	if def.Extra != nil {
		for _, n := range []string{"rate", "loop"} {
			if _, ok := def.Param(n); ok {
				out = append(out, n)
			}
		}
		return out
	}
	add := func(name string) {
		last := name[strings.LastIndex(name, ".")+1:]
		if len(out) < MaxMain && name != "" && last != "background" && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	kinds := [][]render.ParamType{
		{render.TColor, render.TColors, render.TList, render.TPalette},
		{render.TSpeed},
		{render.TDensity, render.TRate, render.TDuration, render.TLength, render.TFraction},
	}
	if w := def.WLED; w != nil {
		for _, s := range []render.Slider{render.SliderColor0, render.SliderColor1, render.SliderSpeed, render.SliderIntensity, render.SliderPalette} {
			for _, b := range w.Bindings {
				if b.Slider == s {
					add(settingOf(b.Param))
				}
			}
		}
		if len(out) > 0 {
			// Then its colors and speed, if Home Assistant's controls leave
			// room.
			kinds = kinds[:2]
		}
	}
	for _, kinds := range kinds {
		for _, p := range def.Params {
			if !slices.Contains(kinds, p.Type) || strings.HasSuffix(p.Name, ".opacity") {
				continue
			}
			if p.Type == render.TList && !slices.ContainsFunc(p.Fields, func(f render.Param) bool { return f.Type == render.TColor }) {
				continue // a list of something else: Burst's centers
			}
			add(p.Name)
		}
	}
	return out
}

// settingOf is the setting a binding's path is in: "colors.0" → "colors",
// "bands.1.width" → "bands", "gradient.speed" → "gradient.speed".
func settingOf(path string) string {
	parts := strings.Split(path, ".")
	for i, p := range parts {
		if _, err := strconv.Atoi(p); err == nil {
			return strings.Join(parts[:i], ".")
		}
	}
	return path
}

// ShowLength is a show's length in seconds: its length setting, or the
// end of its last cue; +Inf for one whose cues all play to the end.
func ShowLength(def *render.Def, v *render.Values) float64 {
	if v == nil || !v.Has("length") {
		return 0
	}
	if n := v.Duration("length"); n > 0 {
		return n
	}
	var end float64
	for _, p := range def.Params {
		cue, ok := strings.CutSuffix(p.Name, ".at")
		if !ok || strings.Contains(cue, ".") {
			continue
		}
		e := v.Duration(cue + ".at")
		if v.Has(cue + ".for") {
			if f := v.Duration(cue + ".for"); f > 0 {
				e += f
			}
		}
		end = math.Max(end, e)
	}
	if end == 0 {
		return math.Inf(1)
	}
	return end
}

// Duration says a length of time as a line does: "40 s", "6 min",
// "1 h 5 min".
func Duration(sec float64) string {
	s := int(math.Round(sec))
	switch {
	case s < 60:
		return fmt.Sprintf("%d s", s)
	case s < 3600:
		return fmt.Sprintf("%d min", int(math.Round(float64(s)/60)))
	}
	h, m := s/3600, int(math.Round(float64(s%3600)/60))
	if m == 0 {
		return fmt.Sprintf("%d h", h)
	}
	return fmt.Sprintf("%d h %d min", h, m)
}

// hue is a color's name in a line, and the tag it brings.
type hue struct {
	word, tag string
}

// nameColor names one color: its hue, or white, warm white or dark. It
// is judged as the color was written (sRGB), as a person sees it.
func nameColor(c color.Color) hue {
	a := c.Authored()
	r, g, b, w := float64(a.R)/255, float64(a.G)/255, float64(a.B)/255, float64(a.W)/255
	hi, lo := max(r, g, b), min(r, g, b)
	if hi+w < 0.06 {
		return hue{"dark", ""}
	}
	if w >= hi*0.3 || hi > 0 && (hi-lo)/hi < 0.2 {
		// Little color: a white.
		if w > 0 || r > b*1.15 {
			return hue{"warm white", "Warm"}
		}
		return hue{"white", "White"}
	}
	var h float64
	switch hi {
	case r:
		h = math.Mod((g-b)/(hi-lo), 6)
	case g:
		h = (b-r)/(hi-lo) + 2
	default:
		h = (r-g)/(hi-lo) + 4
	}
	h *= 60
	if h < 0 {
		h += 360
	}
	switch {
	case h < 12 || h >= 345:
		return hue{"red", "Warm"}
	case h < 30:
		return hue{"orange", "Warm"}
	case h < 48:
		return hue{"amber", "Warm"}
	case h < 70:
		return hue{"yellow", "Warm"}
	case h < 160:
		return hue{"green", "Cool"}
	case h < 200:
		return hue{"teal", "Cool"}
	case h < 255:
		return hue{"blue", "Cool"}
	case h < 300:
		return hue{"purple", "Cool"}
	}
	return hue{"pink", "Warm"}
}

// colorWord says a look's colors in a line: its palette's name, one color
// ("warm white"), two ("red and white") or "many colors".
func colorWord(colors []color.Color, palette string) string {
	if palette != "" {
		return strings.ToLower(palette)
	}
	var words []string
	for _, c := range colors {
		if w := nameColor(c).word; w != "dark" && !slices.Contains(words, w) {
			words = append(words, w)
		}
	}
	switch len(words) {
	case 0:
		return ""
	case 1:
		return words[0]
	case 2:
		return words[0] + " and " + words[1]
	}
	return "many colors"
}

// colorTags are the tags a look's colors bring: Warm, Cool or White, or
// Colorful for three hues or more.
func colorTags(colors []color.Color, _ string) []string {
	var words, tags []string
	for _, c := range colors {
		h := nameColor(c)
		if h.word == "dark" {
			continue
		}
		if !slices.Contains(words, h.word) && h.tag != "White" {
			words = append(words, h.word)
		}
		if h.tag != "" && !slices.Contains(tags, h.tag) {
			tags = append(tags, h.tag)
		}
	}
	if len(words) >= 3 {
		return []string{"Colorful"}
	}
	if len(tags) > 1 {
		// White only when there is no color.
		tags = slices.DeleteFunc(tags, func(t string) bool { return t == "White" })
	}
	slices.SortStableFunc(tags, func(a, b string) int { return order(a) - order(b) })
	return tags
}

func order(tag string) int {
	return slices.Index([]string{"Warm", "Cool", "White"}, tag)
}

// holidayWords are the words in a look's name that say which holiday it
// is for.
var holidayWords = []struct {
	re  *regexp.Regexp
	tag string
}{
	{regexp.MustCompile(`(?i)\b(halloween|spooky|pumpkin|haunted|ghost|witch)`), "Halloween"},
	{regexp.MustCompile(`(?i)\b(christmas|xmas|noel|candy ?cane|peppermint|reindeer|santa|yule)`), "Christmas"},
	{regexp.MustCompile(`(?i)\b(hanukkah|chanukah|menorah)`), "Hanukkah"},
	{regexp.MustCompile(`(?i)\b(fourth of july|july 4|independence day|patriotic)`), "Fourth of July"},
	{regexp.MustCompile(`(?i)\b(valentine)`), "Valentine's Day"},
	{regexp.MustCompile(`(?i)\b(st\.? ?patrick|shamrock)`), "St. Patrick's Day"},
	{regexp.MustCompile(`(?i)\b(easter)`), "Easter"},
	{regexp.MustCompile(`(?i)\b(thanksgiving)`), "Thanksgiving"},
	{regexp.MustCompile(`(?i)\b(new year)`), "New Year"},
}

// holidays are the holiday tags a name brings, then "Holidays" when there
// is one.
func holidays(name string) []string {
	var out []string
	for _, h := range holidayWords {
		if h.re.MatchString(name) {
			out = append(out, h.tag)
		}
	}
	if len(out) > 0 {
		out = append(out, "Holidays")
	}
	return out
}

// GivesNoLight reports whether a look, with these settings, sends no light
// at all: every color it can paint (its background included) is black. A
// look whose colors are not known gives light. Its brightness and strength
// are the caller's to check.
func GivesNoLight(def *render.Def, v *render.Values) bool {
	if def == nil || v == nil || def.Extra != nil {
		return false
	}
	var colors []color.Color
	for _, p := range def.Params {
		if !v.Has(p.Name) {
			continue
		}
		switch p.Type {
		case render.TColor:
			colors = append(colors, v.Color(p.Name))
		case render.TColors:
			colors = append(colors, v.Colors(p.Name)...)
		case render.TPalette:
			pal := v.Palette(p.Name)
			if pal == nil || pal.Special != palette.SpecialNone {
				continue // made from the colors, or by the time
			}
			for _, st := range pal.Stops {
				colors = append(colors, color.Linear(st.Color))
			}
		case render.TList:
			for _, e := range v.List(p.Name) {
				for _, f := range p.Fields {
					if f.Type == render.TColor && e.Has(f.Name) {
						colors = append(colors, e.Color(f.Name))
					}
				}
			}
		}
	}
	if len(colors) == 0 {
		return false
	}
	for _, c := range colors {
		if c.R > 0 || c.G > 0 || c.B > 0 || c.W > 0 {
			return false
		}
	}
	return true
}
