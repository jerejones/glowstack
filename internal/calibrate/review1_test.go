// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// snapshot is everything a call could change: the whole session state, the
// stack's calibration layers, and the saved file.
func (f *fixture) snapshot() string {
	f.t.Helper()
	st, _ := json.Marshal(f.m.State())
	layers, _ := json.Marshal(f.app.Stack.List())
	file, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
	return string(st) + "\n" + string(layers) + "\n" + string(file)
}

var errLate = errors.New("late")

// A refused or late call changes nothing: every call, made too late (its
// deadline check refuses), and every call into each of its own refusals,
// leaves the session, the lights and the file exactly as they were.
//
// Under the race detector, the reduced matrix (see matrix): every call in
// one of the seven situations, every situation with at least three calls.
func TestARefusedOrLateCallChangesNothing(t *testing.T) {
	type call struct {
		name string
		do   func(op Op) (State, error)
	}
	every := []call{
		{"aim", func(op Op) (State, error) {
			return op.Aim(Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"}, AimOptions{})
		}},
		{"start", func(op Op) (State, error) {
			return op.Start(&Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"})
		}},
		{"start here", func(op Op) (State, error) { return op.Start(nil) }},
		{"stop", func(op Op) (State, error) { return op.Stop() }},
		{"keep", func(op Op) (State, error) { return op.Touch() }},
		{"select", func(op Op) (State, error) {
			return op.Select(Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"})
		}},
		{"next", func(op Op) (State, error) { return op.Next(1) }},
		{"nudge", func(op Op) (State, error) { return op.Nudge(-1, 3) }},
		{"nudge side 1", func(op Op) (State, error) { return op.Nudge(1, 3) }},
		{"set", func(op Op) (State, error) { return op.Set(-1, 400) }},
		{"set light", func(op Op) (State, error) { return op.SetLight(420) }},
		{"side", func(op Op) (State, error) { return op.SetSide(1) }},
		{"confirm", func(op Op) (State, error) { return op.Confirm(ConfirmOptions{}) }},
		{"confirm gap", func(op Op) (State, error) { return op.Confirm(ConfirmOptions{Length: "1.3 m"}) }},
		{"restore", func(op Op) (State, error) { return op.Forget(nil) }},
		{"skip", func(op Op) (State, error) { return op.Skip() }},
		{"dark", func(op Op) (State, error) { return op.Dark() }},
		{"out", func(op Op) (State, error) { return op.Out(false) }},
		{"works", func(op Op) (State, error) { return op.Out(true) }},
		{"pass", func(op Op) (State, error) { return op.Pass("shed-eave") }},
		{"back", func(op Op) (State, error) { return op.Back() }},
		{"undo", func(op Op) (State, error) { return op.Undo(UndoOptions{Confirm: true}) }},
		{"photo", func(op Op) (State, error) { return op.Photo(PhotoOptions{Scope: "everything"}) }},
		{"photo off", func(op Op) (State, error) { return op.Photo(PhotoOptions{Off: true}) }},
	}
	// The situations each call is made in, so each has something to do.
	setups := map[string]func(f *fixture, op Op){
		"lighting a corner, a step saved": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Aim(eaveMid, AimOptions{}))
		},
		"a light out": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Out(false))
		},
		"a pass with one held": func(f *fixture, op Op) {
			f.ok(op.Start(nil))
			f.ok(op.Pass("shed-eave"))
			f.ok(op.Confirm(ConfirmOptions{}))
		},
		"a gap": func(f *fixture, op Op) { f.ok(op.Start(&gate)) },
		"a dead range": func(f *fixture, op Op) {
			f.ok(f.m.Start(&Target{Kind: KindDead, Controller: "shed", Indices: []int{10, 30}})) // the old API
		},
		"photo mode": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Photo(PhotoOptions{}))
		},
		"idle, nothing": func(f *fixture, op Op) {},
	}
	run := matrix(slices.Sorted(maps.Keys(setups)), len(every))
	for name, setup := range setups {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t, exampleDir+"/data", nil)
			f.m.SetClock(f.clock.Now)
			setup(f, f.m.As(screenA))
			late := f.m.As(Call{By: screenB.By, Check: func() error { return errLate }})
			for _, ci := range run[name] {
				c := every[ci]
				before, whole := f.snapshot(), f.dump()
				if _, err := c.do(late); err == nil {
					// Some calls have nothing to do here and say so without
					// a check (photo off with no photo); they must still
					// change nothing.
					if got := f.snapshot(); got != before {
						t.Errorf("%s, late: answered and changed\n%s\nto\n%s", c.name, before, got)
					}
					continue
				}
				if got := f.snapshot(); got != before {
					t.Errorf("%s, late: refused but changed\n%s\nto\n%s", c.name, before, got)
				}
				if got := f.dump(); got != whole {
					t.Errorf("%s, late: refused but the session changed\n%s\nto\n%s", c.name, whole, got)
				}
				// The same call on time, into its own refusals.
				before, whole = f.snapshot(), f.dump()
				if _, err := c.do(f.m.As(screenB)); err != nil {
					if got := f.snapshot(); got != before {
						t.Errorf("%s: refused (%v) but changed\n%s\nto\n%s", c.name, err, before, got)
					}
					if got := f.dump(); got != whole {
						t.Errorf("%s: refused (%v) but the session changed\n%s\nto\n%s", c.name, err, whole, got)
					}
				}
				// Put the situation back for the next call.
				f = newFixture(t, exampleDir+"/data", nil)
				f.m.SetClock(f.clock.Now)
				setup(f, f.m.As(screenA))
				late = f.m.As(Call{By: screenB.By, Check: func() error { return errLate }})
			}
		})
	}
}

