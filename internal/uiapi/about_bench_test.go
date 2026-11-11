// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
)

// BenchmarkLibrary builds the looks topic of the large site's config (no
// data folder): its 17 looks and 5 shows, each described. It is built when
// the library changes and on a reload.
func BenchmarkLibrary(b *testing.B) {
	a, u, _ := powerApp(b, 1)
	_ = a
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = u.library()
	}
}

// BenchmarkWhy answers GET /why for the bottom look of the busy large
// site, on Everything under eleven others.
func BenchmarkWhy(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	g := u.gens.get(a)
	id := a.Stack.List()[11].ID
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		if _, ok := u.whyLook(g, id); !ok {
			b.Fatal("no look")
		}
	}
}

// BenchmarkMeasure reads one sample of the busy large site light by light
// (drawnSnap.measure): what the first house built after each sample pays,
// off the frame loop, twice a second.
func BenchmarkMeasure(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	sample(b, a, u, later())
	u.measured.mu.Lock()
	s := u.measured.snap[0]
	u.measured.mu.Unlock()
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = s.measure()
	}
}

// BenchmarkSent runs the output path once on copies for a sample of the
// busy large site (App.Sent): what one call of a promise costs, the
// stage's copy included.
func BenchmarkSent(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	sample(b, a, u, later())
	u.measured.mu.Lock()
	s := u.measured.snap[0]
	u.measured.mu.Unlock()
	if s.capture == nil {
		b.Fatal("no capture")
	}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = a.Sent(s.active, 1, nil, s.frame, s.capture.Stage())
	}
}

// BenchmarkPromise answers GET /why for the bottom look of the busy large
// site with the whole house at 0%, over a full window of samples: the
// dimmer fix and its promise, worked out with App.Sent. It reports how
// many times the promise called Sent.
func BenchmarkPromise(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	if err := a.SetMaster(journal.API, 0); err != nil {
		b.Fatal(err)
	}
	at := later()
	for k := range measureWindow {
		sample(b, a, u, at.Add(time.Duration(k)*500*time.Millisecond))
	}
	g := u.gens.get(a)
	id := a.Stack.List()[11].ID
	calls := 0
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w, ok := u.whyLook(g, id)
		if !ok {
			b.Fatal("no look")
		}
		f := w.Steps[1].Fix
		if f == nil || f.sims == nil {
			b.Fatal("no fix")
		}
		calls = len(f.sims.full)
		for _, m := range f.sims.without {
			calls += len(m)
		}
	}
	b.ReportMetric(float64(calls), "sent/op")
}
