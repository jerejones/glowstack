// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

var (
	eaveMid = Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-eave-mid"}
	gate    = Target{Kind: KindGap, From: "gate-w", To: "gate-e"}
	screenA = Call{By: journal.Screen("s1", "Phone 1")}
	screenB = Call{By: journal.Screen("s2", "Laptop")}
)

// dark reports whether every light of the frame is black.
func (f *fixture) dark() bool {
	for _, p := range f.pix {
		if p.R > 1e-6 || p.G > 1e-6 || p.B > 1e-6 || p.W > 1e-6 {
			return false
		}
	}
	return true
}

func (f *fixture) atZero() {
	f.t.Helper()
	if _, err := f.app.Stack.Push(journal.API, stack.Layer{Owner: stack.OwnerAPI, Target: "everything", Effect: "solid",
		Params: map[string]any{"color": "#ff8000", "fade_in": "0s"}}); err != nil {
		f.t.Fatal(err)
	}
	if err := f.app.SetMaster(journal.API, 0); err != nil {
		f.t.Fatal(err)
	}
	f.frame()
	if !f.dark() {
		f.t.Fatal("the house isn't dark at 0%")
	}
}

// With every dimmer at 0%, calibration's own light still shows: the
// ruler, the flash after a save, a gap's two lights and the photo blocks,
// at their own brightness. Aimed and idle it lights nothing; stopped, the
// house is dark again. Only the strip being measured lights.
func TestItsLightIsOutsideTheDimmers(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	f.atZero()
	op := f.m.As(screenA)

	st := f.ok(op.Aim(eaveMid, AimOptions{}))
	f.frame()
	if st.Lighting || !f.dark() {
		t.Fatal("aimed and idle, yet something lit")
	}
	st = f.ok(op.Start(nil))
	f.frame()
	at := st.Cursors[0].Index
	if !same(f.px("shed", at), colFocus) || !same(f.px("shed", at+1), colAfter) || !same(f.px("shed", at-1), colBefore) {
		t.Errorf("ruler at 0%%: %v %v %v", f.px("shed", at-1), f.px("shed", at), f.px("shed", at+1))
	}
	if !same(f.px("shed", 550), color.Color{}) || !same(f.px("yard", 10), color.Color{}) {
		t.Errorf("another strip lit: tower %v, yard %v", f.px("shed", 550), f.px("yard", 10))
	}

	// The flash after a save: the lights around the saved one white.
	f.ok(op.Confirm(ConfirmOptions{}))
	f.frame()
	if !same(f.px("shed", at+2), colFocus) || !same(f.px("shed", at-2), colFocus) {
		t.Errorf("no flash at 0%%: %v %v", f.px("shed", at-2), f.px("shed", at+2))
	}
	f.clock.Advance(time.Second)
	f.m.SetClock(f.clock.Now)
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}

	// A gap: green on the config's first point, pink on the other.
	st = f.ok(op.Aim(gate, AimOptions{}))
	f.frame()
	if !same(f.px("yard", st.Gap.From.LitIndex), colGapA) || !same(f.px("yard", st.Gap.To.LitIndex), colGapB) {
		t.Errorf("gap lights at 0%%: %v %v", f.px("yard", st.Gap.From.LitIndex), f.px("yard", st.Gap.To.LitIndex))
	}

	// Wall photo mode at 40% of full, whatever the dimmers are set to.
	st = f.ok(op.Photo(PhotoOptions{Scope: "everything"}))
	f.frame()
	want := colBlockA.Scale(0.4)
	if got := f.px("shed", 1); math.Abs(float64(got.R-want.R)) > 1e-4 || got.R == 0 {
		t.Errorf("photo block at 0%%: %v, want %v", got, want)
	}
	if st.Photo == nil || st.Photo.Bright != photoBright || len(st.Photo.Strips) == 0 {
		t.Errorf("photo state = %+v", st.Photo)
	}
	f.ok(op.Photo(PhotoOptions{Off: true}))
	st = f.ok(op.Stop())
	f.frame()
	if st.Lighting || !f.dark() || len(f.app.Stack.ByOwner(stack.OwnerCalibration)) != 0 {
		t.Errorf("stopped, yet lighting %v, dark %v", st.Lighting, f.dark())
	}
}

