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
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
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
	u      *ui
	v      app.View
	site   *Site
	x      *lightIndex
	master float64
	zones  []zoneAt // the zones at 0%
	strips []StripState
	// sample is the newest sample of what was sent (measure.go); nil when
	// there is none yet. powerDark marks the lights no sample of the window
	// sent lit and some sample shows the power limit made black.
	sample    *measureSample
	powerDark []bool
	// use are the samples the window reads: those that drew the stack as
	// it is, else the newest.
	use      measureWin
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
	if win := u.measured.window(g.view.Gen); len(win) > 0 {
		h.sample = win[0]
		use := win.exact(u.app.Stack.List())
		if len(use) == 0 {
			use = win[:1]
		}
		// Per light over the window: lit if some sample sent it lit;
		// otherwise stopped by the power limit if some sample shows the
		// limit made it black.
		h.use = use
		h.powerDark = u.measured.powerDarkOf(use)
	}
	return h
}

// What stops a light at the look's step.
const (
	atNothing uint8 = iota
	atCovered
	atNoLight
	atNoLook
	// atUnmeasured: no sample has measured the look as it is now.
	atUnmeasured
)

var lookCauses = [...]string{atCovered: "covered", atNoLight: "no_light", atNoLook: "no_look", atUnmeasured: ""}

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
	stopped map[string]int            // step → lights it stops
	causes  map[string]map[string]int // step → cause → lights
	lit     int
	// unknown are the lights whose light is not known: a controller that
	// does not answer, or is not sent to, keeps whatever it last showed;
	// and a look not measured yet. They are neither lit nor dark.
	unknown      int
	stripUnknown map[int32]int
	stripSeen    map[int32]int // strip → its lights here
	stripLit     map[int32]int // strip → those that show
	zonesDark    map[string]bool
	ctl          map[int]bool // controllers of its lights
	ctlCause     map[int]string
	stripsHit    map[int32]string // strip → its condition, when not working
}

// stripVerdict is what the light path finds of one strip, the same for
// every light on it.
type stripVerdict struct {
	controller int    // index in Site.Controllers; -1 for none to speak of
	ctl        string // not_answering, not_sent or ""
	cond       string // its condition when not working, or ""
}

// dark reports whether the strip's lights are known to be dark from the
// strip alone: never. Whether a light is lit is the record of what was
// sent; a strip's own state can only make it not known (unknown).
func (v stripVerdict) dark() bool { return false }

// unknown reports whether what the strip's lights show is not known: its
// controller does not answer or is not sent to, which keeps whatever it
// last showed; or the scene records the strip as not working (not wired,
// to be repaired or replaced), so what was sent to it says nothing of
// what its lights do.
func (v stripVerdict) unknown() bool { return v.ctl != "" || v.cond != "" }

