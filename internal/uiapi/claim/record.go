// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"bytes"
	"encoding/binary"
	"hash/fnv"
	"maps"
	"math"
	"slices"
	"strconv"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/layout"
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
// the light path read these, over the last WindowSize samples drawn at the
// house version they answer for: a light counts as lit when some sample
// lit it, and as covered when every sample covered it. No answer is
// inferred from a look's settings or blend. A snapshot enters the record
// only with the output stage's capture of its frame (Store.Add): measured
// means a frame is behind it. After any change, until the next sample (at
// most half a second), the answer is not known.

// WindowSize is how many samples, at most, a look's answers are read
// over: two seconds at the reread's cadence.
const WindowSize = 4

// What stops a light at a look's step, per light of the look.
const (
	// AtLit: the look lit the light in some sample.
	AtLit uint8 = iota
	// AtCovered: a look above hid it in every sample.
	AtCovered
	// AtNoLight: the look sent no light there.
	AtNoLight
	// AtNoLook: no look is on the light (a strip's reading).
	AtNoLook
	// AtUnmeasured: no sample has measured the look as it is now.
	AtUnmeasured
)

// atSame is a light the look covers and the house is sent lit, where taking
// the look off would not change what is sent: what is under it gives the same
// light (the same look twice; WP21, R2-M3). It is no contribution by removal
// (E3c.1), so Contribution never counts it, but it is not dark: At reads it
// as AtLit, and a look's claim counts it lit where it is sent lit. It is a
// record's own value, never At's.
const atSame uint8 = 255

// Flags of one look's entry on one light.
const (
	entryChanged uint8 = 1 << iota
	entryLights
)

// Snap is what the sampler copies on the frame loop: the stack the
// frame was drawn from and what each look was drawn with.
type Snap struct {
	n      int
	seq    uint64
	gen    uint64
	ver    app.HouseVersion // the house version the frame was drawn at
	layout *layout.Layout
	stack  []stackRef // top first
	layers []drawnLayer
	gain   []float32 // the dimmers' gain per light; nil for 1
	// lifted is the dimmers' gain per light with every dimmer at 0%
	// lifted to 100%, every other dimmer as it was (nil when none was at
	// 0%): the gain a light under a dimmer at 0% is read at, by the frame
	// loop's own calculation (App.GainsFor).
	lifted []float32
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
	look  int16 // index in Snap.stack; -1 for one it does not list
	blend string
	op    float32
	pix   []int32
	col   []color.Color
}

