// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
)

// The light path (slice E3c; decision E3c.1 in docs/architecture.md): why
// a look, or a strip, is dark. Six steps, in the design's order: the look
// (coverage, its own brightness), the dimmers (the whole house, the
// zones), power (the limit's scale), controllers (answering, sent to),
// strips (their condition) and the house (what shows). Each step is
// checked over every light, whether or not a step above stopped it, so a
// step below the break still says Fine or not. The first step that stops
// any light is the break. Its fix is a dimmer.raise when a dimmer at 0%
// is the cause, and otherwise words saying what a person has to do: never
// a power command.

// Steps of the light path, in order.
const (
	stepLook        = "look"
	stepDimmers     = "dimmers"
	stepPower       = "power"
	stepControllers = "controllers"
	stepStrips      = "strips"
	stepHouse       = "house"
)

// pathHouse is the house as the light path reads it at one moment: the
// dimmers, each strip's controller and condition, and the power limit's
// scale per controller.
type pathHouse struct {
	u        *ui
	v        app.View
	site     *Site
	x        *lightIndex
	master   float64
	zones    []zoneAt // the zones at 0%
	strips   []StripState
	scale    map[string]float64 // controller id → the limit's scale; nil when not known
	practice bool
	verdicts []stripVerdict // per strip, worked out when first asked
	// looks are the looks on the house as the light path reads them, top
	// first (houseDetail), for the dimmer fix.
	looks []lookPath
}

type zoneAt struct {
	id     string
	lights []int32 // sorted
}

// pathNow reads the house for the light path.
func (u *ui) pathNow(g *genData) *pathHouse {
	h := &pathHouse{u: u, v: g.view, site: g.site, x: g.lights, practice: u.practice}
	b := u.app.Brightness()
	h.master = b.Master
	for _, z := range g.view.Config.Zones {
		if lvl, ok := b.Zones[z.ID]; ok && lvl == 0 {
			h.zones = append(h.zones, zoneAt{id: z.ID, lights: g.lights.zoneLights[z.ID]})
		}
	}
	h.strips = u.strips().Strips
	if figs := u.power.figures(g.view, g.site); figs != nil {
		h.scale = map[string]float64{}
		for _, c := range figs.controllers {
			h.scale[c.Controller] = c.Scale
		}
	}
	return h
}

// What stops a light at the look's step.
const (
	atNothing uint8 = iota
	atCovered
	atNoLight
	atNoLook
)

var lookCauses = [...]string{atCovered: "covered", atNoLight: "no_light", atNoLook: "no_look"}

// pathInput is the lights to walk and what stops each at the look's step.
type pathInput struct {
	lights []int32
	// at is the look step's cause per light (atCovered, …), aligned with
	// lights; nil when none. all, when set, stops every light.
	at  []uint8
	all uint8
}

// pathResult counts what each step stops.
type pathResult struct {
	stopped   map[string]int            // step → lights it stops
	causes    map[string]map[string]int // step → cause → lights
	lit       int
	stripSeen map[int32]int // strip → its lights here
	stripLit  map[int32]int // strip → those that show
	zonesDark map[string]bool
	ctl       map[int]bool // controllers of its lights
	ctlCause  map[int]string
	stripsHit map[int32]string // strip → its condition, when not working
}

// stripVerdict is what the light path finds of one strip, the same for
// every light on it.
type stripVerdict struct {
	controller int    // index in Site.Controllers; -1 for none to speak of
	power      bool   // the power limit lets none through
	ctl        string // not_answering, not_sent or ""
	cond       string // its condition when not working, or ""
}

func (v stripVerdict) dark() bool { return v.power || v.ctl != "" || v.cond != "" }

// verdict is strip s's verdict, worked out once per reading of the house.
func (h *pathHouse) verdict(s int32) stripVerdict {
	if h.verdicts == nil {
		h.verdicts = make([]stripVerdict, len(h.site.Strips))
		for i, st := range h.site.Strips {
			v := stripVerdict{controller: -1}
			if ci := st.Controller; ci >= 0 && ci < len(h.site.Controllers) && !h.site.Controllers[ci].Unassigned {
				v.controller = ci
				if sc, ok := h.scale[h.site.Controllers[ci].ID]; ok && sc <= 0 {
					v.power = true
				}
				if i < len(h.strips) {
					switch ss := h.strips[i]; {
					case ss.Answers != nil && !*ss.Answers:
						v.ctl = "not_answering"
					case !ss.Sending && !h.practice && ss.Answers != nil:
						v.ctl = "not_sent"
					}
				}
			}
			if st.Condition != ConditionWorking {
				v.cond = st.Condition
			}
			h.verdicts[i] = v
		}
	}
	return h.verdicts[s]
}

