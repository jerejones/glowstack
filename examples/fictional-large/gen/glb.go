// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"strings"
)

// The scene is a glTF binary: the building as line and surface meshes
// (each mesh node a layer of the drawing), each run's shape in its node's
// extras, and where each controller is. glTF is Y up, so a site point
// (x, y, z) is written as (x, z, −y).

type gltfDoc struct {
	Asset       map[string]string `json:"asset"`
	Scene       int               `json:"scene"`
	Scenes      []gltfScene       `json:"scenes"`
	Nodes       []gltfNode        `json:"nodes"`
	Meshes      []gltfMesh        `json:"meshes"`
	Buffers     []gltfBuffer      `json:"buffers"`
	BufferViews []gltfView        `json:"bufferViews"`
	Accessors   []gltfAccessor    `json:"accessors"`
}

type gltfScene struct {
	Nodes  []int          `json:"nodes"`
	Extras map[string]any `json:"extras"`
}

type gltfNode struct {
	Name   string         `json:"name"`
	Mesh   *int           `json:"mesh,omitempty"`
	Extras map[string]any `json:"extras,omitempty"`
}

type gltfMesh struct {
	Name       string     `json:"name"`
	Primitives []gltfPrim `json:"primitives"`
}

type gltfPrim struct {
	Mode       int            `json:"mode"`
	Attributes map[string]int `json:"attributes"`
	Indices    int            `json:"indices"`
}

type gltfBuffer struct {
	ByteLength int `json:"byteLength"`
}

type gltfView struct {
	Buffer     int `json:"buffer"`
	ByteOffset int `json:"byteOffset"`
	ByteLength int `json:"byteLength"`
	Target     int `json:"target"`
}

type gltfAccessor struct {
	BufferView    int       `json:"bufferView"`
	ComponentType int       `json:"componentType"`
	Count         int       `json:"count"`
	Type          string    `json:"type"`
	Min           []float64 `json:"min,omitempty"`
	Max           []float64 `json:"max,omitempty"`
}

// glTF constants.
const (
	modeLines     = 1
	modeTriangles = 4
	float32Type   = 5126
	uint16Type    = 5123
	arrayBuffer   = 34962
	elementBuffer = 34963
)

// mesh is one drawing layer: vertices and the lines or triangles between
// them.
type mesh struct {
	name    string
	mode    int
	verts   []pt
	indices []int
}

func (m *mesh) vert(p pt) int {
	m.verts = append(m.verts, p)
	return len(m.verts) - 1
}

// seg adds a line from a to b.
func (m *mesh) seg(a, b pt) { m.indices = append(m.indices, m.vert(a), m.vert(b)) }

// quad adds two triangles, a b c d in order round the edge.
func (m *mesh) quad(a, b, c, d pt) {
	i, j, k, l := m.vert(a), m.vert(b), m.vert(c), m.vert(d)
	m.indices = append(m.indices, i, j, k, i, k, l)
}

func (m *mesh) tri(a, b, c pt) { m.indices = append(m.indices, m.vert(a), m.vert(b), m.vert(c)) }

// gltfPoint is p in scene coordinates, rounded to 0.1 mm.
func gltfPoint(p pt) []float64 {
	r := func(v float64) float64 { return math.Round(v*1e4)/1e4 + 0 }
	return []float64{r(p.x), r(p.z), r(-p.y) + 0}
}

func drawing(s *site) []*mesh {
	ground := &mesh{name: "ground", mode: modeLines}
	g0, g1 := pt{fenceX0 - 3, fenceY0 - 6, 0}, pt{fenceX1 + 3, fenceY1 + 3, 0}
	gc := []pt{g0, {g1.x, g0.y, 0}, g1, {g0.x, g1.y, 0}}
	for i := range gc {
		ground.seg(gc[i], gc[(i+1)%4])
	}

	walls := &mesh{name: "shed walls", mode: modeTriangles}
	at := func(x, y, z float64) pt { return pt{x, y, z} }
	foot := []pt{at(0, 0, 0), at(shedW, 0, 0), at(shedW, shedD, 0), at(0, shedD, 0)}
	l0, l1, m0, m1 := loftIn, shedW-loftIn, loftIn, shedD-loftIn
	loft := []pt{at(l0, m0, 0), at(l1, m0, 0), at(l1, m1, 0), at(l0, m1, 0)}
	const skirtTop = 3.8
	up := func(p pt, z float64) pt { return pt{p.x, p.y, z} }
	for i := range 4 {
		a, b := foot[i], foot[(i+1)%4]
		walls.quad(a, b, up(b, eaveZ), up(a, eaveZ))
		c, d := loft[i], loft[(i+1)%4]
		walls.quad(up(c, skirtTop), up(d, skirtTop), up(d, loftZ), up(c, loftZ))
	}

	roof := &mesh{name: "shed roof", mode: modeTriangles}
	for i := range 4 {
		a, b, c, d := foot[i], foot[(i+1)%4], loft[(i+1)%4], loft[i]
		roof.quad(up(a, eaveZ), up(b, eaveZ), up(c, skirtTop), up(d, skirtTop))
	}
	rw, re := at(l0, shedD/2, ridgeZ), at(l1, shedD/2, ridgeZ)
	roof.quad(up(loft[0], loftZ), up(loft[1], loftZ), re, rw)
	roof.quad(up(loft[2], loftZ), up(loft[3], loftZ), rw, re)
	roof.tri(up(loft[1], loftZ), up(loft[2], loftZ), re)
	roof.tri(up(loft[3], loftZ), up(loft[0], loftZ), rw)

	outline := &mesh{name: "shed outline", mode: modeLines}
	for i := range 4 {
		a, b := foot[i], foot[(i+1)%4]
		outline.seg(a, b)
		outline.seg(up(a, eaveZ), up(b, eaveZ))
		outline.seg(a, up(a, eaveZ))
		c, d := loft[i], loft[(i+1)%4]
		outline.seg(up(c, loftZ), up(d, loftZ))
	}
	outline.seg(rw, re)

	deck := &mesh{name: "porch deck", mode: modeTriangles}
	deck.quad(at(porchX0, porchY, deckZ), at(porchX1, porchY, deckZ), at(porchX1, 0, deckZ), at(porchX0, 0, deckZ))
	deck.quad(at(porchX0, porchY, 3.05), at(porchX1, porchY, 3.05), at(porchX1, 0, 3.05), at(porchX0, 0, 3.05))

	posts := &mesh{name: "fence posts", mode: modeLines}
	for _, p := range s.posts {
		posts.seg(pt{p.x, p.y, 0}, pt{p.x, p.y, fenceZ + 0.15})
	}

	frame := &mesh{name: "tower frame", mode: modeLines}
	corner := func(dx, dy, h float64) pt {
		k := 1 - h/towerH
		return pt{towerX + dx*k, towerY + dy*k, h}
	}
	for h := 1.8; h < towerH; h += 2.4 {
		c := []pt{corner(1.25, 1.25, h), corner(-1.25, 1.25, h), corner(-1.25, -1.25, h), corner(1.25, -1.25, h)}
		for i := range 4 {
			frame.seg(c[i], c[(i+1)%4])
		}
	}
	return []*mesh{ground, walls, roof, outline, deck, posts, frame}
}

