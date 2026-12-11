// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/httpserver"
)

// Why answers "why does this look the way it does?" for a layer, a zone,
// a strip or one light, from what is true now: which layers show on its
// lights (the latest frame's Compositor.Top), the dimmers, the power
// limit, the controllers' health, and the lights marked dead or on no
// strip. Reasons says it in words, most fundamental first.
type Why struct {
	Subject string `json:"subject"` // layer | zone | strip | light
	ID      string `json:"id"`
	Lights  int    `json:"lights"`
	// Showing are the layers showing on the subject's lights, top of the
	// stack first, with how many of its lights each shows on.
	Showing []WhyLayer `json:"showing"`
	// Dark is how many of its lights no layer shows on.
	Dark int `json:"dark"`
	// Dead and Unwired are its lights marked dead, and on no strip.
	Dead    int `json:"dead"`
	Unwired int `json:"unwired"`
	// Dimmer is the lowest of its lights' dimmer levels (master times
	// zones); PowerScale the lowest scale the power limit gave them in
	// the latest frame (1: not held back; omitted when not known).
	Dimmer      float64         `json:"dimmer"`
	PowerScale  *float64        `json:"power_scale,omitempty"`
	Controllers []WhyController `json:"controllers"`
	Reasons     []string        `json:"reasons"`
	// Known is false before any frame has been looked at (Showing and
	// Dark are then empty).
	Known bool `json:"known"`
}

// WhyLayer is one layer showing on a subject's lights.
type WhyLayer struct {
	ID     string `json:"id"`
	Name   string `json:"name,omitempty"`
	Lights int    `json:"lights"`
}

// WhyController is one controller that drives a subject's lights.
type WhyController struct {
	ID        string `json:"id"`
	Reachable *bool  `json:"reachable"`
	Sending   bool   `json:"sending"`
	Error     string `json:"error,omitempty"`
}

func (api *API) why(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	var subject, id string
	for _, k := range []string{"layer", "zone", "strip", "light"} {
		if v := q.Get(k); v != "" {
			if subject != "" {
				return errorf(http.StatusBadRequest, "ask about one of layer, zone, strip or light")
			}
			subject, id = k, v
		}
	}
	if subject == "" {
		return errorf(http.StatusBadRequest, "ask about one of layer, zone, strip or light")
	}
	v := api.app.Current()
	pix, err := api.subjectLights(v, subject, id)
	if err != nil {
		return err
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, api.explain(v, subject, id, pix))
}

// subjectLights are the global light ids of a subject.
func (api *API) subjectLights(v app.Snapshot, subject, id string) ([]int32, error) {
	l := v.Layout
	switch subject {
	case "layer":
		ly, ok := api.app.Stack.Get(id)
		if !ok {
			return nil, errorf(http.StatusNotFound, "no layer %q", id)
		}
		pix, err := v.Engine.Pixels(&ly)
		if err != nil {
			return nil, errorf(http.StatusConflict, "layer %q: %v", id, err)
		}
		return pix, nil
	case "zone":
		pix, ok := zonePixels(v, id)
		if !ok {
			return nil, errorf(http.StatusNotFound, "no zone %q", id)
		}
		return pix, nil
	case "strip":
		i, ok := l.StripIndex(id)
		if !ok {
			return nil, errorf(http.StatusNotFound, "no strip %q", id)
		}
		return l.Strips[i].Pixels, nil
	}
	p, err := strconv.Atoi(id)
	if err != nil || p < 0 || p >= len(l.Pixels) {
		return nil, errorf(http.StatusNotFound, "no light %q (0 to %d)", id, len(l.Pixels)-1)
	}
	return []int32{int32(p)}, nil
}