// walk checks every light of in through every step. With quick it stops
// at the first of its lights that shows (r.lit is then 1): enough to know a look
// is not dark.
func (h *pathHouse) walk(in pathInput, quick bool) pathResult {
	r := pathResult{stopped: map[string]int{}, causes: map[string]map[string]int{},
		stripSeen: map[int32]int{}, stripLit: map[int32]int{}, zonesDark: map[string]bool{},
		ctl: map[int]bool{}, ctlCause: map[int]string{}, stripsHit: map[int32]string{}}
	stop := func(step, cause string, n int) {
		if n == 0 {
			return
		}
		r.stopped[step] += n
		if r.causes[step] == nil {
			r.causes[step] = map[string]int{}
		}
		r.causes[step][cause] += n
	}
	lights := in.lights
	for i := 0; i < len(lights); {
		// The run of lights on one strip: the strip's steps are the same
		// for all of them.
		p := lights[i]
		s := int32(-1)
		if int(p) < len(h.x.strip) && p >= 0 {
			s = h.x.strip[p]
		}
		j := i + 1
		var v stripVerdict
		if s >= 0 {
			last := h.site.Strips[s].Last
			j = i + sort.Search(len(lights)-i, func(k int) bool { return lights[i+k] > last })
			v = h.verdict(s)
			n := j - i
			r.stripSeen[s] += n
			if v.controller >= 0 {
				r.ctl[v.controller] = true
				if v.power {
					stop(stepPower, "power", n)
				}
				if v.ctl != "" {
					stop(stepControllers, v.ctl, n)
					r.ctlCause[v.controller] = v.ctl
				}
			}
			if v.cond != "" {
				stop(stepStrips, v.cond, n)
				r.stripsHit[s] = v.cond
			}
		}
		// The look's and the dimmers' steps, light by light, counted for
		// the run.
		stripDark := v.dark()
		if quick && stripDark {
			i = j // none of the run shows
			continue
		}
		var atLook [len(lookCauses)]int
		zoned, lit := 0, 0
		for k := i; k < j; k++ {
			at := in.all
			if at == atNothing && in.at != nil {
				at = in.at[k]
			}
			atLook[at]++
			dark := at != atNothing || h.master == 0
			if h.master != 0 {
				for _, z := range h.zones {
					if _, on := slices.BinarySearch(z.lights, lights[k]); on {
						zoned++
						r.zonesDark[z.id] = true
						dark = true
						break
					}
				}
			}
			if !dark && !stripDark {
				lit++
				if quick {
					break
				}
			}
		}
		for c := atCovered; int(c) < len(lookCauses); c++ {
			stop(stepLook, lookCauses[c], atLook[c])
		}
		if h.master == 0 {
			stop(stepDimmers, "house_dimmer", j-i)
		}
		stop(stepDimmers, "zone_dimmer", zoned)
		r.lit += lit
		if s >= 0 {
			r.stripLit[s] += lit
		}
		if quick && lit > 0 {
			return r
		}
		i = j
	}
	return r
}

// darkStrips are the strips with lights here none of which shows, in the
// site document's order.
func (h *pathHouse) darkStrips(r pathResult) []string {
	out := []string{}
	for i, s := range h.site.Strips {
		if n := r.stripSeen[int32(i)]; n > 0 && r.stripLit[int32(i)] == 0 {
			out = append(out, s.ID)
		}
	}
	return out
}

// firstCause is the first step that stops any light, and its commonest
// cause.
func (r pathResult) firstCause() (step, cause string) {
	for _, s := range []string{stepLook, stepDimmers, stepPower, stepControllers, stepStrips} {
		if r.stopped[s] > 0 {
			best := 0
			for c, n := range r.causes[s] {
				if n > best || n == best && c < cause {
					best, cause = n, c
				}
			}
			return s, cause
		}
	}
	return "", ""
}

