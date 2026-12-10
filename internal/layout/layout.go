// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package layout is the layout solver. It turns the loaded config into an
// immutable pixel table (every controller pixel gets a dense global id) with
// runs, nodes, anchors, edges, positions and areas, and solves mappings
// into per-pixel coordinate arrays (see mapping.go and flow.go).
//
// # Positions along a run
//
// A run of N pixels is measured in pixel cells: position 0 is the outer end
// of its first pixel, k+0.5 is the center of pixel k (counting in run
// direction), and N is the outer end of its last pixel. The run's first path
// node sits at 0 and its last at N, so a run's default physical length is
// N × pitch, and a gap measured from strip end to strip end needs no
// correction. An anchor puts its node at the center of its pixel. Strip edges
// span between consecutive path nodes; a measured `lengths:` entry rescales
// one edge without moving its pixels.
//
// # Drawing first, measuring later
//
// Anchors without an index are estimated from the run's model shape: the
// drawn path is scaled to the run's pixel span and each labeled vertex is
// placed in proportion to its distance along it, piecewise between the run
// ends and any anchors with explicit indices. Explicit indices (from
// layout.yaml or the data folder's anchors.yaml) are never moved. Pixels get
// positions by the same piecewise mapping, so corners land on drawn
// corners even when the drawing's proportions are off.
//
// # The scene
//
// A run's shape comes from the scene model (`scene:`), named by the run's
// `model:`. Positions are meters with Z up. A run with no shape has no
// positions.
package layout

import (
	"fmt"
	"math"
	"path/filepath"
	"sort"
	"strings"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/scene"
)

// Layout is the solved, immutable pixel table and layout graph. Don't
// modify it after Build; rebuild instead.
type Layout struct {
	Pitch       float64 // default pitch, meters
	Controllers []Controller
	Pixels      []Pixel // indexed by global pixel id
	Strips      []Strip
	Corners     []Corner
	Edges       []Edge
	Areas       []Area
	Scene       *scene.Scene // the scene model, or nil
	SceneGLB    string       // the scene model's config-relative file name
	Warnings    config.Errors
	// Density lists stretches whose pixel density is off; each is in
	// Warnings too.
	Density []DensityIssue

	cornerByID map[string]int
	stripByID  map[string]int
	areaByID   map[string]int
	implicit   map[string]*Area // run:<id>, controller:<id> and all; see Area
}

// Controller is a controller's slice of the global id space. Its pixels are
// global ids Base … Base+Pixels-1, in controller index order.
type Controller struct {
	ID     string
	Base   int32
	Pixels int
	Config *config.Controller
}

// Pixel is one row of the pixel table.
type Pixel struct {
	Controller int16   // index into Layout.Controllers
	Index      int32   // index on the controller
	Strip      int32   // index into Layout.Runs, or -1
	Edge       int32   // index into Layout.Edges, or -1
	Dist       float32 // meters along the edge from Edge.From
	StripDist  float32 // meters along the run from its start
	Dl         float32 // physical size of the pixel, meters
	X, Y, Z    float32 // position, meters, Z up; NaN if unknown
	Placed     bool    // X, Y, Z come from the run's shape
	Dead       bool    // physically present but unlit or hidden
}

// Strip is a solved run: an ordered list of pixels, on one or more
// stretches of one or more controllers.
type Strip struct {
	ID string
	// Controller, First, Last and Step describe the strip's first stretch
	// in path direction, which is the whole strip when it is Contiguous.
	Controller int     // index into Layout.Controllers
	First      int     // controller index of the first pixel in run direction
	Last       int     // controller index of the first stretch's last pixel
	Step       int     // +1 or -1
	Count      int     // pixels
	Pixels     []int32 // global pixel ids in path order
	Stretches  []Stretch
	Pitch      float64 // meters
	Length     float64 // physical length, meters (sum of its strip edges)
	Path       []int   // node indices in run order
	Anchors    []Anchor
	Edges      []int // strip edge indices in run order

	Shape          *scene.Path // the run's shape from the scene, or nil
	DrawnLength    float64     // the shape's length, meters; 0 without one
	LengthMismatch float64     // DrawnLength / Length - 1; 0 without a shape

	Config *config.Strip
}

