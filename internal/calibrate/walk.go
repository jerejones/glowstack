// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"fmt"
	"maps"
	"math"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
)

// The walk (decision E6.3): what is left to measure, the corners not yet
// measured on strips that can light and the gaps still at the config's
// figure, ordered as a walk around the house rather than as a list. The
// order is a nearest-neighbor tour from the config's first point,
// shortened by 2-opt, so it is never longer than the nearest-neighbor
// tour (a test checks it). Points with no known position go last, in the
// config's order. A step skipped once comes round again after the rest;
// skipped twice, or on a strip left for now, it is left to do.

// WalkStep is one point of the walk.
type WalkStep struct {
	Target Target `json:"target"`
	Kind   string `json:"kind"` // "corner" or "gap"
	// Strip is the corner's strip (its id), and Corner its number along
	// it in the order of its lights, from 1; Light where the layout puts
	// it now, from 1.
	Strip  string `json:"strip,omitempty"`
	Name   string `json:"name"`
	Corner int    `json:"corner,omitempty"`
	Light  int    `json:"light,omitempty"`
	// Skipped is how many times it was skipped.
	Skipped int       `json:"skipped,omitempty"`
	At      *Position `json:"at,omitempty"`
	// Next is the way to the next step of the walk.
	Next *Leg `json:"next,omitempty"`
}

// Position is a position in the site's meters (Z up).
type Position struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

// Leg is the way from one step to the next: how far, and which way, in
// the site's meters.
type Leg struct {
	Meters float64 `json:"meters"`
	DX     float64 `json:"dx"`
	DY     float64 `json:"dy"`
	DZ     float64 `json:"dz"`
}

// walkState is what the session remembers about the walk: skips, strips
// left for now, and (in practice mode) what was walked without saving.
type walkState struct {
	skips map[string]int
	left  map[string]bool // run ids
	done  map[string]bool // practiced
}

func (w walkState) clone() walkState {
	return walkState{skips: maps.Clone(w.skips), left: maps.Clone(w.left), done: maps.Clone(w.done)}
}

func (w *walkState) skip(t Target) {
	if w.skips == nil {
		w.skips = map[string]int{}
	}
	w.skips[targetKey(t)]++
}

func (w *walkState) practiced(t Target) {
	if w.done == nil {
		w.done = map[string]bool{}
	}
	w.done[targetKey(t)] = true
}

func (w *walkState) leave(run string) {
	if w.left == nil {
		w.left = map[string]bool{}
	}
	w.left[run] = true
}

func targetKey(t Target) string {
	switch t.Kind {
	case KindAnchor:
		return "anchor\x00" + t.Run + "\x00" + t.Node
	case KindGap:
		return "gap\x00" + min(t.From, t.To) + "\x00" + max(t.From, t.To)
	}
	return t.String()
}

// cache holds what is worked out once per config generation.
type cache struct {
	walk  []WalkStep
	ready bool
	base  *config.Config // the config without the data folder: the config's figures
	tried bool
	areas map[string][][]string // run id → areas of each light, in run order
}

// canLight reports whether a strip can light: it is not recorded as not
// wired yet, and a real controller feeds it.
func canLight(l *layout.Layout, r *layout.Run) bool {
	if names.Unassigned(r.ID) || names.Unassigned(l.Controllers[r.Controller].ID) {
		return false
	}
	if r.Plan >= 0 && r.PlanPath != nil && l.Plans[r.Plan].Scene != nil {
		if sr := l.Plans[r.Plan].Scene.Runs[r.PlanPath.ID]; sr != nil {
			switch sr.Status {
			case "", "working", "repair", "replace":
			default:
				return false
			}
		}
	}
	return true
}

// position is a light's position, or nil when it is not known.
func position(l *layout.Layout, controller string, idx int) *Position {
	g, ok := l.PixelID(controller, idx)
	if !ok {
		return nil
	}
	p := l.Pixels[g]
	if math.IsNaN(float64(p.X)) || math.IsNaN(float64(p.Y)) {
		return nil
	}
	z := float64(p.Z)
	if math.IsNaN(z) {
		z = 0
	}
	return &Position{X: float64(p.X), Y: float64(p.Y), Z: z}
}

func dist(a, b *Position) float64 {
	return math.Sqrt((a.X-b.X)*(a.X-b.X) + (a.Y-b.Y)*(a.Y-b.Y) + (a.Z-b.Z)*(a.Z-b.Z))
}

