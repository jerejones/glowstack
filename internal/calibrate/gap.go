// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"fmt"
	"math"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// Gaps by their real ends (decision E6.7). A gap's two points are the two
// graph nodes the config names, each resolved to its strip and light: a
// strip's end, or a corner inside a strip (never "the last light each
// side"). The engine keeps a gap's length between those two points as the
// layout places them: a strip's end at the outer edge of its end light's
// cell, a corner at its light's center (layout's package doc). So the
// screens say exactly that: measure from the outer edge of an end light,
// or from the center of a corner's light. A length measured between the
// centers of the two lit lights (Confirm's between: "lights") is
// converted by each point's Correction, the distance from the lit light's
// center to the point along its strip, assuming the lights lie in line
// with the gap. A center-to-center figure is never stored as it is.

// GapPoint is one end of a gap.
type GapPoint struct {
	Node       string `json:"node"`
	Name       string `json:"name"`
	Run        string `json:"run,omitempty"`
	Strip      string `json:"strip,omitempty"` // the strip's name
	Controller string `json:"controller,omitempty"`
	// Light is the light at the point (the strip's end light, or the
	// corner's), from 1; Index the same as a controller index.
	Light int `json:"light"`
	Index int `json:"index"`
	// Lit is the light that is lit for it: Light, or when that light is
	// recorded as out the nearest that works, In lights in from it.
	Lit      int `json:"lit"`
	LitIndex int `json:"lit_index"`
	In       int `json:"in"`
	// Measure is where the point is: "edge" (the outer edge of a strip's
	// end light) or "center" (the center of a corner's light).
	Measure string `json:"measure"`
	// Correction is meters from the lit light's center to the point.
	Correction float64 `json:"correction"`
	Color      string  `json:"color"` // "green" (the config's first) or "pink"
}

// GapInfo is the gap being measured.
type GapInfo struct {
	From GapPoint `json:"from"`
	To   GapPoint `json:"to"`
	// Length is meters now; Config the config's figure; Source "measured"
	// or "config".
	Length float64 `json:"length"`
	Config float64 `json:"config"`
	Source string  `json:"source"`
	// Instruction says what to measure between, in words.
	Instruction string `json:"instruction"`
	// Lights is set when a length between the centers of the two lit
	// lights can be converted (they lie in line with the gap, beyond its
	// points); otherwise only the points can be measured.
	Lights bool `json:"lights"`
}

// gapPoint resolves node to its strip and light.
func gapPoint(l *layout.Layout, node string) GapPoint {
	c := nodeCursor(l, node, true)
	g := GapPoint{Node: node, Name: node, Run: c.Run, Controller: c.Controller, Index: c.Index, LitIndex: c.Index, Light: c.Light, Lit: c.Light}
	if i, ok := l.CornerIndex(node); ok {
		g.Name = l.Corners[i].ID
		if l.Corners[i].Label != "" {
			g.Name = l.Corners[i].Label
		}
	}
	if c.Run == "" || c.Index < 0 {
		return g
	}
	r, err := findRun(l, c.Run)
	if err != nil {
		return g
	}
	g.Strip = r.ID
	k := -1
	if px, ok := l.PixelID(c.Controller, c.Index); ok {
		k = r.K(px)
	}
	g.Measure = "center"
	inward := 0 // the way into the strip from an end
	switch {
	case c.Source == layout.SourceEnd && k == 0:
		g.Measure, inward = "edge", 1
	case c.Source == layout.SourceEnd:
		g.Measure, inward = "edge", -1
	}
	// The nearest light that works: into the strip from an end, either
	// way from a corner (the nearer, the lower first).
	works := func(j int) bool { // on the point's controller and not out
		p := l.Pixels[r.Pixels[j]]
		return l.Controllers[p.Controller].ID == c.Controller && !p.Dead
	}
	lit := k
	if k >= 0 && deadAt(l, c.Controller, c.Index) {
		lit = -1
		for d := 1; d < r.Count && lit < 0; d++ {
			for _, s := range []int{-1, 1} {
				if inward != 0 && s != inward {
					continue
				}
				j := k + s*d
				if j >= 0 && j < r.Count && works(j) {
					lit = j
					break
				}
			}
		}
		if lit < 0 {
			lit = k
		}
	}
	g.In = abs(lit - k)
	g.LitIndex = c.Index
	if lit >= 0 {
		g.LitIndex = int(l.Pixels[r.Pixels[lit]].Index)
	}
	g.Lit = lightAt(r, c.Controller, g.LitIndex)
	cell := r.Length / float64(max(r.Count, 1))
	if px, ok := l.PixelID(c.Controller, g.LitIndex); ok && l.Pixels[px].Dl > 0 {
		cell = float64(l.Pixels[px].Dl)
	}
	g.Correction = float64(g.In) * cell
	if g.Measure == "edge" {
		g.Correction += cell / 2
	}
	// Where both are known, the correction is the real distance from the
	// lit light's center to the point.
	if lit, at := position(l, c.Controller, g.LitIndex), nodePosition(l, node); lit != nil && at != nil {
		g.Correction = dist(lit, at)
	}
	return g
}