// Stretch is consecutive pixels of a strip on one controller, in path
// order.
type Stretch struct {
	Controller  int // index into Layout.Controllers
	First, Last int // controller indices
	K           int // offset of First along the strip
	g           int32
}

// Len is the stretch's pixel count.
func (s Stretch) Len() int { return max(s.First-s.Last, s.Last-s.First) + 1 }

// Step is +1 or -1.
func (s Stretch) Step() int {
	if s.Last < s.First {
		return -1
	}
	return 1
}

// Contiguous says the strip is one stretch of one controller, so First,
// Last and Step describe all of it.
func (r *Strip) Contiguous() bool { return len(r.Stretches) <= 1 }

// K returns the offset along the strip of global pixel g, or -1.
func (r *Strip) K(g int32) int {
	for _, s := range r.Stretches {
		if k := int(g-s.g) * s.Step(); k >= 0 && k < s.Len() {
			return s.K + k
		}
	}
	return -1
}

// Offset returns k for an index on the strip's first controller, or -1.
func (r *Strip) Offset(index int) int {
	for _, s := range r.Stretches {
		if s.Controller == r.Controller {
			if k := (index - s.First) * s.Step(); k >= 0 && k < s.Len() {
				return s.K + k
			}
		}
	}
	return -1
}

// Anchor sources as solved. Run ends are SourceEnd.
const (
	SourceMeasured  = config.SourceMeasured
	SourceEstimated = config.SourceEstimated
	SourceEnd       = "end"
)

// Anchor places a path node on a run. Every path node has one, including
// the two ends.
type Anchor struct {
	Corner     int
	Controller int     // index into Layout.Controllers of Index's controller
	Index      int     // controller index of the pixel at the node (the end pixel for run ends)
	At         float64 // position along the run in pixel cells (see package doc)
	Dist       float64 // meters along the run
	Source     string  // measured | estimated | end
	Pos        config.Pos
}

// Corner is a point in the layout graph.
type Corner struct {
	ID     string
	Label  string
	Sync   bool
	Edges  []int   // incident edges
	X, Y   float64 // position in meters, NaN if unknown
	Z      float64
	Placed bool // X, Y, Z come from a run's shape
}

// EdgeKind is strip, gap or link.
type EdgeKind uint8

const (
	EdgeStrip EdgeKind = iota
	EdgeGap
	EdgeLink
)

func (k EdgeKind) String() string {
	return [...]string{"strip", "gap", "link"}[k]
}

// Edge connects two nodes.
type Edge struct {
	Kind      EdgeKind
	From, To  int     // node indices; strips run From→To in run direction
	Length    float64 // meters
	Measured  bool    // strip length came from a `lengths:` entry
	Strip     int     // strip: run index; otherwise -1
	StartAt   float64 // strip: run cell position of From
	EndAt     float64 // strip: run cell position of To
	StartDist float64 // strip: meters along the run at From
	Pixels    []int32 // strip: global ids in From→To order
	Pos       config.Pos
}

// Name describes the edge for messages, e.g. "shed-eave shed-sw–shed-nw".
func (e *Edge) Name(l *Layout) string {
	ends := l.Corners[e.From].ID + "–" + l.Corners[e.To].ID
	if e.Kind == EdgeStrip {
		return l.Strips[e.Strip].ID + " " + ends
	}
	return e.Kind.String() + " " + ends
}

// Area is a named set of pixels.
type Area struct {
	ID     string
	Pixels []int32 // global ids, sorted, unique
}

// SceneLoader loads a scene model by its config-relative file name.
type SceneLoader func(name string) (*scene.Scene, error)

// Build solves the layout, loading the scene, if any, from cfg.Dir.
func Build(cfg *config.Config) (*Layout, error) {
	return BuildWith(cfg, func(name string) (*scene.Scene, error) {
		return scene.ParseFile(filepath.Join(cfg.Dir, name))
	})
}

