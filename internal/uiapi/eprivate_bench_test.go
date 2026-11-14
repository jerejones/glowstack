// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"log/slog"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
)

// What a private command holds the house's locks for (package E-private),
// on the large fictional site with busy.sh's looks on: a show's edit (the
// 30-act show, rehearsed) and a try-on's change of a look on the house.
// Each runs the command's handler as do runs it, both ways: "house", in
// App.Change as every command did before E-private, and "private", as a
// private command now runs. house-held-ns/op is what App.OnHeld reports
// (0 when it never takes them); stack-read-ns/op is the one reading of
// the stack a private command takes, under the stack's lock. Run:
//
//	go test -run '^$' -bench 'BenchmarkPrivate' -count 5 -benchmem ./internal/uiapi
func benchCommand(b *testing.B, a *app.App, u *ui, s *session, house bool, cmd func(x *run, n int) *ErrorDetail) {
	var held, read time.Duration
	a.OnHeld(func(d time.Duration) { held += d })
	defer a.OnHeld(nil)
	n := 0
	b.ReportAllocs()
	for b.Loop() {
		if house {
			notify, err := a.Change(nil, func(h *app.House) error {
				if bad := cmd(&run{u: u, s: s, h: h}, n); bad != nil {
					b.Fatal(bad.Text)
				}
				return nil
			})
			if err != nil {
				b.Fatal(err)
			}
			notify()
		} else {
			x := &run{u: u, s: s, priv: true}
			start := time.Now()
			x.house()
			read += time.Since(start)
			if bad := cmd(x, n); bad != nil {
				b.Fatal(bad.Text)
			}
			for _, fn := range x.alsos {
				fn()
			}
		}
		n++
	}
	b.ReportMetric(float64(held.Nanoseconds())/float64(n), "house-held-ns/op")
	b.ReportMetric(float64(read.Nanoseconds())/float64(n), "stack-read-ns/op")
}

// benchUI is a ui on the large site with one desk session.
func benchUI(b *testing.B) (*app.App, *ui, *session) {
	a := largeHouse(b)
	u := &ui{app: a, log: slog.New(slog.DiscardHandler), sessions: newSessions(time.Now)}
	return a, u, u.sessions.create("desk", "")
}

// BenchmarkPrivateShowEdit is show.set on the 30-act show, rehearsed.
func BenchmarkPrivateShowEdit(b *testing.B) {
	for _, house := range []bool{true, false} {
		b.Run(map[bool]string{true: "house", false: "private"}[house], func(b *testing.B) {
			a, u, s := benchUI(b)
			r := u.newRehearsal(s, "almanac")
			s.rehearsal.Store(r)
			u.built(s, r)
			base := revision(showsByID(a.Current().Config.ShowsInEffect()), "almanac")
			benchCommand(b, a, u, s, house, func(x *run, n int) *ErrorDetail {
				speed := 1.0 + float64(n%2)
				_, bad := showSet(x, &ShowSet{Show: "almanac", Base: base, Speed: &speed})
				return bad
			})
		})
	}
}

// BenchmarkPrivateTryOnChange is tryon.change of a look on the busy house.
func BenchmarkPrivateTryOnChange(b *testing.B) {
	for _, house := range []bool{true, false} {
		b.Run(map[bool]string{true: "house", false: "private"}[house], func(b *testing.B) {
			a, u, s := benchUI(b)
			look := a.Stack.List()[0].ID
			benchCommand(b, a, u, s, house, func(x *run, n int) *ErrorDetail {
				_, bad := tryOnChange(x, &TryOnChange{Edit: look, Settings: map[string]any{"brightness": 0.3 + 0.1*float64(n%2)}})
				return bad
			})
		})
	}
}