// NewSnap copies what the observed frame of a drew, with the dimmers'
// gains the compositor drew it at and, under a dimmer at 0%, the gains
// with that dimmer up (App.GainsFor). It runs on the frame loop, only in a
// sample's frame (o.Sampled): two allocations of the drawn colors and
// lights, and the stack's ids. The output stage's capture of the same
// frame is attached when the stage has sent it (Attach).
func NewSnap(a *app.App, o app.Observed) *Snap {
	if !o.Sampled || o.Compositor == nil || o.Layout == nil {
		return nil
	}
	n := len(o.Layout.Pixels)
	gain := make([]float32, n)
	o.Compositor.Gains(gain)
	s := &Snap{n: n, seq: o.Seq, gen: o.Gen, ver: o.Version, layout: o.Layout, gain: gain, stack: make([]stackRef, len(o.Active))}
	// The gains with every dimmer at 0% lifted to 100%, the others as
	// they are: what a light under a dimmer at 0% is read at.
	b := a.Brightness()
	lift, zones := b.Master == 0, map[string]float64{}
	for id, lv := range b.Zones {
		if lv == 0 {
			zones[id], lift = 1, true
		}
	}
	if lift {
		master := b.Master
		if master == 0 {
			master = 1
		}
		gm, gz := a.GainsFor(master, zones)
		s.lifted = make([]float32, n)
		for g := range s.lifted {
			s.lifted[g] = gm
			if gz != nil {
				s.lifted[g] *= gz[g]
			}
		}
	}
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

// Attach gives the snapshot the output stage's capture of its frame: only
// one of that very frame (its number and layout), that holds what was
// sent. It reports whether it did.
func (s *Snap) Attach(c *output.Capture) bool {
	if s == nil || !c.Valid() || c.Seq != s.seq || c.Layout != s.layout {
		return false
	}
	s.capture = c
	return true
}

// Sample is one sample, read light by light.
type Sample struct {
	stack []stackRef
	// start is, per light, where its entries begin in look and flag (the
	// next light's start is where they end); the entries are top first.
	start []int32
	look  []int16 // the entry's look, by its index in stack
	flag  []uint8
	// hider is, per light, the index in stack of the topmost look below
	// which nothing shows through; -1 when everything does.
	hider []int16
	// The sample's own data, kept to read a light again at another gain:
	// the snapshot, each entry's color, its layer in snap.layers and
	// whether it covers.
	snap     *Snap
	cols     []color.Color
	layer    []int32
	covering []bool
	// powerDark marks the lights the power limit's scale alone made black:
	// sent all 0, though not without the limit.
	powerDark []bool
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
	// digest is content(): what it measured, for Window.Evidence.
	digest uint64
}

// measure reads a snapshot light by light. It is the off-loop half of a
// sample, run once when first asked.
func (s *Snap) measure() *Sample {
	n := s.n
	m := &Sample{snap: s, stack: s.stack, start: make([]int32, n+1), hider: make([]int16, n),
		litPre: make([]bool, n), litPost: make([]bool, n), powerDark: make([]bool, n)}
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
	m.cols, m.layer = make([]color.Color, total), make([]int32, total)
	fill := slices.Clone(m.start[:n])
	for li, L := range s.layers {
		for j, p := range L.pix {
			if int(p) >= n || p < 0 {
				continue
			}
			k := fill[p]
			fill[p]++
			m.look[k], m.cols[k], m.layer[k] = L.look, L.col[j], int32(li)
		}
	}
	// covering marks the entries that cover their light (render.Covers):
	// nothing under one is drawn or sent.
	m.covering = make([]bool, total)
	for k := range m.covering {
		L := &s.layers[m.layer[k]]
		m.covering[k] = render.Covers(L.blend, m.cols[k].A, L.op)
	}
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
	var scratch []int32
	for p := 0; p < n; p++ {
		m.hider[p] = -1
		if m.start[p] == m.start[p+1] {
			continue
		}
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
			if s.lifted != nil {
				read = s.lifted[p]
			}
		}
		// What the light was sent: the stage's bytes for that frame (a
		// snapshot is measured only with its capture, Store.Add).
		m.litPost[p] = nonzero(s.capture.Sent(int32(p)))
		r := m.read(int32(p), read, false, scratch[:0])
		scratch = r.changed
		m.powerDark[p] = r.powerDark
		// Lit as the look's step reads it: as sent, but under a dimmer at
		// 0%, or where the power limit alone made it black, as it would be
		// without them (their steps name them).
		lit := m.litPost[p] || r.powerDark
		if g == 0 {
			lit = r.lit
		}
		m.litPre[p] = lit
		for _, k := range r.changed {
			m.flag[k] |= entryChanged
			mark(m.changed, m.look[k], p)
			if lit {
				m.flag[k] |= entryLights
				mark(m.lit, m.look[k], p)
			}
		}
		m.hider[p] = r.hider
	}
	m.digest = m.content()
	return m
}

// content is a digest of what the sample measured: everything a claim
// reads of it (the looks by id and revision, each light's entries and
// colors, what was lit before and after the dimmers, what the power limit
// made black, and each look's lit and changed lights), and nothing of
// which frame it was. Two samples of a house that shows the same thing
// have the same content.
func (m *Sample) content() uint64 {
	h := fnv.New64a()
	var b [8]byte
	u64 := func(v uint64) { binary.LittleEndian.PutUint64(b[:], v); h.Write(b[:]) }
	bools := func(xs []bool) {
		u64(uint64(len(xs)))
		for _, x := range xs {
			if x {
				h.Write([]byte{1})
			} else {
				h.Write([]byte{0})
			}
		}
	}
	u64(uint64(len(m.stack)))
	for _, r := range m.stack {
		h.Write([]byte(r.id))
		u64(r.rev)
		bools([]bool{r.removing})
	}
	for _, x := range m.start {
		u64(uint64(uint32(x)))
	}
	for k := range m.look {
		u64(uint64(uint16(m.look[k]))<<32 | uint64(m.flag[k]))
		c := m.cols[k]
		u64(uint64(math.Float32bits(c.R))<<32 | uint64(math.Float32bits(c.G)))
		u64(uint64(math.Float32bits(c.B))<<32 | uint64(math.Float32bits(c.W)))
		u64(uint64(math.Float32bits(c.A)))
	}
	for _, x := range m.hider {
		u64(uint64(uint16(x)))
	}
	bools(m.powerDark)
	bools(m.litPre)
	bools(m.litPost)
	for _, sets := range []map[int16][]uint64{m.lit, m.changed} {
		keys := slices.Sorted(maps.Keys(sets))
		u64(uint64(len(keys)))
		for _, k := range keys {
			u64(uint64(uint16(k)))
			for _, w := range sets[k] {
				u64(w)
			}
		}
	}
	return h.Sum64()
}