// BuildWith solves the layout with a custom scene loader.
func BuildWith(cfg *config.Config, loadScene SceneLoader) (*Layout, error) {
	b := &builder{
		cfg:       cfg,
		loadScene: loadScene,
		l: &Layout{
			Pitch:      cfg.Layout.Pitch.Value,
			cornerByID: map[string]int{},
			stripByID:  map[string]int{},
			areaByID:   map[string]int{},
			implicit:   map[string]*Area{},
		},
	}
	b.l.Warnings = append(b.l.Warnings, cfg.Warnings...)
	b.controllers()
	b.corners()
	b.loadSceneModel()
	for i := range cfg.Layout.Strips {
		b.run(&cfg.Layout.Strips[i])
	}
	b.unusedSceneRuns()
	if len(b.errs) == 0 {
		b.lengthMismatch()
		for i := range b.l.Strips {
			b.placeRun(i)
			b.checkDensity(i)
		}
		b.nonStripEdges()
		b.dead()
		b.unassigned()
		b.areas()
		b.implicitAreas()
	}
	if len(b.errs) > 0 {
		return nil, b.errs
	}
	return b.l, nil
}

// CornerIndex returns the index of the node with the given id.
func (l *Layout) CornerIndex(id string) (int, bool) {
	i, ok := l.cornerByID[id]
	return i, ok
}

// StripIndex returns the index of the run with the given id.
func (l *Layout) StripIndex(id string) (int, bool) {
	i, ok := l.stripByID[id]
	return i, ok
}

// The implicit areas: every run and every controller is also a layer
// target, as "run:<id>" and "controller:<id>", and "all" is every pixel
// on a run. They aren't listed in Areas (so they don't show up as areas,
// segments or in inspect), and an areas.yaml area with the same id wins.
const (
	AreaRunPrefix        = "run:"
	AreaControllerPrefix = "controller:"
	AreaAll              = "all"
)

// Area returns the area with the given id, or an implicit run or
// controller area.
func (l *Layout) Area(id string) (*Area, bool) {
	i, ok := l.areaByID[id]
	if !ok {
		a, ok := l.implicit[id]
		return a, ok
	}
	return &l.Areas[i], true
}

// AreasOf lists the ids of the areas containing global pixel id p.
func (l *Layout) AreasOf(p int32) []string {
	var ids []string
	for _, a := range l.Areas {
		i := sort.Search(len(a.Pixels), func(i int) bool { return a.Pixels[i] >= p })
		if i < len(a.Pixels) && a.Pixels[i] == p {
			ids = append(ids, a.ID)
		}
	}
	return ids
}

// PixelID returns the global id of (controller, index).
func (l *Layout) PixelID(controller string, index int) (int32, bool) {
	for _, c := range l.Controllers {
		if c.ID == controller {
			if index < 0 || index >= c.Pixels {
				return 0, false
			}
			return c.Base + int32(index), true
		}
	}
	return 0, false
}

// Describe names a pixel in house terms, e.g. "shed:402 (run shed-eave)".
func (l *Layout) Describe(p int32) string {
	px := &l.Pixels[p]
	s := fmt.Sprintf("%s:%d", l.Controllers[px.Controller].ID, px.Index)
	if px.Strip >= 0 {
		s += " (run " + l.Strips[px.Strip].ID + ")"
	}
	return s
}

type builder struct {
	cfg       *config.Config
	loadScene SceneLoader
	l         *Layout
	errs      config.Errors
	owner     []int32  // global id → index into claimIDs, -1
	claimIDs  []string // run ids in the order they claimed pixels
}

func (b *builder) errorf(pos config.Pos, format string, args ...any) {
	b.errs = append(b.errs, config.Errorf(pos, format, args...))
}

func (b *builder) warnf(pos config.Pos, format string, args ...any) {
	b.l.Warnings = append(b.l.Warnings, config.Errorf(pos, format, args...))
}

func (b *builder) controllers() {
	var base int32
	for i := range b.cfg.Controllers {
		c := &b.cfg.Controllers[i]
		b.l.Controllers = append(b.l.Controllers, Controller{ID: c.ID, Base: base, Pixels: c.Pixels, Config: c})
		base += int32(c.Pixels)
	}
	b.l.Pixels = make([]Pixel, base)
	b.owner = make([]int32, base)
	nan := float32(math.NaN())
	for ci, c := range b.l.Controllers {
		for k := range c.Pixels {
			b.l.Pixels[c.Base+int32(k)] = Pixel{
				Controller: int16(ci), Index: int32(k), Strip: -1, Edge: -1, X: nan, Y: nan, Z: nan,
			}
			b.owner[c.Base+int32(k)] = -1
		}
	}
}

