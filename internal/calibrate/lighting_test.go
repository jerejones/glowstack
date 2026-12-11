// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"strings"
	"testing"
	"time"
)

// What the stopped session counts: the saves made while that lighting
// lasted. A skip saves nothing; a whole pass is one save.
// On the large fictional site, from its first estimated corner.
func TestTheStoppedSessionCountsItsSaves(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		do   func(f *fixture, op Op) int
	}{
		{"one saved", func(f *fixture, op Op) int { f.ok(op.Confirm(ConfirmOptions{})); return 1 }},
		{"two saved", func(f *fixture, op Op) int {
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Confirm(ConfirmOptions{}))
			return 2
		}},
		{"a skip", func(f *fixture, op Op) int { f.ok(op.Skip()); return 0 }},
		{"a light recorded as out", func(f *fixture, op Op) int { f.ok(op.Out(false)); return 1 }},
		{"a pass of measure all again", func(f *fixture, op Op) int {
			run := f.m.State().Target.Run
			st := f.ok(op.Pass(run))
			if st.Pass == nil {
				f.t.Fatal("no pass")
			}
			for f.m.State().Pass != nil {
				f.ok(op.Confirm(ConfirmOptions{}))
			}
			return 1
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			f := newLarge(t)
			op := f.m.As(screenA)
			f.ok(op.Start(nil))
			want := c.do(f, op)
			f.ok(op.Stop())
			st := f.m.State().Stopped
			if st == nil || st.Saved != want {
				t.Fatalf("stopped: %+v, want %d saved", st, want)
			}
		})
	}
}

// The line about what was done says which lighting made it and on which
// strip: a step from before this lighting is not this
// lighting's (Lit false) once the house is lit again, until this
// lighting's first step takes its place; a corner's line names its strip.
func TestTheLineSaysWhichLightingMadeItAndOnWhichStrip(t *testing.T) {
	t.Parallel()
	f := newLarge(t)
	op := f.m.As(screenA)
	st := f.ok(op.Start(nil))
	first := *st.Target
	st = f.ok(op.Confirm(ConfirmOptions{}))
	if d := st.Done; d == nil || !d.Lit || d.Strip != first.Run {
		t.Fatalf("the confirm, while lit: %+v", d)
	}
	f.ok(op.Stop())
	if d := f.m.State().Done; d == nil || d.Lit {
		t.Fatalf("idle, the line is not this lighting's: %+v", d)
	}
	// Another strip's corner, from progress, lit.
	var other *Target
	for _, p := range f.m.State().Strips {
		if p.Run != first.Run && p.Lights && p.Group != "waiting" {
			for _, c := range p.Corners {
				other = &Target{Kind: KindAnchor, Run: p.Run, Node: c.Node}
				break
			}
		}
		if other != nil {
			break
		}
	}
	if other == nil {
		t.Fatal("the large site has no other strip that lights")
	}
	st = f.ok(op.StartFrom(other, "progress"))
	if d := st.Done; d == nil || d.Lit || d.Strip != first.Run {
		t.Fatalf("lit again on another strip, the old step: %+v (want not this lighting's, on %s)", d, first.Run)
	}
	st = f.ok(op.Confirm(ConfirmOptions{}))
	if d := st.Done; d == nil || !d.Lit || d.Strip != other.Run {
		t.Fatalf("this lighting's first step: %+v (want this lighting's, on %s)", d, other.Run)
	}
}

