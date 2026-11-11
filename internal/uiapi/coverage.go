// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
)

// Coverage and the cells (slice E3a; decision E3a.1 in
// docs/architecture.md). A look covers a light when the light is in its
// place set and its See-through is Off (About.SeeThrough.Covers): replace
// at full strength, or over at full strength from a look that leaves no
// gaps. It is structural: worked out from the stack, never from a frame,
// so a Sparkle over a solid look reads the same every time. A look's
// lights are counted from its place set (Engine.Pixels), never from its
// target, so a look on a strip's own id, on an area the site document does
// not list or with places taken off is counted exactly.

// lightIndex is what the coverage and the light path read per light, for
// one generation: each light's strip, each strip's column, each column's
// lights, and each zone's lights.
type lightIndex struct {
	strip       []int32 // per light: index in Site.Strips, -1 for none
	column      []int32 // per strip: index in Site.Columns, -1 for none
	columnSize  []int   // per column: its lights
	zoneLights  map[string][]int32
	lights      int
	scratchPool sync.Pool // []int32 of len lights, for coverage

	// The last coverage worked out, and what from: a drag of a look's
	// brightness or speed changes neither its lights nor whether it
	// covers, so the next house built reuses it.
	mu      sync.Mutex
	lastIn  []coverKey
	lastOut []coverage
}

// coverKey is what a look's coverage depends on: its lights (the
// engine's shared slice for its place, compared by identity and length)
// and whether it covers.
type coverKey struct {
	first  *int32
	n      int
	covers bool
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
	x.scratchPool.New = func() any { return make([]int32, x.lights) }
	return x
}

// coverLook is one look on the house as coverage reads it.
type coverLook struct {
	id, name string
	lights   []int32 // its place set's lights, sorted
	covers   bool
	black    bool // it sends no light of its own (describe.GivesNoLight)
}

// coverage is what coverage found for one look.
type coverage struct {
	covered  int      // its lights that looks above cover
	hiddenBy []int    // indexes of the looks above that do, top first
	cells    []string // per column: on, part, off
	shades   []string // per column: none, part, all
	// coveredAt marks which of its lights are covered (atCovered, aligned
	// with coverLook.lights), for the light path; nil when none is.
	coveredAt []uint8
}

// cover works out coverage for looks, top first. The result is shared:
// it is not to be changed.
func (x *lightIndex) cover(looks []coverLook) []coverage {
	keys := make([]coverKey, len(looks))
	for i, l := range looks {
		keys[i] = coverKey{n: len(l.lights), covers: l.covers}
		if len(l.lights) > 0 {
			keys[i].first = &l.lights[0]
		}
	}
	x.mu.Lock()
	if slices.Equal(keys, x.lastIn) {
		out := x.lastOut
		x.mu.Unlock()
		return out
	}
	x.mu.Unlock()
	out := x.coverNow(looks)
	x.mu.Lock()
	x.lastIn, x.lastOut = keys, out
	x.mu.Unlock()
	return out
}

func (x *lightIndex) coverNow(looks []coverLook) []coverage {
	top := x.scratchPool.Get().([]int32)
	defer x.scratchPool.Put(top)
	for i := range top {
		top[i] = -1
	}
	out := make([]coverage, len(looks))
	inCol := make([]int, len(x.columnSize))
	covCol := make([]int, len(x.columnSize))
	for i, l := range looks {
		c := &out[i]
		clear(inCol)
		clear(covCol)
		by := make([]bool, i)
		for k, p := range l.lights {
			if int(p) >= x.lights || p < 0 {
				continue
			}
			col := int32(-1)
			if s := x.strip[p]; s >= 0 {
				col = x.column[s]
			}
			if col >= 0 {
				inCol[col]++
			}
			if t := top[p]; t >= 0 {
				c.covered++
				if c.coveredAt == nil {
					c.coveredAt = make([]uint8, len(l.lights))
				}
				c.coveredAt[k] = atCovered
				by[t] = true
				if col >= 0 {
					covCol[col]++
				}
			}
		}
		for j := range i {
			if by[j] {
				c.hiddenBy = append(c.hiddenBy, j)
			}
		}
		c.cells = make([]string, len(x.columnSize))
		c.shades = make([]string, len(x.columnSize))
		for k, size := range x.columnSize {
			switch n := inCol[k]; {
			case n == 0:
				c.cells[k] = "off"
			case n >= size:
				c.cells[k] = "on"
			default:
				c.cells[k] = "part"
			}
			switch m := covCol[k]; {
			case m == 0:
				c.shades[k] = "none"
			case m >= inCol[k]:
				c.shades[k] = "all"
			default:
				c.shades[k] = "part"
			}
		}
		if l.covers {
			for _, p := range l.lights {
				if int(p) < x.lights && p >= 0 && top[p] < 0 {
					top[p] = int32(i)
				}
			}
		}
	}
	return out
}

// showing is a look's Showing from its coverage.
func showing(lights, covered int) string {
	switch {
	case lights == 0:
		return "none"
	case covered == 0:
		return "all"
	case covered >= lights:
		return "hidden"
	}
	return "part"
}
