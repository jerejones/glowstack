// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

// why is GET /api/ui/v1/why?look=ID or ?strip=ID: the light path for a
// look on the house or for a strip (path.go). It reads the house as it is
// and changes nothing.
func (u *ui) why(w http.ResponseWriter, r *http.Request) {
	g := u.forGen(w, r)
	if g == nil {
		return
	}
	q := r.URL.Query()
	look, strip, place, light := q.Get("look"), q.Get("strip"), q.Get("place"), q.Get("light")
	asked := 0
	for _, x := range []string{look, strip, place, light} {
		if x != "" {
			asked++
		}
	}
	var out Why
	var ok bool
	switch {
	case asked > 1:
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "Ask about one look, strip, place or light at a time."})
		return
	case place != "":
		out, ok = u.whyPlace(g, place)
		if !ok {
			writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no place " + strconv.Quote(place) + "."})
			return
		}
	case light != "":
		p, err := strconv.Atoi(light)
		if err == nil {
			out, ok = u.whyLight(g, p)
		}
		if !ok {
			writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no light " + strconv.Quote(light) + "."})
			return
		}
	case look != "":
		out, ok = u.whyLook(g, look)
		if !ok {
			writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no look " + strconv.Quote(look) + " on the house."})
			return
		}
	case strip != "":
		out, ok = u.whyStrip(g, strip)
		if !ok {
			writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no strip " + strconv.Quote(strip) + "."})
			return
		}
	default:
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "Say which look (look=), strip (strip=), place (place=) or light (light=) to ask about."})
		return
	}
	b, _ := json.Marshal(out)
	writeRaw(w, b)
}

// whyLook is the light path of a look on the house.
func (u *ui) whyLook(g *genData, id string) (Why, bool) {
	h, paths := u.houseDetail()
	return u.whyLookIn(g, h, paths, id)
}

// whyLookIn is whyLook on the house as houseDetail read it.
func (u *ui) whyLookIn(g *genData, h House, paths []lookPath, id string) (Why, bool) {
	i := slices.IndexFunc(h.Looks, func(l HouseLook) bool { return l.ID == id })
	if i < 0 {
		return Why{}, false
	}
	path := u.pathNow(g)
	paths = path.at(paths)
	hl, lp := h.Looks[i], paths[i]
	path.looks = paths
	res := path.walk(lp.input(), false)
	step := WhyStep{Step: stepLook, Status: "fine", Title: "The look", Lights: res.stopped[stepLook]}
	step.Text = hl.Name + " is on " + hl.Place.Name + "."
	switch _, cause := topCause(res, stepLook); {
	case !lp.measured():
		step.Status = "not_checked"
		step.Text += " It was put on or changed a moment ago and has not been measured yet."
	case step.Lights == 0:
		if len(lp.hiddenBy) == 0 {
			step.Text += " Nothing is over it."
			if t := claim.SameAsUnder(sameShown(lp, path.lit(lp)), path.lit(lp).Lit()); t != "" {
				step.Text += " " + t
			}
		} else if lp.rec.Covered() > 0 {
			// Over lights that cannot light: where the other looks are, as a fact, and no
			// advice to take them off, which cannot light it (FX1, D6).
			step.Status = "not_applicable"
			step.Text += " " + capFirst(joinAnd(lp.hiddenBy)) + " " + isAre(len(lp.hiddenBy)) + " on top of it there."
		}
	case cause == "no_light":
		step.Status, step.Cause = "blocking", cause
		step.Title = "The look: " + hl.Name + " " + lp.noLight()
		step.Text += " " + claim.NoLight(lp.rec.Contribution(lp.rec.All()))
		step.Fix = &WhyFix{Text: noLightFix(lp), AlsoLooks: []LookRef{}}
	default:
		step.Status, step.Cause = "blocking", "covered"
		over := joinAnd(lp.hiddenBy)
		step.Title = "The look: " + claim.CoveredShort(lp.rec, lp.under())
		step.Text += " " + claim.Covers(lp.rec, over, len(lp.hiddenBy))
		step.Fix = &WhyFix{Text: "Take " + over + " off there, or put " + hl.Name + " on again on top.", AlsoLooks: []LookRef{}}
	}
	// The lights it lit, dark and not known: the record's claim.
	lit := path.lit(lp)
	out := Why{Gen: g.view.Gen, Version: path.ver.String(), Kind: "look", ID: hl.ID, Name: hl.Name, Lights: len(lp.lights), Lit: lit.Lit(), Looks: []WhyLook{}}
	out.Steps = path.steps(res, lp.lights, lit, step, hl.ID, hl.Name, lp.brightness, lp.lights)
	// Its lights under the looks above it that the house shows lit, lit by those looks (WP21, F2): the house step
	// does not count them as dark. Each rests on two facts: the output stage sent the light lit in a sample of the
	// house at this version, after the dimmers and the power limit (Window.LitAt; not the light before the dimmers,
	// which a house dimmed to 0% still has: WP21 review 1, M3), and the look's own claim has it measured dark on a strip
	// that can light and a controller that answers (lit.DarkAt, below and in houseStep). Under a look that lights
	// nothing there, a dimmer at 0% or anything else that sends it dark, it stays dark.
	var covered []bool
	if lp.measured() && lp.rec.Covered() > 0 && u.health.Sampling() {
		if sent := u.measured.Window(g.view.Gen).LitAt(path.ver); sent != nil {
			covered = make([]bool, len(lp.lights))
			for k, p := range lp.lights {
				covered[k] = lp.rec.At(k) == atCovered && p >= 0 && int(p) < len(sent) && sent[p]
			}
			out.Steps[len(out.Steps)-1] = path.houseStep(res, lp.lights, lit, covered)
		}
	}
	out.First = firstBlocking(out.Steps)
	out.DarkStrips, out.UnknownStrips = path.stripsOf(lp.lights, lit)
	out.Unknown = lit.NotKnown()
	shown := 0
	for k, c := range covered {
		if c && lit.DarkAt(k) {
			shown++
		}
	}
	out.Shows, out.Says = claim.Kind(lit), claim.SummaryUnder(lit, shown, blockingSteps(out.Steps), firstTitle(out), true, firstConfirmed(out))
	// Covered wherever its strips can light (WP21, F2): the house's line says so, and the light path agrees: the look
	// is the step marked first, and the summary is that line, never the strips that stop more of its lights.
	if ns := hl.NotShowing; ns != nil && ns.Step == stepLook && ns.Cause == "covered" {
		if k := slices.IndexFunc(out.Steps, func(s WhyStep) bool { return s.Step == stepLook && s.Status == "blocking" }); k >= 0 {
			out.First = k
			out.Says = claim.CoveredSays(ns.Text)
		}
	}
	return out, true
}