// Confirming a point of the walk moves the session to the walk's next
// point, ruler and all, through the whole walk; after the last it lights
// nothing and says so.
func TestConfirmingMovesTheWalkOn(t *testing.T) {
	f := newLarge(t)
	op := f.m.As(screenA)
	st := f.ok(op.Start(nil))
	for n := 0; len(st.Walk) > 0; n++ {
		if n > 40 {
			t.Fatal("the walk never ends")
		}
		if st.Target == nil || !sameTarget(*st.Target, st.Walk[0].Target) {
			t.Fatalf("step %d: target %v, the walk's next is %v", n, st.Target, st.Walk[0].Target)
		}
		if st.Target.Kind == KindAnchor {
			layers := f.app.Stack.ByOwner("calibration")
			ok := len(layers) > 0
			for _, l := range layers {
				// The flash is on the point just saved; the rest is the target.
				ok = ok && (l.Params["mode"] == ModeFlash || l.Target == layout.AreaRunPrefix+st.Target.Run)
			}
			if !ok {
				t.Fatalf("step %d: the lights are %v, the target is on %s", n, layers, st.Target.Run)
			}
		}
		was := *st.Target
		opts := ConfirmOptions{}
		if was.Kind == KindGap {
			opts.Length = "1.5 m"
		}
		st = f.ok(op.Confirm(opts))
		if st.Target != nil && sameTarget(*st.Target, was) {
			t.Fatalf("step %d: confirmed %v and stayed on it", n, was)
		}
	}
	if st.Target != nil || st.Lighting || st.Done == nil || !strings.Contains(st.Done.Text, "measured") {
		t.Errorf("after the last point: target %v, lighting %v, done %+v", st.Target, st.Lighting, st.Done)
	}
}

