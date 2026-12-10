// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package layout

import (
	"fmt"
	"math"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/scene"
)

// pathAnchor is a path node being solved.
type pathAnchor struct {
	node   int
	at     float64 // cell position; NaN until known
	source string
	drawn  float64 // distance along the drawn path; NaN if the drawing doesn't label it
	pos    config.Pos
	guess  bool // estimated in this solve, so not a knot for other estimates
}

func (b *builder) run(cr *config.Strip) {
	r := Strip{ID: cr.ID, Pitch: b.l.Pitch, Config: cr}
	for _, cs := range cr.PathStretches() {
		ci := b.controller(cs.Controller)
		if ci < 0 {
			return // reported by config validation
		}
		s := Stretch{Controller: ci, First: cs.From, Last: cs.To, K: r.Count}
		s.g = b.l.Controllers[ci].Base + int32(s.First)
		for k := range s.Len() {
			r.Pixels = append(r.Pixels, s.g+int32(k*s.Step()))
		}
		r.Count += s.Len()
		r.Stretches = append(r.Stretches, s)
	}
	first := r.Stretches[0]
	r.Controller, r.First, r.Last, r.Step = first.Controller, first.First, first.Last, first.Step()
	if cr.Pitch != nil {
		r.Pitch = cr.Pitch.Value
	}
	b.claimIDs = append(b.claimIDs, r.ID)
	if !b.claimPixels(&r, len(b.claimIDs)-1) {
		return
	}

	if cr.Model != nil {
		r.Shape = b.runModel(cr)
	}
	if r.Shape != nil {
		r.DrawnLength = r.Shape.Length()
	}
	anchors := b.runPath(cr, &r)
	if anchors == nil {
		return
	}
	if !b.solveAnchors(cr, &r, anchors) {
		return
	}

	ri := len(b.l.Strips)
	b.l.stripByID[r.ID] = ri
	b.l.Strips = append(b.l.Strips, r)
	b.stripEdges(cr, ri, anchors)
}

// claimPixels marks the run's pixels as owned by claim number ci (an index
// into b.claimIDs), reporting overlaps.
func (b *builder) claimPixels(r *Strip, ci int) bool {
	ok := true
	for _, s := range r.Stretches {
		c := b.l.Controllers[s.Controller]
		overlapStart, overlapWith := -1, int32(-1)
		flush := func(end int) {
			if overlapStart >= 0 {
				lo, hi := min(overlapStart, end), max(overlapStart, end)
				b.errorf(r.Config.Pos, "run %s overlaps run %s at %s:%d–%d", r.ID, b.claimIDs[overlapWith], c.ID, lo, hi)
				overlapStart, ok = -1, false
			}
		}
		step := s.Step()
		for k := range s.Len() {
			idx := s.First + k*step
			g := c.Base + int32(idx)
			if prev := b.owner[g]; prev >= 0 {
				if overlapStart < 0 || prev != overlapWith {
					flush(idx - step)
					overlapStart, overlapWith = idx, prev
				}
				continue
			}
			flush(idx - step)
			b.owner[g] = int32(ci)
		}
		flush(s.Last)
	}
	return ok
}

// controller returns the index of controller id, or -1.
func (b *builder) controller(id string) int {
	for i, c := range b.l.Controllers {
		if c.ID == id {
			return i
		}
	}
	return -1
}

// runModel takes the run's shape from the scene model, checking what the
// model says about the run against layout.yaml.
func (b *builder) runModel(cr *config.Strip) *scene.Path {
	pos := cr.Model.Pos
	_, id, ok := strings.Cut(cr.Model.GLB, "#")
	if !ok || id == "" {
		b.errorf(pos, "run %s: model glb %q: want file.glb#run-id", cr.ID, cr.Model.GLB)
		return nil
	}
	if b.l.Scene == nil {
		return nil // the scene failed to load; reported
	}
	sr := b.l.Scene.Runs[id]
	if sr == nil {
		b.errorf(pos, "run %s: the scene has no run %q (a node with glowstack_run: %s)", cr.ID, id, id)
		return nil
	}
	if sr.Controller != "" && sr.Controller != cr.Controller {
		b.errorf(pos, "run %s: the scene says controller %q, layout.yaml says %q", cr.ID, sr.Controller, cr.Controller)
		return nil
	}
	return sr.Path
}

// shapePos is where the run's shape is configured, for messages.
func (b *builder) shapePos(cr *config.Strip) config.Pos {
	if cr.Model != nil {
		return cr.Model.Pos
	}
	return cr.Pos
}

