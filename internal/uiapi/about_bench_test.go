// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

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

// BenchmarkHouseAfterAMove builds house when a look has just moved, so
// coverage is worked out again: what putting a look on or taking one off
// costs, on the busy large site.
func BenchmarkHouseAfterAMove(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	g := u.gens.get(a)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		g.lights.mu.Lock()
		g.lights.lastIn = nil
		g.lights.mu.Unlock()
		_ = u.house()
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