// walkPoints are the walk's points in the config's order.
func (m *Manager) walkPoints() []WalkStep {
	l, cfg := m.view.Layout, m.view.Config
	var out []WalkStep
	for i := range l.Runs {
		r := &l.Runs[i]
		if !canLight(l, r) {
			continue
		}
		for _, c := range corners(l, r) {
			if c.measured {
				continue
			}
			ctl := l.Controllers[r.Controller].ID
			out = append(out, WalkStep{Target: Target{Kind: KindAnchor, Run: r.ID, Node: c.node}, Kind: "corner",
				Strip: r.ID, Name: m.cornerName(r.ID, c.node), Corner: c.number, Light: c.light, At: position(l, ctl, c.index)})
		}
	}
	for _, e := range l.Edges {
		if e.Kind != layout.Gap {
			continue
		}
		from, to := l.Nodes[e.From].ID, l.Nodes[e.To].ID
		if slices.ContainsFunc(cfg.Gaps, func(g config.GapOverride) bool { return sameGap(g, from, to) }) {
			continue
		}
		t := Target{Kind: KindGap, From: from, To: to}
		a, b := gapPoint(l, from), gapPoint(l, to)
		if a.Run == "" || b.Run == "" || !runLights(l, a.Run) || !runLights(l, b.Run) {
			continue
		}
		s := WalkStep{Target: t, Kind: "gap", Name: m.gapName(t)}
		pa, pb := position(l, a.Controller, a.LitIndex), position(l, b.Controller, b.LitIndex)
		if pa != nil && pb != nil {
			s.At = &Position{X: (pa.X + pb.X) / 2, Y: (pa.Y + pb.Y) / 2, Z: (pa.Z + pb.Z) / 2}
		}
		out = append(out, s)
	}
	return out
}

func runLights(l *layout.Layout, id string) bool {
	r, err := findRun(l, id)
	return err == nil && canLight(l, r)
}

// tour orders points as a walk from the first: nearest neighbor, then
// 2-opt on the open path with the start fixed. Points with no position
// keep their order, after the rest.
func tour(points []WalkStep) []WalkStep {
	var placed, unplaced []WalkStep
	for _, p := range points {
		if p.At != nil {
			placed = append(placed, p)
		} else {
			unplaced = append(unplaced, p)
		}
	}
	order := nearestNeighbor(placed)
	twoOpt(order)
	return append(order, unplaced...)
}

// nearestNeighbor is the nearest-neighbor tour from the first point.
func nearestNeighbor(points []WalkStep) []WalkStep {
	if len(points) == 0 {
		return nil
	}
	left := slices.Clone(points[1:])
	out := []WalkStep{points[0]}
	for len(left) > 0 {
		cur := out[len(out)-1].At
		best := 0
		for i := range left {
			if dist(cur, left[i].At) < dist(cur, left[best].At) {
				best = i
			}
		}
		out = append(out, left[best])
		left = slices.Delete(left, best, best+1)
	}
	return out
}

// twoOpt shortens an open path in place by reversing stretches while that
// helps, keeping the first point first.
func twoOpt(p []WalkStep) {
	n := len(p)
	for improved, rounds := true, 0; improved && rounds < 50; rounds++ {
		improved = false
		for i := 0; i < n-2; i++ {
			for j := i + 2; j < n; j++ {
				// Reverse p[i+1..j]: edges (i,i+1) and (j,j+1) become
				// (i,j) and (i+1,j+1); the path's end has no j+1.
				before := dist(p[i].At, p[i+1].At)
				after := dist(p[i].At, p[j].At)
				if j+1 < n {
					before += dist(p[j].At, p[j+1].At)
					after += dist(p[i+1].At, p[j+1].At)
				}
				if after < before-1e-9 {
					slices.Reverse(p[i+1 : j+1])
					improved = true
				}
			}
		}
	}
}

// walkLength is a walk's length over the steps with a position.
func walkLength(steps []WalkStep) float64 {
	total := 0.0
	var prev *Position
	for _, s := range steps {
		if s.At == nil {
			continue
		}
		if prev != nil {
			total += dist(prev, s.At)
		}
		prev = s.At
	}
	return total
}

// walkSteps is the walk as it stands, first the next step, and what is
// left to do.
func (m *Manager) walkSteps() (walk, left []WalkStep) {
	if !m.cache.ready {
		m.cache.walk, m.cache.ready = tour(m.walkPoints()), true
	}
	var again []WalkStep
	walk, left = []WalkStep{}, []WalkStep{}
	for _, s := range m.cache.walk {
		key := targetKey(s.Target)
		if m.walk.done[key] {
			continue
		}
		s.Skipped = m.walk.skips[key]
		switch {
		case s.Kind == "corner" && m.walk.left[s.Strip], s.Skipped >= 2:
			left = append(left, s)
		case s.Skipped == 1:
			again = append(again, s)
		default:
			walk = append(walk, s)
		}
	}
	walk = append(walk, again...)
	for i := range walk {
		walk[i].Next = nil
		if i+1 < len(walk) && walk[i].At != nil && walk[i+1].At != nil {
			a, b := walk[i].At, walk[i+1].At
			walk[i].Next = &Leg{Meters: dist(a, b), DX: b.X - a.X, DY: b.Y - a.Y, DZ: b.Z - a.Z}
		}
	}
	return walk, left
}