// Ten minutes after the last touch on any screen, the session goes back
// to idle by itself; the time left is reported, and a touch starts it
// again. The target is kept.
func TestItStopsByItself(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	f.m.SetClock(f.clock.Now)
	st := f.ok(f.m.As(screenA).Start(&eaveMid))
	if st.StopsIn != Lease.Seconds() {
		t.Errorf("stops in %v", st.StopsIn)
	}
	f.clock.Advance(Lease - time.Second)
	f.ok(f.m.As(screenB).Touch())
	f.clock.Advance(Lease - time.Second)
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	if st := f.m.State(); !st.Lighting || st.StopsIn != 1 {
		t.Fatalf("after a touch: lighting %v, stops in %v", st.Lighting, st.StopsIn)
	}
	f.clock.Advance(time.Second)
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	st = f.m.State()
	if st.Lighting || len(f.app.Stack.ByOwner(stack.OwnerCalibration)) != 0 || st.Target == nil || st.Done == nil {
		t.Errorf("after the lease: %+v", st)
	}
}

// The walk is never longer than the nearest-neighbor tour from the same
// first point, on random points and on the large site.
func TestTheWalkIsNoLongerThanNearestNeighbor(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 20 {
		var pts []WalkStep
		for range 120 {
			pts = append(pts, WalkStep{At: &Position{X: rng.Float64() * 40, Y: rng.Float64() * 30, Z: rng.Float64() * 5}})
		}
		walk, nn := walkLength(tour(pts)), walkLength(nearestNeighbor(pts))
		if walk > nn+1e-9 {
			t.Fatalf("walk %.2f m, nearest neighbor %.2f m", walk, nn)
		}
	}
	f := newLarge(t)
	st := f.m.State()
	if len(st.Walk) == 0 {
		t.Fatal("the large site has nothing to walk")
	}
	var placed []WalkStep
	for _, p := range f.m.walkPoints() {
		if p.At != nil {
			placed = append(placed, p)
		}
	}
	if walk, nn := walkLength(st.Walk), walkLength(nearestNeighbor(placed)); walk > nn+1e-9 {
		t.Errorf("large site: walk %.2f m, nearest neighbor %.2f m", walk, nn)
	}
	for i, s := range st.Walk[:len(st.Walk)-1] {
		if s.At != nil && st.Walk[i+1].At != nil && (s.Next == nil || s.Next.Meters <= 0) {
			t.Errorf("step %d has no way to the next: %+v", i, s.Next)
		}
	}
}

// A skipped step comes round once more after the rest; skipped again it is
// left to do. Undo takes back a skip.
func TestSkippedStepsComeRoundOnce(t *testing.T) {
	f := newLarge(t)
	op := f.m.As(screenA)
	st := f.ok(op.Start(nil))
	first := *st.Target
	if !sameTarget(first, st.Walk[0].Target) {
		t.Fatalf("start is %v, the walk begins at %v", first, st.Walk[0].Target)
	}
	st = f.ok(op.Skip())
	if sameTarget(*st.Target, first) || !sameTarget(st.Walk[len(st.Walk)-1].Target, first) || st.Walk[len(st.Walk)-1].Skipped != 1 {
		t.Fatalf("after a skip: target %v, last %v", st.Target, st.Walk[len(st.Walk)-1])
	}
	st = f.ok(op.Undo(UndoOptions{}))
	if !sameTarget(*st.Target, first) || st.Walk[0].Skipped != 0 {
		t.Fatalf("undo of a skip: target %v", st.Target)
	}
	f.ok(op.Skip())
	f.ok(op.Aim(first, AimOptions{}))
	st = f.ok(op.Skip())
	if len(st.Left) != 1 || !sameTarget(st.Left[0].Target, first) {
		t.Errorf("skipped twice: left %v", st.Left)
	}
}

