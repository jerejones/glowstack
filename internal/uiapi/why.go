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
	case !lp.measured:
		step.Status = "not_applicable"
		step.Text += " It was put on or changed a moment ago and has not been measured yet."
	case step.Lights == 0:
		if len(lp.hiddenBy) == 0 {
			step.Text += " Nothing is over it."
		}
	case cause == "no_light":
		step.Status, step.Cause = "blocking", cause
		step.Title = "The look: " + hl.Name + " " + lp.noLight()
		step.Text += " " + noLightText(path.evidence(), lp)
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
	out.Steps = path.steps(res, lp.lights, step, hl.ID, hl.Name, lp.brightness, lp.lights)
	out.First = firstBlocking(out.Steps)
	out.DarkStrips, out.UnknownStrips, out.Unknown = path.darkStrips(res), path.unknownStrips(res), res.unknown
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
	// Each light is read from the measurement (measure.go): it is lit when
	// some sample of the window drew it lit with the stack as it is now;
	// tops counts, per look, the lights it lit (on a dark light, the
	// topmost look on it that nothing hid).
	litPre, measured := u.measured.window(g.view.Gen).lights(u.app.Stack.List(), in.lights)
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
			if lp.measured && lp.at[j] == atNothing && lit < 0 {
				lit = i
			}
			if top < 0 && (!lp.measured || lp.at[j] != atCovered) {
				top = i
			}
		}
		switch {
		case !measured:
			in.at[k] = atUnmeasured
		case litPre[k]:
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
		// "shows" only on the record of lit lights, and only for one look:
		// otherwise where they are (review 5 of WP2, M3).
		step.Text = claim.LooksOn(on, st.Name, path.evidence().Lit(res.lit, res.unknown, len(in.lights)))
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
		// The topmost look nothing hid on the dark lights sends no light
		// there.
		step.Status, step.Cause = "blocking", cause
		dark := 0
		for k, p := range in.lights {
			if in.at[k] != atNoLight {
				continue
			}
			for i, lp := range paths {
				if j, ok := onLook(i, p); ok && (!lp.measured || lp.at[j] != atCovered) {
					dark = i
					break
				}
			}
			break
		}
		lp := paths[dark]
		step.Title = "The look: " + lp.name + " " + lp.noLight()
		step.Text = lp.name + " is on top of " + st.Name + ". " + noLightText(path.evidence(), lp)
		step.Fix = &WhyFix{Text: noLightFix(lp), AlsoLooks: []LookRef{}}
	}
	out := Why{Gen: g.view.Gen, Kind: "strip", ID: st.ID, Name: st.Name, Lights: len(in.lights), Lit: res.lit}
	lookID, lookName, bright := "", "", -1.0
	var raise []int32
	if main >= 0 {
		lookID, lookName, bright, raise = h.Looks[main].ID, h.Looks[main].Name, paths[main].brightness, paths[main].lights
	}
	out.Steps = path.steps(res, in.lights, step, lookID, lookName, bright, raise)
	out.First = firstBlocking(out.Steps)
	out.DarkStrips, out.UnknownStrips, out.Unknown = path.darkStrips(res), path.unknownStrips(res), res.unknown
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

// noLightText says why a look sends no light, as the look step's text.
func noLightText(ev claim.Evidence, l lookPath) string {
	switch {
	case l.brightness <= 0:
		return "Its brightness is 0%."
	case l.strength <= 0:
		return "It is applied at 0% (This look)."
	}
	return claim.NoLight(ev, l.darkens > 0)
}

// noLightFix says what to do about a look that sends no light.
func noLightFix(l lookPath) string {
	if l.brightness > 0 && l.strength > 0 {
		return "Change " + l.name + "'s colors or settings, or take it off."
	}
	return "Turn " + l.name + " up."
}
