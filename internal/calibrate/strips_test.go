// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// edit replaces old with new in the config file name, failing if old
// isn't there.
func edit(t *testing.T, dir, name string, pairs ...string) {
	t.Helper()
	p := filepath.Join(dir, name)
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	for i := 0; i < len(pairs); i += 2 {
		if !strings.Contains(s, pairs[i]) {
			t.Fatalf("%s has no %q", name, pairs[i])
		}
		s = strings.Replace(s, pairs[i], pairs[i+1], 1)
	}
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

// splitEave moves the eave's last 182 LEDs onto a new output 3, after the
// tower: offsets 0–299 are shed:0–299 and 300–481 are shed:420–601.
func splitEave(t *testing.T) func(string) {
	return func(dir string) {
		edit(t, dir, "controllers.yaml",
			"count: 484,", "count: 300,",
			"# tower\n", "# tower\n      - { output: 3, count: 184 }\n")
		edit(t, dir, "layout.yaml",
			"output: 1\n    leds: [0, 481]", "outputs: [1, { output: 3, leds: [0, 181] }]",
			"output: 1, leds: [482, 483]", "output: 3, leds: [182, 183]")
	}
}

func writeAnchors(t *testing.T, body string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "anchors.yaml"), []byte(Header+body), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

// confirmGate saves an edit that has nothing to do with the eave.
func (f *fixture) confirmGate() {
	f.t.Helper()
	f.ok(f.m.Wide(cli).Select(gate))
	f.ok(f.m.Wide(cli).Confirm(ConfirmOptions{Length: "4 ft"}))
	if !strings.Contains(f.file(), "from: gate-w, to: gate-e") {
		f.t.Fatalf("gate not saved:\n%s", f.file())
	}
}

// A strip over two outputs keeps its anchors, ends and dead range, in
// run offsets, when another strip's anchor is saved.
func TestSaveKeepsAStripOverTwoOutputs(t *testing.T) {
	t.Parallel()
	lines := []string{
		"  - { run: shed-eave, node: shed-sw, offset: 186, pixels: 482, source: measured }\n",
		"  - { run: shed-eave, node: shed-nw, offset: 305, pixels: 482, source: measured }\n",
		"  - { run: shed-eave, first: 1, last: 480, pixels: 482 }\n",
		"  - { run: shed-eave, offsets: [298, 302], pixels: 482 }\n",
	}
	data := writeAnchors(t, "schema: 1\nanchors:\n"+lines[0]+lines[1]+"ends:\n"+lines[2]+"dead:\n"+lines[3])
	f := newFixture(t, data, splitEave(t))
	if a := f.anchor("shed-eave", "shed-nw"); a.Controller != 0 || a.Index != 425 {
		t.Fatalf("shed-nw at %+v, want shed:425", a)
	}
	f.confirmGate()
	for _, line := range lines {
		if !strings.Contains(f.file(), line) {
			t.Errorf("lost %q:\n%s", line, f.file())
		}
	}
	f.start()
	if a := f.anchor("shed-eave", "shed-nw"); a.Index != 425 {
		t.Errorf("reloaded shed-nw at %d, want 425", a.Index)
	}
}

// A strip of one reversed output keeps its anchors where they are when
// another strip's anchor is saved, rather than mirroring them.
func TestSaveKeepsAReversedStrip(t *testing.T) {
	t.Parallel()
	// Its offsets count from shed:481: shed-sw at offset 186 is shed:295.
	line := "  - { run: shed-eave, node: shed-sw, offset: 186, pixels: 482, source: measured }\n"
	f := newFixture(t, writeAnchors(t, "schema: 1\nanchors:\n"+line), func(dir string) {
		edit(t, dir, "layout.yaml",
			"output: 1\n    leds: [0, 481]", "outputs: [{ output: 1, leds: [0, 481], reverse: true }]")
	})
	if a := f.anchor("shed-eave", "shed-sw"); a.Index != 295 {
		t.Fatalf("shed-sw at %d, want 295", a.Index)
	}
	f.confirmGate()
	if !strings.Contains(f.file(), line) {
		t.Errorf("shed-sw moved:\n%s", f.file())
	}
	f.start()
	if a := f.anchor("shed-eave", "shed-sw"); a.Index != 295 {
		t.Errorf("reloaded shed-sw at %d, want 295", a.Index)
	}
}

// A strip over two outputs can be lit: the ruler lights its anchor's
// pixel on the second output and walks back across onto the first.
func TestLightAStripOverTwoOutputs(t *testing.T) {
	t.Parallel()
	f := newFixture(t, "", splitEave(t))
	l := f.app.Current().Layout
	r, err := findRun(l, "shed-eave")
	if err != nil {
		t.Fatal(err)
	}
	if !canLight(l, r) {
		t.Fatal("can't light shed-eave")
	}
	op := f.m.As(screenA)
	f.ok(op.Aim(Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-nw"}, AimOptions{}))
	st := f.ok(op.Start(nil))
	f.frame()
	if c := st.Cursors[0]; c.Controller != "shed" || c.Index != 425 {
		t.Fatalf("cursor %+v, want shed:425", c)
	}
	if !same(f.px("shed", 425), colFocus) || !same(f.px("shed", 426), colAfter) || !same(f.px("shed", 424), colBefore) {
		t.Errorf("ruler: %v %v %v", f.px("shed", 424), f.px("shed", 425), f.px("shed", 426))
	}
	// Six back: offset 299, the last LED of output 1.
	st = f.ok(op.Nudge(-1, -6))
	f.frame()
	if c := st.Cursors[0]; c.Index != 299 {
		t.Fatalf("cursor at %d, want 299", c.Index)
	}
	if !same(f.px("shed", 299), colFocus) || !same(f.px("shed", 298), colBefore) {
		t.Errorf("across outputs: %v %v", f.px("shed", 298), f.px("shed", 299))
	}
}

// Selecting a corner after calibrating an end on a multi-output strip must
// not clamp the corner onto the end's output (bounds.go reads t, not the
// previous m.target).
func TestCornerAfterEndOnTwoOutputs(t *testing.T) {
	t.Parallel()
	f := newFixture(t, "", splitEave(t))
	op := f.m.As(screenA)
	f.ok(op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndFirst}, AimOptions{}))
	f.ok(op.Confirm(ConfirmOptions{}))
	f.ok(op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}, AimOptions{}))
	f.ok(op.Confirm(ConfirmOptions{}))
	st := f.ok(op.Aim(Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"}, AimOptions{}))
	c := st.Cursors[0]
	if c.Controller != "shed" || c.Index >= 300 || c.Light >= 300 {
		t.Fatalf("shed-sw dragged onto second output: %+v", c)
	}
	if c.Lo != nil && c.Lo.By == "output" {
		t.Errorf("corner got output clamp from previous end target: %+v", c.Lo)
	}
}

// A gap whose two corners sit on different stretches (including different
// controllers) of the same strip lights both green (from) and pink (to).
func TestGapAcrossTwoStretchesOfOneStrip(t *testing.T) {
	t.Parallel()
	f := newFixture(t, "", func(dir string) {
		// Move shed-eave's second stretch onto yard output 3, and add a gap
		// between shed-sw (on shed) and shed-nw (on yard).
		edit(t, dir, "controllers.yaml",
			"count: 484,", "count: 300,",
			"- { output: 2, count: 90 }", "- { output: 2, count: 90 }\n      - { output: 3, count: 184 }")
		edit(t, dir, "layout.yaml",
			"output: 1\n    leds: [0, 481]", "outputs: [1, { controller: yard, output: 3, leds: [0, 181] }]",
			"controller: shed, output: 1, leds: [482, 483]", "controller: yard, output: 3, leds: [182, 183]",
			"edges:\n", "edges:\n  - { kind: gap, from: shed-sw, to: shed-nw, length: 4 m }\n")
	})
	op := f.m.As(screenA)
	f.ok(op.Aim(Target{Kind: KindGap, From: "shed-sw", To: "shed-nw"}, AimOptions{}))
	f.ok(op.Start(nil))
	f.frame()
	sw := f.anchor("shed-eave", "shed-sw")
	nw := f.anchor("shed-eave", "shed-nw")
	if !same(f.px("shed", sw.Index), colGapA) {
		t.Errorf("from (shed:%d) = %v, want green", sw.Index, f.px("shed", sw.Index))
	}
	if !same(f.px("yard", nw.Index), colGapB) {
		t.Errorf("to (yard:%d) = %v, want pink", nw.Index, f.px("yard", nw.Index))
	}
}

// Moving a cursor from controller A index N to controller B index N marks
// Moved true so a config reload keeps the move instead of resetting it.
func TestCursorMovedAcrossControllersSameIndex(t *testing.T) {
	t.Parallel()
	f := newFixture(t, "", func(dir string) {
		// Put shed-eave on shed output 1 (0..299) and yard output 1 (0..189)
		// so offset k on shed and offset 300+k on yard share local index k.
		edit(t, dir, "controllers.yaml",
			"count: 484,", "count: 300,",
			"- { output: 2, count: 90 }", "- { output: 2, count: 90 }\n      - { output: 3, count: 2 }")
		edit(t, dir, "layout.yaml",
			"output: 1\n    leds: [0, 481]", "outputs: [1, { controller: yard, output: 1, leds: [0, 189] }]",
			"output: 1\n    leds: [0, 239]", "output: 1\n    leds: [200, 239]",
			"controller: shed, output: 1, leds: [482, 483]", "controller: yard, output: 3, leds: [0, 1]")
	})
	// shed-nw is measured at offset 305 (yard:5); shed-sw before it is
	// estimated, so shed-nw can nudge -300 to the same local index (shed:5).
	op := f.m.As(screenA)
	st := f.ok(op.Aim(Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-nw"}, AimOptions{}))
	start := st.Cursors[0]
	if start.Controller != "yard" || start.Index != 5 {
		t.Fatalf("unexpected start cursor: %+v, want yard:5", start)
	}
	st = f.ok(op.Nudge(-1, -300))
	c := st.Cursors[0]
	if c.Controller != "shed" || c.Index != start.Index {
		t.Fatalf("after -300 nudge: %+v (want shed:%d)", c, start.Index)
	}
	if !c.Moved {
		t.Fatalf("cursor moved from yard:%d to shed:%d has Moved=false", start.Index, c.Index)
	}
	if _, err := f.app.Reload(); err != nil {
		t.Fatal(err)
	}
	st = f.m.State()
	if c := st.Cursors[0]; c.Controller != "shed" || c.Index != start.Index || !c.Moved {
		t.Errorf("after reload: %+v, want shed:%d with Moved=true", c, start.Index)
	}
}

// On a center-fed single-controller strip (output 1 reversed, then output 2),
// EndFirst stays clamped to output 1 (cannot cross onto output 2) and, after
// shortening, can still be lengthened back to light 1.
func TestCenterFedEndBounds(t *testing.T) {
	t.Parallel()
	f := newFixture(t, "", func(dir string) {
		edit(t, dir, "controllers.yaml",
			"count: 484,", "count: 300,",
			"# tower\n", "# tower\n      - { output: 3, count: 184 }\n")
		edit(t, dir, "layout.yaml",
			"output: 1\n    leds: [0, 481]", "outputs: [{ output: 1, reverse: true }, { output: 3, leds: [0, 181] }]",
			"output: 1, leds: [482, 483]", "output: 3, leds: [182, 183]")
	})
	op := f.m.As(screenA)
	st := f.ok(op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndFirst}, AimOptions{}))
	if c := st.Cursors[0]; c.Lo == nil || c.Hi == nil || c.Lo.Light != 1 || c.Hi.Light > 300 {
		t.Fatalf("initial EndFirst bounds: lo=%+v hi=%+v (want lo=1, hi<=300)", c.Lo, c.Hi)
	}
	// Shorten EndFirst by 5 lights and confirm.
	f.ok(op.Nudge(-1, 5))
	f.ok(op.Confirm(ConfirmOptions{}))
	// Reopen EndFirst: lo must still allow lengthening back to light 1.
	st = f.ok(op.Aim(Target{Kind: KindEnd, Run: "shed-eave", End: EndFirst}, AimOptions{}))
	if c := st.Cursors[0]; c.Lo == nil || c.Lo.Light != 1 || c.Hi == nil || c.Hi.Light > 300 {
		t.Fatalf("after shorten, EndFirst bounds: lo=%+v hi=%+v (want lo=1, hi<=300)", c.Lo, c.Hi)
	}
}