// The pass's state machine. After every transition: the saved file, the
// held points, the ruler's target, the lights and Undo.
func TestMeasureAllAgain(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	f.m.SetClock(f.clock.Now)
	op := f.m.As(screenA)
	body := func(s string) string {
		var out []string
		for _, line := range strings.Split(s, "\n") {
			if !strings.HasPrefix(line, "#") {
				out = append(out, line)
			}
		}
		return strings.Join(out, "\n")
	}
	saved := body(f.file())
	unchanged := func(when string) {
		t.Helper()
		if body(f.file()) != saved {
			t.Fatalf("%s: anchors.yaml was written:\n%s", when, f.file())
		}
	}
	st := f.ok(op.Pass("shed-eave"))
	if st.Pass == nil || len(st.Pass.Corners) != 3 || st.Target.Node != "shed-sw" {
		t.Fatalf("pass = %+v, target %v", st.Pass, st.Target)
	}
	// Corner 1 may go anywhere from light 1 to the last but two: room is
	// kept for the two corners after it.
	if c := st.Cursors[0]; c.Lo.Light != 1 || c.Hi.Light != 480 || c.Hi.By != "room" || c.Hi.Room != 2 {
		t.Fatalf("corner 1's bounds: %+v %+v", c.Lo, c.Hi)
	}
	f.ok(op.Start(nil))
	// The strip has shifted by 10: corner 1 belongs at 197, past nothing.
	st = f.ok(op.SetLight(197))
	st = f.ok(op.Confirm(ConfirmOptions{}))
	unchanged("one corner held")
	if st.Target.Node != "shed-nw" || st.Done.Saved || st.Pass.Corners[0].State != "held" || st.Undo != "" {
		t.Fatalf("after corner 1: target %v, done %+v, undo %q", st.Target, st.Done, st.Undo)
	}
	if c := st.Cursors[0]; c.Lo.Light != 198 || c.Lo.By != "held" {
		t.Fatalf("corner 2 is held by the pass's corner 1: %+v", c.Lo)
	}
	f.frame()
	if !same(f.px("shed", 196), colHeld) {
		t.Errorf("the held corner isn't lit as held: %v", f.px("shed", 196))
	}
	// Back takes back the held corner 1; confirm it again.
	st = f.ok(op.Back())
	if st.Target.Node != "shed-sw" || st.Cursors[0].Light != 197 || st.Pass.Corners[0].State != "to_do" {
		t.Fatalf("back: %v %+v", st.Target, st.Pass.Corners[0])
	}
	f.ok(op.Confirm(ConfirmOptions{}))
	// The lease runs out: idle, and the pass is kept.
	f.clock.Advance(Lease)
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	if st := f.m.State(); st.Lighting || st.Pass == nil || st.Pass.Corners[0].Light != 197 {
		t.Fatalf("after the lease: %+v", st.Pass)
	}
	unchanged("after the lease")
	st = f.ok(op.Start(nil))
	if st.Target.Node != "shed-nw" {
		t.Fatalf("start goes on with the pass at %v", st.Target)
	}
	// Another strip, and this strip's end, wait for the pass.
	if _, err := op.Aim(gate, AimOptions{}); !isCode(err, "pass_pending") {
		t.Errorf("aim elsewhere: %v", err)
	}
	if _, err := op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}, AimOptions{}); !isCode(err, "pass_pending") {
		t.Errorf("aim at its end: %v", err)
	}
	f.ok(op.SetLight(316))
	f.ok(op.Confirm(ConfirmOptions{}))
	unchanged("two held")
	// Corner 3 skipped: its estimate still lies past 316, so it keeps it,
	// and the pass is saved as one step.
	st = f.ok(op.Skip())
	if st.Pass != nil || !st.Done.Saved || st.Undo == "" {
		t.Fatalf("after the last corner: pass %+v, done %+v", st.Pass, st.Done)
	}
	if !strings.Contains(f.file(), "node: shed-sw, offset: 196,") || !strings.Contains(f.file(), "node: shed-nw, offset: 315,") {
		t.Fatalf("anchors.yaml after the pass:\n%s", f.file())
	}
	// Undo puts every old measurement back.
	f.ok(op.Undo(UndoOptions{}))
	unchanged("undo of the pass")

	// A skipped corner that no longer fits: nothing is saved until it is
	// measured.
	f.ok(op.Pass("shed-eave"))
	f.ok(op.SetLight(310))
	f.ok(op.Confirm(ConfirmOptions{})) // corner 1 past corner 2's old 306
	f.ok(op.Skip())                    // corner 2
	st = f.ok(op.Confirm(ConfirmOptions{}))
	unchanged("an unresolved corner")
	if st.Pass == nil || len(st.Pass.Unresolved) != 1 || st.Target.Node != "shed-nw" {
		t.Fatalf("unresolved: %+v at %v", st.Pass, st.Target)
	}
	f.ok(op.SetLight(320))
	st = f.ok(op.Confirm(ConfirmOptions{}))
	if st.Pass != nil || !strings.Contains(f.file(), "node: shed-nw, offset: 319,") {
		t.Fatalf("after measuring it:\n%s", f.file())
	}
	f.ok(op.Undo(UndoOptions{}))
	unchanged("undo")

	// The X and "the whole strip is dark" drop a pass and keep every old
	// measurement.
	f.ok(op.Pass("shed-eave"))
	f.ok(op.Confirm(ConfirmOptions{}))
	st = f.ok(op.Stop())
	if st.Pass != nil {
		t.Fatal("the X kept the pass")
	}
	f.ok(op.Pass("shed-eave"))
	f.ok(op.Confirm(ConfirmOptions{}))
	st = f.ok(op.Dark())
	if st.Pass != nil || st.Target != nil {
		t.Fatalf("dark: pass %+v, target %v", st.Pass, st.Target)
	}
	unchanged("the X and dark")
}

