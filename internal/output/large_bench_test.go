// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package output

import (
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
	"testing"
	"time"
)

// BenchmarkWP16LargeSite is the output pass on the large fictional site (the WP16 review's, M7).
func BenchmarkWP16LargeSite(b *testing.B) {
	cfg, e := config.Load("../../examples/fictional-large/config", "")
	if e != nil {
		b.Fatal(e)
	}
	l, e := layout.Build(cfg)
	if e != nil {
		b.Fatal(e)
	}
	p, e := NewPipeline(l, settings(GroupGlobal, time.Second, true))
	if e != nil {
		b.Fatal(e)
	}
	buf := render.NewBuffer(len(l.Pixels))
	for i := range buf.Pix {
		buf.Pix[i] = color.Color{R: float32(i%256) / 255, G: 0.3, B: 0.01, W: 0.5, A: 1}
	}
	out := Frames(l)
	b.ReportAllocs()
	b.ResetTimer()
	for i := range b.N {
		p.Process(clock.Frame{Seq: uint64(i), T: float64(i) / 40, Dt: 0.025}, buf, out)
	}
}