// verdict is strip s's verdict, worked out once per reading of the house.
func (h *pathHouse) verdict(s int32) stripVerdict {
	if h.verdicts == nil {
		h.verdicts = make([]stripVerdict, len(h.site.Strips))
		for i, st := range h.site.Strips {
			v := stripVerdict{controller: -1}
			if ci := st.Controller; ci >= 0 && ci < len(h.site.Controllers) && !h.site.Controllers[ci].Unassigned {
				v.controller = ci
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
		stripSeen: map[int32]int{}, stripLit: map[int32]int{}, zonesDark: map[string]bool{}, stripUnknown: map[int32]int{},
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
		stripDark, stripUnknown := v.dark(), v.unknown()
		if quick && (stripDark || stripUnknown) {
			i = j // none of the run is known to show
			continue
		}
		var atLook [len(lookCauses)]int
		zoned, lit, unknown, powered := 0, 0, 0, 0
		for k := i; k < j; k++ {
			at := in.all
			if at == atNothing && in.at != nil {
				at = in.at[k]
			}
			atLook[at]++
			if at == atUnmeasured {
				unknown++
				continue
			}
			dark := at != atNothing || h.master == 0
			// The power limit's scale made this light black in what was sent
			// (the record, per light: never a controller's summary).
			if int(lights[k]) < len(h.powerDark) && h.powerDark[lights[k]] {
				powered++
				dark = true
			}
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
			switch {
			case stripUnknown:
				unknown++
			case !dark && !stripDark:
				lit++
				if quick {
					break
				}
			}
			if quick && lit > 0 {
				break
			}
		}
		for c := atCovered; c < atUnmeasured; c++ {
			stop(stepLook, lookCauses[c], atLook[c])
		}
		r.unknown += unknown
		if s >= 0 && unknown > 0 {
			r.stripUnknown[s] += unknown
		}
		if h.master == 0 {
			stop(stepDimmers, "house_dimmer", j-i)
		}
		stop(stepPower, "power", powered)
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

// darkStrips are the strips with lights here none of which shows or may
// show, in the site document's order: known to be dark.
func (h *pathHouse) darkStrips(r pathResult) []string {
	out := []string{}
	for i, s := range h.site.Strips {
		if n := r.stripSeen[int32(i)]; n > 0 && r.stripLit[int32(i)] == 0 && r.stripUnknown[int32(i)] == 0 {
			out = append(out, s.ID)
		}
	}
	return out
}

// unknownStrips are the strips with lights here none of which is known to
// show and some of which may: what they show is not known.
func (h *pathHouse) unknownStrips(r pathResult) []string {
	out := []string{}
	for i, s := range h.site.Strips {
		if n := r.stripSeen[int32(i)]; n > 0 && r.stripLit[int32(i)] == 0 && r.stripUnknown[int32(i)] > 0 {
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
	// at is, per light, what the measurement says stops it at the look's
	// step (measure.go): atNothing where the look lit it in some sample of
	// the window, atCovered where a look above hid it in every sample,
	// atNoLight where it sent no light there.
	at []uint8
	// measured is false while no sample has measured the look as it is.
	measured bool
	// darkens is how many of its dark lights it made dark (lookMeasure).
	darkens    int
	hiddenBy   []string // names of the looks above that hide it, top first
	brightness float64
	strength   float64 // its See-through amount (the engine's opacity)
}

// noLight says, in words, why a look the measurement found dark there
// sent no light: "is at 0%" (its brightness), "is applied at 0%" (its
// strength), else "sends no light here". The words follow the measurement
// and never decide it.
func (l lookPath) noLight() string {
	switch {
	case l.brightness <= 0:
		return "is at 0%"
	case l.strength <= 0:
		return "is applied at 0%"
	}
	if l.darkens > 0 {
		return "darkens these lights"
	}
	return "sends no light here"
}

// input is the look step's input for a look on the house.
func (l lookPath) input() pathInput {
	if !l.measured {
		return pathInput{lights: l.lights, all: atUnmeasured}
	}
	return pathInput{lights: l.lights, at: l.at}
}

// notShowing is a look's amber line: set when none of its lights is known
// to show. A look not measured yet has none.
func (h *pathHouse) notShowing(l lookPath) *NotShowing {
	if len(l.lights) == 0 || !l.measured {
		return nil
	}
	if !slices.Contains(l.at, atNothing) && !slices.Contains(l.at, atNoLight) && !h.anyStripUnknown() {
		// Hidden everywhere, and every controller's lights are known: the
		// look's own step is the first cause.
		return &NotShowing{Step: stepLook, Cause: "covered", Text: "hidden under " + joinAnd(l.hiddenBy)}
	}
	if r := h.walk(l.input(), true); r.lit > 0 {
		return nil
	}
	r := h.walk(l.input(), false)
	if r.unknown > 0 && r.stopped[stepControllers] > 0 {
		// Some of its lights are on a controller that does not answer or
		// is not sent to: whether it shows is not known, and the line says
		// that, not that it is dark (review 3 of WP2, M4).
		cause := "not_answering"
		if r.causes[stepControllers]["not_answering"] == 0 {
			cause = "not_sent"
		}
		return &NotShowing{Step: stepControllers, Cause: cause, Text: h.controllerList(r, cause) + " " +
			claim.NotSentTo(cause)}
	}
	// Otherwise the first cause names it: a strip not working says so
	// ("isn't wired yet"), never that the light is dark.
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
		return claim.LimitBlack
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
func (h *pathHouse) steps(r pathResult, walked []int32, lookStep WhyStep, lookID, lookName string, brightness float64, raiseLights []int32) []WhyStep {
	lights := len(walked)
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
	// Power: what the record says the limit did to these lights (review 5
	// of WP2, M2). Without a record it is not known; it never says the
	// limit is not holding them back for want of a figure.
	p := WhyStep{Step: stepPower, Status: "fine", Title: "Power", Lights: r.stopped[stepPower]}
	pw := h.power(walked, r.stopped[stepPower])
	p.Text = pw.Text()
	if p.Lights > 0 {
		p.Status, p.Cause = "blocking", "power"
		p.Title = pw.Title()
		p.Fix = &WhyFix{Text: "Turn down other looks on the same power supply, or raise its limit in the config files.", AlsoLooks: []LookRef{}}
	} else if figs := h.u.power.figures(h.v, h.site); figs != nil && lookID != "" && h.sample != nil {
		// E3b's line, when it has one for the look: the brightness the
		// house is sent, from the same sample.
		if f, ok := figs.looks[lookID]; ok && f.held != nil {
			p.Text = f.held.Text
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
			c.Text = claim.Unreached(list, h.count(r, c.Cause) == 1)
			c.Fix = &WhyFix{Text: "Check that " + list + " " + map[bool]string{true: "has", false: "have"}[h.count(r, c.Cause) == 1] + " power and " + isAre(h.count(r, c.Cause)) + " on the network.", AlsoLooks: []LookRef{}}
		} else {
			c.Title = "Controllers: nothing is sent to " + list
			c.Text = "Glowstack isn't sending frames to " + list + "."
			c.Fix = &WhyFix{Text: "Glowstack sends to " + list + " once its output to " + map[bool]string{true: "it", false: "them"}[h.count(r, c.Cause) == 1] + " is on.", AlsoLooks: []LookRef{}}
		}
	case h.practice:
		c.Text = claim.Practice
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
			s.Fix = &WhyFix{Text: "Wire " + list + ".", AlsoLooks: []LookRef{}}
		case ConditionRepair:
			s.Title = "Strips: " + list + " " + map[bool]string{true: "needs", false: "need"}[one] + " repair"
			s.Fix = &WhyFix{Text: "Repair " + list + ".", AlsoLooks: []LookRef{}}
		default:
			s.Title = "Strips: " + list + " " + isAre(h.stripCount(r, s.Cause)) + " to be replaced"
			s.Fix = &WhyFix{Text: "Replace " + list + ".", AlsoLooks: []LookRef{}}
		}
		s.Text = fmt.Sprintf("%d of %d working.", working, len(r.stripSeen))
	default:
		s.Text = fmt.Sprintf("%d of %d working.", working, len(r.stripSeen))
	}
	out = append(out, s)
	// The house.
	// What the measurement and the strips' state say: lit, dark, or not
	// known (a controller that does not answer, or is not sent to, keeps
	// whatever it last showed; a look not measured yet).
	hs := WhyStep{Step: stepHouse, Status: "fine", Title: "The house", Lights: lights - r.lit - r.unknown}
	dark := h.darkStrips(r)
	ev := h.evidence()
	why := claim.NoSample
	switch {
	case r.stopped[stepControllers] > 0:
		why = claim.NotAnswering
		if _, c := topCause(r, stepControllers); c == "not_sent" {
			why = claim.NotSent
		}
	case r.stopped[stepStrips] > 0:
		why = claim.StripNotWorking
	}
	lit := ev.Lit(r.lit, r.unknown, lights)
	hs.Text = claim.House(lit, len(r.stripSeen), len(dark), why)
	switch {
	case lights == 0:
		hs.Status = "not_applicable"
	case r.lit == lights && ev.Known():
	case r.lit == 0 && r.unknown == lights || !ev.Known():
		hs.Status, hs.Cause = "blocking", "unknown"
	default:
		hs.Status, hs.Cause = "blocking", "dark"
		if hs.Lights == 0 {
			hs.Cause = "unknown"
		}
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
// it lights. What it lights is simulated (promise.go): the window's frames
// sent again through the whole output path with the levels the command
// leaves, the power limit worked out afresh (review 5 of WP2, M1). A look
// lights a light the raise affects when, in some of those frames, taking
// it off changes what the light is sent and what it is sent is lit; a
// look that stays hidden, black or limited to 0 is named as staying dark,
// never as lit (review 1 of WP2, S1), and one on lights that are not known
// as not known. Without a look (a strip with none on it) it says what to
// do instead.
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
	// What the command sets: its changes, on a copy of the dimmers' levels,
	// every other dimmer as it is; the promise is the output path run on
	// copies with exactly that (promise.go).
	master, zones := h.master, map[string]float64{}
	for _, ch := range rs.changes {
		if ch.Zone == "" {
			master = ch.Level
		} else {
			zones[ch.Zone] = ch.Level
		}
	}
	sims := newPromiseSims(h.u.app, h.use, master, zones)
	reasonOf := func(p int32) claim.Reason {
		s := h.stripOf(p)
		if s < 0 {
			return 0
		}
		v := h.verdict(s)
		switch {
		case v.ctl == "not_answering":
			return claim.NotAnswering
		case v.ctl == "not_sent":
			return claim.NotSent
		case v.cond != "":
			return claim.StripNotWorking
		}
		return 0
	}
	promise := claim.Simulated(app.SentFrames{}).Promise()
	if len(sims.use) > 0 {
		promise = claim.Simulated(sims.full[0]).Promise()
	}
	add := func(id, name string, l *stack.Layer) {
		sl, ok := h.u.app.Stack.Get(id)
		if !ok {
			promise.Add(id, name, false, claim.NoSample)
			return
		}
		pix, err := h.v.Engine.Pixels(&sl)
		if err != nil {
			promise.Add(id, name, false, claim.NoSample)
			return
		}
		// The lights the raise affects: a dimmer keeps them dark now, and
		// none will after.
		pix = slices.DeleteFunc(slices.Clone(pix), func(p int32) bool { return !darkNow(p) || darkAfter(p) })
		ev, lit, reason := sims.lights(id, pix, reasonOf)
		if !ev.Known() {
			reason = ev.Reason()
		}
		promise.Add(id, name, lit, reason)
		if lit && l != nil {
			f.AlsoLooks = append(f.AlsoLooks, LookRef{ID: l.ID, Name: name, Place: h.u.app.PlaceName(*l)})
		}
	}
	add(lookID, lookName, nil)
	for _, l := range rs.also {
		add(l.ID, h.u.app.LookName(l), &l)
	}
	f.promise, f.sims = promise, sims
	says := []string{promise.Text(parts, lookName)}
	f.Also = strings.Join(says, " ")
	return f
}

// evidence is the record the light path reads: the newest sample's
// capture, or unknown without one.
func (h *pathHouse) evidence() claim.Evidence {
	if h.sample == nil {
		return claim.Unknown(claim.NoSample)
	}
	return claim.Measured(h.sample.snap.capture)
}

// power is the record's claim on what the power limit did to lights: how
// many it made black (black, from the walk) and how many it held back at
// all, a scale below 1 in the newest sample's capture.
func (h *pathHouse) power(lights []int32, black int) claim.Power {
	if h.sample == nil || h.sample.snap.capture == nil {
		return claim.Unknown(claim.NoSample).Power(0, 0, len(lights))
	}
	c := h.sample.snap.capture
	held := 0
	for _, p := range lights {
		if c.Sent(p) != nil && c.Held(p) {
			held++
		}
	}
	return claim.Measured(c).Power(black, held, len(lights))
}

// anyStripUnknown reports whether some strip's lights are not known (its
// controller does not answer or is not sent to).
func (h *pathHouse) anyStripUnknown() bool {
	for i := range h.site.Strips {
		if h.verdict(int32(i)).unknown() {
			return true
		}
	}
	return false
}

// stripOf is light p's strip, or -1.
func (h *pathHouse) stripOf(p int32) int32 {
	if p < 0 || int(p) >= len(h.x.strip) {
		return -1
	}
	return h.x.strip[p]
}