// zonePixels returns the sorted, deduplicated global light IDs of a layout
// zone or saved UI zone group.
func zonePixels(v app.Snapshot, id string) ([]int32, bool) {
	if a, ok := v.Layout.Area(id); ok {
		return a.Pixels, true
	}
	var members []string
	for _, g := range v.Config.Places.Groups {
		if g.ID == id {
			members = g.Places
			break
		}
	}
	if members == nil {
		return nil, false
	}
	seen := map[int32]bool{}
	var out []int32
	for _, member := range members {
		a, ok := v.Layout.Area(member)
		if !ok {
			continue
		}
		for _, p := range a.Pixels {
			if !seen[p] {
				seen[p] = true
				out = append(out, p)
			}
		}
	}
	slices.Sort(out)
	return out, true
}

// explain works out Why for the lights pix of a subject.
func (api *API) explain(v app.Snapshot, subject, id string, pix []int32) Why {
	l := v.Layout
	out := Why{Subject: subject, ID: id, Lights: len(pix), Showing: []WhyLayer{}, Controllers: []WhyController{}, Reasons: []string{}}
	say := func(format string, args ...any) { out.Reasons = append(out.Reasons, fmt.Sprintf(format, args...)) }
	if len(pix) == 0 {
		say("It has no lights.")
		return out
	}

	ctls := map[int16]bool{}
	for _, p := range pix {
		px := &l.Pixels[p]
		ctls[px.Controller] = true
		if px.Dead {
			out.Dead++
		}
		if px.Strip < 0 {
			out.Unwired++
		}
	}
	if out.Unwired > 0 {
		say("%s on no strip, so nothing drives %s.", count(out.Unwired, "light is", "lights are"), them(out.Unwired))
	}
	if out.Dead > 0 {
		say("%s marked dead.", count(out.Dead, "light is", "lights are"))
	}

	health := api.health(v)
	for _, c := range slices.Sorted(maps.Keys(ctls)) {
		id := l.Controllers[c].ID
		h := health.Controllers[id]
		wc := WhyController{ID: id, Reachable: h.Reachable, Sending: h.Sending, Error: h.LastError}
		out.Controllers = append(out.Controllers, wc)
		switch {
		case h.Reachable != nil && !*h.Reachable:
			say("Controller %s isn't answering%s.", id, paren(h.LastError))
		case !h.Sending && api.app.HealthReporter() != nil:
			say("Nothing is being sent to controller %s.", id)
		}
	}

	master, gains := api.app.Gains(v)
	out.Dimmer = 1
	for _, p := range pix {
		g := float64(master)
		if gains != nil {
			g *= float64(gains[p])
		}
		out.Dimmer = min(out.Dimmer, g)
	}
	switch {
	case master == 0:
		say("The house dimmer is off.")
	case out.Dimmer == 0:
		say("A zone dimmer over it is off.")
	case out.Dimmer < 1:
		say("The dimmers hold it at %s.", percent(out.Dimmer))
	}

	if sc := api.lightScales(l); sc != nil {
		s := 1.0
		for _, p := range pix {
			s = min(s, float64(sc[p]))
		}
		out.PowerScale = &s
		if s < 1 {
			say("The power limit holds it at %s.", percent(s))
		}
	}

	show := api.occ.showing(v.Gen)
	if show == nil {
		return out
	}
	out.Known = true
	on := map[string]int{}
	for _, p := range pix {
		if id := show(p); id == "" {
			out.Dark++
		} else {
			on[id]++
		}
	}
	// above is the layers above the subject layer: only they cover it.
	above := map[string]bool{}
	seen := false
	for _, ly := range api.app.Stack.List() { // top first
		seen = seen || ly.ID == id
		above[ly.ID] = !seen && subject == "layer"
		if n := on[ly.ID]; n > 0 {
			out.Showing = append(out.Showing, WhyLayer{ID: ly.ID, Name: ly.Name, Lights: n})
			delete(on, ly.ID)
		}
	}
	for _, id := range slices.Sorted(maps.Keys(on)) { // fading out, or gone since the frame
		out.Showing = append(out.Showing, WhyLayer{ID: id, Lights: on[id]})
	}
	if subject == "layer" {
		// A light showing the layer itself or one below it is not covered:
		// below, the layer draws nothing there and lets it show through.
		hidden, through := 0, out.Dark
		var over []string
		for _, s := range out.Showing {
			switch {
			case above[s.ID]:
				hidden += s.Lights
				over = append(over, name(s))
			case s.ID != id:
				through += s.Lights
			}
		}
		if hidden > 0 {
			say("It is covered by %s on %d of its %d lights.", list(over), hidden, len(pix))
		}
		if through > 0 {
			say("It draws nothing on %d of its %d lights right now.", through, len(pix))
		}
		return out
	}
	switch {
	case out.Dark == len(pix):
		say("No layer shows on it.")
	case out.Dark > 0:
		say("No layer shows on %d of its %d lights.", out.Dark, len(pix))
	}
	if len(out.Showing) > 0 && out.Dark < len(pix) {
		var names []string
		for _, s := range out.Showing {
			names = append(names, name(s))
		}
		say("Showing: %s.", list(names))
	}
	return out
}

