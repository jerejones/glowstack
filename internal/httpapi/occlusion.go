// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"maps"
	"slices"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/render"
)

// Occlusion says how much of a layer the layers above it hide in the
// latest frame looked at: none of its lights, part of them, or all.
type Occlusion string

const (
	OccludedNone Occlusion = "none"
	OccludedPart Occlusion = "part"
	OccludedAll  Occlusion = "all"
)

// occlusionEvery is how often, in frames, occlusion is worked out again.
const occlusionEvery = 8

// occlusion works out each house layer's Occlusion from the frames the
// app renders: a light of a layer is hidden when the layer showing there
// (Compositor.Top) is one above it. It is read on the frame loop, from
// the compositor that drew the frame, and kept for the handlers.
type occlusion struct {
	mu     sync.Mutex
	byID   map[string]Occlusion
	frames uint64
	change []func()
	// top and ids are the latest frame's Compositor.Top, read by Why: the
	// layer showing at each light. scratch is the next frame's buffer.
	top, scratch []int32
	ids          []string
	gen          uint64
}

// watch has o work occlusion out from a's frames.
func (o *occlusion) watch(a *app.App) {
	a.OnFrame(func(f clock.Frame, _ *render.Buffer) {
		o.frames++
		if o.frames%occlusionEvery != 1 {
			return
		}
		o.observe(a.Observed())
	})
}

// observe works occlusion out from the frame obs was rendered with. It
// runs on the frame loop.
func (o *occlusion) observe(obs app.Observed) {
	if obs.Compositor == nil || obs.Engine == nil || obs.Layout == nil {
		return
	}
	n := len(obs.Layout.Pixels)
	if cap(o.scratch) < n {
		o.scratch = make([]int32, n)
	}
	top := o.scratch[:n]
	ids := obs.Compositor.Top(top, nil)
	// rank is each showing layer's place in the stack, 0 at the top.
	rank := map[string]int{}
	for i, act := range obs.Active {
		if _, ok := rank[act.ID]; !ok {
			rank[act.ID] = i
		}
	}
	idRank := make([]int, len(ids))
	for i, id := range ids {
		r, ok := rank[id]
		if !ok {
			r = len(obs.Active)
		}
		idRank[i] = r
	}
	next := make(map[string]Occlusion, len(obs.Active))
	for i, act := range obs.Active {
		if act.Removing {
			continue
		}
		pix, err := obs.Engine.Pixels(&act.Layer)
		if err != nil || len(pix) == 0 {
			next[act.ID] = OccludedNone
			continue
		}
		hidden := 0
		for _, p := range pix {
			if int(p) >= n {
				continue
			}
			if t := top[p]; t >= 0 && idRank[t] < i {
				hidden++
			}
		}
		switch {
		case hidden == 0:
			next[act.ID] = OccludedNone
		case hidden == len(pix):
			next[act.ID] = OccludedAll
		default:
			next[act.ID] = OccludedPart
		}
	}
	o.mu.Lock()
	changed := !maps.Equal(o.byID, next)
	o.byID = next
	o.top, o.scratch, o.ids, o.gen = top, o.top, ids, obs.Gen
	fns := o.change
	o.mu.Unlock()
	if changed {
		for _, fn := range fns {
			fn()
		}
	}
}

// of is a layer's occlusion; none for a layer no frame has drawn yet.
func (o *occlusion) of(id string) Occlusion {
	o.mu.Lock()
	defer o.mu.Unlock()
	if v, ok := o.byID[id]; ok {
		return v
	}
	return OccludedNone
}

// showing is the layer showing at each light in the latest frame looked
// at, by id ("" for none), for the layout of generation gen; nil before
// any frame.
func (o *occlusion) showing(gen uint64) func(p int32) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.top == nil || o.gen != gen {
		return nil
	}
	top, ids := slices.Clone(o.top), o.ids
	return func(p int32) string {
		if int(p) >= len(top) || top[p] < 0 {
			return ""
		}
		return ids[top[p]]
	}
}

// onChange has fn told when any layer's occlusion changes. fn runs on the
// frame loop and must be quick.
func (o *occlusion) onChange(fn func()) {
	o.mu.Lock()
	o.change = append(o.change, fn)
	o.mu.Unlock()
}
