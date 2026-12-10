// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"fmt"
	"slices"
	"strings"
)

// Nothing on disk names a controller index. Runs name outputs, and
// anchors, ends, dead ranges and area ranges count from a run's first LED
// (or an output's), so changing one output's count moves nothing else.
// resolve derives the controller indices everything downstream works in.

// outputStarts numbers c's outputs, lays them end to end and sets
// c.Pixels to their total. Without outputs (a Config built in code),
// c.Pixels is left as set.
func outputStarts(c *Controller) {
	if len(c.Outputs) == 0 {
		return
	}
	start := 0
	for i := range c.Outputs {
		o := &c.Outputs[i]
		if o.Number == 0 {
			o.Number = i + 1
		}
		o.Start = start
		start += max(o.Count, 0)
	}
	c.Pixels = start
}

// outputRange returns the controller index range of outputs first…last
// (1-based, inclusive), or false.
func outputRange(c *Controller, first, last int) (lo, hi int, ok bool) {
	if first < 1 || last < first || last > len(c.Outputs) {
		return 0, 0, false
	}
	return c.Outputs[first-1].Start, c.Outputs[last-1].Start + c.Outputs[last-1].Count - 1, true
}

// resolve derives every controller index from layout.yaml's and
// anchors.yaml's run and output references. Load calls it after decoding
// and before applyMeasured.
func (c *Config) resolve() error {
	v := &validator{}
	for i := range c.Controllers {
		outputStarts(&c.Controllers[i])
	}
	runs := map[string]*Strip{}
	for i := range c.Layout.Strips {
		r := &c.Layout.Strips[i]
		v.resolveRun(c, r)
		if r.ID != "" {
			runs[r.ID] = r
		}
	}
	for i := range c.Layout.Dead {
		more, _ := v.resolveDead(c, runs, &c.Layout.Dead[i], false)
		c.Layout.Dead = append(c.Layout.Dead, more...)
	}

	// anchors.yaml
	stale := map[string]*staleRun{}
	var staleOrder []string
	measuredAt := func(r *Strip, pixels int, pos Pos) {
		if pixels == 0 {
			v.errorf(pos, "run %q: missing pixels (the run's LED count when this was measured)", r.ID)
			return
		}
		if pixels == r.Count() {
			return
		}
		s := stale[r.ID]
		if s == nil {
			s = &staleRun{run: r.ID, pos: pos, now: r.Count()}
			stale[r.ID] = s
			staleOrder = append(staleOrder, r.ID)
		}
		s.n++
		if !slices.Contains(s.then, pixels) {
			s.then = append(s.then, pixels)
		}
	}
	for i := range c.Anchors {
		a := &c.Anchors[i]
		r := runs[a.Run]
		if r == nil {
			continue // Validate reports unknown runs
		}
		a.Controller, a.Index = r.LED(a.Offset)
		measuredAt(r, a.Pixels, a.Pos)
	}
	for i := range c.Ends {
		e := &c.Ends[i]
		r := runs[e.Run]
		if r == nil {
			continue // applyMeasured reports unknown runs
		}
		segs := r.stretches()
		if len(segs) == 0 {
			continue
		}
		firstBase, lastBase := 0, r.Count()-segs[len(segs)-1].Len()
		if r.Reverse {
			firstBase, lastBase = lastBase, firstBase
		}
		end := func(off *int, wantBase int, which string) *int {
			if off == nil {
				return nil
			}
			if _, base := r.StretchAt(*off); base != wantBase {
				v.errorf(e.Pos, "ends for run %q: %s %d isn't on the output at that end of its path", e.Run, which, *off)
				return nil
			}
			_, x := r.LED(*off)
			return &x
		}
		e.FirstIndex = end(e.First, firstBase, "first")
		e.LastIndex = end(e.Last, lastBase, "last")
		measuredAt(r, e.Pixels, e.Pos)
	}
	for i, n := 0, len(c.MeasuredDead); i < n; i++ {
		d := &c.MeasuredDead[i]
		more, ok := v.resolveDead(c, runs, d, true)
		c.MeasuredDead = append(c.MeasuredDead, more...)
		if d = &c.MeasuredDead[i]; ok && d.Run != "" {
			measuredAt(runs[d.Run], d.Pixels, d.Pos)
		}
	}
	for _, id := range staleOrder {
		c.Warnings = append(c.Warnings, stale[id].warning())
	}
	return v.errs.Err()
}