// lookPath is what the light path needs of a look on the house.
type lookPath struct {
	id, name, place string
	lights          []int32
	coveredAt       []uint8
	hiddenBy        []string // names of the looks above that cover it
	brightness      float64
	strength        float64 // its See-through amount (the engine's opacity)
	// covers is whether it hides what is under it (coverage, E3a.1).
	covers bool
	// black is whether every color it paints is black
	// (describe.GivesNoLight).
	black bool
}

// emits reports whether the look sends any light of its own where it
// shows: some brightness, some strength, and a color that is not black.
func (l lookPath) emits() bool { return l.brightness > 0 && l.strength > 0 && !l.black }

// noLight says why a look sends no light of its own: "is black", "is at
// 0%" (its brightness) or "is applied at 0%" (its strength).
func (l lookPath) noLight() string {
	switch {
	case l.brightness <= 0:
		return "is at 0%"
	case l.strength <= 0:
		return "is applied at 0%"
	}
	return "is black"
}

// input is the look step's input for a look on the house.
func (l lookPath) input() pathInput {
	if !l.emits() {
		return pathInput{lights: l.lights, all: atNoLight}
	}
	return pathInput{lights: l.lights, at: l.coveredAt}
}

// notShowing is a look's amber line: set when none of its lights shows.
func (h *pathHouse) notShowing(l lookPath) *NotShowing {
	if len(l.lights) == 0 {
		return nil
	}
	if in := l.input(); in.all == atNothing && len(in.at) > 0 && !slices.Contains(in.at, atNothing) {
		// Covered everywhere: the look's own step is the first cause.
		return &NotShowing{Step: stepLook, Cause: "covered", Text: "hidden under " + joinAnd(l.hiddenBy)}
	}
	if r := h.walk(l.input(), true); r.lit > 0 {
		return nil
	}
	r := h.walk(l.input(), false)
	step, cause := r.firstCause()
	return &NotShowing{Step: step, Cause: cause, Text: h.shortText(l, r, step, cause)}
}

// shortText is the amber line for the first cause: what follows "Not
// showing: " on a card.
func (h *pathHouse) shortText(l lookPath, r pathResult, step, cause string) string {
	switch cause {
	case "covered":
		return "hidden under " + joinAnd(l.hiddenBy)
	case "no_light":
		return l.name + " " + l.noLight()
	case "house_dimmer":
		return "the whole house is at 0%"
	case "zone_dimmer":
		return h.zoneList(r) + " " + isAre(len(r.zonesDark)) + " at 0%"
	case "power":
		return "the power limit lets no light through"
	case "not_answering":
		return h.controllerList(r, cause) + " " + map[bool]string{true: "isn't", false: "aren't"}[h.count(r, cause) == 1] + " answering"
	case "not_sent":
		return "nothing is sent to " + h.controllerList(r, cause)
	case "not_wired":
		return h.stripList(r, cause) + " " + map[bool]string{true: "isn't", false: "aren't"}[h.stripCount(r, cause) == 1] + " wired yet"
	case "repair":
		return h.stripList(r, cause) + " " + map[bool]string{true: "needs", false: "need"}[h.stripCount(r, cause) == 1] + " repair"
	case "replace":
		return h.stripList(r, cause) + " " + isAre(h.stripCount(r, cause)) + " to be replaced"
	}
	return step
}

func isAre(n int) string {
	if n == 1 {
		return "is"
	}
	return "are"
}

// zoneList names the zones at 0% that darken some of the lights.
func (h *pathHouse) zoneList(r pathResult) string {
	var out []string
	for _, z := range h.zones {
		if r.zonesDark[z.id] {
			out = append(out, h.u.dimmerName(z.id))
		}
	}
	return capFirst(joinAnd(out))
}

func (h *pathHouse) count(r pathResult, cause string) int {
	n := 0
	for _, c := range r.ctlCause {
		if c == cause {
			n++
		}
	}
	return n
}

// controllerList names the controllers with this cause, in site order.
func (h *pathHouse) controllerList(r pathResult, cause string) string {
	var out []string
	for i, c := range h.site.Controllers {
		if r.ctlCause[i] == cause {
			out = append(out, c.Name)
		}
	}
	return listOf(out, "controllers")
}