// Evidence names what the samples of the house at version ver measured
// (decision 20; WP4 review 3, R1): the distinct contents of those samples.
// It changes whenever a sample adds something the window did not hold, or
// the last sample of something leaves the window, and never otherwise: a
// house that shows the same thing keeps it, however many samples are taken.
// "" when no sample was drawn at ver.
func (w Window) Evidence(ver app.HouseVersion) string {
	use := w.At(ver)
	if len(use) == 0 {
		return ""
	}
	ds := make([]uint64, 0, len(use))
	for _, m := range use {
		ds = append(ds, m.digest)
	}
	slices.Sort(ds)
	ds = slices.Compact(ds)
	h := fnv.New64a()
	var b [8]byte
	for _, d := range ds {
		binary.LittleEndian.PutUint64(b[:], d)
		h.Write(b[:])
	}
	return strconv.FormatUint(h.Sum64(), 36)
}

// lightRead is one light read at a gain: whether what it would be sent is
// lit, which entries change it, its hider, and whether the power limit
// alone made it black.
type lightRead struct {
	lit       bool
	changed   []int32 // entries (indexes into look) whose removal changes it
	hider     int16
	powerDark bool
}

// compose blends light p's entries bottom up onto in, from the top down
// to depth (exclusive; -1 for all), leaving out skip, as Render does: an
// entry that covers (render.Covers) is drawn onto nothing, and nothing
// under it counts.
func (m *Sample) compose(p, skip, depth int32, in color.Color) color.Color {
	from, to := m.start[p], m.start[p+1]
	if depth >= 0 {
		to = from + depth
	}
	x, low := in, to-1
	for k := from; k < to; k++ {
		if k != skip && m.covering[k] {
			x, low = color.Color{}, k
			break
		}
	}
	for k := low; k >= from; k-- {
		if k == skip {
			continue
		}
		L := &m.snap.layers[m.layer[k]]
		x = render.Blend(x, m.cols[k], L.blend, L.op)
	}
	return x
}

// send is what light p would be sent for the composed color c and the
// dimmers' gain g, through the stage's own conversion of the sampled
// frame (with or without its power limit).
func (m *Sample) send(p int32, c color.Color, g float32, limited bool, dst []byte) []byte {
	c = c.Scale(g)
	if limited {
		return m.snap.capture.Bytes(p, c, dst)
	}
	return m.snap.capture.Unlimited(p, c, dst)
}

