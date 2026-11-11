// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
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
	look, strip := q.Get("look"), q.Get("strip")
	var out Why
	var ok bool
	switch {
	case look != "" && strip != "":
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "Ask why a look is dark or why a strip is, not both."})
		return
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
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "Say which look (look=) or strip (strip=) to ask about."})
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
	hl, lp := h.Looks[i], paths[i]
	path := u.pathNow(g)
	path.looks = paths
	res := path.walk(lp.input(), false)
	step := WhyStep{Step: stepLook, Status: "fine", Title: "The look", Lights: res.stopped[stepLook]}
	step.Text = hl.Name + " is on " + hl.Place.Name + "."
	switch _, cause := topCause(res, stepLook); {
	case step.Lights == 0:
		if len(lp.hiddenBy) == 0 {
			step.Text += " Nothing is over it."
		}
	case cause == "no_light":
		step.Status, step.Cause = "blocking", cause
		step.Title = "The look: " + hl.Name + " " + lp.noLight()
		step.Text += " " + noLightText(lp)
		step.Fix = &WhyFix{Text: noLightFix(lp), AlsoLooks: []LookRef{}}
	default:
		step.Status, step.Cause = "blocking", "covered"
		over := joinAnd(lp.hiddenBy)
		if hl.Showing == "hidden" {
			step.Title = "The look: hidden under " + over
		} else {
			step.Title = "The look: part of it is under " + over
		}
		step.Text += " " + over + " " + isAre(len(lp.hiddenBy)) + " over it and cover" + map[bool]string{true: "s", false: ""}[len(lp.hiddenBy) == 1] + " what is underneath."
		step.Fix = &WhyFix{Text: "Take " + over + " off there, or put " + hl.Name + " on again on top.", AlsoLooks: []LookRef{}}
	}
	out := Why{Gen: g.view.Gen, Kind: "look", ID: hl.ID, Name: hl.Name, Lights: len(lp.lights), Lit: res.lit}
	out.Steps = path.steps(res, len(lp.lights), step, hl.ID, hl.Name, lp.brightness, lp.lights)
	out.First = firstBlocking(out.Steps)
	out.DarkStrips = path.darkStrips(res)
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
	var in pathInput
	for p := st.First; p <= st.Last; p++ {
		in.lights = append(in.lights, p)
	}
	in.at = make([]uint8, len(in.lights))
	// On each light, the looks are read from the top down as the
	// compositor blends them (lightsOf): the light shows when a look that
	// sends light is reached; tops counts, per look, the lights it is the
	// one that shows on (or, on a dark light, the topmost look reached).
	tops := map[int]int{}
	for k, p := range in.lights {
		at, by := lightOf(paths, p)
		in.at[k] = at
		if by >= 0 {
			tops[by]++
		}
	}
	// The look the strip shows most of is the one a dimmer is raised for.
	main := -1
	for i := range paths {
		if tops[i] > 0 && (main < 0 || tops[i] > tops[main]) {
			main = i
		}
	}
	path := u.pathNow(g)
	path.looks = paths
	res := path.walk(in, false)
	step := WhyStep{Step: stepLook, Status: "fine", Title: "The look", Lights: res.stopped[stepLook]}
	var on []string
	for i := range paths {
		if tops[i] > 0 {
			on = append(on, h.Looks[i].Name)
		}
	}
	if len(on) > 0 {
		step.Text = listOf(on, "looks") + " " + map[bool]string{true: "shows", false: "show"}[len(on) == 1] + " on " + st.Name + "."
	}
	switch _, cause := topCause(res, stepLook); {
	case step.Lights == 0:
	case cause == "no_look":
		step.Status, step.Cause = "blocking", cause
		step.Title = "No look covers this"
		if len(on) == 0 {
			step.Text = "Nothing is on " + st.Name + "."
		} else {
			step.Text += " Nothing is on the rest of it."
		}
		step.Fix = &WhyFix{Text: "Choose a look for " + st.Name + ".", AlsoLooks: []LookRef{}}
	default:
		// The topmost look reached on the dark lights sends no light.
		step.Status, step.Cause = "blocking", cause
		dark := -1
		for k, p := range in.lights {
			if in.at[k] == atNoLight {
				_, dark = lightOf(paths, p)
				break
			}
		}
		lp := paths[dark]
		step.Title = "The look: " + lp.name + " " + lp.noLight()
		step.Text = lp.name + " is on top of " + st.Name + ". " + noLightText(lp)
		step.Fix = &WhyFix{Text: noLightFix(lp), AlsoLooks: []LookRef{}}
	}
	out := Why{Gen: g.view.Gen, Kind: "strip", ID: st.ID, Name: st.Name, Lights: len(in.lights), Lit: res.lit}
	lookID, lookName, bright := "", "", -1.0
	var raise []int32
	if main >= 0 {
		lookID, lookName, bright, raise = h.Looks[main].ID, h.Looks[main].Name, paths[main].brightness, paths[main].lights
	}
	out.Steps = path.steps(res, len(in.lights), step, lookID, lookName, bright, raise)
	out.First = firstBlocking(out.Steps)
	out.DarkStrips = path.darkStrips(res)
	return out, true
}

// firstBlocking is the index of the first step that stops any light,
// leaving out the house, which only says what the steps above did; -1
// when none does.
func firstBlocking(steps []WhyStep) int {
	for i, s := range steps {
		if s.Status == "blocking" && s.Step != stepHouse {
			return i
		}
	}
	return -1
}

// lightOf reads one light down the stack (paths, top first) as the
// compositor blends it (render.Blend): a look at no strength is passed
// over; one that covers (E3a.1) is the last reached; one that mixes, adds
// its light or keeps the brighter lets what is under it through. The light
// shows when a look reached sends light of its own (lookPath.emits). It
// returns what stops it at the look's step (atNothing when it shows,
// atNoLook with no look on it, atNoLight when the looks reached send none)
// and the look it is about: the one that shows there, or on a dark light
// the topmost reached (-1 for none).
func lightOf(paths []lookPath, p int32) (uint8, int) {
	on, reached := false, -1
	for i, lp := range paths {
		if _, in := slices.BinarySearch(lp.lights, p); !in {
			continue
		}
		on = true
		if lp.strength <= 0 {
			continue
		}
		if reached < 0 {
			reached = i
		}
		if lp.emits() {
			return atNothing, i
		}
		if lp.covers {
			break
		}
	}
	switch {
	case !on:
		return atNoLook, -1
	case reached < 0:
		// Only looks at no strength: the topmost of them.
		for i, lp := range paths {
			if _, in := slices.BinarySearch(lp.lights, p); in {
				return atNoLight, i
			}
		}
	}
	return atNoLight, reached
}

// noLightText says why a look sends no light, as the look step's text.
func noLightText(l lookPath) string {
	switch {
	case l.brightness <= 0:
		return "Its brightness is 0%."
	case l.strength <= 0:
		return "It is applied at 0% (This look), so it shows nothing."
	}
	return "Its colors are black, so it sends no light."
}

// noLightFix says what to do about a look that sends no light.
func noLightFix(l lookPath) string {
	if l.black && l.brightness > 0 && l.strength > 0 {
		return "Give " + l.name + " a color, or take it off."
	}
	return "Turn " + l.name + " up."
}
