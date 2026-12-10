// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"fmt"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// Target kinds: what's being calibrated.
const (
	KindAnchor = "anchor" // which pixel sits at a node on a run
	KindEnd    = "end"    // a run's first or last pixel
	KindLink   = "link"   // the two nodes of a link edge, which should line up
	KindGap    = "gap"    // a gap edge's length, entered by hand
	KindDead   = "dead"   // a range of dead pixels on a controller
	KindBands  = "bands"  // the coarse band view over a run or a controller
)

// Run ends.
const (
	EndFirst = "first"
	EndLast  = "last"
)

// Target names what's being calibrated, in house terms.
type Target struct {
	Kind       string `json:"kind"`
	Run        string `json:"run,omitempty"`        // anchor, end, bands
	Node       string `json:"node,omitempty"`       // anchor
	End        string `json:"end,omitempty"`        // end: first | last
	From       string `json:"from,omitempty"`       // link, gap: node ids
	To         string `json:"to,omitempty"`         // link, gap
	Controller string `json:"controller,omitempty"` // dead, bands
	Indices    []int  `json:"indices,omitempty"`    // dead: first and last index (or one)
}

// String describes the target, e.g. "anchor shed-sw on shed-eave".
func (t Target) String() string {
	switch t.Kind {
	case KindAnchor:
		return fmt.Sprintf("anchor %s on %s", t.Node, t.Run)
	case KindEnd:
		return fmt.Sprintf("%s end of %s", t.End, t.Run)
	case KindLink:
		return fmt.Sprintf("link %s–%s", t.From, t.To)
	case KindGap:
		return fmt.Sprintf("gap %s–%s", t.From, t.To)
	case KindDead:
		return fmt.Sprintf("dead pixels on %s %v", t.Controller, t.Indices)
	case KindBands:
		if t.Run != "" {
			return "bands on run " + t.Run
		}
		return "bands on controller " + t.Controller
	}
	return t.Kind
}

// Cursor is one pixel being placed: an anchor, a run end, one side of a
// link or gap, one end of a dead range.
type Cursor struct {
	Label      string `json:"label"`          // node id, "first", "last", "from", "to"
	Run        string `json:"run,omitempty"`  // the run it's on, if any
	Node       string `json:"node,omitempty"` // the node it places, if any
	Controller string `json:"controller,omitempty"`
	// Index is where the cursor is now (controller index); -1 if the node
	// has no pixel (a node only gaps and links reach).
	Index int `json:"index"`
	// Estimate is where the layout puts it now; Source says why
	// (measured, estimated, end, configured).
	Estimate int    `json:"estimate"`
	Source   string `json:"source"`
	// Fixed cursors can't be nudged: a run end seen from a link or gap
	// (calibrate it as the run's end instead).
	Fixed bool `json:"fixed,omitempty"`
	Min   int  `json:"min"` // bounds for Index (on a run, Light's bounds as indices)
	Max   int  `json:"max"`
	// first and last bound Light for a cursor on a run, which moves by
	// light so it can pass from one output to the next. estLight is
	// Estimate's light number along the strip.
	first, last int
	estLight    int
	Moved       bool `json:"moved,omitempty"` // nudged away from Estimate

	// Light is Index as the screens number it: from 1 along its strip,
	// from where the strip's data comes in (the config's lowest light in
	// data order); 0 off a strip. Stored indices never change.
	Light int `json:"light"`
	// Dead is set when the light is recorded as out: it shows nothing on
	// the house, so a screen draws the mark as a dark spot.
	Dead bool `json:"dead,omitempty"`
	// Lo and Hi say why the cursor stops where it does (Min and Max), so
	// a screen gives the reason before the press.
	Lo *Bound `json:"lo,omitempty"`
	Hi *Bound `json:"hi,omitempty"`
}

// lightOf is controller index idx on controller ctl as light n along
// run, from 1; 0 off the run.
func lightOf(l *layout.Layout, run, ctl string, idx int) int {
	r, err := findRun(l, run)
	if err != nil || idx < 0 {
		return 0
	}
	return lightAt(r, ctl, idx)
}

