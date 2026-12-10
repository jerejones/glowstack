// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"fmt"
	"slices"

	"github.com/jerejones/glowstack/internal/layout"
)

// Bound is one side of where a cursor may go, and why (decision E6.4).
// A screen gives the reason before the press, not a refusal after it.
type Bound struct {
	Light int `json:"light"` // the last light the cursor may reach, from 1
	Index int `json:"index"` // the same light as a controller index
	// By is what sets it: "corner" (a measured corner, Node), "held" (a
	// corner confirmed earlier in this pass), "end" (the strip's own end),
	// "output" (the end of the output a run end is on),
	// "config_end" (the config's last light) or "room" (lights kept for
	// the Room corners between, which are still to be measured).
	By     string `json:"by"`
	Node   string `json:"node,omitempty"`
	Corner int    `json:"corner,omitempty"` // Node's number along the strip
	Room   int    `json:"room,omitempty"`
	Reason string `json:"reason"`
}

// corner is one of a strip's corners as the screens count them.
type corner struct {
	node     string
	number   int // from 1, in the order of their lights
	light    int
	ctl      string // its controller and index
	index    int
	measured bool
}

// corners lists a run's corners (its anchors that are not its ends) in
// the order of their lights.
func corners(l *layout.Layout, r *layout.Strip) []corner {
	var out []corner
	for _, a := range r.Anchors {
		if a.Source == layout.SourceEnd {
			continue
		}
		ctl := l.Controllers[a.Controller].ID
		out = append(out, corner{node: l.Corners[a.Corner].ID, light: lightAt(r, ctl, a.Index), ctl: ctl, index: a.Index,
			measured: a.Source == layout.SourceMeasured})
	}
	slices.SortFunc(out, func(a, b corner) int { return a.light - b.light })
	for i := range out {
		out[i].number = i + 1
	}
	return out
}

// lightSpan is the first and last light of a run as it is now (a
// measured end moves them), counted from the config's light 1.
func lightSpan(r *layout.Strip) (lo, hi int) {
	a, b := pathLights(r)
	return min(a, b), max(a, b)
}

// farEnd is the end of a run at its highest light: the one a strip that
// ends early loses.
func farEnd(r *layout.Strip) string {
	if a, b := pathLights(r); a > b {
		return EndFirst
	}
	return EndLast
}

// bound sets the cursors' limits for target t from its neighbors: a
// corner between the measured corners either side (or, inside a pass,
// the corners already confirmed in it), keeping a light for each corner
// still to be measured in between; an end between the last measured
// corner and the config's last light.
func (m *Manager) bound(t Target, p *plan) {
	l := m.view.Layout
	switch t.Kind {
	case KindAnchor:
		c := &p.cursors[0]
		r, err := findRun(l, c.Run)
		if err != nil {
			return
		}
		cs := corners(l, r)
		j := slices.IndexFunc(cs, func(x corner) bool { return x.node == c.Node })
		if j < 0 {
			return
		}
		fixed := func(i int) (int, string, bool) { return cs[i].light, "corner", cs[i].measured }
		if m.pass != nil && m.pass.run == r.ID {
			fixed = func(i int) (int, string, bool) {
				pc := m.pass.find(cs[i].node)
				if pc == nil || pc.light == 0 {
					return 0, "", false
				}
				return pc.light, "held", true
			}
		}
		first, last := lightSpan(r)
		lo := Bound{Light: first + j, By: "end"}
		if j > 0 {
			lo.By, lo.Room = "room", j
		}
		for i := j - 1; i >= 0; i-- {
			if light, by, ok := fixed(i); ok {
				lo = Bound{Light: light + 1 + (j - i - 1), By: by, Node: cs[i].node, Corner: cs[i].number, Room: j - i - 1}
				break
			}
		}
		n := len(cs)
		hi := Bound{Light: last - (n - 1 - j), By: "end"}
		if j < n-1 {
			hi.By, hi.Room = "room", n-1-j
		}
		for i := j + 1; i < n; i++ {
			if light, by, ok := fixed(i); ok {
				hi = Bound{Light: light - 1 - (i - j - 1), By: by, Node: cs[i].node, Corner: cs[i].number, Room: i - j - 1}
				break
			}
		}
		m.setBounds(c, r, &lo, &hi, len(cs), false)
	case KindEnd:
		if m.wide {
			return
		}
		c := &p.cursors[0]
		r, err := findRun(l, c.Run)
		if err != nil {
			return
		}
		cs := corners(l, r)
		var lo, hi Bound
		if t.End == farEnd(r) {
			// Up to the config's last light; down to just past the last
			// measured corner, with a light kept for each estimated corner
			// after it.
			hi = Bound{Light: configLights(r), By: "config_end"}
			lo = Bound{Light: len(cs) + 1, By: "room", Room: len(cs)}
			for i := len(cs) - 1; i >= 0; i-- {
				if cs[i].measured {
					lo = Bound{Light: cs[i].light + 1 + (len(cs) - 1 - i), By: "corner", Node: cs[i].node, Corner: cs[i].number, Room: len(cs) - 1 - i}
					break
				}
			}
			if len(cs) == 0 {
				lo = Bound{Light: 1, By: "end"}
			}
		} else {
			lo = Bound{Light: 1, By: "config_end"}
			hi = Bound{Light: configLights(r) - len(cs), By: "room", Room: len(cs)}
			for i := 0; i < len(cs); i++ {
				if cs[i].measured {
					hi = Bound{Light: cs[i].light - 1 - i, By: "corner", Node: cs[i].node, Corner: cs[i].number, Room: i}
					break
				}
			}
			if len(cs) == 0 {
				hi = Bound{Light: configLights(r), By: "end"}
			}
		}
		// A run's end stays on the output at that end of it.
		a, b := endLights(l, r, t.End)
		if lo.Light < a {
			lo = Bound{Light: a, By: "output"}
		}
		if hi.Light > b {
			hi = Bound{Light: b, By: "output"}
		}
		m.setBounds(c, r, &lo, &hi, len(cs), true)
	}
}