// read reads light p at the dimmers' gain g: composed with every look and
// without each, and with white and black under each depth, through the
// frame's conversion. Where the power limit's scale alone makes the light
// black, it is read without it, and powerDark is set. unlimited reads
// without the limit throughout.
func (m *Sample) read(p int32, g float32, unlimited bool, changed []int32) lightRead {
	r := lightRead{hider: -1, changed: changed}
	from, to := m.start[p], m.start[p+1]
	if from == to {
		return r
	}
	var bufA, bufB, outBytes [4]byte
	out := m.compose(p, -1, -1, color.Color{})
	limited := !unlimited
	sent := m.send(p, out, g, limited, outBytes[:])
	if limited && !nonzero(sent) && m.snap.capture.Held(p) {
		if nonzero(m.send(p, out, g, false, bufA[:])) {
			r.powerDark, limited = true, false
			sent = m.send(p, out, g, false, outBytes[:])
		}
	}
	r.lit = nonzero(sent)
	same := func(a, b color.Color) bool {
		return bytes.Equal(m.send(p, a, g, limited, bufA[:]), m.send(p, b, g, limited, bufB[:]))
	}
	// The topmost entry that covers: nothing under it changes the light,
	// and it hides everything under it.
	cov := to
	for k := from; k < to; k++ {
		if m.covering[k] {
			cov = k
			break
		}
	}
	for k := from; k <= cov && k < to; k++ {
		if !bytes.Equal(sent, m.send(p, m.compose(p, k, -1, color.Color{}), g, limited, bufB[:])) {
			r.changed = append(r.changed, k)
		}
	}
	// The first depth, from the top, below which what the light is sent
	// no longer depends on what is under it: its hider is the entry just
	// above.
	// A light whose gain sends nothing for white or black has no hider:
	// nothing above it hides it, the gain does.
	black, white := color.Color{A: 1}, color.Color{R: 1, G: 1, B: 1, W: 1, A: 1}
	if same(black, white) {
		return r
	}
	for k := from + 1; k <= to; k++ {
		if k-1 == cov || same(m.compose(p, -1, k-from, black), m.compose(p, -1, k-from, white)) {
			r.hider = m.look[k-1]
			break
		}
	}
	return r
}

func nonzero(b []byte) bool { return slices.ContainsFunc(b, func(x byte) bool { return x > 0 }) }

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
func (m *Sample) indexOf(l stack.Layer) int16 {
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

// covers reports whether look i's entry on light p covers it (render.Covers): nothing under it is drawn or sent.
func (m *Sample) covers(i int16, p int32) bool {
	for k := m.start[p]; k < m.start[p+1]; k++ {
		if m.look[k] == i {
			return m.covering[k]
		}
	}
	return false
}

// Window is the samples a reading is made from, newest first.
type Window []*Sample

// LookRecord is what the window says of one look, light by light
// (aligned with its lights).
type LookRecord struct {
	// ok is false when no sample of the window drew the look as it is now:
	// it is not measured yet.
	ok bool
	// at is AtLit where it lit the light in some sample, AtCovered
	// where every sample had a look above it hiding it, AtNoLight
	// elsewhere (it sent no light there).
	at []uint8
	// hider is, where at is AtCovered, the look that hid it in the newest
	// sample used, by its index in hiders.
	hider  []int16
	hiders []stack.Layer // the looks, top first, as the sample drew them
	// darkens is how many lights at AtNoLight the look changed in some
	// sample: it made them dark (a black look, a tint) rather than leaving
	// them as they would be without it.
	darkens int
	// lights are the look's lights, and use the samples read; stale
	// when there are samples, but none of the house at the version asked.
	// changed is, per light, whether the look changed what it was sent in
	// some sample.
	lights  []int32
	use     Window
	stale   bool
	changed []bool
}

// Look measures one look over the samples drawn at the house version ver
// (Window.At), and those alone: what a look does to a light depends on
// the looks around it and the dimmers, so a sample of the house at another
// version says nothing of it now, and before the first sample after a
// change the look is not measured (decision 20).
func (w Window) Look(ver app.HouseVersion, l stack.Layer, lights []int32) LookRecord {
	out := LookRecord{at: make([]uint8, len(lights)), hider: make([]int16, len(lights)), lights: lights}
	use := w.At(ver)
	out.stale = len(use) == 0 && len(w.valid()) > 0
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
			// The look covers the light (nothing under it is drawn) and is not hidden, the light is sent lit, yet
			// taking it off changes nothing: what is under it gives the same light (atSame).
			same := !lit && !hidden && m.covers(i, p) && int(p) < len(m.litPost) && m.litPost[p]
			switch {
			case first && lit:
				out.at[k] = AtLit
			case first && hidden:
				out.at[k], out.hider[k] = AtCovered, m.hider[p]
			case first && same:
				out.at[k] = atSame
			case first:
				out.at[k] = AtNoLight
			case lit:
				out.at[k] = AtLit
			case same && out.at[k] != AtLit:
				out.at[k] = atSame
			case out.at[k] == AtCovered && !hidden:
				out.at[k] = AtNoLight
			}
		}
		if first {
			for _, r := range m.stack {
				out.hiders = append(out.hiders, r.layer)
			}
		}
		first = false
		out.ok = true
		out.use = append(out.use, m)
	}
	out.changed = changed
	for k, at := range out.at {
		if at == AtNoLight && changed[k] {
			out.darkens++
		}
	}
	return out
}

