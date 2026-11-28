// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package site

import (
	"encoding/binary"
	"math"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

// The geometry table, GET /api/ui/v1/geometry?gen=N. Little-endian:
//
//	0   "GSG1"
//	4   u32  config generation (low 32 bits of Site.Gen)
//	8   u32  light count
//	12  u32  strip count
//	16  per light, in global-id order, 16 bytes:
//	      f32 x, f32 y, f32 z   meters, Z up; NaN where unknown
//	      u16 strip             index in Site.Strips; NoStrip for none
//	      u16 flags             bit 0: dead
//
// On a plan, x and y are the drawing's coordinates in meters (its units
// times its scale, y down as SVG draws it) and z is the plan's height.
const (
	geometryMagic = "GSG1"
	// GeometryHeader is the byte length of the GSG1 header.
	GeometryHeader = 16
	geometryStride = 16
	// NoStrip is the strip index of a light on no strip.
	NoStrip = 0xffff
	// FlagDead marks a dead pixel in the geometry table.
	FlagDead  = 1 << 0
	maxStrips = NoStrip - 1
)

// encodeGeometry writes the geometry table for v. The strips are site's.
func EncodeGeometry(v app.View, st *wire.Site) []byte {
	l := v.Layout
	b := make([]byte, 0, GeometryHeader+geometryStride*len(l.Pixels))
	b = append(b, geometryMagic...)
	b = binary.LittleEndian.AppendUint32(b, uint32(v.Gen))
	b = binary.LittleEndian.AppendUint32(b, uint32(len(l.Pixels)))
	b = binary.LittleEndian.AppendUint32(b, uint32(min(len(st.Strips), maxStrips)))
	for i := range l.Pixels {
		px := &l.Pixels[i]
		for _, f := range [3]float32{px.X, px.Y, px.Z} {
			if !px.HasPlan() {
				f = float32(math.NaN())
			}
			b = binary.LittleEndian.AppendUint32(b, math.Float32bits(f))
		}
		strip := uint16(NoStrip)
		if px.Run >= 0 && int(px.Run) < maxStrips {
			strip = uint16(px.Run)
		}
		var flags uint16
		if px.Dead {
			flags |= FlagDead
		}
		b = binary.LittleEndian.AppendUint16(b, strip)
		b = binary.LittleEndian.AppendUint16(b, flags)
	}
	return b
}