// lightAt is (ctl, idx) as light n along r: its offset in the config's
// outputs, from 1. Lights number the strip from where its data comes in,
// so a measured end does not renumber them, and count on past the
// config's ends on the end outputs. 0 off the strip.
func lightAt(r *layout.Strip, ctl string, idx int) int {
	if k, ok := r.Config.OffsetAt(ctl, idx); ok {
		return k + 1
	}
	return 0
}

// ledAt is light n of r as a controller and index: lightAt's inverse.
func ledAt(r *layout.Strip, n int) (ctl string, idx int) {
	return r.Config.LED(n - 1)
}

// pathLights are the lights of r's first and last pixel in run order, as
// it is now (a measured end moves them).
func pathLights(r *layout.Strip) (first, last int) {
	ps := r.Config.PathStretches()
	return lightAt(r, ps[0].Controller, ps[0].From), lightAt(r, ps[len(ps)-1].Controller, ps[len(ps)-1].To)
}

// stretchOf is the stretch of r (in run order) that holds light n: the
// first or last for a light past the strip's ends.
func stretchOf(l *layout.Layout, r *layout.Strip, n int) layout.Stretch {
	ctl, idx := ledAt(r, n)
	for _, s := range r.Stretches {
		if l.Controllers[s.Controller].ID == ctl && (idx-s.First)*s.Step() >= 0 && (idx-s.Last)*s.Step() <= 0 {
			return s
		}
	}
	if first, last := pathLights(r); (n < first) == (first < last) {
		return r.Stretches[0]
	}
	return r.Stretches[len(r.Stretches)-1]
}

// configLights is how many lights the config gives a run, before any
// measured end.
func configLights(r *layout.Strip) int {
	if r.Config != nil {
		return r.Config.Count()
	}
	return r.Count
}

// deadAt reports whether controller index idx is recorded as out.
func deadAt(l *layout.Layout, controller string, idx int) bool {
	g, ok := l.PixelID(controller, idx)
	return ok && l.Pixels[g].Dead
}

// plan is a target resolved against the current layout.
type plan struct {
	cursors []Cursor
	// gap: its current length in meters.
	length float64
}