// firstWalk is the walk's next step.
func (m *Manager) firstWalk() (Target, bool) {
	walk, _ := m.walkSteps()
	if len(walk) == 0 {
		return Target{}, false
	}
	return walk[0].Target, true
}

// Names, as the screens say them.

func (m *Manager) stripName(run string) string { return names.Run(run) }

func (m *Manager) cornerName(run, node string) string {
	l := m.view.Layout
	if r, err := findRun(l, run); err == nil {
		for _, c := range corners(l, r) {
			if c.node == node {
				return "Corner " + itoa(c.number)
			}
		}
	}
	return names.Humanize(node)
}

func (m *Manager) nodeName(id string) string {
	l := m.view.Layout
	if i, ok := l.NodeIndex(id); ok {
		return names.Node(id, l.Nodes[i].Label)
	}
	return names.Humanize(id)
}

// gapName is a gap's short name (FX5b, WR17), the one every row, line,
// button and spoken name uses: "The gap from {strip} to {strip}", from the
// strips its two points are on (a point on no strip by its own name). Two
// gaps between the same two strips are told apart by their order in the
// layout, "(1)", "(2)". The long description, the two points' own names,
// is said once, on the gap's own step (GapInfo's points).
func (m *Manager) gapName(t Target) string {
	l := m.view.Layout
	side := func(node string) string {
		if p := gapPoint(l, node); p.Strip != "" {
			return m.stripName(p.Strip)
		}
		return m.nodeName(node)
	}
	a, b := side(t.From), side(t.To)
	name := "The gap from " + a + " to " + b
	n, i := 0, 0
	for _, e := range l.Edges {
		if e.Kind != layout.Gap {
			continue
		}
		from, to := l.Nodes[e.From].ID, l.Nodes[e.To].ID
		if side(from) == a && side(to) == b || side(from) == b && side(to) == a {
			n++
			if from == t.From && to == t.To || from == t.To && to == t.From {
				i = n
			}
		}
	}
	if n > 1 && i > 0 {
		name += fmt.Sprintf(" (%d)", i)
	}
	return name
}

// targetName is a target as a person reads it.
func (m *Manager) targetName(t Target) string {
	switch t.Kind {
	case KindAnchor:
		return lowerFirst(m.cornerName(t.Run, t.Node)) + " of " + m.stripName(t.Run)
	case KindEnd:
		return "the end of " + m.stripName(t.Run)
	case KindGap:
		return lowerFirst(m.gapName(t))
	}
	return t.String()
}

func itoa(n int) string { return lightText(n) }

// CornerInfo is one of a strip's corners, for the screens.
type CornerInfo struct {
	Node string `json:"node"`
	// Name is the config's name for the point, when it has a label.
	Name   string `json:"name,omitempty"`
	Number int    `json:"number"`
	Light  int    `json:"light"`
	Index  int    `json:"index"`
	Source string `json:"source"` // "measured" or "estimated"
	// Held is the light it is confirmed at in a pass, not saved yet.
	Held int `json:"held,omitempty"`
}

// StripInfo is the strip under the ruler, numbered for the screens: light
// 1 is where its data comes in.
type StripInfo struct {
	Run        string `json:"run"`
	Name       string `json:"name"`
	Controller string `json:"controller"`
	// Lights is how many it has now; ConfigLights the config's count.
	// First and Last are its first and last light now (a measured end
	// moves them), and FirstIndex light 1's controller index.
	Lights       int          `json:"lights"`
	ConfigLights int          `json:"config_lights"`
	First        int          `json:"first"`
	Last         int          `json:"last"`
	FirstIndex   int          `json:"first_index"`
	Numbering    string       `json:"numbering"` // "strip": lights from 1 along the strip
	Corners      []CornerInfo `json:"corners"`
	// Red and Green name what each side of the ruler points toward, in
	// house terms: the nearest named place in that direction along the
	// strip, or its end.
	Red   string `json:"red"`
	Green string `json:"green"`
}

