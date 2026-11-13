// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"log/slog"
	"os"
	"regexp"
	"strconv"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// The cost of drawing try-ons on the large site, beside the house's own
// frame, with the site's twelve standard looks on (busy.sh). Each screen
// tries a moving look on everything over them. The plan asks for eight
// at once (maxTryFeeds); each is drawn on a goroutine of its own, so the
// figure to compare with the house's frame period is a try-on's frame,
// and eight frames is the CPU eight cost per frame period. Run:
//
//	go test -run '^$' -bench 'Frame' -count 5 ./internal/uiapi
//
// docs/architecture.md (F5b.2) records the medians.

// largeHouse is an app on the large site with busy.sh's looks on.
func largeHouse(b *testing.B) *app.App {
	b.Helper()
	site := "../../examples/fictional-large"
	a, err := app.New(app.Options{ConfigDir: site + "/config", Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = a.Close() })
	busy, err := os.ReadFile(site + "/busy.sh")
	if err != nil {
		b.Fatal(err)
	}
	for _, m := range regexp.MustCompile(`push --id (\S+) (\S+) (\S+)`).FindAllStringSubmatch(string(busy), -1) {
		if _, err := a.Stack.Push(journal.API, stack.Layer{ID: m[1], Target: m[2], Preset: m[3]}); err != nil {
			b.Fatal(err)
		}
	}
	return a
}

// benchTryOns makes n screens, each trying a moving look on everything.
func benchTryOns(b *testing.B, a *app.App, n int) []*tryDraw {
	b.Helper()
	u := &ui{app: a, log: slog.New(slog.DiscardHandler), sessions: newSessions(time.Now)}
	var draws []*tryDraw
	for i := range n {
		s := u.sessions.create("phone", "")
		tr := u.tryOnOf(s)
		key := "t" + strconv.Itoa(i+1)
		l, err := u.layerFor(tr, stack.Layer{ID: key, Target: "everything", Preset: "lanterns-past-the-far-cart-gate", Seed: 1, Created: a.Clock.Now()})
		if err != nil {
			b.Fatal(err)
		}
		tr.state.Store(&tryState{items: []tryItem{{key: key, layer: l, set: map[string]bool{}}}, next: 1})
		draws = append(draws, newTryDraw(u, s))
	}
	return draws
}

// BenchmarkHouseFrame is the house's own frame, for comparison.
func BenchmarkHouseFrame(b *testing.B) {
	a := largeHouse(b)
	start := time.Now()
	b.ReportAllocs()
	i := 0
	for b.Loop() {
		t := start.Add(time.Duration(i) * 25 * time.Millisecond)
		if err := a.RenderFrame(clock.Frame{Seq: uint64(i), Time: t, T: clock.Seconds(t), Dt: 0.025}); err != nil {
			b.Fatal(err)
		}
		i++
	}
}

// BenchmarkTryOnFrame is one screen's try-on frame.
func BenchmarkTryOnFrame(b *testing.B) {
	d := benchTryOns(b, largeHouse(b), 1)[0]
	b.ReportAllocs()
	for b.Loop() {
		if d.frame() == nil {
			b.Fatal("no frame")
		}
	}
}

// BenchmarkEightTryOnFrames is one frame of each of eight try-ons.
func BenchmarkEightTryOnFrames(b *testing.B) {
	draws := benchTryOns(b, largeHouse(b), maxTryFeeds)
	b.ReportAllocs()
	for b.Loop() {
		for _, d := range draws {
			if d.frame() == nil {
				b.Fatal("no frame")
			}
		}
	}
}

// BenchmarkRehearsalFrame is one frame of a screen's rehearsal of the
// thirty-act show on the large site, at a moment where several of its cues
// overlap: the cost of a rehearsal beside the house's own frame.
func BenchmarkRehearsalFrame(b *testing.B) {
	a := largeHouse(b)
	u := &ui{app: a, log: slog.New(slog.DiscardHandler), sessions: newSessions(time.Now)}
	s := u.sessions.create("desk", "")
	all := showsByID(a.Current().Config.ShowsInEffect())
	d := &showDraft{clock: clock.NewPreview(a.Clock)}
	d.origin = d.clock.Now()
	st := &draftState{from: "almanac", spec: cloneShow(all["almanac"]), layer: stack.Layer{ID: "rehearsal", Target: "everything", Seed: 1, Created: d.origin}}
	st.spec.ID = "almanac"
	if bad := u.drawDraft(d, &draftState{layer: st.layer}, st); bad != nil {
		b.Fatal(bad.Text)
	}
	d.state.Store(st)
	s.show.Store(d)
	draw := newTryDraw(u, s)
	b.ReportAllocs()
	i := 0
	for b.Loop() {
		d.clock.Seek(d.origin.Add(time.Duration(170_000+i*25) * time.Millisecond))
		if draw.frame() == nil {
			b.Fatal("no frame")
		}
		i++
	}
}