// A gap's short name: "The gap from {strip} to {strip}", by
// the strips its points are on, a few words; no two gaps on a site share
// one. On both fictional sites.
func TestEveryGapHasAShortNameOfItsOwn(t *testing.T) {
	t.Parallel()
	for _, f := range []*fixture{newFixture(t, exampleDir+"/data", nil), newLarge(t)} {
		st := f.m.State()
		strips := map[string]bool{}
		for _, p := range st.Strips {
			strips[p.Name] = true
		}
		seen := map[string]bool{}
		for _, g := range st.Gaps {
			name := g.Name
			if seen[name] {
				t.Errorf("two gaps share the name %q", name)
			}
			seen[name] = true
			from, to, ok := strings.Cut(strings.TrimPrefix(name, "The gap from "), " to ")
			to, _, _ = strings.Cut(to, " (")
			if !ok || !strips[from] || !strips[to] {
				t.Errorf("%q is not the gap's strips by name", name)
			}
			if words := len(strings.Fields(name)); words > 12 {
				t.Errorf("%q is %d words: not short", name, words)
			}
		}
		if len(st.Gaps) == 0 {
			t.Error("a fictional site with no gap: the test reads nothing")
		}
	}
}

// The walk's end is an ending like the others: a walk confirmed to its
// end, and a walk ended by a second skip, each leave the light off with a
// stopped of its own source (Walk), by the screen whose step ended it,
// with its saves counted and the light's generation moved.
func TestTheWalksEndIsARecordedStop(t *testing.T) {
	t.Parallel()
	gen := func(f *fixture) uint64 {
		f.m.mu.Lock()
		defer f.m.mu.Unlock()
		return f.m.litGen
	}
	for _, way := range []string{"confirmed to its end", "ended by a second skip"} {
		t.Run(way, func(t *testing.T) {
			t.Parallel()
			f := newFixture(t, exampleDir+"/data", nil)
			op := f.m.As(screenA)
			st := f.ok(op.Start(nil))
			before := gen(f)
			steps := 0
			for st.Lighting && steps < 200 {
				steps++
				switch {
				case way == "ended by a second skip":
					st = f.ok(op.Skip())
				case st.Target.Kind == KindGap:
					st = f.ok(op.Confirm(ConfirmOptions{Length: "1.5 m"}))
				default:
					st = f.ok(op.Confirm(ConfirmOptions{}))
				}
			}
			if st.Lighting {
				t.Fatalf("the walk did not end in %d steps", steps)
			}
			s := st.Stopped
			if s == nil || !s.Walk || s.Lease || s.By != screenA.By.Name() {
				t.Fatalf("the walk's end: stopped %+v, want one of the walk's own, by the screen", s)
			}
			if way == "confirmed to its end" && s.Saved == 0 {
				t.Fatalf("confirmed to its end: %+v, want its saves counted", s)
			}
			if way == "ended by a second skip" && s.Saved != 0 {
				t.Fatalf("ended by skips: %+v, want nothing made", s)
			}
			if gen(f) == before {
				t.Error("the light's generation did not move")
			}
			// The line says what is so: everything measured only when it is.
			if d := st.Done; d == nil {
				t.Error("no line at the walk's end")
			} else if way == "confirmed to its end" && !strings.HasSuffix(d.Text, ". Everything left to do is measured") {
				t.Errorf("confirmed to its end, the line: %q", d.Text)
			} else if way == "ended by a second skip" && (strings.Contains(d.Text, "Everything left to do is measured") || !strings.Contains(d.Text, "left to measure")) {
				t.Errorf("ended by skips, the line says: %q, want what is left", d.Text)
			}
		})
	}
}

// largeAnchor is a corner of the large site's strip with two corners still
// estimated, for a walk along it.
func largeAnchor(t *testing.T, f *fixture) (Target, StripProgress) {
	t.Helper()
	for _, p := range f.m.State().Strips {
		if !p.Lights || p.Group == "waiting" {
			continue
		}
		n := 0
		for _, c := range p.Corners {
			if c.Source != "measured" {
				n++
			}
		}
		if n >= 2 {
			for _, c := range p.Corners {
				if c.Source != "measured" {
					return Target{Kind: KindAnchor, Run: p.Run, Node: c.Node}, p
				}
			}
		}
	}
	t.Fatal("the large site has no strip with two corners estimated")
	return Target{}, StripProgress{}
}

