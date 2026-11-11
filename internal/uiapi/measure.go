// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"slices"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// What each look did to each light, measured from the composition
// (decision E3c.3 in docs/architecture.md; review 2 of WP2). Whenever the
// power sampler takes a sample (twice a second, E3b.2), it also copies
// what the compositor drew for that frame: each look's colors on the
// lights it was drawn on, as they were blended. Off the frame loop, when
// first asked, each light is composed again from those colors, once with
// every look and once without each look in turn, and once with white and
// with black under each depth of the stack. That gives, per light:
//
//   - whether each look changed the light: the composed color differs
//     with it and without it, in what the controllers are sent (8 bits a
//     channel);
//   - whether each look lights it: it changed it, and the light is not
//     black;
//   - the topmost look below which nothing shows through: the light's
//     color no longer depends on anything under it (its hider).
//
// "showing", what hides a look, the covered cells, a look's amber line and
// the light path read these, over the last measureWindow samples in which
// the look was the same (its id and revision): a light counts as lit when
// some sample lit it, and as covered when every sample covered it. No
// answer is inferred from a look's settings or blend. A look put on or
// changed since the last sample is not measured yet: it reads "unknown"
// until the next sample (at most half a second).

// measureWindow is how many samples, at most, a look's answers are read
// over: two seconds at the reread's cadence.
const measureWindow = 4

// Flags of one look's entry on one light.
const (
	entryChanged uint8 = 1 << iota
	entryLights
)

// drawnSnap is what the sampler copies on the frame loop: the stack the
// frame was drawn from and what each look was drawn with.
type drawnSnap struct {
	n      int
	stack  []stackRef // top first
	layers []drawnLayer
	gain   []float32 // the dimmers' gain per light; nil for 1
	// capture is what the output stage did to each light in the same
	// frame (white handling, the power limit, dithering) and the bytes it
	// sent; nil when the stage does not keep one.
	capture *output.Capture
}

// stackRef is one look of the stack as the frame drew it.
type stackRef struct {
	id       string
	rev      uint64
	removing bool
	layer    stack.Layer // the look as drawn, to name one being taken off
}

// drawnLayer is one look as the compositor drew it.
type drawnLayer struct {
	look  int16 // index in drawnSnap.stack; -1 for one it does not list
	blend string
	op    float32
	pix   []int32
	col   []color.Color
}

// snapDrawn copies what the observed frame drew. It runs on the frame
// loop, only in a sample's frame: two allocations of the drawn colors and
// lights, and the stack's ids.
func snapDrawn(o app.Observed, gain []float32) *drawnSnap {
	s := &drawnSnap{n: len(o.Layout.Pixels), gain: gain, stack: make([]stackRef, len(o.Active))}
	idx := make(map[string]int16, len(o.Active))
	for i, a := range o.Active {
		s.stack[i] = stackRef{id: a.ID, rev: a.Revision, removing: a.Removing, layer: a.Layer}
		idx[a.ID] = int16(i)
	}
	total := 0
	o.Compositor.Drawn(func(_ *render.Layer, _ float32, pix []int32, _ []color.Color, _ bool) { total += len(pix) })
	pixAll, colAll := make([]int32, 0, total), make([]color.Color, 0, total)
	o.Compositor.Drawn(func(L *render.Layer, op float32, pix []int32, col []color.Color, _ bool) {
		from := len(pixAll)
		pixAll, colAll = append(pixAll, pix...), append(colAll, col...)
		look, ok := idx[L.ID]
		if !ok {
			look = -1
		}
		s.layers = append(s.layers, drawnLayer{look: look, blend: L.Common.Blend, op: op,
			pix: pixAll[from:len(pixAll):len(pixAll)], col: colAll[from:len(colAll):len(colAll)]})
	})
	return s
}

