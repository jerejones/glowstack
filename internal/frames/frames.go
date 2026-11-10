// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package frames is the frame feed for screens: rendered frames captured
// as display colors, the binary message a websocket sends for them, the
// pixel ranges a viewer subscribes to, and the bookkeeping that hands the
// newest frame to each viewer at its own rate.
//
// The live map (internal/mapview) streams these at /api/map/ws, and the
// new UI's socket sends the same message. A frame is one binary websocket
// message, little-endian:
//
//	0   u8   version (1)
//	1   u8   flags: bit 0 this viewer only (the map's preview, a try-on),
//	         bit 1 its clock is paused
//	2   u16  reserved (0)
//	4   u32  frame number
//	8   f64  frame time, Unix seconds
//	16  RGB  3 bytes per pixel, for the viewer's subscribed ranges in
//	         order (all pixels in global-id order by default)
//
// The colors are display RGB: linear light re-encoded with the gamma the
// authored colors were decoded with, and a dedicated white channel folded
// in as a warm tint (see DisplayRGBW). They are for a screen, never for
// the lights.
package frames

import (
	"encoding/binary"
	"math"
	"slices"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
)

// The frame message.
const (
	Version    = 1      // byte 0
	HeaderSize = 16     // bytes before the pixels
	FlagOwn    = 1 << 0 // rendered for this viewer only, not the house
	FlagPaused = 1 << 1 // its clock is paused
)

// Frame is one captured frame. It is immutable once published and shared
// by every viewer.
type Frame struct {
	Seq     uint32 // frame number, set by Feed.Publish
	Gen     uint64 // reload generation of the layout it was rendered on
	T       float64
	Time    time.Time
	Preview bool          // rendered for this viewer only (FlagOwn): not the house's frame
	Paused  bool          // its clock was paused (FlagPaused)
	RGB     []byte        // display RGB per global id (see DisplayRGBW)
	Top     []int32       // per pixel: index into Layers of the layer showing, or -1
	Layers  []string      // layer ids, top first
	Power   []OutputPower // estimated current per output (EstimatePower)
}

// Capture copies a rendered buffer into a frame: display RGB with W
// folded in, the layer showing at each pixel, and the power estimate. v
// is the view buf was rendered on; preview marks a frame that is not the
// house's.
func Capture(f clock.Frame, v app.View, buf *render.Buffer, comp *render.Compositor, preview bool) *Frame {
	n := len(buf.Pix)
	s := &Frame{Gen: v.Gen, T: f.T, Time: f.Time, Preview: preview, RGB: make([]byte, 3*n), Top: make([]int32, n)}
	for p, c := range buf.Pix {
		rgb := DisplayRGBW(c)
		copy(s.RGB[3*p:3*p+3], rgb[:])
	}
	s.Layers = comp.Top(s.Top, nil)
	s.Power = EstimatePower(v.Layout, buf)
	return s
}

// Encode appends fr's frame message for the pixel ranges rs to dst.
func Encode(dst []byte, fr *Frame, rs []Range) []byte {
	var flags byte
	if fr.Preview {
		flags |= FlagOwn
	}
	if fr.Paused {
		flags |= FlagPaused
	}
	dst = append(dst, Version, flags, 0, 0)
	dst = binary.LittleEndian.AppendUint32(dst, fr.Seq)
	dst = binary.LittleEndian.AppendUint64(dst, math.Float64bits(fr.T))
	for _, r := range rs {
		dst = append(dst, fr.RGB[3*int(r[0]):3*(int(r[1])+1)]...)
	}
	return dst
}

// Range is an inclusive range of global pixel ids.
type Range [2]int32

// Ranges compresses sorted, unique ids into ranges.
func Ranges(ids []int32) []Range {
	var rs []Range
	for _, p := range ids {
		if n := len(rs); n > 0 && rs[n-1][1] == p-1 {
			rs[n-1][1] = p
		} else {
			rs = append(rs, Range{p, p})
		}
	}
	return rs
}

// AreaRanges is the union of the named areas' pixels as ranges; no areas
// means every pixel. Unknown area ids are reported.
func AreaRanges(l *layout.Layout, areas []string) ([]Range, []string) {
	if len(areas) == 0 {
		if len(l.Pixels) == 0 {
			return nil, nil
		}
		return []Range{{0, int32(len(l.Pixels) - 1)}}, nil
	}
	var ids []int32
	var unknown []string
	for _, id := range areas {
		a, ok := l.Area(id)
		if !ok {
			unknown = append(unknown, id)
			continue
		}
		ids = append(ids, a.Pixels...)
	}
	slices.Sort(ids)
	return Ranges(slices.Compact(ids)), unknown
}

// Count is the number of pixels in rs.
func Count(rs []Range) int {
	n := 0
	for _, r := range rs {
		n += int(r[1]-r[0]) + 1
	}
	return n
}

const displayLUTBits = 16

// displayLUT turns linear light into display bytes. A screen shows the
// color as it was authored, so it re-encodes with the same gamma the
// authored colors were decoded with (color.DecodeGamma): "#ff8000" on a
// layer shows as #ff8000. That's what a designer expects to see; it isn't
// a photometric simulation of the LEDs.
var displayLUT = func() []byte {
	t := make([]byte, 1<<displayLUTBits)
	for i := range t {
		t[i] = color.Encode(float32(i) / float32(len(t)-1))
	}
	return t
}()

// Display is one linear channel as a display byte.
func Display(v float32) byte {
	if !(v > 0) {
		return 0
	}
	if v >= 1 {
		return 255
	}
	return displayLUT[int(v*float32(len(displayLUT)-1)+0.5)]
}

// DisplayRGBW is a color as display RGB: the dedicated white channel has a
// warm screen tint (the live map's static/util.js displayColor matches).
// This is a display-space approximation, not a photometric model, and
// never changes the RGBW output buffer.
func DisplayRGBW(c color.Color) [3]byte {
	warm := [3]float64{255, 196, 128}
	rgb := [3]byte{Display(c.R), Display(c.G), Display(c.B)}
	w := float64(Display(c.W)) / 255
	for i := range rgb {
		rgb[i] = byte(math.Round(math.Min(255, float64(rgb[i])+warm[i]*w)))
	}
	return rgb
}