func name(s WhyLayer) string {
	if s.Name != "" {
		return s.Name
	}
	return s.ID
}

func count(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + many
}

func them(n int) string {
	if n == 1 {
		return "it"
	}
	return "them"
}

func paren(s string) string {
	if s == "" {
		return ""
	}
	return " (" + s + ")"
}

func percent(f float64) string { return strconv.Itoa(int(f*100+0.5)) + "%" }

// list is names joined for a sentence: "a", "a and b", "a, b and c".
func list(names []string) string {
	switch len(names) {
	case 0:
		return "nothing"
	case 1:
		return names[0]
	}
	out := ""
	for i, n := range names[:len(names)-1] {
		if i > 0 {
			out += ", "
		}
		out += n
	}
	return out + " and " + names[len(names)-1]
}

// Light is one light: where it is, what covers it and what holds it back.
type Light struct {
	Light  int32    `json:"light"`
	Strip  string   `json:"strip,omitempty"`
	Offset int      `json:"offset"` // lights from its strip's start
	Zones  []string `json:"zones"`
	// Controller and Index are where its data goes.
	Controller string `json:"controller"`
	Index      int    `json:"index"`
	Dead       bool   `json:"dead"`
	// Covering are the layers whose place has it, top of the stack first;
	// Showing the one showing on it in the latest frame ("" for none).
	Covering []WhyLayer `json:"covering"`
	Showing  string     `json:"showing"`
	Dimmer   float64    `json:"dimmer"`
	// PowerScale is what the power limit gave it (1: not held back).
	PowerScale *float64      `json:"power_scale,omitempty"`
	Health     WhyController `json:"health"`
}

func (api *API) light(w http.ResponseWriter, r *http.Request) error {
	v := api.app.Current()
	pix, err := api.subjectLights(v, "light", r.PathValue("light"))
	if err != nil {
		return err
	}
	p := pix[0]
	l := v.Layout
	px := &l.Pixels[p]
	out := Light{Light: p, Offset: -1, Zones: nonNil(l.AreasOf(p)), Controller: l.Controllers[px.Controller].ID, Index: int(px.Index), Dead: px.Dead, Covering: []WhyLayer{}}
	if px.Strip >= 0 {
		s := &l.Strips[px.Strip]
		out.Strip, out.Offset = s.ID, slices.Index(s.Pixels, p)
	}
	for _, ly := range api.app.Stack.List() {
		lp, err := v.Engine.Pixels(&ly)
		if err == nil && containsSorted(lp, p) {
			out.Covering = append(out.Covering, WhyLayer{ID: ly.ID, Name: ly.Name, Lights: len(lp)})
		}
	}
	why := api.explain(v, "light", strconv.Itoa(int(p)), pix)
	out.Dimmer, out.PowerScale = why.Dimmer, why.PowerScale
	if len(why.Controllers) == 1 {
		out.Health = why.Controllers[0]
	}
	if len(why.Showing) == 1 {
		out.Showing = why.Showing[0].ID
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, out)
}

// containsSorted reports whether p is in ids, sorted or not.
func containsSorted(ids []int32, p int32) bool {
	if slices.IsSorted(ids) {
		_, ok := slices.BinarySearch(ids, p)
		return ok
	}
	return slices.Contains(ids, p)
}