// measureSample is one sample, read light by light.
type measureSample struct {
	stack []stackRef
	// start is, per light, where its entries begin in look and flag (the
	// next light's start is where they end); the entries are top first.
	start []int32
	look  []int16 // the entry's look, by its index in stack
	flag  []uint8
	// hider is, per light, the index in stack of the topmost look below
	// which nothing shows through; -1 when everything does.
	hider []int16
	// litPost says the light is sent lit: its composed color, with the
	// dimmers and the power limit, is not black on the wire. litPre is
	// the same, except under a dimmer at 0%, where it is read before the
	// dimmers (the light path names the dimmer as the cause).
	litPre, litPost []bool
	// lit is, per look (its index in stack), the lights it lit: removing
	// it changes what is sent, and what is sent is lit (litPre). changed
	// is the lights where removing it changes what is sent, lit or not (a
	// look that darkens a light changes it).
	lit, changed map[int16][]uint64
}

// measure reads a snapshot light by light. It is the off-loop half of a
// sample, run once when first asked.
func (s *drawnSnap) measure() *measureSample {
	n := s.n
	m := &measureSample{stack: s.stack, start: make([]int32, n+1), hider: make([]int16, n),
		litPre: make([]bool, n), litPost: make([]bool, n)}
	for _, L := range s.layers {
		for _, p := range L.pix {
			if int(p) < n && p >= 0 {
				m.start[p+1]++
			}
		}
	}
	for p := 0; p < n; p++ {
		m.start[p+1] += m.start[p]
	}
	total := m.start[n]
	m.look, m.flag = make([]int16, total), make([]uint8, total)
	cols := make([]color.Color, total)
	layer := make([]int32, total) // index in s.layers, for the blend
	fill := slices.Clone(m.start[:n])
	for li, L := range s.layers {
		for j, p := range L.pix {
			if int(p) >= n || p < 0 {
				continue
			}
			k := fill[p]
			fill[p]++
			m.look[k], cols[k], layer[k] = L.look, L.col[j], int32(li)
		}
	}
	// covering marks the entries that cover their light (render.Covers):
	// nothing under one is drawn or sent.
	covering := make([]bool, total)
	for k := range covering {
		L := &s.layers[layer[k]]
		covering[k] = render.Covers(L.blend, cols[k].A, L.op)
	}
	// compose blends the light's entries [from, to) bottom up onto in,
	// leaving out skip, as Render does: an entry that covers is drawn onto
	// nothing, and nothing under it counts.
	compose := func(from, to, skip int32, in color.Color) color.Color {
		x, low := in, to-1
		for k := from; k < to; k++ {
			if k != skip && covering[k] {
				x, low = color.Color{}, k
				break
			}
		}
		for k := low; k >= from; k-- {
			if k == skip {
				continue
			}
			L := &s.layers[layer[k]]
			x = render.Blend(x, cols[k], L.blend, L.op)
		}
		return x
	}
	black, white := color.Color{A: 1}, color.Color{R: 1, G: 1, B: 1, W: 1, A: 1}
	// send is what light p would be sent for the composed color c and the
	// dimmers' gain g, through the stage's own conversion of that frame;
	// without a capture, each channel rounded to 8 bits.
	var bufA, bufB [4]byte
	send := func(p int32, c color.Color, g float32, dst []byte) []byte {
		c = c.Scale(g)
		if s.capture != nil {
			return s.capture.Bytes(p, c, dst)
		}
		dst[0], dst[1], dst[2], dst[3] = wire(c.R), wire(c.G), wire(c.B), wire(c.W)
		return dst[:4]
	}
	same := func(p int32, a, b color.Color, g float32) bool {
		return bytes.Equal(send(p, a, g, bufA[:]), send(p, b, g, bufB[:]))
	}
	nonzero := func(b []byte) bool { return slices.ContainsFunc(b, func(x byte) bool { return x > 0 }) }
	m.lit = make(map[int16][]uint64, len(s.stack))
	m.changed = make(map[int16][]uint64, len(s.stack))
	words := (n + 63) / 64
	mark := func(sets map[int16][]uint64, look int16, p int) {
		set := sets[look]
		if set == nil {
			set = make([]uint64, words)
			sets[look] = set
		}
		set[p/64] |= 1 << (p % 64)
	}
	for p := 0; p < n; p++ {
		from, to := m.start[p], m.start[p+1]
		m.hider[p] = -1
		if from == to {
			continue
		}
		// The topmost entry that covers: nothing under it changes the light,
		// and it hides everything under it.
		cov := to
		for k := from; k < to; k++ {
			if covering[k] {
				cov = k
				break
			}
		}
		out := compose(from, to, -1, color.Color{})
		// The dimmers' gain the light is read at: as it is, except under a
		// dimmer at 0%, where it is read as if that dimmer were up (the
		// light path names the dimmer as the cause).
		g := float32(1)
		if s.gain != nil {
			g = s.gain[p]
		}
		read := g
		if read == 0 {
			read = 1
		}
		// What the light was sent: the stage's bytes for that frame.
		if s.capture != nil {
			m.litPost[p] = nonzero(s.capture.Sent(int32(p)))
		} else {
			m.litPost[p] = nonzero(send(int32(p), out, g, bufA[:]))
		}
		lit := m.litPost[p]
		if g == 0 {
			lit = nonzero(send(int32(p), out, read, bufA[:]))
		}
		m.litPre[p] = lit
		for k := from; k <= cov && k < to; k++ {
			if !same(int32(p), out, compose(from, to, k, color.Color{}), read) {
				m.flag[k] |= entryChanged
				mark(m.changed, m.look[k], p)
				if lit {
					m.flag[k] |= entryLights
					mark(m.lit, m.look[k], p)
				}
			}
		}
		// The first depth, from the top, below which what the light is
		// sent no longer depends on what is under it: its hider is the
		// entry just above.
		for k := from + 1; k <= to; k++ {
			if k-1 == cov || same(int32(p), compose(from, k, -1, black), compose(from, k, -1, white), read) {
				m.hider[p] = m.look[k-1]
				break
			}
		}
	}
	return m
}