// staleRun collects anchors.yaml entries measured when a run had a
// different LED count.
type staleRun struct {
	run  string
	pos  Pos
	n    int
	then []int
	now  int
}

func (s *staleRun) warning() *Error {
	then := make([]string, len(s.then))
	for i, p := range s.then {
		then[i] = fmt.Sprint(p)
	}
	what := "1 measurement in anchors.yaml was"
	if s.n > 1 {
		what = fmt.Sprintf("%d measurements in anchors.yaml were", s.n)
	}
	return Errorf(s.pos, "run %s: %s taken when it had %s LEDs; it now has %d. "+
		"If LEDs were added or removed at its far end, `glowstack anchors accept %s`; otherwise "+
		"`glowstack anchors shift %s AT N` or `glowstack anchors clear %s`",
		s.run, what, strings.Join(then, " or "), s.now, s.run, s.run, s.run)
}

// resolveRun derives r.Stretches and r.Indices from its outputs and LEDs,
// and its anchors' indices from their offsets.
func (v *validator) resolveRun(c *Config, r *Strip) {
	entries := r.Outputs
	switch {
	case r.Output != 0 && r.Outputs != nil:
		v.errorf(r.Pos, "run %q: give output or outputs, not both", r.ID)
		return
	case r.Outputs != nil:
		if len(r.Outputs) == 0 {
			v.errorf(r.Pos, "run %q: outputs is empty", r.ID)
			return
		}
	case r.Output == 0:
		v.errorf(r.Pos, "run %q: missing output (WLED's output number, from 1)", r.ID)
		return
	default:
		entries = []StripOutput{{Pos: r.Pos, Output: r.Output}}
	}
	var segs []Stretch
	for _, o := range entries {
		id := o.Controller
		if id == "" {
			id = r.Controller
		}
		ctl, ok := c.Controller(id)
		if !ok {
			if o.Controller != "" {
				v.errorf(o.Pos, "run %q: unknown controller %q", r.ID, o.Controller)
			}
			return // Validate reports the strip's own controller
		}
		lo, hi, ok := outputRange(ctl, o.Output, o.Output)
		if !ok {
			v.errorf(o.Pos, "run %q: controller %q has no output %d (it has %d)", r.ID, ctl.ID, o.Output, len(ctl.Outputs))
			return
		}
		if o.LEDs != nil {
			a, b := o.LEDs[0], o.LEDs[1]
			if a < 0 || b < a || lo+b > hi {
				v.errorf(o.Pos, "run %q: leds [%d, %d] outside %s's 0–%d (low to high; reverse sets direction)", r.ID, a, b, ctl.Outputs[o.Output-1].Name(), hi-lo)
				return
			}
			lo, hi = lo+a, lo+b
		}
		s := Stretch{Controller: id, From: lo, To: hi}
		if o.Reverse {
			s.From, s.To = hi, lo
		}
		if n := len(segs); n > 0 && segs[n-1].Controller == id && s.Step() == segs[n-1].Step() && segs[n-1].To+s.Step() == s.From {
			segs[n-1].To = s.To // consecutive outputs make one stretch
		} else {
			segs = append(segs, s)
		}
	}
	if r.LEDs != nil {
		a, b := r.LEDs[0], r.LEDs[1]
		n := 0
		for _, s := range segs {
			n += s.Len()
		}
		if a < 0 || b < a || b >= n {
			v.errorf(r.Pos, "run %q: leds [%d, %d] outside the output's 0–%d (low to high; reverse sets direction)", r.ID, a, b, n-1)
			return
		}
		segs = trimStretches(segs, a, b)
	}
	if r.Controller == "" {
		r.Controller = segs[0].Controller
	}
	r.Stretches = segs
	r.span = nil
	if len(segs) == 1 {
		r.span = &[2]int{min(segs[0].From, segs[0].To), max(segs[0].From, segs[0].To)}
	}
	r.Indices = [2]int{segs[0].From, segs[len(segs)-1].To}
	if r.Reverse {
		r.Indices = [2]int{r.Indices[1], r.Indices[0]}
	}
	n := r.Count()
	for j := range r.Anchors {
		a := &r.Anchors[j]
		if a.Offset == nil {
			continue
		}
		if *a.Offset < 0 || *a.Offset >= n {
			v.errorf(a.Pos, "anchor %q: offset %d outside run %q's 0–%d", a.Node, *a.Offset, r.ID, n-1)
			continue
		}
		ctl, idx := r.LED(*a.Offset)
		a.Controller, a.Index = ctl, &idx
	}
}