func (m *Manager) cornerInfos(r *layout.Run) []CornerInfo {
	l := m.view.Layout
	out := []CornerInfo{}
	for _, c := range corners(l, r) {
		ci := CornerInfo{Node: c.node, Number: c.number, Light: c.light, Index: c.index, Source: config.SourceEstimated}
		if c.measured {
			ci.Source = config.SourceMeasured
		}
		if i, ok := l.NodeIndex(c.node); ok && l.Nodes[i].Label != "" {
			ci.Name = names.Node(c.node, l.Nodes[i].Label)
		}
		if m.pass != nil && m.pass.run == r.ID {
			if pc := m.pass.find(c.node); pc != nil {
				ci.Held = pc.light
			}
		}
		out = append(out, ci)
	}
	return out
}

func (m *Manager) stripInfo() *StripInfo {
	if m.plan == nil || len(m.plan.cursors) == 0 {
		return nil
	}
	c := m.plan.cursors[min(m.side, len(m.plan.cursors)-1)]
	if c.Run == "" {
		return nil
	}
	l := m.view.Layout
	r, err := findRun(l, c.Run)
	if err != nil {
		return nil
	}
	first, last := lightSpan(r)
	s := &StripInfo{Run: r.ID, Name: m.stripName(r.ID), Controller: l.Controllers[r.Controller].ID, Lights: r.Count,
		ConfigLights: configLights(r), First: first, Last: last, FirstIndex: dataStart(r), Numbering: "strip",
		Corners: m.cornerInfos(r)}
	s.Red, s.Green = m.toward(r, c.Index)
	return s
}

// toward names what lies each way along run r from controller index idx:
// toward the run's start (the ruler's red side) and toward its end (green).
func (m *Manager) toward(r *layout.Run, idx int) (red, green string) {
	l := m.view.Layout
	k := r.Offset(idx)
	if k < 0 {
		k = max(0, min(r.Count-1, (idx-r.First)*r.Step))
	}
	areas := m.runAreas(r)
	here := map[string]bool{}
	for _, a := range areas[k] {
		here[a] = true
	}
	look := func(dir int) string {
		for j := k + dir; j >= 0 && j < r.Count; j += dir {
			for _, a := range areas[j] {
				if !here[a] {
					return m.app.PlaceWord(a)
				}
			}
		}
		end := r.Path[0]
		if dir > 0 {
			end = r.Path[len(r.Path)-1]
		}
		return names.Node(l.Nodes[end].ID, l.Nodes[end].Label)
	}
	return look(-1), look(1)
}

// runAreas lists, for each light of r in run order, the named places it
// is in (bookkeeping areas left out).
func (m *Manager) runAreas(r *layout.Run) [][]string {
	if a, ok := m.cache.areas[r.ID]; ok {
		return a
	}
	l := m.view.Layout
	out := make([][]string, r.Count)
	base := l.Controllers[r.Controller].Base
	for _, a := range l.Areas {
		if a.ID == layout.AreaAll || names.InternalArea(a.ID) {
			continue
		}
		for k := range r.Count {
			g := base + int32(r.First+k*r.Step)
			if _, found := slices.BinarySearch(a.Pixels, g); found {
				out[k] = append(out[k], a.ID)
			}
		}
	}
	if m.cache.areas == nil {
		m.cache.areas = map[string][][]string{}
	}
	m.cache.areas[r.ID] = out
	return out
}

// StripProgress is one strip in progress by strip.
type StripProgress struct {
	Run  string `json:"run"`
	Name string `json:"name"`
	// Group is the heading it goes under: "left" (it lights and has a
	// corner not yet measured), "measured" (every corner is), "waiting"
	// (it can't light yet) or "straight" (it has no corners).
	Group    string       `json:"group"`
	Lights   bool         `json:"lights"`
	LeftNow  bool         `json:"left_now,omitempty"` // "the whole strip is dark": left for now
	Measured int          `json:"measured"`
	Total    int          `json:"total"`
	Corners  []CornerInfo `json:"corners"`
	// End is its far end: the light it ends at now, the config's, and
	// whether it was measured.
	End EndInfo `json:"end"`
	// Out are the lights calibration recorded as out on it, for "That
	// light works after all" outside the walk (the Strips detail; WP17).
	// At most maxOut, the first along it; OutMore says how many more
	// there are (review 5, N1), so the list never stops without a word.
	Out     []OutLight `json:"out,omitempty"`
	OutMore int        `json:"out_more,omitempty"`
}

// maxOut is how many of a strip's lights recorded as out are listed.
const maxOut = 20

