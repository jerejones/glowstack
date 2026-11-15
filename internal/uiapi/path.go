// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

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
	// answered is when each controller (by id) last answered a check, from
	// the same health the strips' Answers come from (FX1b, P12).
	answered map[string]time.Time
	// win is the record's window of samples (claim); use are the samples
	// it reads: those that drew the stack as it is, else the newest.
	// powerDark marks the lights no sample of use sent lit and some sample
	// shows the power limit made black.
	win       claim.Window
	use       claim.Window
	powerDark []bool
	// ver is the house's version when the reading began; levels and now
	// its dimmers and stack (top first), read after it.
	ver      app.HouseVersion
	levels   app.Brightness
	now      []stack.Layer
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
	// The version first: everything read after it is of that version or
	// later; the record is read at it, and a fix carries it.
	h.ver = u.app.HouseVersion()
	b := u.app.Brightness()
	h.levels, h.now = b, u.app.Stack.List()
	h.master = b.Master
	for _, z := range g.view.Config.Zones {
		if lvl, ok := b.Zones[z.ID]; ok && lvl == 0 {
			h.zones = append(h.zones, zoneAt{id: z.ID, lights: g.lights.zoneLights[z.ID]})
		}
	}
	h.strips = u.strips().Strips
	h.answered = u.lastAnswered()
	h.win = u.measured.Window(g.view.Gen)
	// The samples drawn at this version, and only those: before the first
	// after a change there are none, and what the lights do is not known
	// (decision 20).
	h.use = h.win.At(h.ver)
	if len(h.use) > 0 {
		// Per light over the window: stopped by the power limit if no
		// sample sent it lit and some sample shows the limit made it black.
		h.powerDark = u.measured.PowerDark(h.use)
	}
	return h
}