func isCode(err error, code string) bool {
	e, ok := err.(*Error)
	return ok && e.Code == code
}

// One corner measured alone stops one light short of its measured
// neighbors, with the reason.
func TestBoundsComeFromNeighbors(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	op := f.m.As(screenA)
	st := f.ok(op.Aim(eaveMid, AimOptions{}))
	c := st.Cursors[0]
	if c.Lo.Light != 307 || c.Lo.Node != "shed-nw" || c.Hi.Light != 482 || c.Hi.By != "end" {
		t.Errorf("eave mid: %+v %+v", c.Lo, c.Hi)
	}
	// The far end: from just past the last measured corner, with room for
	// the estimated one after it, to the config's last light.
	st = f.ok(op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}, AimOptions{From: "progress"}))
	c = st.Cursors[0]
	if c.Lo.Light != 308 || c.Lo.By != "corner" || c.Hi.Light != 482 || c.Hi.By != "config_end" || !strings.Contains(c.Hi.Reason, "482 is the last light") {
		t.Errorf("end: %+v %+v", c.Lo, c.Hi)
	}
	st = f.ok(op.SetLight(100))
	if st.Cursors[0].Light != 308 {
		t.Errorf("end went below its stop to %d", st.Cursors[0].Light)
	}
}

// Shortening a strip: the measured corners stay, the lights past the new
// end leave the strip, and its estimates are worked out again. On a strip
// on two outputs, the second output is the one with dark lights.
func TestShorteningAStrip(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	op := f.m.As(screenA)
	sw, nw := f.anchor("shed-eave", "shed-sw"), f.anchor("shed-eave", "shed-nw")
	f.ok(op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}, AimOptions{From: "progress"}))
	f.ok(op.SetLight(470))
	st := f.ok(op.Confirm(ConfirmOptions{}))
	r, _ := findRun(f.app.Current().Layout, "shed-eave")
	if r.Count != 470 || f.anchor("shed-eave", "shed-sw").Index != sw.Index || f.anchor("shed-eave", "shed-nw").Index != nw.Index {
		t.Fatalf("after the end: %d lights, sw %d nw %d", r.Count, f.anchor("shed-eave", "shed-sw").Index, f.anchor("shed-eave", "shed-nw").Index)
	}
	if mid := f.anchor("shed-eave", "shed-eave-mid"); mid.Index <= nw.Index || mid.Index >= 469 {
		t.Errorf("the estimate after the last measured corner: %d", mid.Index)
	}
	if a, _ := f.app.Current().Layout.Area("run:shed-eave"); len(a.Pixels) != 470 {
		t.Errorf("the strip's place has %d lights", len(a.Pixels))
	}
	if st.Done == nil || !strings.Contains(st.Done.Text, "ends at light 470") {
		t.Errorf("done = %+v", st.Done)
	}

	g := newLarge(t)
	gop := g.m.As(screenA)
	g.ok(gop.Aim(Target{Kind: KindEnd, Run: "west-fence-stretch", End: EndLast}, AimOptions{From: "progress"}))
	g.ok(gop.SetLight(1700))
	g.ok(gop.Confirm(ConfirmOptions{}))
	l := g.app.Current().Layout
	wr, _ := findRun(l, "west-fence-stretch")
	out4 := wr.Config.Outputs[1]
	if wr.Count != 1700 || wr.Last >= wr.First+1803-1 {
		t.Fatalf("west fence: %d lights, last %d", wr.Count, wr.Last)
	}
	for _, o := range g.app.Current().Config.Controllers {
		for _, out := range o.Outputs {
			if out.Number == out4 && o.ID == l.Controllers[wr.Controller].ID && wr.Last < out.Start {
				t.Errorf("the end fell before the second output")
			}
		}
	}
}

