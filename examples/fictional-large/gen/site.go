// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"fmt"
	"math"
)

// The site in meters, Z up, X east, Y north. The shed's south-west corner
// is the origin; the porch is in front of the shed (south), the tower east
// of it, and the fence a U around the yard, open to the south.

// pt is a point in meters, Z up.
type pt struct{ x, y, z float64 }

func dist(a, b pt) float64 { return math.Sqrt(sq(a.x-b.x) + sq(a.y-b.y) + sq(a.z-b.z)) }
func sq(v float64) float64 { return v * v }

// Strip conditions, as the scene records them.
const (
	working = ""        // wired and lit
	inop    = "inop"    // installed, not wired yet
	repair  = "repair"  // needs repair
	replace = "replace" // to be replaced
)

// Controller roles, which say how the fakes run them.
const (
	lights    = "lights"    // started, lights its working strips
	idle      = "idle"      // started, answers, has no working strips
	unstarted = "unstarted" // its fake is not started; no working strips
	stoppable = "stoppable" // lights strips, and its fake stops on request
)

// run is one strip.
type run struct {
	id      string
	pts     []pt
	labels  []string // node per vertex; "" leaves it unlabeled
	density float64  // LEDs per meter
	status  string
	count   int // LEDs, from the shape's length and the density
	feeds   int // outputs it takes, when more than one
}

func (r *run) length() float64 {
	l := 0.0
	for i := 1; i < len(r.pts); i++ {
		l += dist(r.pts[i-1], r.pts[i])
	}
	return l
}

// offsetAt is the LED nearest vertex i: its share of the run's length.
func (r *run) offsetAt(i int) int {
	l := 0.0
	for j := 1; j <= i; j++ {
		l += dist(r.pts[j-1], r.pts[j])
	}
	return int(math.Round(l / r.length() * float64(r.count)))
}

// controller is one WLED board.
type controller struct {
	id       string
	host     string
	channels string
	maxFPS   float64
	role     string
	place    pt     // where the board is, for the scene
	label    string // where it is, in words
	outputs  [][]*run
}

func (c *controller) pixels() int {
	n := 0
	for _, o := range c.outputs {
		for _, r := range o {
			n += r.count
		}
	}
	return n
}

// area is a place: runs, other areas, or ranges of a run.
type area struct {
	id    string
	parts []string // "run", "@area", or "run:from:to" (node ids)
}

// zone is an area Home Assistant sees as a WLED device.
type zone struct {
	id       string
	name     string
	mapping  string
	segments []string // area ids, the zone's own first
}

// site is the whole installation.
type site struct {
	controllers []*controller
	runs        []*run // layout order: controllers' order, then outputs'
	areas       []area
	zones       []zone
	gates       []gate
	posts       []pt // fence posts, in order along the fence
}

// gate is an opening in the fence: an arch over it, or a plain gap.
type gate struct {
	id    string
	a, b  string // the posts' nodes either side
	width float64
	arch  bool
}

func (s *site) run(id string) *run {
	for _, r := range s.runs {
		if r.id == id {
			return r
		}
	}
	panic("no run " + id)
}

func (s *site) pixels() int {
	n := 0
	for _, c := range s.controllers {
		n += c.pixels()
	}
	return n
}

// newRun makes a run and counts its LEDs.
func newRun(id string, density float64, status string, pts []pt, labels ...string) *run {
	if len(labels) != len(pts) {
		panic(fmt.Sprintf("run %s: %d labels for %d points", id, len(labels), len(pts)))
	}
	r := &run{id: id, pts: pts, labels: labels, density: density, status: status}
	r.count = int(math.Round(r.length() * density))
	return r
}