// A measurement confirmed as it was is a save: a corner, a gap and a
// whole pass, each measured in one lighting and confirmed unchanged alone
// in the next, count as saved in that next one.
func TestAMeasurementConfirmedAsItWasIsKept(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		do   func(t *testing.T, f *fixture, op Op) int // the second lighting; returns how many it should keep
	}{
		{"a corner", func(t *testing.T, f *fixture, op Op) int {
			a, _ := largeAnchor(t, f)
			f.ok(op.StartFrom(&a, "progress"))
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Stop())
			f.ok(op.StartFrom(&a, "progress"))
			f.ok(op.Confirm(ConfirmOptions{}))
			return 1
		}},
		{"a gap", func(t *testing.T, f *fixture, op Op) int {
			g := f.m.State().Gaps[0].Target
			f.ok(op.StartFrom(&g, "progress"))
			f.ok(op.Confirm(ConfirmOptions{Length: "1.5 m"}))
			f.ok(op.Stop())
			f.ok(op.StartFrom(&g, "progress"))
			f.ok(op.Confirm(ConfirmOptions{Length: "1.5 m"}))
			return 1
		}},
		{"a whole pass", func(t *testing.T, f *fixture, op Op) int {
			a, p := largeAnchor(t, f)
			pass := func() {
				f.ok(op.StartFrom(&a, "progress"))
				f.ok(op.Pass(p.Run))
				for i := 0; f.m.State().Pass != nil && i < 50; i++ {
					f.ok(op.Confirm(ConfirmOptions{}))
				}
			}
			pass()
			f.ok(op.Stop())
			pass()
			return 1 // the pass is saved as one step
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			f := newLarge(t)
			op := f.m.As(screenA)
			want := c.do(t, f, op)
			f.ok(op.Stop())
			s := f.m.State().Stopped
			if s == nil || s.Saved != want {
				t.Fatalf("confirmed as it was, alone in its lighting: %+v, want %d saved", s, want)
			}
		})
	}
}

// A save belongs to the lighting its call was accepted in, whenever its
// write finishes: held at the disk across a Stop, or
// across the lease's end, the first save and the second alike are counted
// in what that lighting kept. Not parallel: the write hook is the
// package's.
func TestASaveFinishingAfterTheLightEndedIsItsLightings(t *testing.T) {
	for _, c := range []struct {
		name  string
		first bool // the held save is the lighting's first
		lease bool // the light ends by the lease, not a Stop
	}{
		{"the first save, across a Stop", true, false},
		{"the second save, across a Stop", false, false},
		{"the first save, across the lease", true, true},
		{"the second save, across the lease", false, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newLarge(t)
			op := f.m.As(screenA)
			a, _ := largeAnchor(t, f)
			f.ok(op.StartFrom(&a, "progress"))
			want := 1
			if !c.first {
				f.ok(op.Confirm(ConfirmOptions{}))
				want = 2
			}
			at, release := make(chan struct{}), make(chan struct{})
			hook := func() {
				close(at)
				<-release
			}
			writeHook.Store(&hook)
			t.Cleanup(func() { writeHook.Store(nil) })
			saved := make(chan error, 1)
			go func() {
				_, err := op.Confirm(ConfirmOptions{})
				saved <- err
			}()
			<-at
			writeHook.Store(nil)
			if c.lease {
				f.clock.Advance(Lease + time.Second)
				if err := f.m.Keep(); err != nil {
					t.Fatal(err)
				}
			} else {
				f.ok(f.m.As(screenB).Stop())
			}
			close(release)
			if err := <-saved; err != nil {
				t.Fatal(err)
			}
			s := f.m.State()
			if s.Lighting || s.Stopped == nil || s.Stopped.Saved != want || s.Stopped.Lease != c.lease {
				t.Fatalf("after the held save: lighting %v, stopped %+v, want %d saved", s.Lighting, s.Stopped, want)
			}
		})
	}
}