// resolve checks t against l and works out its cursors.
func resolve(l *layout.Layout, cfg *config.Config, t Target) (*plan, error) {
	p := &plan{}
	switch t.Kind {
	case KindAnchor:
		r, err := findRun(l, t.Run)
		if err != nil {
			return nil, err
		}
		a, ok := anchorOn(l, r, t.Node)
		if !ok {
			return nil, notFound("node %q isn't on run %s's path", t.Node, r.ID)
		}
		if a.Source == layout.SourceEnd {
			return nil, invalidf("%s is an end of run %s; calibrate it as the run's end (kind %q)", t.Node, r.ID, KindEnd)
		}
		p.cursors = []Cursor{runCursor(l, r, a)}
	case KindEnd:
		r, err := findRun(l, t.Run)
		if err != nil {
			return nil, err
		}
		switch t.End {
		case EndFirst, EndLast:
		case "":
			return nil, invalidf("end: want %q or %q", EndFirst, EndLast)
		default:
			return nil, invalidf("end: want %q or %q, not %q", EndFirst, EndLast, t.End)
		}
		ps := r.Config.PathStretches()
		ctl, idx := ps[0].Controller, ps[0].From
		if t.End == EndLast {
			ctl, idx = ps[len(ps)-1].Controller, ps[len(ps)-1].To
		}
		source := "configured"
		if endMeasured(cfg, r.ID, t.End) {
			source = config.SourceMeasured
		}
		c := Cursor{Label: t.End, Run: r.ID, Controller: ctl, Index: idx, Estimate: idx, estLight: lightAt(r, ctl, idx), Source: source}
		lo, hi := endLights(l, r, t.End)
		c.bound(l, r, lo, hi)
		p.cursors = []Cursor{c}
	case KindLink, KindGap:
		var edge *layout.Edge
		want := layout.EdgeLink
		if t.Kind == KindGap {
			want = layout.EdgeGap
		}
		from, ok1 := l.CornerIndex(t.From)
		to, ok2 := l.CornerIndex(t.To)
		if !ok1 || !ok2 {
			return nil, notFound("no %s between %q and %q", t.Kind, t.From, t.To)
		}
		for i := range l.Edges {
			e := &l.Edges[i]
			if e.Kind == want && (e.From == from && e.To == to || e.From == to && e.To == from) {
				edge = e
				break
			}
		}
		if edge == nil {
			return nil, notFound("no %s between %q and %q", t.Kind, t.From, t.To)
		}
		p.length = edge.Length
		for _, n := range []string{t.From, t.To} {
			p.cursors = append(p.cursors, nodeCursor(l, n, t.Kind == KindGap))
		}
	case KindDead:
		c, err := findController(l, t.Controller)
		if err != nil {
			return nil, err
		}
		if len(t.Indices) < 1 || len(t.Indices) > 2 {
			return nil, invalidf("dead: give the first and last dead index (or one)")
		}
		lo, hi := t.Indices[0], t.Indices[len(t.Indices)-1]
		for _, i := range []int{lo, hi} {
			if i < 0 || i >= c.Pixels {
				return nil, invalidf("dead: index %d outside controller %s's 0–%d", i, c.ID, c.Pixels-1)
			}
		}
		for j, idx := range []int{min(lo, hi), max(lo, hi)} {
			p.cursors = append(p.cursors, Cursor{Label: []string{"from", "to"}[j], Controller: c.ID,
				Index: idx, Estimate: idx, Source: "chosen", Min: 0, Max: c.Pixels - 1})
		}
	case KindBands:
		switch {
		case t.Run != "" && t.Controller != "":
			return nil, invalidf("bands: give a run or a controller, not both")
		case t.Run != "":
			if _, err := findRun(l, t.Run); err != nil {
				return nil, err
			}
		default:
			if _, err := findController(l, t.Controller); err != nil {
				return nil, err
			}
		}
	default:
		return nil, invalidf("unknown target kind %q (want anchor, end, link, gap, dead or bands)", t.Kind)
	}
	return p, nil
}

func findRun(l *layout.Layout, id string) (*layout.Strip, error) {
	ri, ok := l.StripIndex(id)
	if !ok {
		return nil, notFound("no run %q", id)
	}
	return &l.Strips[ri], nil
}

func findController(l *layout.Layout, id string) (*layout.Controller, error) {
	for i := range l.Controllers {
		if l.Controllers[i].ID == id {
			return &l.Controllers[i], nil
		}
	}
	return nil, notFound("no controller %q", id)
}

func anchorOn(l *layout.Layout, r *layout.Strip, node string) (layout.Anchor, bool) {
	n, ok := l.CornerIndex(node)
	if !ok {
		return layout.Anchor{}, false
	}
	for _, a := range r.Anchors {
		if a.Corner == n {
			return a, true
		}
	}
	return layout.Anchor{}, false
}

func runCursor(l *layout.Layout, r *layout.Strip, a layout.Anchor) Cursor {
	node := l.Corners[a.Corner].ID
	ctl := l.Controllers[a.Controller].ID
	c := Cursor{Label: node, Run: r.ID, Node: node, Controller: ctl,
		Index: a.Index, Estimate: a.Index, estLight: lightAt(r, ctl, a.Index), Source: a.Source}
	lo, hi := lightSpan(r)
	c.bound(l, r, lo, hi)
	return c
}

// bound keeps run cursor c within lights lo to hi of r.
func (c *Cursor) bound(l *layout.Layout, r *layout.Strip, lo, hi int) {
	c.first, c.last = lo, hi
	_, a := ledAt(r, lo)
	_, b := ledAt(r, hi)
	c.Min, c.Max = min(a, b), max(a, b)
	n := lightAt(r, c.Controller, c.Index)
	c.put(l, r, max(lo, min(hi, n)))
}

// put moves run cursor c to light n of r.
func (c *Cursor) put(l *layout.Layout, r *layout.Strip, n int) {
	c.Controller, c.Index = ledAt(r, n)
	c.Light, c.Dead = n, deadAt(l, c.Controller, c.Index)
	c.Moved = c.Light != c.estLight
}