// line is a straight run between two named ends with an optional named
// middle.
func line(id string, density float64, status string, a pt, an string, b pt, bn string, mid string) *run {
	if mid == "" {
		return newRun(id, density, status, []pt{a, b}, an, bn)
	}
	m := pt{(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2}
	return newRun(id, density, status, []pt{a, m, b}, an, mid, bn)
}

// ring is a nearly closed horizontal circle: n vertices, the last a few
// degrees short of the first so the strip's two ends don't meet.
func ring(id string, density float64, status string, c pt, radius float64, n int) *run {
	var pts []pt
	labels := []string{id + "-a"}
	for k := range n {
		a := 2 * math.Pi * float64(k) / float64(n)
		pts = append(pts, pt{c.x + radius*math.Cos(a), c.y + radius*math.Sin(a), c.z})
		if k > 0 {
			labels = append(labels, "")
		}
	}
	a := 2*math.Pi - 0.05
	pts = append(pts, pt{c.x + radius*math.Cos(a), c.y + radius*math.Sin(a), c.z})
	labels = append(labels, id+"-b")
	return newRun(id, density, status, pts, labels...)
}

// The shed: a lower eave all round, a loft above it with its own eave,
// a ridge, two gables, a door and two windows.
const (
	shedW, shedD   = 12.0, 8.0 // footprint, x and y
	eaveZ          = 3.2
	loftIn         = 1.5 // the loft's inset from the lower walls
	loftZ, ridgeZ  = 5.0, 7.0
	porchY         = -5.0 // the porch's front edge
	deckZ, railZ   = 0.5, 1.4
	porchX0        = 1.0
	porchX1        = 11.0
	awningHubZ     = 4.3
	awningTipZ     = 3.1
	awningR        = 6.5
	hoopZ          = 2.8
	fenceZ         = 1.1
	fenceX0        = -20.0
	fenceX1        = 43.0
	fenceY0        = -12.0
	fenceY1        = 20.0
	towerX, towerY = 20.0, 4.0
	towerH         = 12.0
)

func build() *site {
	s := &site{}
	ctl := func(id string, host int, channels string, fps float64, role string, place pt, label string, outputs ...[]*run) {
		c := &controller{id: id, host: fmt.Sprintf("192.0.2.%d", host), channels: channels, maxFPS: fps,
			role: role, place: place, label: label, outputs: outputs}
		s.controllers = append(s.controllers, c)
		for _, o := range outputs {
			s.runs = append(s.runs, o...)
		}
	}
	out := func(rs ...*run) []*run { return rs }

	// ---- the shed ----
	sw, se, ne, nw := pt{0, 0, eaveZ}, pt{shedW, 0, eaveZ}, pt{shedW, shedD, eaveZ}, pt{0, shedD, eaveZ}
	ctl("shed-low", 101, "rgb", 40, lights, pt{0.4, 0.4, 2.6}, "Inside the shed, high on the south-west post",
		out(line("shed-eave-south", 60, working, sw, "shed-sw", se, "shed-se", "shed-eave-south-mid")),
		out(line("shed-eave-east", 60, working, se, "shed-se", ne, "shed-ne", "")),
		out(line("shed-eave-north", 60, working, ne, "shed-ne", nw, "shed-nw", "shed-eave-north-mid")),
		out(line("shed-eave-west", 60, repair, nw, "shed-nw", sw, "shed-sw", "")))

	l0, l1 := loftIn, shedW-loftIn
	m0, m1 := loftIn, shedD-loftIn
	lsw, lse, lne, lnw := pt{l0, m0, loftZ}, pt{l1, m0, loftZ}, pt{l1, m1, loftZ}, pt{l0, m1, loftZ}
	rw, re := pt{l0, shedD / 2, ridgeZ}, pt{l1, shedD / 2, ridgeZ}
	ctl("shed-high", 102, "rgbw", 30, lights, pt{shedW / 2, shedD / 2, 4.6}, "In the loft, on the middle beam",
		out(line("loft-eave-south", 60, working, lsw, "loft-sw", lse, "loft-se", "")),
		out(line("loft-eave-east", 60, working, lse, "loft-se", lne, "loft-ne", ""),
			line("loft-eave-west", 60, working, lnw, "loft-nw", lsw, "loft-sw", "")),
		out(line("loft-eave-north", 60, working, lne, "loft-ne", lnw, "loft-nw", "")),
		out(line("shed-ridge", 60, working, rw, "ridge-w", re, "ridge-e", "ridge-mid")),
		out(line("gable-east-south", 60, inop, lse, "loft-se", re, "ridge-e", ""),
			line("gable-east-north", 60, inop, re, "ridge-e", lne, "loft-ne", ""),
			line("gable-west-north", 60, inop, lnw, "loft-nw", rw, "ridge-w", ""),
			line("gable-west-south", 60, inop, rw, "ridge-w", lsw, "loft-sw", "")))

	door := newRun("shed-door", 60, inop,
		[]pt{{5, -0.05, deckZ}, {5, -0.05, 2.6}, {7, -0.05, 2.6}, {7, -0.05, deckZ}},
		"door-w-sill", "door-w-head", "door-e-head", "door-e-sill")
	window := func(id string, x float64) *run {
		y0, y1, z0, z1 := 2.5, 4.0, 1.2, 2.2
		return newRun(id, 60, inop,
			[]pt{{x, y0, z0}, {x, y0, z1}, {x, y1, z1}, {x, y1, z0}, {x, y0 + 0.05, z0}},
			id+"-a", "", "", "", id+"-b")
	}
	ctl("shed-side", 103, "rgb", 40, unstarted, pt{shedW - 0.3, 0.3, 1.0}, "On the shed's south-east corner, low",
		out(door),
		out(window("shed-window-east", shedW+0.05), window("shed-window-west", -0.05)))

	// ---- the tower ----
	base := func(dx, dy float64) pt { return pt{towerX + dx, towerY + dy, 0} }
	peak := pt{towerX, towerY, towerH}
	leg := func(id string, b pt) *run {
		m := pt{(b.x + peak.x) / 2, (b.y + peak.y) / 2, towerH / 2}
		return newRun(id, 48, inop, []pt{b, m, peak}, id+"-foot", id+"-mid", "tower-peak")
	}
	ringAt := func(i int, status string) *run {
		h := 1.2 * float64(i)
		r := 1.77*(1-h/towerH) + 0.25
		return ring(fmt.Sprintf("tower-ring-%d", i), 60, status, pt{towerX, towerY, h}, r, 24)
	}
	ctl("tower-base", 104, "rgb", 40, lights, pt{towerX - 0.6, towerY, 0.8}, "In a box between the tower's legs",
		out(ringAt(1, working)), out(ringAt(2, working)), out(ringAt(3, working)), out(ringAt(4, working)),
		out(leg("tower-leg-ne", base(1.25, 1.25))), out(leg("tower-leg-nw", base(-1.25, 1.25))),
		out(leg("tower-leg-sw", base(-1.25, -1.25))), out(leg("tower-leg-se", base(1.25, -1.25))))
	ctl("tower-top", 105, "rgbw", 30, unstarted, pt{towerX, towerY, 9.0}, "Strapped to the tower's top ring",
		out(ringAt(5, inop), ringAt(6, inop)),
		out(ringAt(7, inop), ringAt(8, inop)),
		out(line("tower-spire", 60, inop, peak, "tower-peak", pt{towerX, towerY, 14.5}, "spire-tip", ""),
			ring("tower-beacon", 60, inop, pt{towerX, towerY, 14.6}, 0.35, 12)))

	// ---- the fence: a U from the south-west corner, north, east, then
	// south; sixteen sections between four gates ----
	corners := []pt{{fenceX0, fenceY0, fenceZ}, {fenceX0, fenceY1, fenceZ}, {fenceX1, fenceY1, fenceZ}, {fenceX1, fenceY0, fenceZ}}
	cornerNames := []string{"fence-sw", "fence-nw", "fence-ne", "fence-se"}
	total := 0.0
	for i := 1; i < len(corners); i++ {
		total += dist(corners[i-1], corners[i])
	}
	// Along the fence: section, section, cart gate, section, ... The
	// sections share the length the gates leave.
	type slot struct {
		id    string
		width float64 // 0 for a section
		arch  bool
	}
	slots := []slot{
		{"fence-w1", 0, false}, {"fence-w2", 0, false}, {"cart-gate", 2.4, true}, {"fence-w3", 0, false},
		{"fence-w4", 0, false}, {"fence-w5", 0, false}, {"fence-w6", 0, false}, {"wicket-gate", 1.2, false},
		{"fence-w7", 0, false}, {"fence-w8", 0, false}, {"north-gate", 1.6, true},
		{"fence-e1", 0, false}, {"fence-e2", 0, false}, {"fence-e3", 0, false}, {"fence-e4", 0, false},
		{"fence-e5", 0, false}, {"fence-e6", 0, false}, {"east-gate", 1.6, true},
		{"fence-e7", 0, false}, {"fence-e8", 0, false},
	}
	gates, sections := 0.0, 0
	for _, sl := range slots {
		gates += sl.width
		if sl.width == 0 {
			sections++
		}
	}
	section := (total - gates) / float64(sections)
	// at returns the point d meters along the fence, and the corners
	// strictly between d0 and d1.
	at := func(d float64) pt {
		for i := 1; i < len(corners); i++ {
			l := dist(corners[i-1], corners[i])
			if d <= l+1e-9 || i == len(corners)-1 {
				t := d / l
				a, b := corners[i-1], corners[i]
				return pt{a.x + (b.x-a.x)*t, a.y + (b.y-a.y)*t, fenceZ}
			}
			d -= l
		}
		panic("unreachable")
	}
	between := func(d0, d1 float64) (pts []pt, names []string) {
		d := 0.0
		for i := 1; i < len(corners)-1; i++ {
			d += dist(corners[i-1], corners[i])
			if d > d0+1e-6 && d < d1-1e-6 {
				pts, names = append(pts, corners[i]), append(names, cornerNames[i])
			}
		}
		return pts, names
	}
	post := func(i int) string { return fmt.Sprintf("fence-post-%02d", i) }
	fence := map[string]*run{}
	d, posts := 0.0, 0
	s.posts = append(s.posts, at(0))
	for _, sl := range slots {
		if sl.width > 0 {
			a, b := at(d), at(d+sl.width)
			g := gate{id: sl.id, a: post(posts), b: post(posts + 1), width: sl.width, arch: sl.arch}
			s.gates = append(s.gates, g)
			if sl.arch {
				fence[sl.id] = arch(sl.id+"-arch", a, b, g.a, g.b, sl.id+"-top")
			}
		} else {
			pts, names := between(d, d+section)
			pts = append(append([]pt{at(d)}, pts...), at(d+section))
			names = append(append([]string{post(posts)}, names...), post(posts+1))
			fence[sl.id] = newRun(sl.id, 60, working, pts, names...)
		}
		if sl.width > 0 {
			d += sl.width
		} else {
			d += section
		}
		posts++
		s.posts = append(s.posts, at(d))
	}
	// Four sections are one long strip, fed from both ends: its
	// controller's output 3 at one end and output 4 at the other.
	var pts []pt
	var labels []string
	for i, id := range []string{"fence-w3", "fence-w4", "fence-w5", "fence-w6"} {
		k := min(i, 1) // the sections share their posts
		pts = append(pts, fence[id].pts[k:]...)
		labels = append(labels, fence[id].labels[k:]...)
	}
	stretch := newRun("west-fence-stretch", 60, working, pts, labels...)
	stretch.feeds = 2
	fence[stretch.id] = stretch
	for _, id := range []string{"fence-w7", "fence-w8", "north-gate"} {
		fence[id].status = inop
	}
	fence["fence-w2"].status = replace
	f := func(ids ...string) []*run {
		var rs []*run
		for _, id := range ids {
			rs = append(rs, fence[id])
		}
		return rs
	}
	ctl("fence-west", 106, "rgb", 30, lights, pt{fenceX0 + 0.3, 0, 0.9}, "On a post halfway up the west fence",
		f("fence-w1"), f("fence-w2", "cart-gate"), f("west-fence-stretch"),
		f("fence-w7"), f("fence-w8", "north-gate"))
	for _, id := range []string{"fence-e1", "fence-e2", "fence-e3", "fence-e4", "fence-e5", "fence-e6", "east-gate", "fence-e7", "fence-e8"} {
		fence[id].status = inop
	}
	ctl("fence-east", 107, "rgb", 40, idle, pt{fenceX1 - 0.3, 4, 0.9}, "In a box on the east fence, by the tower",
		f("fence-e1"), f("fence-e2"), f("fence-e3"), f("fence-e4"),
		f("fence-e5"), f("fence-e6"), f("east-gate", "fence-e7"), f("fence-e8"))

	// ---- the porch: a rail with an opening for the steps, posts, hoops
	// under its roof and an awning over it ----
	rail := func(id string, a, b pt, an, bn string) *run { return line(id, 60, working, a, an, b, bn, "") }
	step := func(i int) *run {
		y, z := porchY-0.3*float64(i), deckZ-0.15*float64(i)
		return line(fmt.Sprintf("porch-step-%d", i), 60, inop, pt{5, y, z}, fmt.Sprintf("step-%d-w", i), pt{7, y, z}, fmt.Sprintf("step-%d-e", i), "")
	}
	postAt := func(i int, x float64) *run {
		return line(fmt.Sprintf("porch-post-%d", i), 60, inop, pt{x, porchY, deckZ}, fmt.Sprintf("porch-post-%d-foot", i),
			pt{x, porchY, 3.0}, fmt.Sprintf("porch-post-%d-head", i), "")
	}
	ctl("porch", 108, "rgb", 40, lights, pt{porchX0 + 0.2, -0.3, 2.4}, "Under the porch roof, by the shed wall",
		out(rail("porch-rail-west", pt{porchX0, 0, railZ}, pt{porchX0, porchY, railZ}, "rail-w-wall", "rail-sw"),
			rail("porch-rail-sw", pt{porchX0, porchY, railZ}, pt{5, porchY, railZ}, "rail-sw", "rail-steps-w")),
		out(rail("porch-rail-se", pt{7, porchY, railZ}, pt{porchX1, porchY, railZ}, "rail-steps-e", "rail-se"),
			rail("porch-rail-east", pt{porchX1, porchY, railZ}, pt{porchX1, 0, railZ}, "rail-se", "rail-e-wall")),
		out(step(1), step(2), step(3)),
		out(postAt(1, porchX0), postAt(2, 5), postAt(3, 7), postAt(4, porchX1)))

	// The awning fans out from above the door: nine slats, the middle five
	// wired.
	slat := func(i int) *run {
		a := (205 + 16.25*float64(i-1)) * math.Pi / 180
		hub := pt{6, 0, awningHubZ}
		in := pt{hub.x + 0.4*math.Cos(a), hub.y + 0.4*math.Sin(a), hub.z}
		tip := pt{hub.x + awningR*math.Cos(a), hub.y + awningR*math.Sin(a), awningTipZ}
		status := working
		if i <= 2 || i >= 8 {
			status = inop
		}
		id := fmt.Sprintf("awning-slat-%d", i)
		return line(id, 60, status, in, id+"-hub", tip, id+"-tip", id+"-mid")
	}
	ctl("awning", 109, "rgb", 30, stoppable, pt{6.6, -0.3, awningHubZ - 0.3}, "Behind the awning's hub, above the door",
		out(slat(1), slat(2)), out(slat(3), slat(4)), out(slat(5), slat(6)), out(slat(7), slat(8)), out(slat(9)))

	hoop := func(i int) *run {
		return ring(fmt.Sprintf("porch-hoop-%d", i), 96, inop, pt{2 * float64(i), -2.5, hoopZ}, 0.6, 16)
	}
	ctl("hoops", 110, "rgbw", 40, unstarted, pt{porchX1 - 0.4, -2.5, 2.95}, "On the porch roof's middle beam, at the east end",
		out(hoop(1)), out(hoop(2)), out(hoop(3)), out(hoop(4)), out(hoop(5)))

	s.areas = areas()
	s.zones = []zone{
		{"shed", "Glowstack Shed", "yard-sweep", []string{"shed", "shed-eave", "loft-eave", "shed-ridge", "shed-gables",
			"east-gable", "west-gable", "loft-and-ridge", "shed-door", "shed-windows", "shed-south-face"}},
		{"tower", "Glowstack Tower", "rising", []string{"tower", "tower-rings", "tower-legs"}},
		{"west-fence", "Glowstack West Fence", "fence-walk", []string{"west-fence", "far-west-fence-sections-past-the-cart-gate"}},
		{"east-fence", "Glowstack East Fence", "fence-walk", []string{"east-fence"}},
		{"porch", "Glowstack Porch", "each-strip", []string{"porch", "porch-rail", "porch-steps", "porch-hoops"}},
		{"awning", "Glowstack Awning", "west-to-east", []string{"awning", "awning-west", "awning-east"}},
	}
	return s
}

// arch is a strip over a gate: up from one post, a half circle over the
// opening, and down to the other post.
func arch(id string, a, b pt, an, bn, top string) *run {
	const rise = 0.5
	w := dist(a, b)
	c := pt{(a.x + b.x) / 2, (a.y + b.y) / 2, a.z + rise}
	ux, uy := (b.x-a.x)/w, (b.y-a.y)/w
	pts := []pt{a}
	labels := []string{an}
	const n = 8
	for k := 0; k <= n; k++ {
		t := math.Pi * float64(k) / n
		pts = append(pts, pt{c.x - ux*w/2*math.Cos(t), c.y - uy*w/2*math.Cos(t), c.z + w/2*math.Sin(t)})
		if k == n/2 {
			labels = append(labels, top)
		} else {
			labels = append(labels, "")
		}
	}
	pts = append(pts, b)
	labels = append(labels, bn)
	return newRun(id, 60, working, pts, labels...)
}

// areas are the places. Zones' own areas come first, then the places
// inside each zone, then the ones that cross zones.
func areas() []area {
	rings := func(from, to int) []string {
		var ps []string
		for i := from; i <= to; i++ {
			ps = append(ps, fmt.Sprintf("tower-ring-%d", i))
		}
		return ps
	}
	seq := func(prefix string, from, to int) []string {
		var ps []string
		for i := from; i <= to; i++ {
			ps = append(ps, fmt.Sprintf("%s%d", prefix, i))
		}
		return ps
	}
	return []area{
		{"everything", []string{"@shed", "@tower", "@west-fence", "@east-fence", "@porch", "@awning"}},

		{"shed", []string{"@shed-eave", "@loft-eave", "shed-ridge", "@shed-gables", "shed-door", "@shed-windows"}},
		{"shed-eave", []string{"shed-eave-south", "shed-eave-east", "shed-eave-north", "shed-eave-west"}},
		{"loft-eave", []string{"loft-eave-south", "loft-eave-east", "loft-eave-north", "loft-eave-west"}},
		{"shed-ridge", []string{"shed-ridge"}},
		{"shed-gables", []string{"@east-gable", "@west-gable"}},
		{"east-gable", []string{"gable-east-south", "gable-east-north"}},
		{"west-gable", []string{"gable-west-north", "gable-west-south"}},
		{"loft-and-ridge", []string{"@loft-eave", "shed-ridge", "@shed-gables"}},
		{"shed-door", []string{"shed-door"}},
		{"shed-windows", []string{"shed-window-east", "shed-window-west"}},
		// Overlaps shed-eave: the south eave's east half, the door and
		// the east window.
		{"shed-south-face", []string{"shed-eave-south:shed-eave-south-mid:shed-se", "shed-door", "shed-window-east"}},

		{"tower", []string{"@tower-rings", "@tower-legs", "tower-spire", "tower-beacon"}},
		{"tower-rings", []string{"@lower-rings", "@upper-rings"}},
		{"lower-rings", rings(1, 4)},
		{"upper-rings", rings(5, 8)},
		{"tower-legs", []string{"tower-leg-ne", "tower-leg-nw", "tower-leg-sw", "tower-leg-se"}},
		{"tower-leg-tops", []string{"tower-leg-ne:tower-leg-ne-mid:", "tower-leg-nw:tower-leg-nw-mid:",
			"tower-leg-sw:tower-leg-sw-mid:", "tower-leg-se:tower-leg-se-mid:"}},
		// Overlaps upper-rings.
		{"tower-crown", []string{"tower-ring-7", "tower-ring-8", "tower-spire", "tower-beacon"}},

		{"west-fence", []string{"fence-w1", "fence-w2", "west-fence-stretch", "fence-w7", "fence-w8", "cart-gate-arch", "north-gate-arch"}},
		{"far-west-fence-sections-past-the-cart-gate", []string{"fence-w1", "fence-w2"}},
		{"west-side", []string{"west-fence-stretch::fence-post-05"}},
		{"east-fence", append(seq("fence-e", 1, 8), "east-gate-arch")},
		{"east-side", seq("fence-e", 5, 8)},

		{"porch", []string{"@porch-rail", "@porch-steps", "@porch-posts", "@porch-hoops"}},
		{"porch-rail", []string{"porch-rail-west", "porch-rail-sw", "porch-rail-se", "porch-rail-east"}},
		{"porch-steps", seq("porch-step-", 1, 3)},
		{"porch-posts", seq("porch-post-", 1, 4)},

		{"awning", []string{"@awning-west", "awning-slat-5", "@awning-east"}},
		{"awning-west", seq("awning-slat-", 1, 4)},
		{"awning-east", seq("awning-slat-", 6, 9)},
		{"porch-hoops", seq("porch-hoop-", 1, 5)},

		// These cross zones.
		{"north-fence", []string{"fence-w7", "fence-w8", "north-gate-arch", "fence-e1", "fence-e2", "fence-e3"}},
		{"all-gates", []string{"cart-gate-arch", "north-gate-arch", "east-gate-arch"}},
		{"under-the-porch-roof", []string{"@porch-hoops", "@porch-posts", "shed-door"}},
	}
}