// Strip is what the window says of each light of lights, whichever looks
// are on it: whether it was lit before the dimmers, and what it was sent,
// in the samples drawn at the house version ver, and those alone.
func (w Window) Strip(ver app.HouseVersion, lights []int32) StripRecord {
	out := StripRecord{lights: lights, litPre: make([]bool, len(lights))}
	out.use = w.At(ver)
	out.stale = len(out.use) == 0 && len(w.valid()) > 0
	for _, m := range out.use {
		for k, p := range lights {
			if int(p) < len(m.litPre) && p >= 0 && m.litPre[p] {
				out.litPre[k] = true
			}
		}
	}
	return out
}

// Newest is the window's newest sample, or nil.
func (w Window) Newest() *Sample {
	if v := w.valid(); len(v) > 0 {
		return v[0]
	}
	return nil
}

// valid is the window's samples that hold a measurement.
func (w Window) valid() Window {
	for _, m := range w {
		if !m.valid() {
			return slices.DeleteFunc(slices.Clone(w), func(m *Sample) bool { return !m.valid() })
		}
	}
	return w
}

func (m *Sample) valid() bool {
	return m != nil && m.snap != nil && m.snap.capture != nil && m.start != nil
}

// Captured reports whether the sample has the output stage's record of
// its frame.
func (m *Sample) Captured() bool { return m.valid() && m.snap.capture != nil }

// StripRecord is what a window says of some lights, whichever looks are
// on them (Window.Strip).
type StripRecord struct {
	lights []int32
	litPre []bool
	use    Window
	// stale: there are samples, but none of the house at the version
	// asked for.
	stale bool
}

// OK reports whether some sample says something of the lights.
func (r StripRecord) OK() bool { return len(r.use) > 0 }

// LitPre reports whether the k-th light was lit before the dimmers (the
// light path names a dimmer at 0% as the cause where it is not sent lit).
func (r StripRecord) LitPre(k int) bool { return k < len(r.litPre) && r.litPre[k] }

// OK reports whether some sample measured the look as it is now.
func (r LookRecord) OK() bool { return r.ok }

// Len is the number of the look's lights.
func (r LookRecord) Len() int { return len(r.at) }

// At is what stops the k-th light at the look's step (AtLit, AtCovered,
// AtNoLight); AtUnmeasured when the look is not measured.
func (r LookRecord) At(k int) uint8 {
	if !r.ok || k >= len(r.at) {
		return AtUnmeasured
	}
	if r.at[k] == atSame {
		return AtLit
	}
	return r.at[k]
}

// Same reports whether the k-th light is one the look decides and the house
// shows the same without it: what is under it gives the same light (atSame).
func (r LookRecord) Same(k int) bool { return r.ok && k < len(r.at) && r.at[k] == atSame }

// Ats is At for every light, a copy.
func (r LookRecord) Ats() []uint8 {
	out := make([]uint8, len(r.at))
	for k := range out {
		out[k] = r.At(k)
	}
	return out
}

// Covered is how many of the look's lights a look above hid in every
// sample.
func (r LookRecord) Covered() int {
	n := 0
	for k := range r.at {
		if r.At(k) == AtCovered {
			n++
		}
	}
	return n
}

// HiddenBy is the looks that hid some of its lights in the newest sample
// used, top first, as that sample drew them.
func (r LookRecord) HiddenBy() []stack.Layer {
	if !r.ok {
		return nil
	}
	hid := make([]bool, len(r.hiders))
	for k, at := range r.at {
		if at == AtCovered && r.hider[k] >= 0 && int(r.hider[k]) < len(hid) {
			hid[r.hider[k]] = true
		}
	}
	var out []stack.Layer
	for h, ok := range hid {
		if ok {
			out = append(out, r.hiders[h])
		}
	}
	return out
}