// whyStrip is the light path of a strip: on each of its lights, the
// topmost look that has it is the one asked about there.
func (u *ui) whyStrip(g *genData, id string) (Why, bool) {
	id = strings.TrimPrefix(id, "run:")
	si := slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == id })
	if si < 0 {
		return Why{}, false
	}
	h, paths := u.houseDetail()
	return u.whyStripIn(g, h, paths, si)
}

// whyStripIn is whyStrip, for the strip at index si, on the house as
// houseDetail read it.
func (u *ui) whyStripIn(g *genData, h House, paths []lookPath, si int) (Why, bool) {
	st := g.site.Strips[si]
	var lights []int32
	for p := st.First; p <= st.Last; p++ {
		lights = append(lights, p)
	}
	return u.whySelIn(g, h, paths, "strip", st.ID, st.Name, lights), true
}

// whyPlace is the light path of a place: its lights exactly, as the site
// document's spans list them (part of a strip included).
func (u *ui) whyPlace(g *genData, id string) (Why, bool) {
	pi := slices.IndexFunc(g.site.Places, func(p Place) bool { return p.ID == id })
	if pi < 0 {
		return Why{}, false
	}
	pl := g.site.Places[pi]
	var lights []int32
	for _, sp := range pl.Spans {
		for p := sp[0]; p <= sp[1]; p++ {
			lights = append(lights, p)
		}
	}
	slices.Sort(lights)
	lights = slices.Compact(lights)
	h, paths := u.houseDetail()
	return u.whySelIn(g, h, paths, "place", pl.ID, pl.Name, lights), true
}

// whyLight is the light path of one light, by its global id: a light on
// a strip.
func (u *ui) whyLight(g *genData, p int) (Why, bool) {
	si := slices.IndexFunc(g.site.Strips, func(s Strip) bool { return int32(p) >= s.First && int32(p) <= s.Last })
	if si < 0 {
		return Why{}, false
	}
	h, paths := u.houseDetail()
	return u.whySelIn(g, h, paths, "light", strconv.Itoa(p), "Light "+claim.Count(p), []int32{int32(p)}), true
}

