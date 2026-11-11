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
	i := slices.IndexFunc(h.Looks, func(l HouseLook) bool { return l.ID == id })
	if i < 0 {
		return Why{}, false
	}
	hl, lp := h.Looks[i], paths[i]
	path := u.pathNow(g)
	res := path.walk(lp.input())
	step := WhyStep{Step: stepLook, Status: "fine", Title: "The look", Lights: res.stopped[stepLook]}
	step.Text = hl.Name + " is on " + hl.Place.Name + "."
	switch _, cause := topCause(res, stepLook); {
	case step.Lights == 0:
		if len(lp.hiddenBy) == 0 {
			step.Text += " Nothing is over it."
		}
	case cause == "no_light":
		step.Status, step.Cause = "blocking", cause
		step.Title = "The look: " + hl.Name + " is at 0%"
		if lp.brightness <= 0 {
			step.Text += " Its brightness is 0%."
		} else {
			step.Text += " It is applied at 0% (This look)."
		}
		step.Fix = &WhyFix{Text: "Turn " + hl.Name + " up.", AlsoLooks: []LookRef{}}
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
	st := g.site.Strips[si]
	h, paths := u.houseDetail()
	in := pathInput{atLook: []string{}}
	for p := st.First; p <= st.Last; p++ {
		in.lights = append(in.lights, p)
	}
	in.atLook = make([]string, len(in.lights))
	tops := map[int]int{} // look index → lights it is the top look on
	for k, p := range in.lights {
		top := -1
		for i, lp := range paths {
			if _, on := slices.BinarySearch(lp.lights, p); on {
				top = i
				break
			}
		}
		switch {
		case top < 0:
			in.atLook[k] = "no_look"
		case paths[top].brightness <= 0 || paths[top].strength <= 0:
			in.atLook[k] = "no_light"
			tops[top]++
		default:
			tops[top]++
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
	res := path.walk(in)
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
		step.Status, step.Cause = "blocking", cause
		name := h.Looks[main].Name
		step.Title = "The look: " + name + " is at 0%"
		step.Fix = &WhyFix{Text: "Turn " + name + " up.", AlsoLooks: []LookRef{}}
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