// HiddenCounts is, for each look HiddenBy names (in its order), how many
// of this look's lights it hid in the newest sample used (FX1c, PT27: a
// look over a small part of it is not named as hiding it).
func (r LookRecord) HiddenCounts() []int {
	if !r.ok {
		return nil
	}
	per := make([]int, len(r.hiders))
	for k, at := range r.at {
		if at == AtCovered && r.hider[k] >= 0 && int(r.hider[k]) < len(per) {
			per[r.hider[k]]++
		}
	}
	var out []int
	for _, n := range per {
		if n > 0 {
			out = append(out, n)
		}
	}
	return out
}

// All is a selection of every light of the look.
func (r LookRecord) All() []int {
	out := make([]int, len(r.lights))
	for k := range out {
		out[k] = k
	}
	return out
}

// Within is a selection of the look's lights from first to last (a
// strip's), by their index in the look's.
func (r LookRecord) Within(first, last int32) []int {
	var out []int
	for k, p := range r.lights {
		if p >= first && p <= last {
			out = append(out, k)
		}
	}
	return out
}

// Among is a selection of the look's lights that are in sel (sorted
// global ids: a place's, a strip's or one light), by their index in the
// look's.
func (r LookRecord) Among(sel []int32) []int {
	var out []int
	for k, p := range r.lights {
		if _, ok := slices.BinarySearch(sel, p); ok {
			out = append(out, k)
		}
	}
	return out
}

// Sub is the record over a selection of its lights (by their index in
// the look's, as Among gives): the same samples, the same reading of each
// light, so a claim over a place's lights is the look's record of those
// lights and no others.
func (r LookRecord) Sub(sel []int) LookRecord {
	out := LookRecord{ok: r.ok, hiders: r.hiders, use: r.use, stale: r.stale,
		at: make([]uint8, len(sel)), hider: make([]int16, len(sel)), lights: make([]int32, len(sel)), changed: make([]bool, len(sel))}
	for j, k := range sel {
		out.at[j], out.hider[j], out.lights[j] = r.at[k], r.hider[k], r.lights[k]
		if k < len(r.changed) {
			out.changed[j] = r.changed[k]
		}
		if out.at[j] == AtNoLight && out.changed[j] {
			out.darkens++
		}
	}
	return out
}

// Contribution is what the record says a look did over a selection of
// its lights (review 9 of WP2, M1): how many it sent no light to, and of
// those how many are sent black because of it (it changed them, and no
// sample sent them lit).
func (r LookRecord) Contribution(sel []int) Contribution {
	c := Contribution{ok: r.ok, of: len(sel)}
	if !r.ok {
		return c
	}
	for _, k := range sel {
		if k >= len(r.at) || r.at[k] != AtNoLight {
			continue
		}
		c.noLight++
		if k < len(r.changed) && r.changed[k] && !r.sentLit(r.lights[k]) {
			c.black++
		}
	}
	return c
}

// sentLit reports whether some sample used sent light p lit.
func (r LookRecord) sentLit(p int32) bool {
	for _, m := range r.use {
		if int(p) < len(m.litPost) && p >= 0 && m.litPost[p] {
			return true
		}
	}
	return false
}

// measures keeps the last samples, measured when first read.
type Store struct {
	// powerDark is the last window's reading of the lights the power limit
	// made black (pathNow), kept while the samples it was read from are
	// the same.
	pdMu   sync.Mutex
	pdFrom []*Sample
	pdVal  []bool

	mu      sync.Mutex
	waiters []chan struct{} // closed at the next Add (Added)
	snap    []*Snap         // newest first, at most WindowSize
	done    []*Sample
	gen     uint64
}

// Add keeps a new snapshot; a reload (another generation) drops the old.
// Only a snapshot with its frame's capture (Attach) is kept: measured
// means the output stage processed a frame behind it (review 7 of WP2,
// M2). It reports whether it kept it.
func (ms *Store) Add(s *Snap) bool {
	if s == nil || s.capture == nil {
		return false
	}
	gen := s.gen
	ms.mu.Lock()
	defer ms.mu.Unlock()
	if gen != ms.gen {
		ms.snap, ms.done, ms.gen = nil, nil, gen
	}
	for _, w := range ms.waiters {
		close(w)
	}
	ms.waiters = ms.waiters[:0]
	ms.snap = append([]*Snap{s}, ms.snap...)
	ms.done = append([]*Sample{nil}, ms.done...)
	if len(ms.snap) > WindowSize {
		ms.snap, ms.done = ms.snap[:WindowSize], ms.done[:WindowSize]
	}
	return true
}