// sends reports whether a composed color sends any light: some channel is
// not 0 in what the controllers are sent (wire).
func sends(c color.Color) bool {
	return wire(c.R) > 0 || wire(c.G) > 0 || wire(c.B) > 0 || wire(c.W) > 0
}

// wire is a channel as the output stage sends it, before its dithering:
// linear light in 8 bits.
func wire(v float32) uint8 {
	if !(v > 0) {
		return 0
	}
	if v >= 1 {
		return 255
	}
	return uint8(v*255 + 0.5)
}

// differs reports whether two composed colors are sent differently: some
// channel differs on the wire.
func differs(a, b color.Color) bool {
	return wire(a.R) != wire(b.R) || wire(a.G) != wire(b.G) || wire(a.B) != wire(b.B) || wire(a.W) != wire(b.W)
}

// indexOf is the look's index in the sample's stack when the sample drew
// it as it is now (same id and revision), else -1.
func (m *measureSample) indexOf(l stack.Layer) int16 {
	for i, r := range m.stack {
		if r.id == l.ID {
			if r.rev == l.Revision && !r.removing {
				return int16(i)
			}
			return -1
		}
	}
	return -1
}

// sameStack reports whether the sample drew exactly the looks now on the
// house, as they are now (looks still fading out aside).
func (m *measureSample) sameStack(looks []stack.Layer) bool {
	i := 0
	for _, r := range m.stack {
		if r.removing {
			continue
		}
		if i >= len(looks) || looks[i].ID != r.id || looks[i].Revision != r.rev {
			return false
		}
		i++
	}
	return i == len(looks)
}

// sameLooks reports whether the sample drew the looks now on the house,
// whatever their revisions.
func (m *measureSample) sameLooks(looks []stack.Layer) bool {
	i := 0
	for _, r := range m.stack {
		if r.removing {
			continue
		}
		if i >= len(looks) || looks[i].ID != r.id {
			return false
		}
		i++
	}
	return i == len(looks)
}

// measureWin is the samples a reading is made from, newest first.
type measureWin []*measureSample

// lookMeasure is what the window says of one look, light by light
// (aligned with its lights).
type lookMeasure struct {
	// ok is false when no sample of the window drew the look as it is now:
	// it is not measured yet.
	ok bool
	// at is atNothing where it lit the light in some sample, atCovered
	// where every sample had a look above it hiding it, atNoLight
	// elsewhere (it sent no light there).
	at []uint8
	// hider is, where at is atCovered, the look that hid it in the newest
	// sample used, by its index in hiders.
	hider  []int16
	hiders []stack.Layer // the looks, top first, as the sample drew them
	// darkens is how many lights at atNoLight the look changed in some
	// sample: it made them dark (a black look, a tint) rather than leaving
	// them as they would be without it.
	darkens int
}