// sceneGLB writes the scene.
func sceneGLB(s *site) []byte {
	doc := gltfDoc{
		Asset: map[string]string{"version": "2.0", "generator": "examples/fictional-large/gen"},
		Scenes: []gltfScene{{Extras: map[string]any{
			"glowstack": map[string]any{"schema": 1, "units": "m", "axes": "gltf-y-up"},
		}}},
	}
	var bin bytes.Buffer
	view := func(b []byte, target int) int {
		for bin.Len()%4 != 0 {
			bin.WriteByte(0)
		}
		doc.BufferViews = append(doc.BufferViews, gltfView{Buffer: 0, ByteOffset: bin.Len(), ByteLength: len(b), Target: target})
		bin.Write(b)
		return len(doc.BufferViews) - 1
	}
	for _, ms := range drawing(s) {
		var pos, idx bytes.Buffer
		lo := []float64{math.Inf(1), math.Inf(1), math.Inf(1)}
		hi := []float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, v := range ms.verts {
			p := gltfPoint(v)
			for k := range 3 {
				f := float32(p[k])
				binary.Write(&pos, binary.LittleEndian, f)
				lo[k] = math.Min(lo[k], float64(f))
				hi[k] = math.Max(hi[k], float64(f))
			}
		}
		for _, i := range ms.indices {
			binary.Write(&idx, binary.LittleEndian, uint16(i))
		}
		doc.Accessors = append(doc.Accessors,
			gltfAccessor{BufferView: view(pos.Bytes(), arrayBuffer), ComponentType: float32Type, Count: len(ms.verts), Type: "VEC3", Min: lo, Max: hi},
			gltfAccessor{BufferView: view(idx.Bytes(), elementBuffer), ComponentType: uint16Type, Count: len(ms.indices), Type: "SCALAR"})
		n := len(doc.Accessors)
		doc.Meshes = append(doc.Meshes, gltfMesh{Name: ms.name, Primitives: []gltfPrim{{
			Mode: ms.mode, Attributes: map[string]int{"POSITION": n - 2}, Indices: n - 1}}})
		mi := len(doc.Meshes) - 1
		doc.Nodes = append(doc.Nodes, gltfNode{Name: ms.name, Mesh: &mi})
	}
	for _, c := range s.controllers {
		for _, out := range c.outputs {
			for _, r := range out {
				var pts [][]float64
				for _, p := range r.pts {
					pts = append(pts, gltfPoint(p))
				}
				ex := map[string]any{"glowstack_run": r.id, "points": pts,
					"nodes": strings.Join(r.labels, ","), "controller": c.id}
				if r.status != working {
					ex["status"] = r.status
				}
				doc.Nodes = append(doc.Nodes, gltfNode{Name: r.id, Extras: ex})
			}
		}
	}
	for _, c := range s.controllers {
		doc.Nodes = append(doc.Nodes, gltfNode{Name: "controller " + c.id, Extras: map[string]any{
			"glowstack_controller": c.id, "point": gltfPoint(c.place), "label": c.label}})
	}
	for i := range doc.Nodes {
		doc.Scenes[0].Nodes = append(doc.Scenes[0].Nodes, i)
	}
	for bin.Len()%4 != 0 {
		bin.WriteByte(0)
	}
	doc.Buffers = []gltfBuffer{{ByteLength: bin.Len()}}

	js, err := json.Marshal(doc)
	if err != nil {
		panic(err)
	}
	for len(js)%4 != 0 {
		js = append(js, ' ')
	}
	var out bytes.Buffer
	le := binary.LittleEndian
	out.WriteString("glTF")
	binary.Write(&out, le, uint32(2))
	binary.Write(&out, le, uint32(12+8+len(js)+8+bin.Len()))
	binary.Write(&out, le, uint32(len(js)))
	out.WriteString("JSON")
	out.Write(js)
	binary.Write(&out, le, uint32(bin.Len()))
	out.WriteString("BIN\x00")
	out.Write(bin.Bytes())
	return out.Bytes()
}
