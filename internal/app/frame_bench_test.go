// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"log/slog"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// BenchmarkLargeFrame is one whole frame of the large fictional site, as
// the frame loop renders it: the stack, the engine, the compositor, the
// observers and the output stage (power limit, white, dither), into a sink
// that keeps nothing. Twelve white looks overlap at half opacity on the
// config's first twelve areas, half of them breathing, so every layer
// draws and blends. Engine, compositor and stage are warmed first. It is
// the operation to compare when a change touches the render path.
func BenchmarkLargeFrame(b *testing.B) {
	a, err := New(Options{ConfigDir: "../../examples/fictional-large/config", Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = a.Close() })
	for i, area := range a.Current().Config.Zones[:12] {
		effect := "solid"
		if i%2 == 1 {
			effect = "breathe"
		}
		l := stack.Layer{Effect: effect, Params: map[string]any{"color": "#ffffff", "opacity": 0.5}}
		l.SetPlace([]string{area.ID}, nil)
		if _, err := a.Stack.Push(journal.API, l); err != nil {
			b.Fatal(err)
		}
	}
	at := time.Now().Add(time.Minute) // past every fade
	frame := func(i int) {
		t := at.Add(time.Duration(i) * 25 * time.Millisecond)
		if err := a.RenderFrame(clock.Frame{Seq: uint64(i + 1), Time: t, T: clock.Seconds(t), Dt: 0.025}); err != nil {
			b.Fatal(err)
		}
	}
	for i := range 10 {
		frame(i)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := range b.N {
		frame(i + 10)
	}
}