// whySelIn is the light path of some lights (sorted global ids), named
// kind, id and name: on each light, the topmost look that has it is the
// one asked about there.
func (u *ui) whySelIn(g *genData, h House, paths []lookPath, kind, id, name string, lights []int32) Why {
	var in pathInput
	in.lights = lights
	in.at = make([]uint8, len(in.lights))
	// Each light is read from the record (claim/record.go): it is lit when
	// some sample of the house at this version drew it lit;
	// tops counts, per look, the lights it lit (on a dark light, the
	// topmost look on it that nothing hid).
	path := u.pathNow(g)
	paths = path.at(paths)
	rec := u.measured.Window(g.view.Gen).Strip(path.ver, in.lights)
	// Sampling stopped: what the lights are sent is not known, as Health says (FX3a review 1, M4), in its words (review 2).
	stopped := !u.health.Sampling()
	if stopped {
		rec = claim.Window(nil).Strip(path.ver, in.lights)
	}
	measured := rec.OK()
	tops := map[int]int{}
	onLook := func(i int, p int32) (int, bool) { return slices.BinarySearch(paths[i].lights, p) }
	for k, p := range in.lights {
		first, lit, top := -1, -1, -1
		for i, lp := range paths {
			j, ok := onLook(i, p)
			if !ok {
				continue
			}
			if first < 0 {
				first = i
			}
			if lp.measured() && lp.rec.At(j) == atNothing && lit < 0 {
				lit = i
			}
			if top < 0 && (!lp.measured() || lp.rec.At(j) != atCovered) {
				top = i
			}
		}
		switch {
		case !measured:
			in.at[k] = atUnmeasured
		case rec.LitPre(k):
			// Lit in the frame as sent, whether or not a look on the house
			// now has it: a look taken off is still fading out (review 3
			// of WP2, M3).
			in.at[k] = atNothing
			if first >= 0 {
				tops[cmp.Or(lit+1, top+1, first+1)-1]++
			}
		case first < 0:
			in.at[k] = atNoLook
		default:
			in.at[k] = atNoLight
			tops[cmp.Or(top+1, first+1)-1]++
		}
	}
	// The look the strip shows most of is the one a dimmer is raised for.
	main := -1
	for i := range paths {
		if tops[i] > 0 && (main < 0 || tops[i] > tops[main]) {
			main = i
		}
	}
	path.looks = paths
	res := path.walk(in, false)
	// The strip's lights lit, dark and not known: the record's claim.
	lit := claim.Measured(rec, path.ver, path.reasonOf)
	if stopped {
		lit = claim.Unknown(claim.NotLately, len(in.lights))
	}
	step := WhyStep{Step: stepLook, Status: "fine", Title: "The look", Lights: res.stopped[stepLook]}
	var on []string
	for i := range paths {
		if tops[i] > 0 {
			on = append(on, h.Looks[i].Name)
		}
	}
	if len(on) > 0 {
		// "shows" only on the record of lit lights, and only for one look:
		// otherwise where they are (review 5 of WP2, M3).
		step.Text = claim.LooksOn(on, name, lit)
	}
	switch _, cause := topCause(res, stepLook); {
	case step.Lights == 0:
	case cause == "no_look":
		step.Status, step.Cause = "blocking", cause
		step.Title = "No look covers this"
		if len(on) == 0 {
			step.Text = "Nothing is on " + name + "."
		} else {
			step.Text += " Nothing is on the rest of it."
		}
		step.Fix = &WhyFix{Text: "Choose a look for " + name + ".", AlsoLooks: []LookRef{}}
	default:
		// The topmost look nothing hid on the dark lights sends no light
		// there.
		step.Status, step.Cause = "blocking", cause
		dark := 0
		for k, p := range in.lights {
			if in.at[k] != atNoLight {
				continue
			}
			for i, lp := range paths {
				if j, ok := onLook(i, p); ok && (!lp.measured() || lp.rec.At(j) != atCovered) {
					dark = i
					break
				}
			}
			break
		}
		// Over the look's lights there, and those alone.
		lp := paths[dark]
		sel := lp.rec.Among(lights)
		step.Title = "The look: " + lp.name + " " + lp.noLightOn(sel)
		step.Text = lp.name + " is on top of " + name + ". " + claim.NoLight(lp.rec.Contribution(sel))
		step.Fix = &WhyFix{Text: noLightFix(lp), AlsoLooks: []LookRef{}}
	}
	out := Why{Gen: g.view.Gen, Version: path.ver.String(), Kind: kind, ID: id, Name: name, Lights: len(in.lights), Lit: lit.Lit()}
	lookID, lookName, bright := "", "", -1.0
	var raise []int32
	if main >= 0 {
		lookID, lookName, bright, raise = h.Looks[main].ID, h.Looks[main].Name, paths[main].brightness, paths[main].lights
	}
	out.Steps = path.steps(res, in.lights, lit, step, lookID, lookName, bright, raise)
	out.First = firstBlocking(out.Steps)
	out.DarkStrips, out.UnknownStrips = path.stripsOf(in.lights, lit)
	out.Unknown = lit.NotKnown()
	out.Shows, out.Says = claim.Kind(lit), claim.Summary(lit, blockingSteps(out.Steps), firstTitle(out), false, firstConfirmed(out))
	// Each look there, top first, with its own claim over exactly its
	// lights there: the record's for those lights, never the place's.
	out.Looks = []WhyLook{}
	for i, lp := range paths {
		sel := lp.rec.Among(lights)
		if len(sel) == 0 {
			continue
		}
		rec := lp.rec.Sub(sel)
		mine := claim.Measured(rec, path.ver, path.reasonOf)
		covered := 0
		for k := range sel {
			if rec.At(k) == atCovered && mine.DarkAt(k) { // on a strip that can light (WP21, F2)
				covered++
			}
		}
		out.Looks = append(out.Looks, WhyLook{ID: h.Looks[i].ID, Name: h.Looks[i].Name, Lights: len(sel), Lit: mine.Lit(), Unknown: mine.NotKnown(),
			Shows: claim.Kind(mine), Text: claim.LookHereSame(mine, covered, sameShown(lookPath{rec: rec}, mine))})
	}
	return out
}