// endLights are the lights a run end may move between: its configured
// terminal stretch and any free controller LEDs outward past that end.
func endLights(l *layout.Layout, r *layout.Strip, end string) (lo, hi int) {
	s := r.Stretches[0]
	if end == EndLast {
		s = r.Stretches[len(r.Stretches)-1]
	}
	ctl := l.Controllers[s.Controller]
	a, b := lightAt(r, ctl.ID, s.First), lightAt(r, ctl.ID, s.Last)
	lo, hi = min(a, b), max(a, b)
	if r.Config == nil {
		return lo, hi
	}
	wantLast := (end == EndLast) != r.Config.Reverse
	k := 0
	if wantLast {
		k = configLights(r) - 1
	}
	cs, base := r.Config.StretchAt(k)
	lo, hi = min(lo, base+1), max(hi, base+cs.Len())
	step, idx := -cs.Step(), cs.From
	if wantLast {
		step, idx = cs.Step(), cs.To
	}
	ext := 0
	for next := idx + step; next >= 0 && next < ctl.Pixels; next += step {
		if _, on := r.Config.OffsetOf(ctl.ID, next); on {
			break
		}
		ext++
	}
	if wantLast {
		hi = max(hi, base+cs.Len()+ext)
	} else {
		lo = min(lo, base+1-ext)
	}
	return lo, hi
}

// nodeCursor places a link's or gap's node: at its anchor on the run whose
// interior it's on (nudgeable), else at the run end it is (fixed), else
// nowhere.
func nodeCursor(l *layout.Layout, node string, gap bool) Cursor {
	var end *Cursor
	for i := range l.Strips {
		r := &l.Strips[i]
		a, ok := anchorOn(l, r, node)
		if !ok {
			continue
		}
		c := runCursor(l, r, a)
		if a.Source != layout.SourceEnd {
			c.Fixed = gap // a gap is measured with a tape, not by moving its ends
			return c
		}
		if end == nil {
			c.Fixed = true
			end = &c
		}
	}
	if end != nil {
		return *end
	}
	return Cursor{Label: node, Node: node, Index: -1, Estimate: -1, Source: "none", Fixed: true}
}

func endMeasured(cfg *config.Config, run, end string) bool {
	for _, e := range cfg.Ends {
		if e.Run == run && (end == EndFirst && e.First != nil || end == EndLast && e.Last != nil) {
			return true
		}
	}
	return false
}

// spec is one calibration layer to show.
type spec struct {
	target string // area id (run:<id> or controller:<id>)
	params map[string]any
}

// layers works out the calibration layers for target t with cursors cs,
// side being the active cursor.
func layers(l *layout.Layout, t Target, cs []Cursor, side int) []spec {
	base := func(controller string) int {
		c, _ := findController(l, controller)
		return int(c.Base)
	}
	// ruler is drawn on the stretch of r that cursor c is on.
	ruler := func(r *layout.Strip, c Cursor) map[string]any {
		s := stretchOf(l, r, c.Light)
		return map[string]any{
			"mode": ModeRuler, "base": int(l.Controllers[s.Controller].Base), "focus": c.Index, "dir": s.Step(),
			"lo": min(s.First, s.Last), "hi": max(s.First, s.Last),
		}
	}
	switch t.Kind {
	case KindAnchor:
		r, _ := findRun(l, cs[0].Run)
		return []spec{{layout.AreaRunPrefix + r.ID, ruler(r, cs[0])}}
	case KindEnd:
		// Over the whole controller, so the ruler reaches past a measured
		// end up to the config's; lights outside the config's span are
		// black.
		r, _ := findRun(l, cs[0].Run)
		p := ruler(r, cs[0])
		s, _ := r.Config.StretchAt(cs[0].Light - 1)
		p["lo"], p["hi"] = min(s.From, s.To), max(s.From, s.To)
		return []spec{{layout.AreaControllerPrefix + cs[0].Controller, p}}
	case KindGap:
		return gapSpecs(l, cs)
	case KindLink:
		// One layer per run involved. The active side gets the ruler; the
		// other is a plain white pixel (a second focus if they share a run).
		var out []spec
		order := []int{side}
		for i := range cs {
			if i != side {
				order = append(order, i)
			}
		}
		for _, i := range order {
			c := cs[i]
			if c.Run == "" || c.Index < 0 {
				continue
			}
			r, _ := findRun(l, c.Run)
			p := ruler(r, c)
			if j := slices.IndexFunc(out, func(s spec) bool { return s.target == layout.AreaRunPrefix+c.Run }); j >= 0 {
				if out[j].params["base"] == p["base"] {
					out[j].params["also"] = c.Index
				}
				continue
			}
			if i != side {
				p["reach"] = 0
			}
			out = append(out, spec{layout.AreaRunPrefix + r.ID, p})
		}
		return out
	case KindDead:
		p := map[string]any{"mode": ModeRuler, "base": base(t.Controller), "focus": cs[side].Index,
			"dir": 1, "mark_lo": cs[0].Index, "mark_hi": cs[1].Index}
		return []spec{{layout.AreaControllerPrefix + t.Controller, p}}
	case KindBands:
		if t.Run != "" {
			r, _ := findRun(l, t.Run)
			return []spec{{layout.AreaRunPrefix + r.ID, map[string]any{"mode": ModeBands, "base": int(l.Controllers[r.Controller].Base)}}}
		}
		return []spec{{layout.AreaControllerPrefix + t.Controller, map[string]any{"mode": ModeBands, "base": base(t.Controller)}}}
	}
	return nil
}

