// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"math"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
)

// rereadEvery is how often the hub reads again the figures that change
// with no event: delivered brightness in house at every reread, and the
// strips and presence at every second one. Delivered brightness moves
// every frame while a pattern moves under the power limit, so this is
// what keeps it to at most two house messages a second (decision E3b.2).
const rereadEvery = 500 * time.Millisecond

// lightScales is what the output stage's power limit did to each light in
// its latest frame, for v's layout. It is false when that is not known: a
// stage that does not say, or one not yet rebuilt for a reload.
func (u *ui) lightScales(v app.View) (output.LightScales, bool) {
	ls, ok := u.app.Stage().(output.LightScaler)
	if !ok {
		return output.LightScales{}, false
	}
	s := ls.LightScales()
	if s.Layout != v.Layout || len(s.Class) != len(v.Layout.Pixels) {
		return output.LightScales{}, false
	}
	return s, true
}

// percent is x (0 to 1) in whole percent, the precision every brightness
// figure is published at.
func percent(x float64) float64 { return math.Round(x * 100) }

// atLimit is the need below which a limit counts as holding lights back:
// what would show as less than 100%.
const atLimit = 0.995

// classRun is a run of lights in one power-limit class: First to Last,
// global ids, inclusive. An output's lights are one run or a few, so a
// look's lights are counted per run, not per light.
type classRun struct {
	first, last int32
	class       uint16
}

// runCache keeps the runs of the stage's latest layout.
type runCache struct {
	mu     sync.Mutex
	built  bool
	layout *layout.Layout
	runs   []classRun
}

// get returns the runs of s's classes, built once per layout.
func (c *runCache) get(s output.LightScales) []classRun {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.built && c.layout == s.Layout {
		return c.runs
	}
	c.built, c.layout, c.runs = true, s.Layout, nil
	for i, cl := range s.Class {
		if n := len(c.runs); n > 0 && c.runs[n-1].class == cl && c.runs[n-1].last == int32(i)-1 {
			c.runs[n-1].last++
			continue
		}
		c.runs = append(c.runs, classRun{int32(i), int32(i), cl})
	}
	return c.runs
}

// perClass counts how many of the lights in spans (sorted inclusive
// ranges) are in each class, and how many there are in all.
func perClass(s output.LightScales, runs []classRun, spans [][2]int32) ([]int, int) {
	n := make([]int, len(s.Scale))
	lights := 0
	r := 0
	for _, sp := range spans {
		lights += int(sp[1]-sp[0]) + 1
		for r < len(runs) && runs[r].last < sp[0] {
			r++
		}
		for k := r; k < len(runs) && runs[k].first <= sp[1]; k++ {
			n[runs[k].class] += int(min(sp[1], runs[k].last)-max(sp[0], runs[k].first)) + 1
		}
	}
	return n, lights
}

// lookPower is how much of a look's brightness reaches the house through
// the power limit: requested times the lowest scale any of its lights got,
// in whole percent, and what holds it back when that is less than asked
// (decision E3b.1). spans are its lights, as sorted inclusive ranges.
func lookPower(s output.LightScales, runs []classRun, spans [][2]int32, requested float64) (float64, *Held) {
	asked := percent(requested)
	if len(spans) == 0 || asked == 0 {
		return asked / 100, nil
	}
	n, lights := perClass(s, runs, spans)
	low := 1.0
	held := 0
	var by []int32
	for c, count := range n {
		k := float64(s.Scale[c])
		if count == 0 || percent(requested*k) >= asked {
			continue
		}
		low = min(low, k)
		held += count
		for _, mi := range s.Limits[c] {
			if s.Need[mi] == s.Scale[c] && !slices.Contains(by, mi) {
				by = append(by, mi)
			}
		}
	}
	shows := percent(requested * low)
	if held == 0 {
		return asked / 100, nil
	}
	slices.Sort(by)
	h := &Held{Lights: held, By: make([]PowerLimit, 0, len(by)), Reason: "output"}
	supplies := map[string]bool{}
	outputs := 0
	for _, mi := range by {
		m := s.Meters[mi]
		h.By = append(h.By, PowerLimit{Controller: m.Controller, Output: m.Output})
		if m.Output == 0 {
			supplies[m.Controller] = true
		} else {
			outputs++
		}
	}
	if len(supplies) > 0 {
		h.Reason = "supply"
	}
	h.Text = heldText(asked, shows, held < lights, len(supplies), outputs)
	return shows / 100, h
}

// heldText is the line under a look's brightness when the power limit
// holds it back, in the design's words: "You asked for 80%. The house
// shows 66%: the power supply is at its limit." When only some of its
// lights are held back, the figure is theirs, and the line says so.
func heldText(asked, shows float64, part bool, supplies, outputs int) string {
	pct := func(x float64) string { return strconv.Itoa(int(x)) + "%" }
	s := "You asked for " + pct(asked) + ". "
	if part {
		s += "Part of it shows " + pct(shows)
	} else {
		s += "The house shows " + pct(shows)
	}
	switch {
	case supplies == 1:
		s += ": the power supply is at its limit."
	case supplies > 1:
		s += ": the power supplies are at their limit."
	case outputs == 1:
		s += ": a controller's output is at its limit."
	default:
		s += ": controllers' outputs are at their limit."
	}
	return s
}

// controllerPower is each controller's delivered figure: the lowest scale
// any of its lights got, and which of its own limits are at their limit.
// A controller can be held back by another's limit when the power group
// shares one scale (glowstack.yaml power.group); its own list is then
// empty. In the site document's controller order, without stand-ins.
func controllerPower(s output.LightScales, runs []classRun, site *Site) []ControllerPower {
	low := make(map[string]float64, len(s.Layout.Controllers))
	for _, c := range s.Layout.Controllers {
		k := float32(1)
		if c.Pixels > 0 {
			n, _ := perClass(s, runs, [][2]int32{{c.Base, c.Base + int32(c.Pixels) - 1}})
			for cl, count := range n {
				if count > 0 {
					k = min(k, s.Scale[cl])
				}
			}
		}
		low[c.ID] = float64(k)
	}
	out := make([]ControllerPower, 0, len(site.Controllers))
	for _, c := range site.Controllers {
		k, ok := low[c.ID]
		if c.Unassigned || !ok {
			continue
		}
		p := ControllerPower{Controller: c.ID, Delivered: percent(k) / 100, AtLimit: []int{}}
		for mi, m := range s.Meters {
			if m.Controller == c.ID && m.MaxMA > 0 && float64(s.Need[mi]) < atLimit {
				p.AtLimit = append(p.AtLimit, m.Output)
			}
		}
		slices.Sort(p.AtLimit)
		out = append(out, p)
	}
	return out
}