// runPath works out the run's node sequence and returns one pathAnchor per
// node, with ends placed and drawn distances filled in.
func (b *builder) runPath(cr *config.Strip, r *Strip) []pathAnchor {
	ids := cr.Path
	pp := r.Shape
	if len(ids) == 0 {
		if pp == nil {
			b.errorf(cr.Pos, "run %s: no path, and no drawing to take one from", cr.ID)
			return nil
		}
		for _, lb := range pp.Labels {
			if lb != "" {
				ids = append(ids, lb)
			}
		}
		if len(ids) == 0 || pp.Labels[0] == "" {
			ids = append([]string{cr.ID + ":start"}, ids...)
		}
		if pp.Labels[len(pp.Labels)-1] == "" || len(ids) == 1 {
			ids = append(ids, cr.ID+":end")
		}
	} else if pp != nil {
		first, last := pp.Labels[0], pp.Labels[len(pp.Labels)-1]
		if first == ids[len(ids)-1] && last == ids[0] && first != last {
			b.errorf(b.shapePos(cr), "run %s: the drawing runs from %s to %s, against the run's direction; redraw it from the first pixel", cr.ID, first, last)
			return nil
		}
		if first != "" && first != ids[0] {
			b.warnf(b.shapePos(cr), "run %s: drawing starts at %q but the run's path starts at %q", cr.ID, first, ids[0])
		}
		if last != "" && last != ids[len(ids)-1] {
			b.warnf(b.shapePos(cr), "run %s: drawing ends at %q but the run's path ends at %q", cr.ID, last, ids[len(ids)-1])
		}
	}

	seen := map[string]bool{}
	anchors := make([]pathAnchor, len(ids))
	for j, id := range ids {
		if seen[id] && !(j == len(ids)-1 && id == ids[0]) {
			b.errorf(cr.Pos, "run %s: node %q appears twice in its path", cr.ID, id)
			return nil
		}
		seen[id] = true
		anchors[j] = pathAnchor{node: b.corner(id), at: math.NaN(), drawn: math.NaN(), pos: cr.Pos}
		if pp != nil {
			if _, d, ok := pp.Vertex(id); ok {
				anchors[j].drawn = d
			}
		}
	}
	last := len(anchors) - 1
	anchors[0].at, anchors[0].source = 0, SourceEnd
	anchors[last].at, anchors[last].source = float64(r.Count), SourceEnd
	if pp != nil {
		// The drawing's ends are the run's ends, labeled or not.
		anchors[0].drawn, anchors[last].drawn = 0, pp.Length()
	}
	return anchors
}