// What stops a light at the look's step (the record's, claim.At…).
const (
	atNothing    = claim.AtLit
	atCovered    = claim.AtCovered
	atNoLight    = claim.AtNoLight
	atNoLook     = claim.AtNoLook
	atUnmeasured = claim.AtUnmeasured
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
		stripDark, stripUnknown, cantLight := v.dark(), v.unknown(), v.cond != ""
		if quick && (stripDark || stripUnknown) {
			i = j // none of the run is known to show
			continue
		}
		var atLook [len(lookCauses)]int
		zoned, lit, unknown, powered := 0, 0, 0, 0
		for k := i; k < j; k++ {
			// A light on a strip that cannot light (not wired, to be repaired or
			// replaced) is stopped by that fact about the house, and by nothing
			// chosen: no look over it, no dimmer, no power limit is its cause,
			// so no step advises a change the app knows cannot light it (FX1,
			// D6). A controller that does not answer is not such a fact: it
			// keeps what it last showed, and what is sent to it still counts.
			if cantLight {
				unknown++
				continue
			}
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
		if h.master == 0 && !cantLight {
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

// stripsOf are the strips with lights here that the record has all dark
// (dark), and those none of whose lights it has lit and some of which are
// not known (unknown), in the site document's order.
func (h *pathHouse) stripsOf(walked []int32, l claim.Lights) (dark, unknown []string) {
	type count struct{ dark, unknown, n int32 }
	per := make([]count, len(h.site.Strips))
	for k, p := range walked {
		s := h.stripOf(p)
		if s < 0 {
			continue
		}
		c := &per[s]
		c.n++
		switch {
		case l.DarkAt(k):
			c.dark++
		case !l.LitAt(k):
			c.unknown++
		}
	}
	dark, unknown = []string{}, []string{}
	for i, c := range per {
		switch {
		case c.n == 0:
		case c.dark == c.n:
			dark = append(dark, h.site.Strips[i].ID)
		case c.unknown > 0 && c.dark+c.unknown == c.n:
			unknown = append(unknown, h.site.Strips[i].ID)
		}
	}
	return dark, unknown
}

// reasonOf is why what light p shows is not known, from its strip: its
// controller not answering or not sent to, or the strip not working; 0
// when it is known.
func (h *pathHouse) reasonOf(p int32) claim.Reason {
	s := h.stripOf(p)
	if s < 0 {
		return 0
	}
	v := h.verdict(s)
	// A strip that cannot light is that fact before anything its controller does (FX1, D6; WP21): its lights stay
	// dark, and are never "not known" because a controller that would feed them is silent.
	switch {
	case v.cond != "":
		return claim.StripNotWorking
	case v.ctl == "not_answering":
		return claim.NotAnswering
	case v.ctl == "not_sent":
		return claim.NotSent
	}
	return 0
}

// factFirst orders the confirmed causes for the first cause: a fact about the house (strips not working, the power
// limit) before a choice (the look, the dimmers), so a tie goes to the fact (FX1, D6). Controllers that do not answer
// are not among them: what their lights show is not known, and a confirmed cause leads what is not known (FX1, D11).
var factFirst = []string{stepStrips, stepPower, stepLook, stepDimmers}

// firstCause is the confirmed step that stops the most lights, a fact before a choice on a tie (FX1c, PT14: a small
// covered part led over strips not wired that explain most of the dark), and its commonest cause; with none, the
// controllers that do not answer. The light path keeps its six steps in their order; this is what is said first, and
// which step is marked as the break.
func (r pathResult) firstCause() (step, cause string) {
	most := 0
	for _, s := range factFirst {
		if r.stopped[s] > most {
			most, step = r.stopped[s], s
		}
	}
	if step == "" && r.stopped[stepControllers] > 0 {
		step = stepControllers
	}
	if step == "" {
		return "", ""
	}
	best := 0
	for c, n := range r.causes[step] {
		if n > best || n == best && c < cause {
			best, cause = n, c
		}
	}
	return step, cause
}

// lookPath is what the light path needs of a look on the house.
type lookPath struct {
	id, name, place string
	lights          []int32
	// rec is the record's entry for the look (claim.LookRecord): per
	// light, whether it lit it, a look above hid it, or it sent no light;
	// ver the house version it was read at.
	rec        claim.LookRecord
	ver        app.HouseVersion
	hiddenBy   []string // names of the looks above that hide it, top first
	hidLights  []int    // how many of its lights each of hiddenBy hid
	brightness float64
	strength   float64 // its See-through amount (the engine's opacity)
}

// at is the looks as an answer made at the house version of h may use
// them: one read at another version (the house changed between the two
// readings) has its record set aside, so it is not known, for every part
// of the answer (review 8 of WP2, M1: one decision per answer).
func (h *pathHouse) at(paths []lookPath) []lookPath {
	out := slices.Clone(paths)
	for i := range out {
		if out[i].ver != h.ver {
			out[i].rec, out[i].hiddenBy, out[i].hidLights, out[i].ver = claim.LookRecord{}, nil, nil, h.ver
		}
	}
	return out
}

// measured reports whether a sample has measured the look as it is.
func (l lookPath) measured() bool { return l.rec.OK() }

// noLight says, in words, why a look the record found dark there sent no
// light, over all of its lights (claim.NoLightShort).
func (l lookPath) noLight() string { return l.noLightOn(l.rec.All()) }

// noLightOn is noLight over a selection of its lights (a strip's).
func (l lookPath) noLightOn(sel []int) string {
	return claim.NoLightShort(l.rec.Contribution(sel), l.brightness, l.strength)
}

// input is the look step's input for a look on the house.
func (l lookPath) input() pathInput {
	if !l.measured() {
		return pathInput{lights: l.lights, all: atUnmeasured}
	}
	return pathInput{lights: l.lights, at: l.rec.Ats()}
}

// lit is the record's claim of what the look lit.
func (h *pathHouse) lit(l lookPath) claim.Lights {
	if !l.rec.OK() {
		// Not measured at this version: every light of it not known.
		r := claim.NoSample
		if h.win.Newest() != nil {
			r = claim.Changed
		}
		return claim.Unknown(r, len(l.lights))
	}
	return claim.Measured(l.rec, h.ver, h.reasonOf)
}

// notShowing is a look's amber line: set when none of its lights is known
// to show. A look not measured yet has none.
func (h *pathHouse) notShowing(l lookPath) *NotShowing {
	if len(l.lights) == 0 || !l.measured() {
		return nil
	}
	if l.rec.Covered() == l.rec.Len() && !h.someUnknown(l.lights) {
		// Hidden everywhere, and what each of its strips shows is known
		// (none cannot light, every controller answers): the look's own step
		// is the first cause. Otherwise the walk says, and a strip that
		// cannot light comes before any look over it (FX1, D6).
		return &NotShowing{Step: stepLook, Cause: "covered", Text: claim.CoveredShort(l.rec, l.under())}
	}
	// Until a sample of the house as it is, nothing is said (never that
	// it is dark).
	lit := h.lit(l)
	if lit.Lit() > 0 {
		return nil
	}
	// Covered wherever its strips can light (WP21, F2): every light of it on a strip that can light is hidden by a
	// look above, so that is why it shows nothing, whatever the rest's strips are; those lights are dark for their
	// strips (FX1, D6) and are said after it. "No working strip shows it" is never "no working strip has it".
	if t, ok := h.coveredWhereItCanLight(l); ok {
		return &NotShowing{Step: stepLook, Cause: "covered", Text: t}
	}
	if !lit.Known() {
		return nil
	}
	r := h.walk(l.input(), false)
	// Only a light on a strip that can light is not known for its silent controller: one on a strip that cannot is
	// dark for that (WP21), and the controller is not its cause.
	if r.unknown > 0 && r.stopped[stepControllers] > 0 && h.silentWhereItCanLight(l.lights) {
		// Some of its lights are on a controller that does not answer or
		// is not sent to: whether it shows is not known, and the line says
		// that, not that it is dark (review 3 of WP2, M4).
		cause := "not_answering"
		if r.causes[stepControllers]["not_answering"] == 0 {
			cause = "not_sent"
		}
		why := claim.NotAnswering
		if cause == "not_sent" {
			why = claim.NotSent
		}
		return &NotShowing{Step: stepControllers, Cause: cause, Text: h.controllerList(r, cause) + " " +
			claim.NotSentTo(why)}
	}
	// Otherwise the first cause names it: a strip not working says so
	// ("isn't wired yet"), never that the light is dark.
	step, cause := r.firstCause()
	return &NotShowing{Step: step, Cause: cause, Text: h.shortText(l, r, step, cause, l.lights)}
}

// coveredWhereItCanLight is the amber line for a look hidden by looks above on every light of it whose strip can
// light (WP21, F2), with the rest, on strips that cannot light, named after it; ok is false when some light of it on
// a strip that can light is not covered (or none is on one: then its strips are the cause).
func (h *pathHouse) coveredWhereItCanLight(l lookPath) (string, bool) {
	can, covered, notWired, cannot := 0, 0, 0, 0
	for k, p := range l.lights {
		s := h.stripOf(p)
		if s >= 0 && h.verdict(s).cond != "" {
			cannot++
			if h.verdict(s).cond == ConditionNotWired {
				notWired++
			}
			continue
		}
		if s >= 0 && h.verdict(s).ctl != "" {
			// A silent controller keeps what it last showed, which may be this look: not known, covered or not.
			return "", false
		}
		can++
		if l.rec.At(k) == atCovered {
			covered++
		}
	}
	if can == 0 || covered < can {
		return "", false
	}
	return claim.CoveredWhereItCanLight(l.under(), cannot, notWired), true
}

// silentWhereItCanLight reports whether any of lights is on a strip that can light whose controller does not answer
// or is not sent to.
func (h *pathHouse) silentWhereItCanLight(lights []int32) bool {
	for _, p := range lights {
		if s := h.stripOf(p); s >= 0 {
			if v := h.verdict(s); v.cond == "" && v.ctl != "" {
				return true
			}
		}
	}
	return false
}

// cantLight is a look's part that cannot show for a fact about the house
// (FX1, D27): its lights on strips that cannot light, else on controllers
// that do not answer or are not sent to, with the commonest cause in a
// line. Nil when there is none.
func (h *pathHouse) cantLight(l lookPath) *NotShowing {
	if len(l.lights) == 0 || !h.someUnknown(l.lights) {
		return nil
	}
	r := h.walk(l.input(), false)
	for _, step := range []string{stepStrips, stepControllers} {
		if r.stopped[step] > 0 {
			_, cause := topCause(r, step)
			return &NotShowing{Step: step, Cause: cause, Text: capFirst(h.shortText(l, r, step, cause, l.lights)), Lights: r.stopped[step]}
		}
	}
	return nil
}

// shortText is the amber line for the first cause: what follows "Not
// showing: " on a card.
func (h *pathHouse) shortText(l lookPath, r pathResult, step, cause string, lights []int32) string {
	switch cause {
	case "covered":
		return claim.CoveredShort(l.rec, l.under())
	case "no_light":
		return l.name + " " + l.noLight()
	case "house_dimmer":
		return "the whole house is at 0%"
	case "zone_dimmer":
		return h.zoneList(r) + " " + isAre(len(r.zonesDark)) + " at 0%"
	case "power":
		if t := h.power(lights).Short(); t != "" {
			return t
		}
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
		return claim.Count(len(names)) + " " + things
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
func (h *pathHouse) steps(r pathResult, walked []int32, lit claim.Lights, lookStep WhyStep, lookID, lookName string, brightness float64, raiseLights []int32) []WhyStep {
	if lookStep.Lights == 0 {
		lookStep.Lights = r.stopped[stepLook] // how many lights the look step stops, as each step says (FX1c, PT14)
	}
	out := []WhyStep{lookStep}
	// Dimmers.
	d := WhyStep{Step: stepDimmers, Status: "fine", Title: "Dimmers", Lights: r.stopped[stepDimmers]}
	look := ""
	if brightness >= 0 {
		look = percentText(brightness)
	}
	b := h.u.app.Brightness()
	var zones []zoneFactor
	for _, z := range h.v.Config.Zones {
		if zl := h.x.zoneLights[z.ID]; len(zl) > 0 && h.touches(r, zl) {
			zones = append(zones, zoneFactor{name: h.u.app.PlaceWord(z.Area), level: percentText(b.Zones[z.ID])})
		}
	}
	d.Text = dimmerFactors(look, zones, percentText(h.master))
	if d.Lights > 0 {
		d.Status = "blocking"
		_, d.Cause = topCause(r, stepDimmers)
		if d.Cause == "house_dimmer" {
			d.Title = "Dimmers: the whole house is at 0%"
		} else {
			d.Title = "Dimmers: " + h.zoneList(r) + " " + isAre(len(r.zonesDark)) + " at 0%"
		}
		d.Fix = h.raiseFix(raiseLights, lookID)
	} else {
		// A dimmer over these lights under 100% and above 0 lowers them: not "Fine" (FX1c, PT15). The step says which
		// and to what, in a tone that is neither the break nor a fault (cause "lowered" on a fine step).
		var lowered []string
		for _, z := range h.v.Config.Zones {
			if zl := h.x.zoneLights[z.ID]; len(zl) > 0 && h.touches(r, zl) && b.Zones[z.ID] < 1 {
				lowered = append(lowered, h.u.app.PlaceWord(z.Area)+" at "+percentText(b.Zones[z.ID]))
			}
		}
		if h.master < 1 {
			lowered = append(lowered, "the whole house at "+percentText(h.master))
		}
		if len(lowered) > 0 {
			d.Cause = "lowered"
			d.Title = "Dimmers: " + capFirst(joinAnd(lowered))
		}
	}
	out = append(out, d)
	// Power: what the record says the limit did to these lights (review 5
	// of WP2, M2). Without a record it is not known; it never says the
	// limit is not holding them back for want of a figure.
	p := WhyStep{Step: stepPower, Status: "fine", Title: "Power", Lights: r.stopped[stepPower]}
	pw := h.power(walked)
	p.Text = pw.Text()
	if !pw.Known() && p.Lights == 0 {
		p.Status = "not_checked" // no sample to say it is fine (FX1, D4)
	}
	if p.Lights > 0 {
		p.Status, p.Cause = "blocking", "power"
		p.Title = cmp.Or(pw.Title(), p.Title)
		p.Fix = &WhyFix{Text: "Turn down other looks on the same power supply, or ask whoever set up the lights to raise its limit.", AlsoLooks: []LookRef{}}
	} else if figs := h.u.power.figures(h.v, h.site); figs != nil && lookID != "" && len(h.use) > 0 {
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
		// Each controller from the one source every light path reads (the strips' health), answering ones with when
		// they last answered, so one controller reads the same through a look, a place and a strip (FX1b, P12).
		var yes, unchecked []string
		var oldest time.Time
		for i, ct := range h.site.Controllers {
			if !r.ctl[i] {
				continue
			}
			if h.controllerChecked(i) {
				yes = append(yes, ct.Name)
				if t, ok := h.answered[ct.ID]; ok && (oldest.IsZero() || t.Before(oldest)) {
					oldest = t
				}
			} else {
				unchecked = append(unchecked, ct.Name)
			}
		}
		var parts []string
		if len(yes) > 0 {
			parts = append(parts, listOf(yes, "controllers")+" "+map[bool]string{true: "is", false: "are"}[len(yes) == 1]+" answering"+h.whenAnswered(oldest)+".")
		}
		if len(unchecked) > 0 {
			// Fine only when measured fine: a controller not checked yet is its own state, never a tick (FX1, D4), said
			// in a household's words: not measured, whether it is what stops the light, and that nothing is to be done
			// (FX1b, P31; decision 20: no guess of what a check would find).
			c.Status = "not_checked"
			one := len(unchecked) == 1
			parts = append(parts, listOf(unchecked, "controllers")+": not checked yet. Glowstack hasn't heard from "+map[bool]string{true: "it", false: "them"}[one]+" since it started, so whether "+map[bool]string{true: "its", false: "their"}[one]+" lights show is not known.")
			if r.stopped[stepLook]+r.stopped[stepDimmers]+r.stopped[stepPower]+r.stopped[stepStrips] > 0 {
				parts = append(parts, "That isn't what stops the light here.")
			}
			parts = append(parts, "There is nothing to do: Glowstack checks by itself.")
		}
		c.Text = strings.Join(parts, " ")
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
			s.Fix = &WhyFix{Text: "Have " + list + " connected.", AlsoLooks: []LookRef{}}
		case ConditionRepair:
			s.Title = "Strips: " + list + " " + map[bool]string{true: "needs", false: "need"}[one] + " repair"
			s.Fix = &WhyFix{Text: "Have " + list + " repaired.", AlsoLooks: []LookRef{}}
		default:
			s.Title = "Strips: " + list + " " + isAre(h.stripCount(r, s.Cause)) + " to be replaced"
			s.Fix = &WhyFix{Text: "Have " + list + " replaced.", AlsoLooks: []LookRef{}}
		}
		s.Text = fmt.Sprintf("%s of %s working.", claim.Count(working), claim.Count(len(r.stripSeen)))
	default:
		s.Text = fmt.Sprintf("%s of %s working.", claim.Count(working), claim.Count(len(r.stripSeen)))
	}
	out = append(out, s)
	// The house.
	// What the measurement and the strips' state say: lit, dark, or not
	// known (a controller that does not answer, or is not sent to, keeps
	// whatever it last showed; a look not measured yet).
	out = append(out, h.houseStep(r, walked, lit, nil))
	return out
}

// houseStep is the light path's last step: what the house shows at the
// walked lights. covered, when not nil, marks the lights a look's record has
// under the looks above it that the house shows lit (WP21, F2): the house
// shows those looks there, so they are not counted as dark.
func (h *pathHouse) houseStep(r pathResult, walked []int32, lit claim.Lights, covered []bool) WhyStep {
	lights := len(walked)
	n := 0
	for k, c := range covered {
		if c && lit.DarkAt(k) {
			n++
		}
	}
	hs := WhyStep{Step: stepHouse, Status: "fine", Title: "The house", Lights: lit.Dark() - n}
	dark, _ := h.stripsOf(walked, lit)
	if n > 0 {
		// The strips outlined are where the look lights nothing, some of them showing the looks above it: the
		// house's line names no strips then, so it never calls them dark.
		dark = nil
	}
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
	hs.Text = claim.HouseUnder(lit, len(r.stripSeen), len(dark), n, why)
	switch {
	case lights == 0:
		hs.Status = "not_applicable"
	case lit.Known() && lit.Lit()+n == lights:
	case !lit.Known() || lit.Lit() == 0 && lit.NotKnown() == lights:
		hs.Status, hs.Cause = "blocking", "unknown"
	default:
		hs.Status, hs.Cause = "blocking", "dark"
		if hs.Lights == 0 {
			hs.Cause = "unknown"
		}
	}
	return hs
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return claim.Count(n) + " " + many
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

// raiseFix is the dimmer step's fix: dimmer.raise for the look, in words
// that say exactly what it sets ("Raise Porch to 40%") and which other
// looks are on the dimmers it raises ("Also on Porch: Hearth glow."), as
// a fact about where they are, never a claim that they will be lit
// (decision 20). After the fix the light path reads what is lit from the
// record, and names the next step that blocks. The fix carries the
// house's version, and the command refuses if the house has moved since
// (decision 19). Without a look (a strip with none on it) it says what to
// do instead.
func (h *pathHouse) raiseFix(lights []int32, lookID string) *WhyFix {
	if lookID == "" {
		return &WhyFix{Text: "Raise the dimmer that is at 0%.", AlsoLooks: []LookRef{}}
	}
	rs := h.u.raiseFor(liveView{h.u.app}, lights, lookID)
	f := &WhyFix{Command: "dimmer.raise", Look: lookID, Version: h.ver.String()}
	f.Text, f.Also, f.AlsoLooks = h.u.raiseWords(rs)
	f.Text = "Raise " + f.Text
	// What the press sets, exactly, each dimmer from its level now (WP4's
	// raises): the phone sends these as dimmer.set, so what changes is what
	// was shown. A fact about the dimmers, not a claim about light (decision 20).
	for _, ch := range rs.changes {
		f.Raises = append(f.Raises, RaisedDimmer{Zone: ch.Zone, Name: h.u.dimmerName(ch.Zone), From: liveView{h.u.app}.Level(ch.Zone), To: ch.Level})
	}
	return f
}

// power is the record's claim on what the power limit did to lights
// (claim.MeasuredPower): those not under a dimmer at 0%, which the
// dimmers' step stops first.
func (h *pathHouse) power(lights []int32) claim.Power {
	var on []int32
	for _, p := range lights {
		if !h.dimmedOff(p) {
			on = append(on, p)
		}
	}
	if len(h.use) == 0 {
		return claim.UnknownPower(claim.NoSample, len(on))
	}
	return claim.MeasuredPower(h.use, h.ver, on)
}

// dimmedOff reports whether a dimmer at 0% is on light p.
func (h *pathHouse) dimmedOff(p int32) bool {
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

// someUnknown reports whether some of these lights (sorted) are on a strip
// whose lights are not known: it cannot light, or its controller does not
// answer or is not sent to.
func (h *pathHouse) someUnknown(lights []int32) bool {
	for i := 0; i < len(lights); {
		s := h.stripOf(lights[i])
		if s < 0 {
			i++
			continue
		}
		if h.verdict(s).unknown() {
			return true
		}
		last := h.site.Strips[s].Last
		i += sort.Search(len(lights)-i, func(k int) bool { return lights[i+k] > last })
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

// controllerChecked reports whether every strip of controller i on the
// site has an answer from it (Answers is set).
func (h *pathHouse) controllerChecked(i int) bool {
	for k, st := range h.site.Strips {
		if st.Controller == i && k < len(h.strips) && h.strips[k].Answers == nil {
			return false
		}
	}
	return true
}

// whenAnswered says when an answer was measured, after "is answering": " (it answered 12 s ago)"; "" when not known.
func (h *pathHouse) whenAnswered(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	d := h.u.app.Clock.Now().Sub(t)
	switch {
	case d < 5*time.Second:
		return " (it answered just now)"
	case d < time.Minute:
		return " (it answered " + claim.Count(int(d.Seconds())) + " s ago)"
	}
	return " (it answered " + claim.Count(int(d.Minutes())) + " min ago)"
}

// zoneFactor is one zone's dimmer, as the dimmer step names it.
type zoneFactor struct{ name, level string }

// dimmerFactors writes what acts on the lights asked about at the dimmer
// step: the look's level (empty for none), each zone's dimmer, the whole
// house's. Lights in one zone (or none) read as one product. Lights in
// several zones never read as one chain across them (FX2, S44), and never
// as a paragraph of sums (FX2b, SB21): when every zone has the same level,
// one sentence says so; otherwise the factors they share, then one line a
// zone (a small labeled list, each on its own line), the zones at 100%
// said together.
func dimmerFactors(look string, zones []zoneFactor, house string) string {
	chain := func(zone string) string {
		var f []string
		if look != "" {
			f = append(f, "Look "+look)
		}
		if zone != "" {
			f = append(f, zone)
		}
		return strings.Join(append(f, "Whole house "+house), " × ")
	}
	if len(zones) <= 1 {
		z := ""
		if len(zones) == 1 {
			z = zones[0].name + " " + zones[0].level
		}
		return chain(z) + "."
	}
	names := make([]string, len(zones))
	same := true
	for i := range zones {
		names[i] = zones[i].name
		same = same && zones[i].level == zones[0].level
	}
	if same {
		return chain(joinAnd(names)+" "+zones[0].level+" each") + "."
	}
	lines := []string{chain("its zone") + ":"}
	var full []string
	for _, z := range zones {
		if z.level == "100%" {
			full = append(full, z.name)
			continue
		}
		lines = append(lines, z.name+" "+z.level)
	}
	if len(full) > 0 {
		lines = append(lines, joinAnd(full)+" 100%")
	}
	return strings.Join(lines, "\n")
}

// inPlaces is the share of a look's lights under which a look above it is
// named only "in places": less than a tenth (FX1c, PT27).
const inPlaces = 10

// underWords names the looks above that hide a look (names, top first;
// lights, how many of its `of` lights each hid): those that hide a tenth
// of it or more as what it is under, and the rest after them "in places"
// (FX1c, PT27: a look over a small part of it is not named as hiding it).
// With none at a tenth, every one is named.
func underWords(names []string, lights []int, of int) string {
	var most, few []string
	for i, n := range names {
		if i < len(lights) && of > 0 && lights[i]*inPlaces < of {
			few = append(few, n)
		} else {
			most = append(most, n)
		}
	}
	if len(most) == 0 || len(few) == 0 {
		return joinAnd(names)
	}
	return joinAnd(most) + ", and in places under " + joinAnd(few)
}

// under is underWords for the look's own lights.
func (l lookPath) under() string {
	return underWords(l.hiddenBy, l.hidLights, len(l.lights))
}

// zoneClaims are each zone's claim (HouseZone; FX1c, review 1, M1): for
// each look on the house with lights in the zone, the record over those
// lights counted as the light path counts them (claim.Measured, with the
// path's reasons for a light that is not known), so a look on strips that
// cannot light, under a dimmer at 0%, or sending black there is not said
// to show; one whose lights there are not measured is not known.
// zoneMemo keeps the zones' claims for the measurement they were worked out from.
type zoneMemo struct {
	mu  sync.Mutex
	key string
	val []HouseZone
}

// zoneKey is everything the zones' claims are worked out from: the site (its generation's), the house's version,
// the samples read, what each strip's condition and answer say of its lights (reasonOf), and the looks with their
// lights. Equal keys, equal claims.
func (h *pathHouse) zoneKey(site *Site, looks []lookPath) string {
	var b strings.Builder
	sep := func(parts ...string) {
		for _, p := range parts {
			b.WriteString(p)
			b.WriteByte('|')
		}
	}
	sep(fmt.Sprintf("%p", site), h.ver.String(), strconv.FormatBool(h.practice), strconv.Itoa(len(h.win)))
	if n := len(h.win); n > 0 {
		sep(fmt.Sprintf("%p", h.win[0]), fmt.Sprintf("%p", h.win[n-1]))
	}
	for _, st := range h.strips {
		a := "-"
		if st.Answers != nil {
			a = strconv.FormatBool(*st.Answers)
		}
		sep(st.Condition, a, strconv.FormatBool(st.Sending))
	}
	for _, l := range looks {
		sep(l.id, strconv.Itoa(len(l.lights)), strconv.FormatBool(l.rec.OK()), l.ver.String())
	}
	return b.String()
}

func (h *pathHouse) zoneClaims(site *Site, looks []lookPath) []HouseZone {
	key := h.zoneKey(site, looks)
	m := &h.u.zoneMemo
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.key == key && m.val != nil {
		return slices.Clone(m.val)
	}
	out := h.zoneClaimsOf(site, looks)
	m.key, m.val = key, slices.Clone(out)
	return out
}

// zoneClaimsOf works the zones' claims out (zoneClaims keeps them for their measurement).
func (h *pathHouse) zoneClaimsOf(site *Site, looks []lookPath) []HouseZone {
	out := make([]HouseZone, len(site.Zones))
	for i, z := range site.Zones {
		out[i].Zone = z.ID
	}
	looks = h.at(looks)
	// Each look's lights sorted into its zones in one pass (the light index's zoneOf, built once per site), by their
	// index in the look's, as Among gives them.
	sel := make([][]int, len(site.Zones))
	for _, l := range looks {
		for i := range sel {
			sel[i] = sel[i][:0]
		}
		for k, p := range l.lights {
			if p < 0 || int(p) >= len(h.x.zoneOf) {
				continue
			}
			for _, zi := range h.x.zoneOf[p] {
				if int(zi) < len(sel) {
					sel[zi] = append(sel[zi], k)
				}
			}
		}
		for i, in := range sel {
			if len(in) == 0 {
				continue
			}
			hz := &out[i]
			hz.On++
			if !l.rec.OK() {
				hz.NotKnown++
				continue
			}
			c := claim.Measured(l.rec.Sub(in), h.ver, h.reasonOf)
			switch {
			case c.Lit() > 0:
				hz.Showing++
			case !c.Known() || c.Unmeasured() > 0:
				hz.NotKnown++
			}
		}
	}
	return out
}