// Added returns a channel closed when the next sample is added: what a
// test waits on for a sample, never the clock.
func (ms *Store) Added() <-chan struct{} {
	ms.mu.Lock()
	defer ms.mu.Unlock()
	c := make(chan struct{})
	ms.waiters = append(ms.waiters, c)
	return c
}

// Latest is the newest snapshot kept for generation gen, unmeasured, or
// nil: what tells a new sample from the last without the cost of
// measuring it (FX3a review 1, M4).
func (ms *Store) Latest(gen uint64) *Snap {
	ms.mu.Lock()
	defer ms.mu.Unlock()
	if gen != ms.gen || len(ms.snap) == 0 {
		return nil
	}
	return ms.snap[0]
}

// Window is the samples of generation gen, newest first, each measured
// once; none for another generation.
func (ms *Store) Window(gen uint64) Window {
	ms.mu.Lock()
	defer ms.mu.Unlock()
	if gen != ms.gen {
		return nil
	}
	out := make(Window, 0, len(ms.snap))
	for i, s := range ms.snap {
		if ms.done[i] == nil {
			ms.done[i] = s.measure()
		}
		out = append(out, ms.done[i])
	}
	return out
}

// PowerDark is, per light, whether no sample of use sent it lit and some
// shows the power limit made it black; kept while use is the same. It is
// nil when use has no sample.
func (ms *Store) PowerDark(use Window) []bool {
	use = use.valid()
	if len(use) == 0 {
		return nil
	}
	ms.pdMu.Lock()
	defer ms.pdMu.Unlock()
	if slices.Equal(ms.pdFrom, use) {
		return ms.pdVal
	}
	out := make([]bool, len(use[0].powerDark))
	for p := range out {
		sent, limited := false, false
		for _, m := range use {
			sent = sent || m.litPost[p]
			limited = limited || m.powerDark[p]
		}
		out[p] = limited && !sent
	}
	ms.pdFrom, ms.pdVal = slices.Clone(use), out
	return out
}

// Version is the house version the sampled frame was drawn at.
func (m *Sample) Version() app.HouseVersion {
	if !m.valid() {
		return app.HouseVersion{}
	}
	return m.snap.ver
}

// At is the samples of w drawn at the house version ver: the only ones a
// reading of the house at ver is made from (review 7 of WP2, M2; decision
// 20). Before the first sample after a change there are none, and the
// answer is not known.
func (w Window) At(ver app.HouseVersion) Window {
	var out Window
	for _, m := range w.valid() {
		if m.snap.ver == ver {
			out = append(out, m)
		}
	}
	return out
}

// LitAt is, light by light, whether some sample of w drawn at the house
// version ver sent it lit: its color after every step, the dimmers and the
// power limit included, as the output stage sent it. It is the reading a
// strip's claim makes of its lights (Measured of a StripRecord): the same
// samples, over the same window, at the same version, so a controller's
// "lighting" and its strips' cards say one thing, a look that flashes
// included (FX3a review 1, M4). Nil when no sample of w was drawn at ver:
// not known, as after a change before its first sample.
func (w Window) LitAt(ver app.HouseVersion) []bool {
	use := w.At(ver)
	if len(use) == 0 {
		return nil
	}
	out := slices.Clone(use[0].litPost)
	for _, m := range use[1:] {
		for p, lit := range m.litPost {
			if lit && p < len(out) {
				out[p] = true
			}
		}
	}
	return out
}

// Capture is the output stage's record of the sampled frame, or nil.
func (m *Sample) Capture() *output.Capture {
	if !m.valid() {
		return nil
	}
	return m.snap.capture
}

// Remeasure reads the sample's snapshot again, light by light, into a new
// record: what reading a sample costs (BenchmarkMeasure).
func (m *Sample) Remeasure() *Sample {
	if !m.valid() {
		return nil
	}
	return m.snap.measure()
}