// nodePosition is a node's position, or nil when it is not known.
func nodePosition(l *layout.Layout, node string) *Position {
	i, ok := l.CornerIndex(node)
	if !ok || math.IsNaN(l.Corners[i].X) || math.IsNaN(l.Corners[i].Y) {
		return nil
	}
	z := l.Corners[i].Z
	if math.IsNaN(z) {
		z = 0
	}
	return &Position{X: l.Corners[i].X, Y: l.Corners[i].Y, Z: z}
}

// inLine reports whether a length between the centers of the two lit
// lights converts to the length between the gap's points by taking off
// each light's distance from its point (decision E6.7): each lit light is
// its point, or lies on the line through the two points, beyond its own.
// Anything else (a light beside the gap, a light between the points, a
// position not known) cannot be converted, and only the points can be
// measured.
func inLine(l *layout.Layout, a, b GapPoint) bool {
	pa, pb := nodePosition(l, a.Node), nodePosition(l, b.Node)
	la, lb := position(l, a.Controller, a.LitIndex), position(l, b.Controller, b.LitIndex)
	one := func(p, q, lit *Position, at GapPoint) bool {
		if at.In == 0 && at.Measure == "center" {
			return true // the lit light is the point
		}
		if p == nil || q == nil || lit == nil {
			return false
		}
		off := Position{X: lit.X - p.X, Y: lit.Y - p.Y, Z: lit.Z - p.Z}
		n := math.Sqrt(off.X*off.X + off.Y*off.Y + off.Z*off.Z)
		if n < 1e-9 {
			return true
		}
		d := dist(p, q)
		if d < 1e-9 {
			return false
		}
		u := Position{X: (q.X - p.X) / d, Y: (q.Y - p.Y) / d, Z: (q.Z - p.Z) / d}
		along := off.X*u.X + off.Y*u.Y + off.Z*u.Z
		px, py, pz := off.X-along*u.X, off.Y-along*u.Y, off.Z-along*u.Z
		perp := math.Sqrt(px*px + py*py + pz*pz)
		return along < 0 && perp <= 0.02*n
	}
	return one(pa, pb, la, a) && one(pb, pa, lb, b)
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

// gapInfo is gap t as the screens show it.
func (m *Manager) gapInfo(t Target) *GapInfo {
	l := m.view.Layout
	a, b := gapPoint(l, t.From), gapPoint(l, t.To)
	a.Color, b.Color = "green", "pink"
	for _, p := range []*GapPoint{&a, &b} {
		if p.Strip != "" {
			p.Strip = m.stripName(p.Strip)
		}
		p.Name = m.nodeName(p.Node)
	}
	length := 0.0
	for _, e := range l.Edges {
		if e.Kind == layout.EdgeGap && (l.Corners[e.From].ID == t.From && l.Corners[e.To].ID == t.To || l.Corners[e.From].ID == t.To && l.Corners[e.To].ID == t.From) {
			length = e.Length
		}
	}
	g := &GapInfo{From: a, To: b, Length: length, Config: m.configGap(t.From, t.To, length), Source: "config"}
	if gapMeasured(m.view.Config.Gaps, t.From, t.To) {
		g.Source = "measured"
	}
	g.Instruction = fmt.Sprintf("Measure from %s to %s.", where(a), where(b))
	g.Lights = inLine(l, a, b)
	return g
}

// where says where to measure from at one end of a gap.
func where(p GapPoint) string {
	what := fmt.Sprintf("the %s light", p.Color)
	if p.In > 0 {
		what = fmt.Sprintf("the light %d in from the %s light", p.In, p.Color)
		if p.Measure == "edge" {
			return fmt.Sprintf("the end of %s, %d lights past the %s light", p.Strip, p.In, p.Color)
		}
		return fmt.Sprintf("the center of the dark light %d from the %s light", p.In, p.Color)
	}
	if p.Measure == "edge" {
		return "the outer edge of " + what
	}
	return "the center of " + what
}

// gapSpecs lights a gap's two points: green and pink, the rest of their
// strips dim. Global pixel IDs (base=0, lo/hi=-1) let both points light
// even when they sit on different stretches or controllers of one strip.
func gapSpecs(l *layout.Layout, cs []Cursor) []spec {
	var out []spec
	for i, c := range cs {
		if c.Run == "" || c.Index < 0 {
			continue
		}
		g := gapPoint(l, c.Node)
		r, err := findRun(l, c.Run)
		if err != nil {
			continue
		}
		ctl, idx := ledAt(r, g.Lit)
		px, ok := l.PixelID(ctl, idx)
		if !ok {
			continue
		}
		key := layout.AreaRunPrefix + r.ID
		j := -1
		for k := range out {
			if out[k].target == key {
				j = k
			}
		}
		if j < 0 {
			out = append(out, spec{key, map[string]any{"mode": ModeGap, "base": 0, "focus": -1, "also": -1,
				"lo": -1, "hi": -1}})
			j = len(out) - 1
		}
		if i == 0 {
			out[j].params["focus"] = int(px)
		} else {
			out[j].params["also"] = int(px)
		}
	}
	return out
}

func gapMeasured(gaps []config.GapOverride, from, to string) bool {
	for _, g := range gaps {
		if sameGap(g, from, to) {
			return true
		}
	}
	return false
}