func (h *pathHouse) stripCount(r pathResult, cause string) int {
	n := 0
	for _, c := range r.stripsHit {
		if c == cause {
			n++
		}
	}
	return n
}

// stripList names the strips with this condition, in site order.
func (h *pathHouse) stripList(r pathResult, cause string) string {
	var out []string
	for i, s := range h.site.Strips {
		if r.stripsHit[int32(i)] == cause {
			out = append(out, s.Name)
		}
	}
	return listOf(out, "strips")
}

// listOf names up to three things, or says how many.
func listOf(names []string, things string) string {
	if len(names) > 3 {
		return strconv.Itoa(len(names)) + " " + things
	}
	return joinAnd(names)
}

func capFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// steps lays out the six steps from a walk. raiseFor is the look to raise
// the dimmers for ("" for none) and lookStep the look step as the caller
// words it.
func (h *pathHouse) steps(r pathResult, lights int, lookStep WhyStep, lookID, lookName string, brightness float64, raiseLights []int32) []WhyStep {
	out := []WhyStep{lookStep}
	// Dimmers.
	d := WhyStep{Step: stepDimmers, Status: "fine", Title: "Dimmers", Lights: r.stopped[stepDimmers]}
	factors := []string{}
	if brightness >= 0 {
		factors = append(factors, "Look "+percentText(brightness))
	}
	b := h.u.app.Brightness()
	for _, z := range h.v.Config.Zones {
		if zl := h.x.zoneLights[z.ID]; len(zl) > 0 && h.touches(r, zl) {
			factors = append(factors, h.u.app.PlaceWord(z.Area)+" "+percentText(b.Zones[z.ID]))
		}
	}
	factors = append(factors, "Whole house "+percentText(h.master))
	d.Text = strings.Join(factors, " × ") + "."
	if d.Lights > 0 {
		d.Status = "blocking"
		_, d.Cause = topCause(r, stepDimmers)
		if d.Cause == "house_dimmer" {
			d.Title = "Dimmers: the whole house is at 0%"
		} else {
			d.Title = "Dimmers: " + h.zoneList(r) + " " + isAre(len(r.zonesDark)) + " at 0%"
		}
		d.Fix = h.raiseFix(raiseLights, lookID, lookName)
	}
	out = append(out, d)
	// Power.
	p := WhyStep{Step: stepPower, Status: "fine", Title: "Power", Lights: r.stopped[stepPower]}
	switch {
	case p.Lights > 0:
		p.Status, p.Cause = "blocking", "power"
		p.Title = "Power: the limit lets no light through"
		p.Text = "The power limit has these lights at 0%."
		p.Fix = &WhyFix{Text: "Turn down other looks on the same power supply, or raise its limit in the config files.", AlsoLooks: []LookRef{}}
	case h.scale == nil:
		p.Text = "Not known yet."
	default:
		p.Text = "The power limit isn't holding it back."
		if figs := h.u.power.figures(h.v, h.site); figs != nil && lookID != "" {
			if f, ok := figs.looks[lookID]; ok && f.held != nil {
				p.Text = f.held.Text
			}
		}
	}
	out = append(out, p)
	// Controllers.
	c := WhyStep{Step: stepControllers, Status: "fine", Title: "Controllers", Lights: r.stopped[stepControllers]}
	var ctls []string
	for i, ct := range h.site.Controllers {
		if r.ctl[i] {
			ctls = append(ctls, ct.Name)
		}
	}
	switch {
	case len(ctls) == 0:
		c.Status, c.Text = "not_applicable", "None of these lights is on a controller."
	case c.Lights > 0:
		c.Status = "blocking"
		_, c.Cause = topCause(r, stepControllers)
		list := h.controllerList(r, c.Cause)
		if c.Cause == "not_answering" {
			verb := map[bool]string{true: "isn't", false: "aren't"}[h.count(r, c.Cause) == 1]
			c.Title = "Controllers: " + list + " " + verb + " answering"
			c.Text = list + " " + verb + " answering, so " + map[bool]string{true: "its", false: "their"}[h.count(r, c.Cause) == 1] + " lights stay as they were."
			c.Fix = &WhyFix{Text: "Check that " + list + " " + map[bool]string{true: "has", false: "have"}[h.count(r, c.Cause) == 1] + " power and " + isAre(h.count(r, c.Cause)) + " on the network.", AlsoLooks: []LookRef{}}
		} else {
			c.Title = "Controllers: nothing is sent to " + list
			c.Text = "Glowstack isn't sending frames to " + list + "."
			c.Fix = &WhyFix{Text: "Glowstack sends to " + list + " once its output to " + map[bool]string{true: "it", false: "them"}[h.count(r, c.Cause) == 1] + " is on.", AlsoLooks: []LookRef{}}
		}
	case h.practice:
		c.Text = "Practice: nothing is sent to the controllers, so the screens show what the house would."
	default:
		c.Text = listOf(ctls, "controllers") + " " + map[bool]string{true: "is", false: "are"}[len(ctls) == 1] + " answering."
		if h.anyUnknown(r) {
			c.Text = listOf(ctls, "controllers") + ": not checked yet."
		}
	}
	out = append(out, c)
	// Strips.
	s := WhyStep{Step: stepStrips, Status: "fine", Title: "Strips", Lights: r.stopped[stepStrips]}
	working := 0
	for st := range r.stripSeen {
		if r.stripsHit[st] == "" {
			working++
		}
	}
	switch {
	case len(r.stripSeen) == 0:
		s.Status, s.Text = "not_applicable", "None of these lights is on a strip."
	case s.Lights > 0:
		s.Status = "blocking"
		_, s.Cause = topCause(r, stepStrips)
		list := h.stripList(r, s.Cause)
		one := h.stripCount(r, s.Cause) == 1
		switch s.Cause {
		case ConditionNotWired:
			s.Title = "Strips: " + list + " " + map[bool]string{true: "isn't", false: "aren't"}[one] + " wired yet"
			s.Fix = &WhyFix{Text: list + " light" + map[bool]string{true: "s", false: ""}[one] + " once " + map[bool]string{true: "it is", false: "they are"}[one] + " wired.", AlsoLooks: []LookRef{}}
		case ConditionRepair:
			s.Title = "Strips: " + list + " " + map[bool]string{true: "needs", false: "need"}[one] + " repair"
			s.Fix = &WhyFix{Text: list + " light" + map[bool]string{true: "s", false: ""}[one] + " again once repaired.", AlsoLooks: []LookRef{}}
		default:
			s.Title = "Strips: " + list + " " + isAre(h.stripCount(r, s.Cause)) + " to be replaced"
			s.Fix = &WhyFix{Text: list + " light" + map[bool]string{true: "s", false: ""}[one] + " again once replaced.", AlsoLooks: []LookRef{}}
		}
		s.Text = fmt.Sprintf("%d of %d working.", working, len(r.stripSeen))
	default:
		s.Text = fmt.Sprintf("%d of %d working.", working, len(r.stripSeen))
	}
	out = append(out, s)
	// The house.
	hs := WhyStep{Step: stepHouse, Status: "fine", Title: "The house", Lights: lights - r.lit}
	dark := h.darkStrips(r)
	switch {
	case lights == 0:
		hs.Status, hs.Text = "not_applicable", "No lights."
	case r.lit == lights:
		hs.Text = fmt.Sprintf("Lit on %s.", plural(len(r.stripSeen), "strip", "strips"))
	case r.lit == 0:
		hs.Status, hs.Cause = "blocking", "dark"
		hs.Text = fmt.Sprintf("Dark on %s %s, outlined above.", map[bool]string{true: "this", false: "these"}[len(dark) == 1], plural(len(dark), "strip", "strips"))
	default:
		hs.Status, hs.Cause = "blocking", "dark"
		hs.Text = fmt.Sprintf("%d of %d lights are dark", lights-r.lit, lights)
		if len(dark) > 0 {
			hs.Text += fmt.Sprintf(", and all of %s, outlined above", plural(len(dark), "strip", "strips"))
		}
		hs.Text += "."
	}
	out = append(out, hs)
	return out
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + many
}