// controllersOf lists the controllers a target's layers light.
func controllersOf(l *layout.Layout, specs []spec) []string {
	var out []string
	for _, s := range specs {
		a, ok := l.Area(s.target)
		if !ok {
			continue
		}
		for _, g := range a.Pixels {
			if id := l.Controllers[l.Pixels[g].Controller].ID; !slices.Contains(out, id) {
				out = append(out, id)
			}
		}
	}
	return out
}

// Item is one entry in the progress list.
type Item struct {
	Target Target `json:"target"`
	Label  string `json:"label"`
	// Index is the solved index (anchors) or "" for links and gaps.
	Index  *int     `json:"index,omitempty"`
	Source string   `json:"source"` // measured | estimated (anchors); measured | configured (gaps); partial (links)
	Done   bool     `json:"done"`
	Length *float64 `json:"length,omitempty"` // gaps: meters
}

// progress lists every anchor in run order, then links and gaps.
func progress(l *layout.Layout, cfg *config.Config) []Item {
	var out []Item
	for _, r := range l.Strips {
		for _, a := range r.Anchors {
			if a.Source == layout.SourceEnd {
				continue
			}
			idx := a.Index
			node := l.Corners[a.Corner].ID
			out = append(out, Item{Target: Target{Kind: KindAnchor, Run: r.ID, Node: node},
				Label: r.ID + " · " + node, Index: &idx, Source: a.Source, Done: a.Source == layout.SourceMeasured})
		}
	}
	for _, e := range l.Edges {
		if e.Kind == layout.EdgeStrip {
			continue
		}
		from, to := l.Corners[e.From].ID, l.Corners[e.To].ID
		if e.Kind == layout.EdgeLink {
			done, some := true, false
			for _, n := range []string{from, to} {
				c := nodeCursor(l, n, false)
				switch {
				case c.Source == layout.SourceMeasured:
					some = true
				case c.Fixed:
				default:
					done = false
				}
			}
			src := config.SourceEstimated
			switch {
			case done:
				src = config.SourceMeasured
			case some:
				src = "partial"
			}
			out = append(out, Item{Target: Target{Kind: KindLink, From: from, To: to}, Label: "link " + from + "–" + to, Source: src, Done: done})
			continue
		}
		length := e.Length
		done := slices.ContainsFunc(cfg.Gaps, func(g config.GapOverride) bool { return sameGap(g, from, to) })
		src := "configured"
		if done {
			src = config.SourceMeasured
		}
		out = append(out, Item{Target: Target{Kind: KindGap, From: from, To: to}, Label: "gap " + from + "–" + to,
			Source: src, Done: done, Length: &length})
	}
	return out
}