// OutLight is a light calibration recorded as out: its number along the
// strip, from 1, and its controller and index.
type OutLight struct {
	Light      int    `json:"light"`
	Controller string `json:"controller"`
	Index      int    `json:"index"`
}

// EndInfo is a strip's far end.
type EndInfo struct {
	End    string `json:"end"` // "first" or "last", in the run's direction
	Light  int    `json:"light"`
	Config int    `json:"config"`
	Source string `json:"source"` // "measured" or "config"
}

func (m *Manager) stripProgress() []StripProgress {
	l, cfg := m.view.Layout, m.view.Config
	out := []StripProgress{}
	for i := range l.Runs {
		r := &l.Runs[i]
		s := StripProgress{Run: r.ID, Name: m.stripName(r.ID), Lights: canLight(l, r), LeftNow: m.walk.left[r.ID], Corners: m.cornerInfos(r)}
		for _, c := range s.Corners {
			s.Total++
			if c.Source == config.SourceMeasured {
				s.Measured++
			}
		}
		end := farEnd(r)
		_, last := lightSpan(r)
		s.End = EndInfo{End: end, Light: last, Config: configLights(r), Source: "config"}
		if endMeasured(cfg, r.ID, end) {
			s.End.Source = config.SourceMeasured
		}
		if r.Controller >= 0 && r.Controller < len(l.Controllers) {
			ctl := l.Controllers[r.Controller].ID
			lo, hi := min(r.First, r.Last), max(r.First, r.Last)
			for _, d := range cfg.MeasuredDead {
				if d.Controller != ctl {
					continue
				}
				for idx := max(lo, d.Indices[0]); idx <= min(hi, d.Indices[1]); idx++ {
					if len(s.Out) == maxOut {
						s.OutMore++
						continue
					}
					s.Out = append(s.Out, OutLight{Light: idx - dataStart(r) + 1, Controller: ctl, Index: idx})
				}
			}
		}
		switch {
		case !s.Lights:
			s.Group = "waiting"
		case s.Total == 0:
			s.Group = "straight"
		case s.Measured == s.Total:
			s.Group = "measured"
		default:
			s.Group = "left"
		}
		out = append(out, s)
	}
	return out
}

// GapProgress is one gap, measured or not; a measured gap stays here so
// it can be measured again.
type GapProgress struct {
	Target Target  `json:"target"`
	Name   string  `json:"name"`
	Length float64 `json:"length"` // meters, now
	Config float64 `json:"config"` // the config's figure
	Source string  `json:"source"` // "measured" or "config"
	Lights bool    `json:"lights"` // both of its points can light
}

func (m *Manager) gapProgress() []GapProgress {
	l, cfg := m.view.Layout, m.view.Config
	out := []GapProgress{}
	for _, e := range l.Edges {
		if e.Kind != layout.Gap {
			continue
		}
		from, to := l.Nodes[e.From].ID, l.Nodes[e.To].ID
		t := Target{Kind: KindGap, From: from, To: to}
		g := GapProgress{Target: t, Name: m.gapName(t), Length: e.Length, Config: m.configGap(from, to, e.Length), Source: "config"}
		if slices.ContainsFunc(cfg.Gaps, func(o config.GapOverride) bool { return sameGap(o, from, to) }) {
			g.Source = config.SourceMeasured
		}
		a, b := gapPoint(l, from), gapPoint(l, to)
		g.Lights = a.Run != "" && b.Run != "" && runLights(l, a.Run) && runLights(l, b.Run)
		out = append(out, g)
	}
	return out
}

// configGap is the config's own length for a gap (layout.yaml's, before
// any measurement), or now when the config can't be read without its
// data folder.
func (m *Manager) configGap(from, to string, now float64) float64 {
	if !m.cache.tried {
		m.cache.tried = true
		if cfg, err := config.Load(m.view.Config.Dir, ""); err == nil {
			m.cache.base = cfg
		}
	}
	if m.cache.base == nil {
		return now
	}
	for _, e := range m.cache.base.Layout.Edges {
		if e.Kind == config.EdgeGap && (e.From == from && e.To == to || e.From == to && e.To == from) {
			return e.Length.Value
		}
	}
	return now
}

// runAt is the run of controller (by id) that holds controller index idx.
func runAt(l *layout.Layout, controller string, idx int) (*layout.Run, bool) {
	for i := range l.Runs {
		r := &l.Runs[i]
		if r.Controller < 0 || r.Controller >= len(l.Controllers) || l.Controllers[r.Controller].ID != controller {
			continue
		}
		if idx >= min(r.First, r.Last) && idx <= max(r.First, r.Last) {
			return r, true
		}
	}
	return nil, false
}