// touches reports whether a zone holds any of the lights walked.
func (h *pathHouse) touches(r pathResult, zone []int32) bool {
	for s := range r.stripSeen {
		st := h.site.Strips[s]
		i, _ := slices.BinarySearch(zone, st.First)
		if i < len(zone) && zone[i] <= st.Last {
			return true
		}
	}
	return false
}

// anyUnknown reports whether a controller of these lights has not been
// checked yet.
func (h *pathHouse) anyUnknown(r pathResult) bool {
	for s := range r.stripSeen {
		if int(s) < len(h.strips) && h.strips[s].Answers == nil {
			return true
		}
	}
	return false
}

func topCause(r pathResult, step string) (int, string) {
	best, cause := 0, ""
	for c, n := range r.causes[step] {
		if n > best || n == best && c < cause {
			best, cause = n, c
		}
	}
	return best, cause
}

// raiseFix is the dimmer step's fix: dimmer.raise for the look, with what
// it lights. A look the raise affects lights only where, after it, a
// light of its is under no 0% dimmer, is not covered and the look sends
// light there (lightOf), so a look that stays hidden or black is named as
// staying dark, never as lit (review 1 of WP2, S1). Without a look (a
// strip with none on it) it says what to do instead.
func (h *pathHouse) raiseFix(lights []int32, lookID, lookName string) *WhyFix {
	if lookID == "" {
		return &WhyFix{Text: "Raise the dimmer that is at 0%.", AlsoLooks: []LookRef{}}
	}
	rs := h.u.raiseFor(liveView{h.u.app}, lights, lookID)
	f := &WhyFix{Command: "dimmer.raise", Look: lookID, AlsoLooks: []LookRef{}}
	var parts []string
	raised := map[string]bool{}
	for _, ch := range rs.changes {
		parts = append(parts, h.u.dimmerName(ch.Zone))
		raised[ch.Zone] = true
		f.Raises = append(f.Raises, RaisedDimmer{Zone: ch.Zone, Name: h.u.dimmerName(ch.Zone), From: liveView{h.u.app}.Level(ch.Zone), To: ch.Level})
	}
	if len(rs.changes) == 1 {
		f.Text = "Turn " + parts[0] + " up to " + percentText(rs.changes[0].Level)
	} else {
		f.Text = "Turn " + joinAnd(parts) + " up"
	}
	// darkAfter: a light still under a dimmer at 0% after the raise.
	darkAfter := func(p int32) bool {
		if h.master == 0 && !raised[""] {
			return true
		}
		for _, z := range h.zones {
			if _, in := slices.BinarySearch(z.lights, p); in && !raised[z.id] {
				return true
			}
		}
		return false
	}
	darkNow := func(p int32) bool {
		if h.master == 0 {
			return true
		}
		for _, z := range h.zones {
			if _, in := slices.BinarySearch(z.lights, p); in {
				return true
			}
		}
		return false
	}
	// lightsAfter: the raise lights some light of the look that a dimmer
	// keeps dark now.
	lightsAfter := func(id string) bool {
		i := slices.IndexFunc(h.looks, func(l lookPath) bool { return l.id == id })
		if i < 0 {
			return false
		}
		l := h.looks[i]
		if !l.emits() {
			return false
		}
		for k, p := range l.lights {
			if !darkNow(p) || darkAfter(p) {
				continue
			}
			// Under a see-through look both send light: it lights here
			// unless a look above covers it.
			if l.coveredAt == nil || l.coveredAt[k] != atCovered {
				return true
			}
		}
		return false
	}
	var lit, dark []string
	if lightsAfter(lookID) {
		lit = append(lit, lookName)
	} else {
		dark = append(dark, lookName)
	}
	for _, l := range rs.also {
		name := h.u.app.LookName(l)
		if lightsAfter(l.ID) {
			lit = append(lit, name)
			f.AlsoLooks = append(f.AlsoLooks, LookRef{ID: l.ID, Name: name, Place: h.u.app.PlaceName(l)})
		} else {
			dark = append(dark, name)
		}
	}
	stay := map[bool]string{true: " stays dark", false: " stay dark"}[len(dark) == 1]
	switch {
	case len(dark) == 0 && len(lit) > 1:
		f.Also = fmt.Sprintf("Lights everything on %s: %s.", joinAnd(parts), plural(len(lit), "look", "looks"))
	case len(dark) == 0:
		f.Also = "Lights only " + lookName + "."
	case len(lit) == 0:
		f.Also = "Lights nothing that shows: " + listOf(dark, "looks") + stay + "."
	default:
		f.Also = "Lights " + listOf(lit, "looks") + ". " + capFirst(listOf(dark, "looks")) + stay + "."
	}
	return f
}
