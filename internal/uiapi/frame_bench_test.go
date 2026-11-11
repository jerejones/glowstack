// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"
)

// BenchmarkFrames is two whole frames of the busy large site through the
// app's frame loop (the stack, the engine, the compositor, the observers
// and the output stage): plain, and with a sample taken in them, as the
// hub asks twice a second (the frame it is asked in, and the next, which
// reads the stage's scales). The difference is what a sample costs the
// frame loop, every half second.
func BenchmarkFrames(b *testing.B) {
	for _, c := range []struct {
		name   string
		sample bool
	}{{"plain", false}, {"sampled", true}} {
		b.Run(c.name, func(b *testing.B) {
			a, u, _ := powerApp(b, 2)
			busy(b, a)
			at := later()
			seq := uint64(0)
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				if c.sample {
					u.power.request()
				}
				for range 2 {
					seq++
					at = at.Add(25 * time.Millisecond)
					frameAt(b, a, seq, at)
				}
			}
		})
	}
}