// A length between the centers of the two lit lights is converted only
// where the lights lie in line with the gap, beyond its points; otherwise
// it is refused with what to measure instead. Checked against the named
// points' own positions, not against the code's correction.
func TestALengthBetweenTheLightsIsConvertedOnlyInLine(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", func(dir string) {
		p := filepath.Join(dir, config.LayoutFileName)
		b, _ := os.ReadFile(p)
		_ = os.WriteFile(p, []byte(strings.Replace(string(b), "edges:\n", "edges:\n  - { kind: gap, from: shed-nw, to: porch-w, length: 3 m }\n", 1)), 0o644)
	})
	op := f.m.As(screenA)
	l := f.app.Current().Layout
	nodeAt := func(id string) *Position {
		i, _ := l.NodeIndex(id)
		return &Position{X: l.Nodes[i].X, Y: l.Nodes[i].Y, Z: l.Nodes[i].Z}
	}
	lights := func(st State) float64 {
		g := st.Gap
		return dist(position(l, g.From.Controller, g.From.LitIndex), position(l, g.To.Controller, g.To.LitIndex))
	}

	// shed-nw and porch-w are 2 m apart, and the porch's lit light is a
	// half cell sideways from its point: not in line, so refused.
	side := Target{Kind: KindGap, From: "shed-nw", To: "porch-w"}
	st := f.ok(op.Aim(side, AimOptions{From: "progress"}))
	if d := dist(nodeAt("shed-nw"), nodeAt("porch-w")); math.Abs(d-2) > 1e-6 {
		t.Fatalf("the fixture's points are %.6f m apart", d)
	}
	if st.Gap.Lights {
		t.Errorf("a side-on gap offers a length between the lights")
	}
	if _, err := op.Confirm(ConfirmOptions{Length: fmt.Sprintf("%.9f m", lights(st)), Between: "lights"}); !isCode(err, "measure_points") {
		t.Fatalf("side-on: %v", err)
	}
	if gp := gapOf(f.m.State(), side); gp.Source != "config" {
		t.Fatalf("side-on was saved: %+v", gp)
	}

	// The gate: fence-west comes up to it from the side, so its lit light
	// is not in line either.
	st = f.ok(op.Aim(gate, AimOptions{From: "progress"}))
	if st.Gap.Lights {
		t.Errorf("the gate (fence-west side-on) offers a length between the lights")
	}

	// The large site's porch steps: both rails run in line with the gap,
	// so the distance between the lit lights converts to the distance
	// between its points.
	g := newLarge(t)
	gop := g.m.As(screenA)
	gl := g.app.Current().Layout
	steps := Target{Kind: KindGap, From: "rail-steps-w", To: "rail-steps-e"}
	nodeAtL := func(id string) *Position {
		i, _ := gl.NodeIndex(id)
		return &Position{X: gl.Nodes[i].X, Y: gl.Nodes[i].Y, Z: gl.Nodes[i].Z}
	}
	litApart := func(st State) float64 {
		gp := st.Gap
		return dist(position(gl, gp.From.Controller, gp.From.LitIndex), position(gl, gp.To.Controller, gp.To.LitIndex))
	}
	want := dist(nodeAtL("rail-steps-w"), nodeAtL("rail-steps-e"))
	st = g.ok(gop.Aim(steps, AimOptions{From: "progress"}))
	if !st.Gap.Lights {
		t.Fatalf("the porch steps don't offer a length between the lights: %+v", st.Gap)
	}
	g.ok(gop.Confirm(ConfirmOptions{Length: fmt.Sprintf("%.9f m", litApart(st)), Between: "lights"}))
	if got := gapOf(g.m.State(), steps).Length; math.Abs(got-want) > 1e-6 {
		t.Errorf("porch steps: stored %.6f m, its points are %.6f m apart", got, want)
	}
	// The same with the first point's end light out: the green light is one
	// in, further along the line.
	st = g.ok(gop.Aim(steps, AimOptions{From: "progress"}))
	g.ok(gop.Out(false))
	st = g.ok(gop.Aim(steps, AimOptions{From: "progress"}))
	if st.Gap.From.In != 1 || !st.Gap.Lights {
		t.Fatalf("its end light out: %+v", st.Gap)
	}
	g.ok(gop.Confirm(ConfirmOptions{Length: fmt.Sprintf("%.9f m", litApart(st)), Between: "lights"}))
	if got := gapOf(g.m.State(), steps).Length; math.Abs(got-want) > 1e-6 {
		t.Errorf("porch steps, an end light out: stored %.6f m, its points are %.6f m apart", got, want)
	}
}