// corner returns the index of corner id, creating it if needed.
func (b *builder) corner(id string) int {
	if i, ok := b.l.cornerByID[id]; ok {
		return i
	}
	b.l.Corners = append(b.l.Corners, Corner{ID: id, X: math.NaN(), Y: math.NaN(), Z: math.NaN()})
	b.l.cornerByID[id] = len(b.l.Corners) - 1
	return len(b.l.Corners) - 1
}

func (b *builder) corners() {
	for _, n := range b.cfg.Layout.Corners {
		i := b.corner(n.ID)
		b.l.Corners[i].Label, b.l.Corners[i].Sync = n.Label, n.Sync
	}
}

func (b *builder) loadSceneModel() {
	sc := b.cfg.Layout.Scene
	if sc == nil {
		return
	}
	s, err := b.loadScene(sc.GLB)
	if err != nil {
		b.errorf(sc.Pos, "scene %s: %v", sc.GLB, err)
		return
	}
	b.l.Scene, b.l.SceneGLB = s, sc.GLB
}

// unusedSceneRuns warns about runs in the scene that no run's `model:`
// names, which usually means a renamed run.
func (b *builder) unusedSceneRuns() {
	if b.l.Scene == nil {
		return
	}
	used := map[string]bool{}
	for _, r := range b.cfg.Layout.Strips {
		if r.Model != nil {
			_, id, _ := strings.Cut(r.Model.GLB, "#")
			used[id] = true
		}
	}
	for _, id := range b.l.Scene.RunIDs() {
		if !used[id] {
			b.warnf(b.cfg.Layout.Scene.Pos, "scene %s: run %q isn't used by any run's `model:`", b.cfg.Layout.Scene.GLB, id)
		}
	}
}

// lengthMismatch compares each run's drawn length with its pixel length.
func (b *builder) lengthMismatch() {
	for ri := range b.l.Strips {
		if r := &b.l.Strips[ri]; r.DrawnLength > 0 {
			r.LengthMismatch = r.DrawnLength/r.Length - 1
		}
	}
}

func (b *builder) nonStripEdges() {
	for _, e := range b.cfg.Layout.Edges {
		from, ok1 := b.l.cornerByID[e.From]
		to, ok2 := b.l.cornerByID[e.To]
		if !ok1 || !ok2 {
			missing := e.From
			if ok1 {
				missing = e.To
			}
			b.errorf(e.Pos, "%s edge: unknown node %q (nodes come from run paths, anchors or `nodes:`)", e.Kind, missing)
			continue
		}
		kind, length := EdgeGap, e.Length.Value
		if e.Kind == config.EdgeLink {
			kind, length = EdgeLink, 0
		}
		b.addEdge(Edge{Kind: kind, From: from, To: to, Length: length, Strip: -1, Pos: e.Pos})
	}
}

func (b *builder) addEdge(e Edge) int {
	b.l.Edges = append(b.l.Edges, e)
	i := len(b.l.Edges) - 1
	b.l.Corners[e.From].Edges = append(b.l.Corners[e.From].Edges, i)
	if e.To != e.From {
		b.l.Corners[e.To].Edges = append(b.l.Corners[e.To].Edges, i)
	}
	return i
}

func (b *builder) dead() {
	for _, d := range b.cfg.Layout.Dead {
		base, _ := b.l.PixelID(d.Controller, d.Indices[0])
		for k := 0; k <= d.Indices[1]-d.Indices[0]; k++ {
			b.l.Pixels[base+int32(k)].Dead = true
		}
	}
}

// unassigned warns about pixels that are in no run and not marked dead.
func (b *builder) unassigned() {
	for _, c := range b.l.Controllers {
		var ranges []string
		start := -1
		for k := 0; k <= c.Pixels; k++ {
			free := k < c.Pixels && b.l.Pixels[c.Base+int32(k)].Strip < 0 && !b.l.Pixels[c.Base+int32(k)].Dead
			switch {
			case free && start < 0:
				start = k
			case !free && start >= 0:
				if start == k-1 {
					ranges = append(ranges, fmt.Sprint(start))
				} else {
					ranges = append(ranges, fmt.Sprintf("%d–%d", start, k-1))
				}
				start = -1
			}
		}
		if len(ranges) > 0 {
			b.warnf(c.Config.Pos, "controller %s: pixels %s are in no run (mark them dead if that's expected)", c.ID, strings.Join(ranges, ", "))
		}
	}
}
