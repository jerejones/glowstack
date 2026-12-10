// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim_test

import (
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

// A claim about light cannot be made without its evidence (reviews 6 and
// 7 of WP2, M2). The only exported ways to make one take the evidence
// itself: a record's entry, or a reason. A value built from nothing,
// or from a zero or forged record, knows nothing: it says nothing is
// known, never that a light is lit or dark.
func TestAClaimNeedsItsEvidence(t *testing.T) {
	ver := app.HouseVersion{Gen: 1, Stack: 2, Dimmers: 3}
	lights := []int32{0, 1, 2}
	look := stack.Layer{ID: "1", Revision: 1}
	forged := claim.Window{&claim.Sample{}, nil}

	// Zero and forged records hold nothing.
	for _, e := range []claim.Entry{claim.LookRecord{}, claim.StripRecord{}, forged.Look(ver, look, lights),
		forged.Strip(ver, lights), claim.Window(nil).Look(ver, look, lights)} {
		l := claim.Measured(e, ver, nil)
		if l.Known() || l.Lit() != 0 || l.Dark() != 0 || l.NotKnown() != l.Of() {
			t.Errorf("%T: a claim from no record: known %v, %d lit, %d dark", e, l.Known(), l.Lit(), l.Dark())
		}
		if got := claim.LooksOn([]string{"Invented"}, "Porch", l); got != "Invented is on Porch." {
			t.Errorf("%T: %q", e, got)
		}
		if got := claim.House(l, 1, 0, claim.NoSample); !strings.Contains(got, "not known") && !(l.Of() == 0 && got == "No lights.") {
			t.Errorf("%T: house %q", e, got)
		}
	}
	var zero claim.Lights
	if zero.Known() || claim.LooksOn([]string{"Invented"}, "Porch", zero) != "Invented is on Porch." {
		t.Error("the zero claim says something")
	}
	if forged.Newest() != nil || len(forged.At(ver)) != 0 {
		t.Error("a forged sample counts as a sample")
	}

	// The power limit: nothing known without a captured sample.
	for _, p := range []claim.Power{{}, claim.MeasuredPower(forged, ver, lights), claim.MeasuredPower(nil, ver, lights)} {
		if p.Black() || !strings.Contains(p.Text(), "is not known") || p.Short() != "" {
			t.Errorf("power from no record: %q", p.Text())
		}
	}

	// A capture not kept by a stage is no record, and a snapshot is made
	// only from a sampled frame.
	if claim.NewSnap(nil, app.Observed{}) != nil {
		t.Error("a snapshot of no frame")
	}
	var snap *claim.Snap
	if snap.Attach(&output.Capture{}) {
		t.Error("an empty capture attached")
	}
}

// What cannot be written at all: a claim or a record with its facts
// filled in by hand, a promise (there is none), or another kind of
// evidence. Each is compiled in a module of its own inside this one's
// path, and must fail with the error given.
func TestAClaimCannotBeForged(t *testing.T) {
	if testing.Short() {
		t.Skip("compiles programs")
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]struct{ body, want string }{
		"lights":   {`_ = claim.Lights{}; var l claim.Lights; l.lit = []bool{true}`, "l.lit undefined"},
		"literal":  {`_ = claim.Lights{known: true}`, "cannot refer to unexported field"},
		"power":    {`_ = claim.Power{black: 1}`, "cannot refer to unexported field"},
		"promise":  {`_ = claim.Promise{}`, "undefined: claim.Promise"},
		"record":   {`_ = claim.LookRecord{ok: true}`, "cannot refer to unexported field"},
		"measured": {`var r claim.LookRecord; _ = claim.Measured(r, app.HouseVersion{}, nil).Promise()`, "has no field or method Promise"},
		"entry":    {`_ = claim.Measured(fake{}, app.HouseVersion{}, nil)`, "does not implement claim.Entry"},
		"sample":   {`var s claim.Sample; s.litPost = []bool{true}`, "s.litPost undefined"},
		"evidence": {`_ = claim.Evidence{}`, "undefined: claim.Evidence"},
	}
	dir := t.TempDir()
	mod := "module github.com/jerejones/glowstack/forge\n\ngo 1.26\n"
	if err := os.WriteFile(filepath.Join(dir, "go.mod"), []byte(mod), 0o644); err != nil {
		t.Fatal(err)
	}
	work := "go 1.26\n\nuse (\n\t.\n\t" + root + "\n)\n"
	if err := os.WriteFile(filepath.Join(dir, "go.work"), []byte(work), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, c := range cases {
		src := `package ` + name + `

import (
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

type fake struct{}

func (fake) entry() ([]int32, func(int) bool, claim.Window, bool, bool) { return nil, nil, nil, true, false }

var _ = app.HouseVersion{}
var _ fake

func f() {
	` + c.body + `
}
`
		if err := os.MkdirAll(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name, "x.go"), []byte(src), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for name, c := range cases {
		cmd := exec.Command("go", "vet", "./"+name)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GOWORK="+filepath.Join(dir, "go.work"), "GOFLAGS=")
		out, err := cmd.CombinedOutput()
		if err == nil {
			t.Errorf("%s: compiles: %s", name, c.body)
			continue
		}
		if !strings.Contains(string(out), c.want) {
			t.Errorf("%s: want %q, got:\n%s", name, c.want, out)
		}
	}
}

// Measured means a frame is behind it (review 7 of WP2, M2; decision 20):
// a snapshot enters the record only with the output stage's capture of
// its very frame. An observation made up by hand, one whose capture is of
// another frame, and one with none, never become a measured claim; and
// at a start, and after a change, before the next frame is sampled, the
// answer is not known, never a value carried from before.
func TestMeasuredMeansAFrameBehindIt(t *testing.T) {
	a, err := app.New(app.Options{ConfigDir: "../../../examples/fictional/config", DataDir: t.TempDir(),
		Log: slog.New(slog.DiscardHandler), Sink: output.Discard{}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	l, err := a.Stack.Push(journal.API, stack.Layer{Effect: "solid", Target: "porch", Params: map[string]any{"color": "#ffffff", "fade_in": "0 s"}})
	if err != nil {
		t.Fatal(err)
	}
	pix, _ := a.Current().Engine.Pixels(&l)
	var store claim.Store
	gen := a.Current().Gen
	ask := func() claim.Lights {
		v := a.HouseVersion()
		return claim.Measured(store.Window(gen).Strip(v, pix), v, nil)
	}
	at := time.Unix(1_790_000_000, 0)
	frame := func(seq uint64, sampled bool) (app.Observed, *output.Capture) {
		if sampled {
			a.RequestSample()
		}
		at = at.Add(25 * time.Millisecond)
		if err := a.RenderFrame(clock.Frame{Seq: seq, Time: at, T: clock.Seconds(at), Dt: 0.025}); err != nil {
			t.Fatal(err)
		}
		return a.Observed(), a.Stage().(output.Capturer).Captured()
	}

	// At the start, before any frame: not known.
	if l := ask(); l.Known() || l.Reason() != claim.NoSample {
		t.Errorf("at the start: known %v, %v", l.Known(), l.Reason())
	}
	// An observation made up by hand, with no frame or capture behind it.
	lay := a.Current().Layout
	made := claim.NewSnap(a, app.Observed{Sampled: true, Version: a.HouseVersion(), Seq: 7,
		Snapshot: app.Snapshot{Gen: gen, Layout: lay}, Compositor: render.NewCompositor(len(lay.Pixels))})
	if store.Add(made) {
		t.Error("a made-up observation entered the record")
	}
	if l := ask(); l.Known() {
		t.Error("a made-up observation is measured")
	}
	// A sampled frame, with the capture of another frame: rejected.
	o1, _ := frame(1, true)
	_, c2 := frame(2, true)
	s1 := claim.NewSnap(a, o1)
	if s1.Attach(c2) || store.Add(s1) {
		t.Error("a capture of another frame attached")
	}
	if l := ask(); l.Known() {
		t.Error("a frame with another frame's capture is measured")
	}
	// The frame with its own capture: measured.
	o3, c3 := frame(3, true)
	s3 := claim.NewSnap(a, o3)
	if !s3.Attach(c3) || !store.Add(s3) {
		t.Fatal("a sampled frame and its capture were not kept")
	}
	if l := ask(); !l.Known() || l.Lit() != len(pix) {
		t.Fatalf("the frame's own record: known %v, %d of %d lit", l.Known(), l.Lit(), len(pix))
	}
	// A change, and the question before the next frame: not known, for
	// the change; then the next sampled frame answers.
	if err := a.SetMaster(journal.API, 0); err != nil {
		t.Fatal(err)
	}
	if l := ask(); l.Known() || l.Reason() != claim.Changed {
		t.Errorf("after a change, before a frame: known %v, %v", l.Known(), l.Reason())
	}
	o4, c4 := frame(4, true)
	s4 := claim.NewSnap(a, o4)
	if !s4.Attach(c4) || !store.Add(s4) {
		t.Fatal("the next frame was not kept")
	}
	if l := ask(); !l.Known() || l.Lit() != 0 || l.Dark() != len(pix) {
		t.Errorf("after the change's frame: known %v, %d lit, %d dark", l.Known(), l.Lit(), l.Dark())
	}
}