// trimStretches keeps offsets a…b of segs.
func trimStretches(segs []Stretch, a, b int) []Stretch {
	var out []Stretch
	base := 0
	for _, s := range segs {
		n := s.Len()
		if lo, hi := max(a-base, 0), min(b-base, n-1); lo <= hi {
			out = append(out, Stretch{Controller: s.Controller, From: s.From + lo*s.Step(), To: s.From + hi*s.Step()})
		}
		base += n
	}
	return out
}

// runRange resolves offsets a…b on r to controller index ranges, one per
// stretch they cover, lowest first in each.
func runRange(r *Strip, a, b int) []Stretch {
	if a < 0 || b < a || b >= r.Count() {
		return nil
	}
	out := trimStretches(r.stretches(), a, b)
	for i, s := range out {
		out[i].From, out[i].To = min(s.From, s.To), max(s.From, s.To)
	}
	return out
}

// resolveDead derives d.Controller and d.Indices. measured says d is from
// anchors.yaml. It returns false if d couldn't be resolved. A run range
// over more than one stretch resolves to its first; the rest come back as
// more entries.
func (v *validator) resolveDead(c *Config, runs map[string]*Strip, d *Dead, measured bool) (more []Dead, ok bool) {
	switch {
	case d.Run != "" && (d.Controller != "" || d.Output != 0 || d.LEDs != nil):
		v.errorf(d.Pos, "dead: give {run, offsets} or {controller, output, leds}, not both")
	case d.Run != "":
		r := runs[d.Run]
		if r == nil {
			v.errorf(d.Pos, "dead: unknown run %q", d.Run)
			return nil, false
		}
		if d.Offsets == nil {
			v.errorf(d.Pos, "dead on run %q: missing offsets", d.Run)
			return nil, false
		}
		a, b := d.Offsets[0], d.Offsets[1]
		segs := runRange(r, a, b)
		if segs == nil {
			v.errorf(d.Pos, "dead: offsets [%d, %d] outside run %q's 0–%d", a, b, d.Run, r.Count()-1)
			return nil, false
		}
		for i, s := range segs {
			x := *d
			x.Controller, x.Indices = s.Controller, [2]int{s.From, s.To}
			if i == 0 {
				*d = x
			} else {
				more = append(more, x)
			}
		}
		return more, true
	case d.Controller != "":
		if measured && d.Pixels != 0 {
			v.errorf(d.Pos, "dead: pixels applies to run ranges only")
		}
		ctl, ok := c.Controller(d.Controller)
		if !ok {
			v.errorf(d.Pos, "dead: unknown controller %q", d.Controller)
			return nil, false
		}
		if d.LEDs == nil || d.Output == 0 {
			v.errorf(d.Pos, "dead on controller %q: give output and leds", d.Controller)
			return nil, false
		}
		lo, hi, ok := outputRange(ctl, d.Output, d.Output)
		if !ok {
			v.errorf(d.Pos, "dead: controller %q has no output %d", d.Controller, d.Output)
			return nil, false
		}
		a, b := d.LEDs[0], d.LEDs[1]
		if a < 0 || b < a || lo+b > hi {
			v.errorf(d.Pos, "dead: leds [%d, %d] outside %s's 0–%d", a, b, ctl.Outputs[d.Output-1].Name(), hi-lo)
			return nil, false
		}
		d.Indices = [2]int{lo + a, lo + b}
		return nil, true
	default:
		v.errorf(d.Pos, "dead: give {run, offsets} or {controller, output, leds}")
	}
	return nil, false
}