// setBounds applies lo and hi to c, with their reasons, keeping the
// cursor inside them.
func (m *Manager) setBounds(c *Cursor, r *layout.Strip, lo, hi *Bound, n int, isEnd bool) {
	if lo.Light > hi.Light {
		// No room at all (the strip is shorter than its corners): the
		// cursor stays where it is.
		lo.Light, hi.Light = c.Light, c.Light
	}
	_, lo.Index = ledAt(r, lo.Light)
	_, hi.Index = ledAt(r, hi.Light)
	lo.Reason, hi.Reason = m.boundReason(r, lo, n, false, isEnd), m.boundReason(r, hi, n, true, isEnd)
	c.Lo, c.Hi = lo, hi
	c.bound(m.view.Layout, r, lo.Light, hi.Light)
}

// boundReason says why a cursor stops at b, as a screen says it under the
// pad. up is the upper bound.
func (m *Manager) boundReason(r *layout.Strip, b *Bound, corners int, up, isEnd bool) string {
	stop := b.Light - 1
	if up {
		stop = b.Light + 1
	}
	switch b.By {
	case "corner":
		if isEnd {
			return fmt.Sprintf("Corner %d is measured at light %s. Measure that corner again first. If those lights no longer light, that is a repair, not a shorter strip.",
				b.Corner, lightText(stop))
		}
		return fmt.Sprintf("Corner %d is measured at light %s. To move them all, use Measure all %d again.", b.Corner, lightText(stop), corners)
	case "held":
		return fmt.Sprintf("Corner %d is at light %s in this pass.", b.Corner, lightText(stop))
	case "config_end":
		if up {
			return lightText(b.Light) + " is the last light the config sends."
		}
		return "Light 1 is where the config starts the strip."
	case "output":
		return fmt.Sprintf("Light %s is the last on the output this end of the strip is on.", lightText(b.Light))
	case "room":
		what := "corners"
		if b.Room == 1 {
			what = "corner"
		}
		return fmt.Sprintf("Room is kept for the %d %s still to be measured between.", b.Room, what)
	}
	if up {
		return lightText(b.Light) + " is the strip's last light."
	}
	return lightText(b.Light) + " is where the strip starts now."
}

// lightText is a light number as the screens print it, "1,234".
func lightText(n int) string {
	s := fmt.Sprint(n)
	if n < 0 {
		return s
	}
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}