// A gap is measured between the two points the config names: here a
// strip's end each side, at the outer edge of its end light. A length
// between the two lit lights' centers is converted. With an end light
// recorded as out, the nearest that works is lit, and the length still
// comes out right. A measured gap can be measured again, put back to the
// config's figure, and Undo restores the value and where it came from.
func TestGapsByTheirRealEnds(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	op := f.m.As(screenA)
	st := f.ok(op.Aim(gate, AimOptions{}))
	g := st.Gap
	l := f.app.Current().Layout
	fw, _ := findRun(l, "fence-west")
	cell := fw.Length / float64(fw.Count)
	if g.From.Measure != "edge" || g.To.Measure != "edge" || g.From.Run != "fence-west" || g.To.Run != "fence-east" ||
		math.Abs(g.From.Correction-cell/2) > 1e-6 || g.Config != 1.2 || g.Source != "config" {
		t.Fatalf("gap = %+v", g)
	}
	// 1.3 m between the outer edges is stored as 1.3 m; between the two
	// lit lights' centers it is a cell less.
	f.ok(op.Confirm(ConfirmOptions{Length: "1.3 m"}))
	if gp := gapOf(f.m.State(), gate); gp.Length != 1.3 || gp.Source != "measured" {
		t.Fatalf("saved: %+v", gp)
	}
	f.ok(op.Aim(gate, AimOptions{From: "progress"}))
	between := 1.3 + g.From.Correction + g.To.Correction
	f.ok(op.Confirm(ConfirmOptions{Length: formatMeters(between), Between: "lights"}))
	if gp := gapOf(f.m.State(), gate); math.Abs(gp.Length-1.3) > 1e-6 {
		t.Fatalf("converted: %+v", gp)
	}
	// Put the config's back, then Undo: the measured value and its source.
	f.ok(op.Forget(&gate))
	if gp := gapOf(f.m.State(), gate); gp.Source != "config" || gp.Length != 1.2 {
		t.Fatalf("config's again: %+v", gp)
	}
	f.ok(op.Undo(UndoOptions{}))
	if gp := gapOf(f.m.State(), gate); gp.Source != "measured" || math.Abs(gp.Length-1.3) > 1e-6 {
		t.Fatalf("undo: %+v", gp)
	}

	// fence-west's last light recorded as out: the green light is one in.
	f.ok(op.Aim(Target{Kind: KindEnd, Run: "fence-west", End: EndLast}, AimOptions{}))
	f.ok(op.Out(false))
	st = f.ok(op.Aim(gate, AimOptions{}))
	if g := st.Gap.From; g.In != 1 || g.Lit != g.Light-1 || math.Abs(g.Correction-1.5*cell) > 1e-6 {
		t.Fatalf("with its end light out: %+v", g)
	}
}