// sameShown is how many of a look's lights the house shows lit (lit, its
// claim) that it shows the same as the look under it (claim.LookRecord.Same).
func sameShown(lp lookPath, lit claim.Lights) int {
	n := 0
	for k := range lp.rec.Len() {
		if lp.rec.Same(k) && lit.LitAt(k) {
			n++
		}
	}
	return n
}

// firstTitle is the title of the first step that stops any light, or "".
func firstTitle(w Why) string {
	if w.First < 0 || w.First >= len(w.Steps) {
		return ""
	}
	return w.Steps[w.First].Title
}

// firstConfirmed says the first step that stops the light is one known
// to: the look, a dimmer or the power limit (FX1, D11).
func firstConfirmed(w Why) bool {
	if w.First < 0 || w.First >= len(w.Steps) {
		return false
	}
	switch w.Steps[w.First].Step {
	case stepLook, stepDimmers, stepPower:
		return true
	}
	return false
}

// blockingSteps is how many steps stop any light, the house left out.
func blockingSteps(steps []WhyStep) int {
	n := 0
	for _, s := range steps {
		if s.Status == "blocking" && s.Step != stepHouse {
			n++
		}
	}
	return n
}

// firstBlocking is the index of the first step that stops any light,
// leaving out the house, which only says what the steps above did; -1
// when none does.
// firstBlocking is the step marked as the break: of the steps that stop some lights, the one that stops the most, a
// fact about the house before a choice on a tie (FX1c, PT14; FX1, D6), as firstCause chooses. -1 for none.
func firstBlocking(steps []WhyStep) int {
	// Controllers that do not answer come after every confirmed cause (FX1, D11), as in firstCause.
	rank := func(step string) int {
		if i := slices.Index(factFirst, step); i >= 0 {
			return i
		}
		return len(factFirst)
	}
	known := func(step string) bool { return step != stepControllers }
	best := -1
	for i, s := range steps {
		if s.Status != "blocking" || s.Step == stepHouse {
			continue
		}
		b := steps[max(best, 0)]
		switch {
		case best < 0:
			best = i
		case known(s.Step) != known(b.Step):
			if known(s.Step) {
				best = i
			}
		case s.Lights > b.Lights || s.Lights == b.Lights && rank(s.Step) < rank(b.Step):
			best = i
		}
	}
	return best
}

// noLightFix says what to do about a look that sends no light.
func noLightFix(l lookPath) string {
	if l.brightness > 0 && l.strength > 0 {
		return "Change " + l.name + "'s colors or settings, or take it off."
	}
	return "Turn " + l.name + " up."
}