// solveAnchors applies explicit anchors, estimates the rest from the
// drawing, and checks they're strictly increasing along the run.
func (b *builder) solveAnchors(cr *config.Strip, r *Strip, anchors []pathAnchor) bool {
	byNode := map[string]int{}
	for j := 1; j < len(anchors)-1; j++ {
		byNode[b.l.Corners[anchors[j].node].ID] = j
	}
	ok := true
	set := func(node, controller string, index int, source string, pos config.Pos) {
		j, found := byNode[node]
		if !found {
			if node == b.l.Corners[anchors[0].node].ID || node == b.l.Corners[anchors[len(anchors)-1].node].ID {
				b.errorf(pos, "run %s: %q is an end of the run; its ends are fixed at the first and last pixel", cr.ID, node)
			} else {
				b.errorf(pos, "run %s: anchor node %q isn't on the run's path", cr.ID, node)
			}
			ok = false
			return
		}
		k := -1
		if controller == "" {
			k = r.Offset(index)
		} else if ci := b.controller(controller); ci >= 0 {
			k = r.K(b.l.Controllers[ci].Base + int32(index))
		}
		if k < 0 {
			b.errorf(pos, "run %s: anchor %q index %d is outside the run", cr.ID, node, index)
			ok = false
			return
		}
		anchors[j].at, anchors[j].source, anchors[j].pos = float64(k)+0.5, source, pos
	}
	for _, a := range cr.Anchors {
		if a.Index != nil {
			set(a.Node, a.Controller, *a.Index, a.Source, a.Pos)
		} else if _, found := byNode[a.Node]; !found {
			set(a.Node, "", r.First, "", a.Pos) // reports the error
		}
	}
	for _, a := range b.cfg.Anchors {
		if a.Run == cr.ID {
			set(a.Node, a.Controller, a.Index, a.Source, a.Pos)
		}
	}
	if !ok {
		return false
	}

	// Explicit anchors must be strictly increasing.
	prev := 0
	for j := 1; j < len(anchors); j++ {
		if math.IsNaN(anchors[j].at) {
			continue
		}
		if anchors[j].at <= anchors[prev].at {
			b.errorf(anchors[j].pos, "run %s: anchors aren't in order along the run: %s (index %d) comes at or before %s (index %d)",
				cr.ID, b.l.Corners[anchors[j].node].ID, b.l.Pixels[r.pixelAt(anchors[j].at)].Index, b.l.Corners[anchors[prev].node].ID, b.l.Pixels[r.pixelAt(anchors[prev].at)].Index)
			return false
		}
		prev = j
	}

	// Drawn knots must follow run order even when every index is measured.
	// Otherwise plan placement doubles back between otherwise valid anchors.
	prevDrawn := 0
	for j := 1; j < len(anchors); j++ {
		if math.IsNaN(anchors[j].drawn) {
			continue
		}
		if anchors[j].drawn <= anchors[prevDrawn].drawn {
			b.errorf(b.shapePos(cr), "run %s: the drawing labels %q out of order relative to %q", cr.ID,
				b.l.Corners[anchors[j].node].ID, b.l.Corners[anchors[prevDrawn].node].ID)
			return false
		}
		prevDrawn = j
	}

	// Estimate the rest, piecewise between known anchors that the drawing
	// also labels.
	for j := 1; j < len(anchors)-1; j++ {
		a := &anchors[j]
		if !math.IsNaN(a.at) {
			continue
		}
		name := b.l.Corners[a.node].ID
		if math.IsNaN(a.drawn) {
			if r.Shape == nil {
				b.errorf(cr.Pos, "run %s: node %q has no anchor index and the run has no drawing to estimate it from", cr.ID, name)
			} else {
				b.errorf(cr.Pos, "run %s: node %q has no anchor index and the model doesn't label it", cr.ID, name)
			}
			return false
		}
		lo, hi := j-1, j+1
		knot := func(k int) bool {
			return !math.IsNaN(anchors[k].at) && !math.IsNaN(anchors[k].drawn) && !anchors[k].guess
		}
		for !knot(lo) {
			lo--
		}
		for !knot(hi) {
			hi++
		}
		dl, dh := anchors[lo].drawn, anchors[hi].drawn
		if a.drawn < dl || a.drawn > dh {
			b.errorf(b.shapePos(cr), "run %s: the drawing labels %q out of order relative to %q and %q", cr.ID, name,
				b.l.Corners[anchors[lo].node].ID, b.l.Corners[anchors[hi].node].ID)
			return false
		}
		at := anchors[lo].at
		if dh > dl {
			at += (a.drawn - dl) / (dh - dl) * (anchors[hi].at - anchors[lo].at)
		}
		k := int(math.Round(at - 0.5))
		k = max(0, min(r.Count-1, k))
		a.at, a.source, a.guess = float64(k)+0.5, SourceEstimated, true
	}

	// Estimates may collide with a neighbor after rounding; nudge them.
	for j := 1; j < len(anchors)-1; j++ {
		a := &anchors[j]
		if a.at > anchors[j-1].at {
			continue
		}
		if !a.guess {
			b.errorf(a.pos, "run %s: anchor %q collides with an estimated anchor before it; measure that one too", cr.ID, b.l.Corners[a.node].ID)
			return false
		}
		a.at = math.Floor(anchors[j-1].at) + 1.5
		if a.at >= anchors[j+1].at {
			b.errorf(cr.Pos, "run %s: no room for node %q between its neighbors; the run is too short for its path", cr.ID, b.l.Corners[a.node].ID)
			return false
		}
	}
	return true
}

// pixelAt returns the global id of the pixel at cell position at.
func (r *Strip) pixelAt(at float64) int32 {
	return r.Pixels[max(0, min(r.Count-1, int(math.Floor(at))))]
}