// look measures one look over the window: over the samples that drew the
// whole stack as it is now (now, top first), since what a look does to a
// light depends on the looks around it; failing those, from the newest
// sample that drew this look as it is, so a look keeps its reading while
// another look is being dragged.
func (w measureWin) look(now []stack.Layer, l stack.Layer, lights []int32) lookMeasure {
	out := lookMeasure{at: make([]uint8, len(lights)), hider: make([]int16, len(lights))}
	use := w.exact(now)
	if len(use) == 0 {
		for _, m := range w {
			if m.indexOf(l) >= 0 {
				use = measureWin{m}
				break
			}
		}
	}
	first := true
	changed := make([]bool, len(lights))
	for _, m := range use {
		i := m.indexOf(l)
		if i < 0 {
			continue
		}
		set, chg := m.lit[i], m.changed[i]
		for k, p := range lights {
			if chg != nil && chg[p/64]&(1<<(p%64)) != 0 {
				changed[k] = true
			}
			if int(p) >= len(m.hider) || p < 0 {
				continue
			}
			lit := set != nil && set[p/64]&(1<<(p%64)) != 0
			hidden := m.hider[p] >= 0 && m.hider[p] < i
			switch {
			case first && lit:
				out.at[k] = atNothing
			case first && hidden:
				out.at[k], out.hider[k] = atCovered, m.hider[p]
			case first:
				out.at[k] = atNoLight
			case lit:
				out.at[k] = atNothing
			case out.at[k] == atCovered && !hidden:
				out.at[k] = atNoLight
			}
		}
		if first {
			for _, r := range m.stack {
				out.hiders = append(out.hiders, r.layer)
			}
		}
		first = false
		out.ok = true
	}
	for k, at := range out.at {
		if at == atNoLight && changed[k] {
			out.darkens++
		}
	}
	return out
}

// exact are the samples that drew the stack as it is now.
func (w measureWin) exact(now []stack.Layer) measureWin {
	var out measureWin
	for _, m := range w {
		if m.sameStack(now) {
			out = append(out, m)
		}
	}
	return out
}

// lights is what the window says of each light of lights: whether it was
// lit before the dimmers in some sample that drew the stack as it is now
// (failing those, in the newest sample, if it drew the same looks); ok is
// false when there is none.
func (w measureWin) lights(looks []stack.Layer, lights []int32) (litPre []bool, ok bool) {
	litPre = make([]bool, len(lights))
	use := w.exact(looks)
	if len(use) == 0 && len(w) > 0 && w[0].sameLooks(looks) {
		use = w[:1]
	}
	for _, m := range use {
		ok = true
		for k, p := range lights {
			if int(p) < len(m.litPre) && p >= 0 && m.litPre[p] {
				litPre[k] = true
			}
		}
	}
	return litPre, ok
}

// measures keeps the last samples, measured when first read.
type measures struct {
	mu   sync.Mutex
	snap []*drawnSnap // newest first, at most measureWindow
	done []*measureSample
	gen  uint64
}

// add keeps a new snapshot; a reload (another generation) drops the old.
func (ms *measures) add(s *drawnSnap, gen uint64) {
	ms.mu.Lock()
	defer ms.mu.Unlock()
	if gen != ms.gen {
		ms.snap, ms.done, ms.gen = nil, nil, gen
	}
	ms.snap = append([]*drawnSnap{s}, ms.snap...)
	ms.done = append([]*measureSample{nil}, ms.done...)
	if len(ms.snap) > measureWindow {
		ms.snap, ms.done = ms.snap[:measureWindow], ms.done[:measureWindow]
	}
}

// window is the samples of generation gen, newest first, each measured
// once.
func (ms *measures) window(gen uint64) measureWin {
	ms.mu.Lock()
	defer ms.mu.Unlock()
	if gen != ms.gen {
		return nil
	}
	out := make(measureWin, 0, len(ms.snap))
	for i, s := range ms.snap {
		if ms.done[i] == nil {
			ms.done[i] = s.measure()
		}
		out = append(out, ms.done[i])
	}
	return out
}