func gapOf(st State, t Target) GapProgress {
	for _, g := range st.Gaps {
		if sameTarget(g.Target, t) {
			return g
		}
	}
	return GapProgress{}
}

// A gap whose point is a corner inside a strip lights that corner's
// light, measured at its center: never the strip's last light.
func TestAGapThatEndsInsideAStrip(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", func(dir string) {
		p := filepath.Join(dir, config.LayoutFileName)
		b, _ := os.ReadFile(p)
		s := strings.Replace(string(b), "edges:\n", "edges:\n  - { kind: gap, from: shed-nw, to: porch-w, length: 3 m }\n", 1)
		_ = os.WriteFile(p, []byte(s), 0o644)
	})
	st := f.ok(f.m.As(screenA).Aim(Target{Kind: KindGap, From: "shed-nw", To: "porch-w"}, AimOptions{}))
	g := st.Gap
	nw := f.anchor("shed-eave", "shed-nw")
	if g.From.Measure != "center" || g.From.Index != nw.Index || g.From.Correction != 0 || g.To.Measure != "edge" {
		t.Fatalf("gap = %+v", g)
	}
	if !strings.Contains(g.Instruction, "center of the green light") {
		t.Errorf("instruction %q", g.Instruction)
	}
}

// Undo takes back the session's last step whoever made it, a light
// recorded as out included; a measurement changed since asks first.
func TestUndoIsTheSessions(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	a, b := f.m.As(screenA), f.m.As(screenB)
	saved := f.file()
	f.ok(a.Aim(eaveMid, AimOptions{}))
	f.ok(a.Out(false))
	if st := f.m.State(); !st.Cursors[0].Dead || st.Undo == "" {
		t.Fatalf("out: %+v", st.Cursors[0])
	}
	f.ok(b.Undo(UndoOptions{}))
	if f.file() != saved && strings.Contains(f.file(), "dead") {
		t.Fatalf("undo of the light out:\n%s", f.file())
	}
	f.ok(a.Aim(eaveMid, AimOptions{}))
	f.ok(a.SetLight(400))
	f.ok(a.Confirm(ConfirmOptions{}))
	// The command line measures it again behind the session's back.
	if _, err := f.m.Select(eaveMid); err != nil {
		t.Fatal(err)
	}
	f.ok(f.m.Set(-1, 410))
	f.ok(f.m.Confirm(ConfirmOptions{}))
	f.m.steps = f.m.steps[:len(f.m.steps)-1] // as if made elsewhere
	if _, err := b.Undo(UndoOptions{}); !isCode(err, "needs_confirm") {
		t.Fatalf("undo over another change: %v", err)
	}
	f.ok(b.Undo(UndoOptions{Confirm: true}))
	if strings.Contains(f.file(), "shed-eave-mid") {
		t.Errorf("after a confirmed undo:\n%s", f.file())
	}
}
