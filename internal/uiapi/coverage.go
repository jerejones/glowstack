// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

// The cells (slice E3a; decisions E3a.1 and E3c.3 in
// docs/architecture.md). A look's cell per column says how much of the
// column its place holds: from its place set, never its target. How much
// of it is covered there is measured (claim/record.go): a light of the look is
// covered when, in every sample of the window, a look above it hid it, so
// nothing of it could show there whatever its colors.

// lightIndex is what the coverage and the light path read per light, for
// one generation: each light's strip, each strip's column, each column's
// lights, and each zone's lights.
type lightIndex struct {
	strip      []int32 // per light: index in Site.Strips, -1 for none
	column     []int32 // per strip: index in Site.Columns, -1 for none
	columnSize []int   // per column: its lights
	zoneLights map[string][]int32
	// zoneOf is, per light, the zones (by index in Site.Zones) whose place holds it: the zones' claims
	// (house.zones) read each look's lights against it once, never a zone's lights again per read (FX1c, review
	// 2, R2-S1).
	zoneOf [][]uint16
	lights int
}

func newLightIndex(v app.View, site *Site) *lightIndex {
	x := &lightIndex{lights: len(v.Layout.Pixels), zoneLights: map[string][]int32{}}
	x.strip = make([]int32, x.lights)
	for i := range x.strip {
		x.strip[i] = -1
	}
	x.column = make([]int32, len(site.Strips))
	for i := range x.column {
		x.column[i] = -1
	}
	for i, s := range site.Strips {
		for p := s.First; p <= s.Last && int(p) < x.lights; p++ {
			if p >= 0 {
				x.strip[p] = int32(i)
			}
		}
	}
	x.columnSize = make([]int, len(site.Columns))
	for c, col := range site.Columns {
		for _, s := range col.Strips {
			if s >= 0 && s < len(x.column) {
				x.column[s] = int32(c)
				x.columnSize[c] += site.Strips[s].Lights
			}
		}
	}
	for _, z := range v.Config.Zones {
		if a, ok := v.Layout.Area(z.Area); ok {
			x.zoneLights[z.ID] = a.Pixels
		}
	}
	x.zoneOf = make([][]uint16, x.lights)
	for zi, z := range site.Zones {
		for _, pl := range site.Places {
			if pl.ID != z.Place {
				continue
			}
			for _, sp := range pl.Spans {
				for q := sp[0]; q <= sp[1]; q++ {
					if q < 0 || int(q) >= x.lights {
						continue
					}
					if in := x.zoneOf[q]; len(in) > 0 && in[len(in)-1] == uint16(zi) {
						continue // the same light twice in the zone's place: once
					}
					x.zoneOf[q] = append(x.zoneOf[q], uint16(zi))
				}
			}
		}
	}
	return x
}

// coverLook is one look on the house as the house topic lists it.
type coverLook struct {
	id, name string
	lights   []int32 // its place set's lights, sorted
}

// cells are a look's cell per column (on, part, off) and how much of what
// it is on there is covered (none, part, all; unknown while it is not
// measured).
func (x *lightIndex) cells(lights []int32, lm claim.LookRecord) (cells, covered []string) {
	return x.cellsAt(lights, lm.At, lm.OK())
}

// cellsAt is cells with at the look step's reading of each light, and ok
// whether it is measured.
func (x *lightIndex) cellsAt(lights []int32, at func(k int) uint8, ok bool) (cells, covered []string) {
	in := make([]int, len(x.columnSize))
	cov := make([]int, len(x.columnSize))
	// By runs of lights on one strip: lights are sorted and a strip's are
	// consecutive.
	for k := 0; k < len(lights); {
		p := lights[k]
		if int(p) >= x.lights || p < 0 || x.strip[p] < 0 {
			k++
			continue
		}
		s := x.strip[p]
		j := k + 1
		for j < len(lights) && lights[j] == lights[j-1]+1 && int(lights[j]) < x.lights && x.strip[lights[j]] == s {
			j++
		}
		if c := x.column[s]; c >= 0 {
			in[c] += j - k
			for i := k; i < j; i++ {
				if ok && at(i) == atCovered {
					cov[c]++
				}
			}
		}
		k = j
	}
	cells, covered = make([]string, len(in)), make([]string, len(in))
	for c, size := range x.columnSize {
		switch n := in[c]; {
		case n == 0:
			cells[c] = "off"
		case n >= size:
			cells[c] = "on"
		default:
			cells[c] = "part"
		}
		switch m := cov[c]; {
		case in[c] == 0:
			covered[c] = "none"
		case !ok:
			covered[c] = "unknown"
		case m == 0:
			covered[c] = "none"
		case m >= in[c]:
			covered[c] = "all"
		default:
			covered[c] = "part"
		}
	}
	return cells, covered
}

// underPlace is the looks a show put on place now would go over (FX4b,
// TB14): each look of looks (the stack's order, top first) whose place has a
// light in place; place nil is the whole house, where show.put_on puts a
// show. A look whose place has no light is under nothing.
func underPlace(place []int32, looks []coverLook) []LookName {
	out := []LookName{}
	for _, l := range looks {
		if len(l.lights) == 0 {
			continue
		}
		if place == nil || overlapSorted(place, l.lights) {
			out = append(out, LookName{ID: l.id, Name: l.name})
		}
	}
	return out
}

// overlapSorted says whether two sorted light lists share a light.
func overlapSorted(a, b []int32) bool {
	for i, j := 0, 0; i < len(a) && j < len(b); {
		switch {
		case a[i] == b[j]:
			return true
		case a[i] < b[j]:
			i++
		default:
			j++
		}
	}
	return false
}