// The UI's end bounds hold whatever the old API did first: after glowctl
// started the same end with its controller-wide reach, a screen's nudge
// stops at the config's last light.
func TestTheUIsEndBoundsHoldAfterTheOldAPI(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	end := Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}
	f.ok(f.m.Start(&end))
	st := f.ok(f.m.Set(-1, 483)) // the old API may reach past the config's end
	if st.Cursors[0].Index != 483 {
		t.Fatalf("old API: %d", st.Cursors[0].Index)
	}
	op := f.m.As(screenA)
	st = f.ok(op.Start(&end))
	if c := st.Cursors[0]; c.Index > 481 || c.Max > 481 {
		t.Fatalf("a screen took over at %d (max %d)", c.Index, c.Max)
	}
	st = f.ok(op.Nudge(-1, 10))
	if c := st.Cursors[0]; c.Index > 481 {
		t.Fatalf("a screen's nudge reached %d", c.Index)
	}
}

// Practice saves nothing: a pass's last corner, a light out, the config's
// figure again and Undo of a saved step leave the file as it was.
func TestPracticeSavesNothing(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	f.ok(f.m.Start(&eaveMid))
	f.ok(f.m.Confirm(ConfirmOptions{})) // a real step, saved by the old API
	before := f.file()
	c := screenA
	c.Practice = true
	op := f.m.As(c)
	steps := []func() (State, error){
		func() (State, error) { return op.Undo(UndoOptions{Confirm: true}) },
		func() (State, error) { return op.Aim(eaveMid, AimOptions{}) },
		func() (State, error) { return op.Out(false) },
		func() (State, error) { return op.Forget(&Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"}) },
		func() (State, error) { return op.Pass("shed-eave") },
		func() (State, error) { return op.Confirm(ConfirmOptions{}) },
		func() (State, error) { return op.Confirm(ConfirmOptions{}) },
		func() (State, error) { return op.Confirm(ConfirmOptions{}) },
	}
	seq := f.m.DoneSeq()
	for i, s := range steps {
		st, err := s()
		if st.Done != nil && st.Done.Seq <= seq {
			st.Done = nil // an old line
		}
		if f.file() != before {
			t.Fatalf("practice step %d wrote anchors.yaml", i)
		}
		if err == nil && st.Done != nil && st.Done.Saved {
			t.Errorf("practice step %d says it saved: %+v", i, st.Done)
		}
	}
}

// A screen's session only ever holds a target a screen may have: the old
// API's whole-controller targets (a dead range, the band view) are never
// resumed, kept going or worked on from a screen, whether stopped, timed
// out or still lighting; a screen's Stop still turns them off, and a
// screen may aim elsewhere. Undo from a screen never brings one back.
func TestAScreenNeverResumesTheOldAPIsControllerTargets(t *testing.T) {
	for _, legacy := range []Target{
		{Kind: KindBands, Controller: "shed"},
		{Kind: KindDead, Controller: "shed", Indices: []int{10, 30}},
	} {
		for _, how := range []string{"stopped", "timed out", "lighting"} {
			name := legacy.Kind + ", " + how
			f := newFixture(t, exampleDir+"/data", nil)
			f.m.SetClock(f.clock.Now)
			f.ok(f.m.Start(&legacy))
			op := f.m.As(screenA)
			switch how {
			case "stopped":
				// A screen's stop turns it off and ends it: what a screen
				// starts next is the walk, never the old target again.
				st := f.ok(op.Stop())
				if st.Lighting || st.Target != nil {
					t.Fatalf("%s: a screen's stop kept %v", name, st.Target)
				}
				before := f.snapshot()
				if _, err := op.Start(&legacy); !isCode(err, "not_here") || f.snapshot() != before {
					t.Errorf("%s: a screen started it by name: %v", name, err)
				}
				if st := f.ok(op.Start(nil)); forbidden(st.Target) {
					t.Errorf("%s: a screen's start resumed %v", name, st.Target)
				}
				continue
			case "timed out":
				f.clock.Advance(Lease)
				if err := f.m.Keep(); err != nil {
					t.Fatal(err)
				}
			}
			for _, c := range []struct {
				what string
				do   func() (State, error)
			}{
				{"start", func() (State, error) { return op.Start(nil) }},
				{"start it by name", func() (State, error) { return op.Start(&legacy) }},
				{"keep going", func() (State, error) { return op.Touch() }},
				{"nudge", func() (State, error) { return op.Nudge(-1, 1) }},
				{"confirm", func() (State, error) { return op.Confirm(ConfirmOptions{}) }},
				{"skip", func() (State, error) { return op.Skip() }},
				{"out", func() (State, error) { return op.Out(false) }},
			} {
				before := f.snapshot()
				if _, err := c.do(); !isCode(err, "not_here") {
					t.Errorf("%s: a screen's %s answered %v", name, c.what, err)
				}
				if got := f.snapshot(); got != before {
					t.Errorf("%s: a screen's refused %s changed the session", name, c.what)
				}
			}
			st := f.ok(op.Stop())
			if st.Lighting || len(f.app.Stack.ByOwner("calibration")) != 0 {
				t.Errorf("%s: a screen's stop left it lighting", name)
			}
			f.ok(op.Aim(eaveMid, AimOptions{}))
			if st := f.ok(op.Start(nil)); st.Target == nil || st.Target.Kind != KindAnchor {
				t.Errorf("%s: a screen couldn't aim elsewhere: %v", name, st.Target)
			}
		}
	}
	// A dead range the old API saved, undone from a screen: the record goes,
	// and the session does not take the range back as its target.
	f := newFixture(t, exampleDir+"/data", nil)
	dead := Target{Kind: KindDead, Controller: "shed", Indices: []int{10, 12}}
	f.ok(f.m.Start(&dead))
	f.ok(f.m.Confirm(ConfirmOptions{}))
	f.ok(f.m.As(screenA).Aim(eaveMid, AimOptions{}))
	st := f.ok(f.m.As(screenA).Undo(UndoOptions{}))
	if st.Target != nil && (st.Target.Kind == KindDead || st.Target.Kind == KindBands) {
		t.Errorf("undo from a screen brought back %v", st.Target)
	}
}

// expiry is when the session goes idle by itself if nothing touches it.
func (f *fixture) expiry() time.Time {
	f.m.mu.Lock()
	defer f.m.mu.Unlock()
	return f.m.touched.Add(Lease)
}

// publicState is the session as a screen sees it, less the clock's own
// figures and the sentence about the last call.
func (f *fixture) publicState() string {
	st := f.m.State()
	st.StopsAt, st.StopsIn, st.Message = nil, 0, ""
	b, _ := json.Marshal(st)
	layers, _ := json.Marshal(f.app.Stack.List())
	file, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
	return string(b) + string(layers) + string(file)
}

// Only a change of the calibration's state renews the lease (decision
// E6.12): every calibration call, in every state a session can be in,
// on time and late, nine minutes into the lease on the test clock. For
// each: the state changed if and only if the expiry moved (cal.keep,
// "keep going", renews by itself); and with the clock run on, the session
// is still lighting a moment before the time the last change set and idle
// at it.
//
// Under the race detector, the reduced matrix (see matrix): every call in
// one of the nine states, both ways, every state with at least three
// calls; the clock and reload transitions run in full.
func TestOnlyAChangeOfStateRenewsTheLease(t *testing.T) {
	type call struct {
		name string
		do   func(f *fixture, op Op) (State, error)
	}
	sw := Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"}
	calls := []call{
		{"aim", func(_ *fixture, op Op) (State, error) { return op.Aim(sw, AimOptions{}) }},
		{"aim at the target it has", func(f *fixture, op Op) (State, error) {
			st := f.m.State()
			if st.Target == nil {
				return op.Aim(eaveMid, AimOptions{})
			}
			return op.Aim(*st.Target, AimOptions{From: st.Origin})
		}},
		{"aim if idle", func(_ *fixture, op Op) (State, error) { return op.Aim(sw, AimOptions{IfIdle: true}) }},
		{"start", func(_ *fixture, op Op) (State, error) { return op.Start(nil) }},
		{"start elsewhere", func(_ *fixture, op Op) (State, error) { return op.Start(&sw) }},
		{"stop", func(_ *fixture, op Op) (State, error) { return op.Stop() }},
		{"keep going", func(_ *fixture, op Op) (State, error) { return op.Touch() }},
		{"nudge", func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 3) }},
		{"nudge by 0", func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 0) }},
		{"nudge past the bound", func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 100000) }},
		{"nudge side 1", func(_ *fixture, op Op) (State, error) { return op.Nudge(1, 3) }},
		{"set", func(_ *fixture, op Op) (State, error) { return op.Set(-1, 400) }},
		{"set light", func(_ *fixture, op Op) (State, error) { return op.SetLight(420) }},
		{"set the light it is on", func(f *fixture, op Op) (State, error) {
			st := f.m.State()
			if len(st.Cursors) == 0 {
				return op.SetLight(1)
			}
			return op.SetLight(st.Cursors[st.Side].Light)
		}},
		{"side 0", func(_ *fixture, op Op) (State, error) { return op.SetSide(0) }},
		{"side 1", func(_ *fixture, op Op) (State, error) { return op.SetSide(1) }},
		{"confirm", func(_ *fixture, op Op) (State, error) { return op.Confirm(ConfirmOptions{}) }},
		{"confirm gap", func(_ *fixture, op Op) (State, error) { return op.Confirm(ConfirmOptions{Length: "1.3 m"}) }},
		{"restore", func(_ *fixture, op Op) (State, error) { return op.Forget(nil) }},
		{"skip", func(_ *fixture, op Op) (State, error) { return op.Skip() }},
		{"dark", func(_ *fixture, op Op) (State, error) { return op.Dark() }},
		{"out", func(_ *fixture, op Op) (State, error) { return op.Out(false) }},
		{"works", func(_ *fixture, op Op) (State, error) { return op.Out(true) }},
		{"pass", func(_ *fixture, op Op) (State, error) { return op.Pass("shed-eave") }},
		{"back", func(_ *fixture, op Op) (State, error) { return op.Back() }},
		{"undo", func(_ *fixture, op Op) (State, error) { return op.Undo(UndoOptions{Confirm: true}) }},
		{"photo", func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{Scope: "everything"}) }},
		{"photo as it is", func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{}) }},
		{"photo, the strip", func(_ *fixture, op Op) (State, error) {
			return op.Photo(PhotoOptions{Scope: "strip", Run: "shed-eave"})
		}},
		{"photo off", func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{Off: true}) }},
	}
	states := map[string]func(f *fixture, op Op){
		"idle, nothing": func(*fixture, Op) {},
		"idle, aimed":   func(f *fixture, op Op) { f.ok(op.Aim(eaveMid, AimOptions{})) },
		"lighting a corner, a step saved": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Aim(eaveMid, AimOptions{}))
		},
		"lighting, at its bound": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Nudge(-1, 100000))
		},
		"a light out": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Out(false))
		},
		"a pass with one held": func(f *fixture, op Op) {
			f.ok(op.Start(nil))
			f.ok(op.Pass("shed-eave"))
			f.ok(op.Confirm(ConfirmOptions{}))
		},
		"a gap": func(f *fixture, op Op) { f.ok(op.Start(&gate)) },
		"photo mode on the strip": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Photo(PhotoOptions{Scope: "strip", Run: "shed-eave"}))
		},
		"stopped": func(f *fixture, op Op) {
			f.ok(op.Start(&eaveMid))
			f.ok(op.Stop())
		},
	}
	run := matrix(slices.Sorted(maps.Keys(states)), len(calls))
	for name, setup := range states {
		for _, ci := range run[name] {
			c := calls[ci]
			for _, late := range []bool{false, true} {
				f := newFixture(t, exampleDir+"/data", nil)
				f.m.SetClock(f.clock.Now)
				setup(f, f.m.As(screenA))
				f.clock.Advance(9 * time.Minute)
				before, expiry, whole := f.publicState(), f.expiry(), f.dump()
				op := f.m.As(screenB)
				if late {
					op = f.m.As(Call{By: screenB.By, Check: func() error { return errLate }})
				}
				_, err := c.do(f, op)
				changed, moved := f.publicState() != before, !f.expiry().Equal(expiry)
				what := fmt.Sprintf("%s, %s (late %v, err %v)", name, c.name, late, err)
				switch {
				case late && err == nil:
					t.Errorf("%s: a late call answered", what)
				case c.name == "keep going" && err == nil:
					if !moved {
						t.Errorf("%s: keep going didn't renew", what)
					}
				case changed != moved:
					t.Errorf("%s: state changed %v, expiry moved %v", what, changed, moved)
				}
				// A refusal, a late call or a no-op leaves the whole session as
				// it was: every field, and the config generation it holds.
				if (err != nil || !changed && c.name != "keep going") && f.dump() != whole {
					t.Errorf("%s: the session changed\n%s\nto\n%s", what, whole, f.dump())
				}
				// Run the clock on to the time the last change set.
				want := f.expiry()
				if !f.m.State().Lighting {
					continue
				}
				f.clock.Advance(want.Sub(f.clock.Now()) - time.Second)
				if err := f.m.Keep(); err != nil {
					t.Fatal(err)
				}
				if !f.m.State().Lighting {
					t.Errorf("%s: idle before its time", what)
				}
				f.clock.Advance(time.Second)
				if err := f.m.Keep(); err != nil {
					t.Fatal(err)
				}
				if f.m.State().Lighting {
					t.Errorf("%s: still lighting at its time", what)
				}
			}
		}
	}

	// A no-op that spans a transition the clock or another writer makes is
	// not a touch: the transition is the tick's (or the writer's), never
	// the call's. Each no-op runs while, inside its own deadline check,
	// the save flash ends, the lease runs out, or anchors.yaml is changed
	// and reloaded underneath; its expiry stays what the last change set,
	// and the session goes idle then.
	noops := []call{
		{"side 0", func(_ *fixture, op Op) (State, error) { return op.SetSide(0) }},
		{"nudge by 0", func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 0) }},
		{"set the light it is on", func(f *fixture, op Op) (State, error) {
			st := f.m.State()
			return op.SetLight(st.Cursors[st.Side].Light)
		}},
		{"start", func(_ *fixture, op Op) (State, error) { return op.Start(nil) }},
		{"aim at the target it has", func(f *fixture, op Op) (State, error) {
			st := f.m.State()
			return op.Aim(*st.Target, AimOptions{From: st.Origin})
		}},
		{"photo off with none on", func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{Off: true}) }},
		{"aim if idle", func(_ *fixture, op Op) (State, error) { return op.Aim(sw, AimOptions{IfIdle: true}) }},
	}
	transitions := map[string]func(f *fixture) func() error{
		// The reviewer's case: a point saved, its flash showing, and the
		// call's checks cross the flash's end, a millisecond each.
		"the flash ends": func(f *fixture) func() error {
			f.m.mu.Lock()
			until := f.m.flash.until
			f.m.mu.Unlock()
			f.clock.Advance(until.Sub(f.clock.Now()) - time.Millisecond)
			return func() error { f.clock.Advance(time.Millisecond); return nil }
		},
		"the lease runs out": func(f *fixture) func() error {
			f.clock.Advance(f.expiry().Sub(f.clock.Now()) - time.Millisecond)
			return func() error { f.clock.Advance(time.Millisecond); return nil }
		},
		"anchors.yaml changes underneath": func(f *fixture) func() error {
			f.clock.Advance(time.Minute)
			once := false
			return func() error {
				if !once {
					once = true
					b, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
					changed := strings.Replace(string(b), "offset: 186,", "offset: 190,", 1)
					if _, err := f.app.WriteDataConfig(config.AnchorsFileName, []byte(changed)); err != nil {
						f.t.Fatal(err)
					}
				}
				return nil
			}
		},
	}
	// And a reload by another writer just before the call, which marks
	// the light the session is on as out: the target is resolved again
	// (its cursor now on a dark light) before the call, and that is not the
	// call's either.
	transitions["the light it is on recorded out, by another writer"] = func(f *fixture) func() error {
		f.clock.Advance(time.Minute)
		st := f.m.State()
		c := st.Cursors[st.Side]
		b, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
		r, _ := findRun(f.app.Current().Layout, c.Run)
		more := fmt.Sprintf("dead:\n  - { run: %s, offsets: [%d, %d], pixels: %d }\n", c.Run, c.Light-1, c.Light-1, configLights(r))
		if _, err := f.app.WriteDataConfig(config.AnchorsFileName, append(b, more...)); err != nil {
			f.t.Fatal(err)
		}
		return nil
	}
	for name, transition := range transitions {
		for _, c := range noops {
			f := newFixture(t, exampleDir+"/data", nil)
			f.m.SetClock(f.clock.Now)
			op := f.m.As(screenA)
			f.ok(op.Start(&eaveMid))
			f.ok(op.Confirm(ConfirmOptions{})) // the last change: a save, with its flash
			if f.m.State().Target == nil {
				t.Fatalf("%s: the walk ended", name)
			}
			deadline := f.expiry()
			check := transition(f)
			_, err := c.do(f, f.m.As(Call{By: screenB.By, Check: check}))
			what := fmt.Sprintf("%s, %s (err %v)", name, c.name, err)
			if got := f.expiry(); !got.Equal(deadline) {
				t.Errorf("%s: the expiry moved by %v", what, got.Sub(deadline))
			}
			if now := f.clock.Now(); now.Before(deadline) {
				f.clock.Advance(deadline.Sub(now))
			}
			if err := f.m.Keep(); err != nil {
				t.Fatal(err)
			}
			if f.m.State().Lighting {
				t.Errorf("%s: still lighting at the last change's time", what)
			}
		}
	}
}