// stripEdges creates the run's edges between consecutive path nodes and
// fills in its pixels.
func (b *builder) stripEdges(cr *config.Strip, ri int, anchors []pathAnchor) {
	r := &b.l.Strips[ri]
	lengths := map[[2]int]float64{}
	usedLength := make([]bool, len(cr.Lengths))
	for j := 0; j+1 < len(anchors); j++ {
		key := [2]int{anchors[j].node, anchors[j+1].node}
		for li, el := range cr.Lengths {
			from, okFrom := b.l.cornerByID[el.From]
			to, okTo := b.l.cornerByID[el.To]
			if !okFrom || !okTo {
				continue
			}
			if (from == key[0] && to == key[1]) || (from == key[1] && to == key[0]) {
				lengths[key] = el.Length.Value
				usedLength[li] = true
			}
		}
	}
	for li, used := range usedLength {
		if !used {
			el := cr.Lengths[li]
			b.errorf(el.Pos, "run %s: no edge between %q and %q (they must be consecutive on its path)", cr.ID, el.From, el.To)
		}
	}

	dist := 0.0
	for j := range anchors {
		a := anchors[j]
		r.Path = append(r.Path, a.node)
		px := b.l.Pixels[r.pixelAt(a.at)]
		r.Anchors = append(r.Anchors, Anchor{
			Corner: a.node, Controller: int(px.Controller), Index: int(px.Index), At: a.at, Dist: dist, Source: a.source, Pos: a.pos,
		})
		if j+1 == len(anchors) {
			break
		}
		next := anchors[j+1]
		span := next.at - a.at
		length, measured := lengths[[2]int{a.node, next.node}]
		if !measured {
			length = span * r.Pitch
		}
		e := Edge{
			Kind: EdgeStrip, From: a.node, To: next.node, Length: length, Measured: measured, Strip: ri,
			StartAt: a.at, EndAt: next.at, StartDist: dist, Pos: cr.Pos,
		}
		lastEdge := j+2 == len(anchors)
		for k := int(math.Ceil(a.at - 0.5)); k < r.Count; k++ {
			c := float64(k) + 0.5
			if c >= next.at && !lastEdge {
				break
			}
			e.Pixels = append(e.Pixels, r.Pixels[k])
		}
		ei := b.addEdge(e)
		r.Edges = append(r.Edges, ei)
		dl := length / span
		for _, g := range e.Pixels {
			px := &b.l.Pixels[g]
			k := r.K(g)
			d := (float64(k) + 0.5 - a.at) * dl
			px.Strip, px.Edge = int32(ri), int32(ei)
			px.Dist, px.StripDist, px.Dl = float32(d), float32(dist+d), float32(dl)
		}
		dist += length
	}
	r.Length = dist
}

// placeRun gives the run's pixels and path nodes positions, piecewise
// between the anchors the drawing labels.
func (b *builder) placeRun(ri int) {
	r := &b.l.Strips[ri]
	if r.Shape == nil {
		return
	}
	// Knots: (cell position, drawn distance) for the ends and labeled nodes.
	var ats, ds []float64
	for _, a := range r.Anchors {
		var d float64
		switch {
		case a.Source == SourceEnd && len(ats) == 0:
			d = 0
		case a.Source == SourceEnd:
			d = r.DrawnLength
		default:
			_, dd, ok := r.Shape.Vertex(b.l.Corners[a.Corner].ID)
			if !ok {
				continue
			}
			d = dd
		}
		ats, ds = append(ats, a.At), append(ds, d)
	}
	at2drawn := func(at float64) float64 {
		for i := 1; i < len(ats); i++ {
			if at <= ats[i] || i == len(ats)-1 {
				t := (at - ats[i-1]) / (ats[i] - ats[i-1])
				return ds[i-1] + t*(ds[i]-ds[i-1])
			}
		}
		return ds[0]
	}
	for k := range r.Count {
		p := r.Shape.At(at2drawn(float64(k) + 0.5))
		px := &b.l.Pixels[r.Pixels[k]]
		px.X, px.Y, px.Z, px.Placed = float32(p.X), float32(p.Y), float32(p.Z), true
	}
	for _, a := range r.Anchors {
		n := &b.l.Corners[a.Corner]
		if n.Placed {
			continue
		}
		p := r.Shape.At(at2drawn(a.At))
		n.X, n.Y, n.Z, n.Placed = p.X, p.Y, p.Z, true
	}
}

// LengthReport describes a run's drawn length against its pixel length.
func (r *Strip) LengthReport(l *Layout) string {
	if r.Shape == nil {
		return fmt.Sprintf("%s: %.2f m of pixels, not drawn", r.ID, r.Length)
	}
	return fmt.Sprintf("%s: %.2f m of pixels, %.2f m drawn, %+.1f%%", r.ID, r.Length, r.DrawnLength, r.LengthMismatch*100)
}
