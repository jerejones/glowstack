// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"math"
	"net/http"
	"strconv"

	"github.com/jerejones/glowstack/internal/layout"
)

// lights is GET /api/ui/v1/lights/{pixel}: one light, for the sheet press
// and hold opens (plan 3.2; slice P5). It reads the site and changes
// nothing.
func (u *ui) lights(w http.ResponseWriter, r *http.Request) {
	g := u.forGen(w, r)
	if g == nil {
		return
	}
	p, err := strconv.Atoi(r.PathValue("pixel"))
	if err != nil || p < 0 || p >= len(g.view.Layout.Pixels) {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found",
			Text: "There is no light " + strconv.Quote(r.PathValue("pixel")) + ".",
			Fix:  "A light is a number from 0 to " + strconv.Itoa(len(g.view.Layout.Pixels)-1) + "."})
		return
	}
	b, _ := json.Marshal(lightAt(g, p))
	writeRaw(w, b)
}

// lightAt describes light p of a generation.
func lightAt(g *genData, p int) Light {
	l := g.view.Layout
	px := l.Pixels[p]
	out := Light{Gen: g.view.Gen, Pixel: p, Strip: -1, Index: int(px.Index), Dead: px.Dead, Position: "none"}
	ctl := l.Controllers[px.Controller]
	out.Controller = ctl.ID
	if g.view.Config != nil {
		for _, c := range g.view.Config.Controllers {
			if c.ID != ctl.ID {
				continue
			}
			for _, o := range c.Outputs {
				if int(px.Index) >= o.Start && int(px.Index) < o.Start+o.Count {
					out.Output = o.Number
					out.OutputLight = int(px.Index) - o.Start + 1
				}
			}
		}
	}
	if px.Strip >= 0 {
		run := &l.Strips[px.Strip]
		k := run.K(int32(p))
		out.Number = k + 1
		out.Of = run.Count
		for i, s := range g.site.Strips {
			if s.ID == run.ID {
				out.Strip, out.StripID, out.Zone = i, s.ID, s.Zone
				break
			}
		}
		if !math.IsNaN(float64(px.X)) {
			out.Position = positionKnown(run, k)
		}
	}
	// The smallest named place that holds it; Everything does not count.
	best := -1
	for i, pl := range g.site.Places {
		if pl.Everything || !inSpans(pl.Spans, int32(p)) {
			continue
		}
		if best < 0 || pl.Lights < g.site.Places[best].Lights {
			best = i
		}
	}
	if best >= 0 {
		out.Place = g.site.Places[best].ID
	}
	return out
}

// positionKnown says how light i along a run is placed:
// measured when it is at a measured point or between two, else estimated.
func positionKnown(run *layout.Strip, i int) string {
	along := func(a *layout.Anchor) int { return max(0, min(run.Count-1, int(math.Floor(a.At)))) }
	var before, after *layout.Anchor
	for k := range run.Anchors {
		a := &run.Anchors[k]
		switch d := along(a) - i; {
		case d == 0:
			if a.Source == "measured" {
				return "measured"
			}
			before, after = a, a
		case d < 0:
			if before == nil || along(a) > along(before) {
				before = a
			}
		default:
			if after == nil || along(a) < along(after) {
				after = a
			}
		}
	}
	if before != nil && after != nil && before.Source == "measured" && after.Source == "measured" {
		return "measured"
	}
	return "estimated"
}

// inSpans reports whether light p is in the inclusive ranges.
func inSpans(spans [][2]int32, p int32) bool {
	for _, s := range spans {
		if p >= s[0] && p <= s[1] {
			return true
		}
	}
	return false
}