// dump is the whole session, every field, and the config generation it
// holds: what a no-op, a refusal or a late call must leave as it was.
func (f *fixture) dump() string {
	m := f.m
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.save()
	return fmt.Sprintf("gen=%d reloaded=%v wide=%v %s touched=%v message=%q checks=%v done=%+v n=%d steps=%v",
		m.view.Gen, m.reloaded.Load(), s.wide, m.fingerprint(), s.touched, s.message, s.checks, s.done, s.doneN, s.steps)
}

// A no-op never undoes a reload it did not make (review 5, R8): another
// writer saves the point the session is on at a new light, and before
// anything reads the session a screen's no-op arrives. The cursor follows
// the reload, the expiry stays, and a confirm saves the new light, not
// the superseded one. The same with the reload during the call.
func TestANoOpNeverUndoesAReload(t *testing.T) {
	sw := Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"}
	noops := map[string]func(op Op) (State, error){
		"side 0":                 func(op Op) (State, error) { return op.SetSide(0) },
		"start":                  func(op Op) (State, error) { return op.Start(nil) },
		"photo off with none on": func(op Op) (State, error) { return op.Photo(PhotoOptions{Off: true}) },
		"aim if idle":            func(op Op) (State, error) { return op.Aim(eaveMid, AimOptions{IfIdle: true}) },
	}
	for _, during := range []bool{false, true} {
		for name, noop := range noops {
			what := fmt.Sprintf("%s (reload during the call %v)", name, during)
			f := newFixture(t, exampleDir+"/data", nil)
			f.m.SetClock(f.clock.Now)
			f.ok(f.m.As(screenA).Start(&sw))
			if c := f.m.State().Cursors[0]; c.Index != 186 || c.Moved {
				t.Fatalf("shed-sw at %d", c.Index)
			}
			f.clock.Advance(time.Minute)
			deadline := f.expiry()
			reload := func() {
				b, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
				moved := strings.Replace(string(b), "offset: 186,", "offset: 196,", 1)
				if _, err := f.app.WriteDataConfig(config.AnchorsFileName, []byte(moved)); err != nil {
					t.Fatal(err)
				}
			}
			call := Call{By: screenB.By}
			if during {
				once := false
				call.Check = func() error {
					if !once {
						once = true
						reload()
					}
					return nil
				}
			} else {
				reload() // nothing reads the session before the no-op
			}
			st, err := noop(f.m.As(call))
			if err != nil {
				t.Fatalf("%s: %v", what, err)
			}
			if st.Changed || !f.expiry().Equal(deadline) {
				t.Errorf("%s: changed %v, expiry moved %v", what, st.Changed, f.expiry().Sub(deadline))
			}
			if c := f.m.State().Cursors[0]; c.Index != 196 {
				t.Errorf("%s: the cursor is at %d, the reload put it at 196", what, c.Index)
			}
			if err := f.m.Keep(); err != nil {
				t.Fatal(err)
			}
			f.ok(f.m.As(screenA).Confirm(ConfirmOptions{}))
			if !strings.Contains(f.file(), "node: shed-sw, offset: 196,") {
				t.Errorf("%s: a confirm saved\n%s", what, f.file())
			}
		}
	}
}
