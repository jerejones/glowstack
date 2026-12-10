// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package layout

import (
	"math"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
)

// areas resolves every zone to a sorted set of global pixel ids. Zones
// may include other zones; config validation rejects cycles. A zone that
// shows another's lights (Area != ID) gets no Area of its own.
func (b *builder) areas() {
	cfgByID := map[string]*config.Zone{}
	for i := range b.cfg.Zones {
		cfgByID[b.cfg.Zones[i].ID] = &b.cfg.Zones[i]
	}
	resolved := map[string][]int32{}
	visiting := map[string]bool{}
	var resolve func(z *config.Zone) []int32
	resolve = func(z *config.Zone) []int32 {
		if px, ok := resolved[z.ID]; ok {
			return px
		}
		if visiting[z.ID] {
			return nil // reported by config validation
		}
		visiting[z.ID] = true
		var px []int32
		if z.Area != "" && z.Area != z.ID {
			if sub, ok := cfgByID[z.Area]; ok {
				px = resolve(sub)
			}
		}
		for _, part := range z.Include {
			if part.Zone != "" {
				if sub, ok := cfgByID[part.Zone]; ok {
					px = append(px, resolve(sub)...)
				}
				continue
			}
			px = append(px, b.runPart(part)...)
		}
		slices.Sort(px)
		px = slices.Compact(px)
		resolved[z.ID] = px
		return px
	}
	for i := range b.cfg.Zones {
		z := &b.cfg.Zones[i]
		if z.Area != "" && z.Area != z.ID {
			continue
		}
		b.l.areaByID[z.ID] = len(b.l.Areas)
		b.l.Areas = append(b.l.Areas, Area{ID: z.ID, Pixels: resolve(z)})
	}
}

// runPart resolves a `{run, …}` include to global ids. `from` and `to`
// include their pixel; `after` and `before` exclude it, stepping one pixel
// along the walk from the start to the end (so a range written against the
// run direction works too). A range left empty is an error.
func (b *builder) runPart(part config.ZonePart) []int32 {
	ri, ok := b.l.stripByID[part.Strip]
	if !ok {
		return nil // reported by config validation
	}
	r := &b.l.Strips[ri]
	end := func(x *config.NodeOrIndex, dflt int) (int, bool) {
		if x == nil {
			return dflt, true
		}
		if x.IsIndex {
			// LED counts on past the run's last LED; an offset there must
			// still map back to itself, not to another output's LED.
			k := -1
			ctl, idx := r.Config.LED(x.Index)
			if back, ok := r.Config.OffsetAt(ctl, idx); ok && back == x.Index && x.Index >= 0 {
				if ci := b.controller(ctl); ci >= 0 {
					k = r.K(b.l.Controllers[ci].Base + int32(idx))
				}
			}
			if k < 0 {
				b.errorf(part.Pos, "run %s has no offset %d (it has 0–%d)", r.ID, x.Index, r.Config.Count()-1)
				return 0, false
			}
			return k, true
		}
		n, ok := b.l.cornerByID[x.Node]
		if ok {
			for _, a := range r.Anchors {
				if a.Corner == n {
					return max(0, min(r.Count-1, int(math.Floor(a.At)))), true
				}
			}
		}
		b.errorf(part.Pos, "node %q isn't on run %s", x.Node, r.ID)
		return 0, false
	}
	start, after := part.Start()
	stop, before := part.End()
	from, ok1 := end(start, 0)
	to, ok2 := end(stop, r.Count-1)
	if !ok1 || !ok2 {
		return nil
	}
	dir := 1
	if to < from {
		dir = -1
	}
	if after {
		from += dir
	}
	if before {
		to -= dir
	}
	if (to-from)*dir < 0 {
		b.errorf(part.Pos, "range on run %s is empty", r.ID)
		return nil
	}
	if from > to {
		from, to = to, from
	}
	px := make([]int32, 0, to-from+1)
	for k := from; k <= to; k++ {
		px = append(px, r.Pixels[k])
	}
	return px
}

// implicitAreas makes the run:<id>, controller:<id> and all areas.
func (b *builder) implicitAreas() {
	var all []int32
	for _, c := range b.l.Controllers {
		px := make([]int32, c.Pixels)
		for k := range px {
			px[k] = c.Base + int32(k)
		}
		id := AreaControllerPrefix + c.ID
		b.l.implicit[id] = &Area{ID: id, Pixels: px}
	}
	for i := range b.l.Strips {
		r := &b.l.Strips[i]
		px := slices.Clone(r.Pixels)
		slices.Sort(px)
		id := AreaRunPrefix + r.ID
		b.l.implicit[id] = &Area{ID: id, Pixels: px}
		all = append(all, px...)
	}
	slices.Sort(all)
	b.l.implicit[AreaAll] = &Area{ID: AreaAll, Pixels: slices.Compact(all)}
}
