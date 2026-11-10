// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/binary"
	"math"
	"net/http"

	"github.com/jerejones/glowstack/internal/app"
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
	geometryMagic  = "GSG1"
	geometryHeader = 16
	geometryStride = 16
	// NoStrip is the strip index of a light on no strip.
	NoStrip   = 0xffff
	flagDead  = 1 << 0
	maxStrips = NoStrip - 1
)

// encodeGeometry writes the geometry table for v. The strips are site's.
func encodeGeometry(v app.View, site *Site) []byte {
	l := v.Layout
	b := make([]byte, 0, geometryHeader+geometryStride*len(l.Pixels))
	b = append(b, geometryMagic...)
	b = binary.LittleEndian.AppendUint32(b, uint32(v.Gen))
	b = binary.LittleEndian.AppendUint32(b, uint32(len(l.Pixels)))
	b = binary.LittleEndian.AppendUint32(b, uint32(min(len(site.Strips), maxStrips)))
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
			flags |= flagDead
		}
		b = binary.LittleEndian.AppendUint16(b, strip)
		b = binary.LittleEndian.AppendUint16(b, flags)
	}
	return b
}

func (u *ui) geometry(w http.ResponseWriter, r *http.Request) {
	if d := u.forGen(w, r); d != nil {
		writeVersioned(w, r, "application/octet-stream", d.geometry)
	}
}
