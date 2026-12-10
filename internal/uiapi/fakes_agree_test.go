// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"log/slog"
	"maps"
	"slices"
	"strings"

	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// The cases review 1 of WP2 reproduced, against what the fake controllers
// are sent: a look at no strength, and one adding no light, over a lit
// one leave the strip lit; an opaque black look over it leaves it dark, and
// so does a black look over part of a strip, on that part only. /why says
// as many lights are lit as the fake shows. The frames are driven by the
// test at its own instants, and each is read from the fakes once they have
// shown it (agreeRig.frame).
func TestWhyAgreesWithTheFakes(t *testing.T) {
	t.Parallel()
	r := newAgreeRig(t, true)
	a, u := r.a, r.u
	g := u.gens.get(a)
	seq := uint64(0)
	// sample takes a window of samples from now, moves the clock past it,
	// and returns what each light was sent in each.
	sample := func() [][][]byte {
		start := r.clock.Now()
		sent := r.samples(t, &seq, start)
		r.clock.Set(start.Add(3 * time.Second))
		return sent
	}
	push := func(target, effect string, params map[string]any) string {
		t.Helper()
		params = maps.Clone(params)
		params["fade_in"], params["fade_out"] = "0 s", "0 s"
		l, err := a.Stack.Push(journal.API, stack.Layer{Effect: effect, Target: target, Params: params})
		if err != nil {
			t.Fatal(err)
		}
		return l.ID
	}
	look := func(id string) (Why, HouseLook) {
		h, paths := u.houseDetail()
		w, _ := u.whyLookIn(g, h, paths, id)
		for _, l := range h.Looks {
			if l.ID == id {
				return w, l
			}
		}
		t.Fatalf("no look %s", id)
		return w, HouseLook{}
	}
	base := push("porch", "solid", map[string]any{"color": "#ff0000"})
	if n := r.litIn(sample(), "porch"); n != 90 {
		t.Fatalf("the base lights %d of 90", n)
	}
	for _, c := range []struct {
		name   string
		params map[string]any
		lit    int
	}{
		{"at no strength", map[string]any{"color": "#0000ff", "opacity": 0}, 90},
		{"adding no light", map[string]any{"color": "#0000ff", "blend": "add", "brightness": 0}, 90},
		{"black", map[string]any{"color": "#000000"}, 0},
	} {
		top := push("porch", "solid", c.params)
		n := r.litIn(sample(), "porch")
		if n != c.lit {
			t.Errorf("%s: the fake shows %d lit, want %d", c.name, n, c.lit)
		}
		w := r.why("porch")
		if w.Lit != n || (n == 0) != (len(w.DarkStrips) == 1) {
			t.Errorf("%s: why says %d lit, dark %v; the fake shows %d", c.name, w.Lit, w.DarkStrips, n)
		}
		if n == 0 {
			if step, cause := whyFirst(w); step != "look" || cause != "no_light" || w.Steps[0].Title != "The look: Solid darkens these lights" {
				t.Errorf("%s: %s %s %q", c.name, step, cause, w.Steps[0].Title)
			}
			if wt, hl := look(top); wt.Lit != 0 || hl.NotShowing == nil {
				t.Errorf("%s: the top look reads lit: %d", c.name, wt.Lit)
			}
			if wb, hl := look(base); wb.Lit != 0 || hl.Showing != "hidden" {
				t.Errorf("%s: the look under it reads lit: %d", c.name, wb.Lit)
			}
		} else if wb, hl := look(base); wb.Lit != 90 || hl.NotShowing != nil {
			t.Errorf("%s: the look under it reads %d lit", c.name, wb.Lit)
		}
		if err := a.Stack.Remove(journal.API, top); err != nil {
			t.Fatal(err)
		}
	}
	a.Stack.Clear(journal.API)
	// Review 2's: multiply over red, and alone; a breath whose top is 0; a
	// still chase that lights some lights. /why counts what the fake shows.
	for _, c := range []struct {
		name  string
		looks []map[string]any // bottom first, each with its effect
	}{
		{"blue multiplying red", []map[string]any{{"effect": "solid", "color": "#ff0000"}, {"effect": "solid", "color": "#0000ff", "blend": "multiply"}}},
		{"white multiplying nothing", []map[string]any{{"effect": "solid", "color": "#ffffff", "blend": "multiply"}}},
		{"a breath whose top is 0", []map[string]any{{"effect": "breathe", "color": "#ff0000", "max": 0}}},
		{"a still chase", []map[string]any{{"effect": "chase", "speed": "0 m/s", "width": "0.2 m", "spacing": "1 m"}}},
	} {
		var ids []string
		for _, l := range c.looks {
			l = maps.Clone(l)
			effect := l["effect"].(string)
			delete(l, "effect")
			ids = append(ids, push("porch", effect, l))
		}
		n := r.litIn(sample(), "porch")
		w := r.why("porch")
		if w.Lit != n || (n == 0) != (len(w.DarkStrips) == 1) {
			t.Errorf("%s: why says %d lit, dark %v; the fake shows %d", c.name, w.Lit, w.DarkStrips, n)
		}
		lit := 0
		for _, id := range ids {
			wl, hl := look(id)
			lit = max(lit, wl.Lit)
			if n == 0 && hl.NotShowing == nil {
				t.Errorf("%s: look %s has no amber line on a dark porch", c.name, id)
			}
		}
		if lit > n {
			t.Errorf("%s: a look reads %d lit; the fake shows %d", c.name, lit, n)
		}
		t.Logf("%s: %d of 90 lit", c.name, n)
		a.Stack.Clear(journal.API)
	}
	// Part of a strip: a lit look on the whole eave, black over part of it.
	push("shed", "solid", map[string]any{"color": "#00ff00"})
	eave := g.site.Strips[slices.IndexFunc(g.site.Strips, func(x Strip) bool { return x.ID == "shed-eave" })]
	if n := r.litIn(sample(), "shed-eave"); n != eave.Lights {
		t.Fatalf("the eave: %d of %d lit", n, eave.Lights)
	}
	push("shed-north", "solid", map[string]any{"color": "#000000"})
	n := r.litIn(sample(), "shed-eave")
	if w := r.why("shed-eave"); w.Lit != n || n == 0 || n == eave.Lights || len(w.DarkStrips) != 0 {
		t.Errorf("part of the eave: why says %d lit, dark %v; the fake shows %d of %d", w.Lit, w.DarkStrips, n, eave.Lights)
	}
}

// measured waits until n samples have measured the house as it is now
// (claim/record.go), asking the frame loop for them.
func (r *rig) measured(n int) {
	r.t.Helper()
	u := r.uiOf()
	for {
		added := u.measured.Added()
		win := u.measured.Window(r.a.Current().Gen)
		at := len(win.At(r.a.HouseVersion()))
		if at >= n {
			return
		}
		// Ask for one, and wait for it to land: woken by the sample, never
		// by the clock.
		u.power.Request()
		<-added // the test's own timeout is the only deadline (E-redo review 2, M2b)
	}
}

// measureNow takes one sample through the frame loop of an app that is
// not running one.
func measureNow(t testing.TB, a *app.App, u *ui) {
	t.Helper()
	at := time.Now().Add(time.Second)
	u.power.Request()
	frameAt(t, a, 1, at)
	frameAt(t, a, 2, at.Add(25*time.Millisecond))
}

// A sample asked for in the middle of a frame (here by an observer that
// runs before the sampler's) is taken whole from the next frame, never
// from the one already drawn without its covered lights (review 3 of
// WP2, M2): with two identical white looks on the porch, the top changes
// nothing sent: the base under it gives the same light. It shows, the same
// as the look under it (WP21, R2-M3), and the base is covered. A sample of
// the frame drawn without its covered lights has no base under the top, so
// the top would light the porch by itself and be said to.
func TestASampleIsAWholeFrame(t *testing.T) {
	t.Parallel()
	a, err := app.New(app.Options{ConfigDir: "../../examples/fictional/config", Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	var u *ui
	asked := false
	a.OnFrame(func(clock.Frame, *render.Buffer) {
		if u != nil && !asked {
			asked = true
			u.power.Request()
		}
	})
	u = mountedUI(t, a)
	for _, id := range []string{"base", "top"} {
		if _, err := a.Stack.Push(journal.API, stack.Layer{ID: id, Effect: "solid", Target: "porch",
			Params: map[string]any{"color": "#ffffff", "fade_in": "0 s", "fade_out": "0 s"}}); err != nil {
			t.Fatal(err)
		}
	}
	at := time.Now().Add(time.Second)
	for k := range 4 {
		frameAt(t, a, uint64(k+1), at.Add(time.Duration(k)*25*time.Millisecond))
	}
	if !asked {
		t.Fatal("the observer did not ask")
	}
	w, ok := u.whyLook(u.gens.get(a), "top")
	if !ok || w.Lit != w.Lights || w.Lights == 0 || w.Unknown != 0 {
		t.Errorf("the top look: %d of %d lit, %d unknown (%v)", w.Lit, w.Lights, w.Unknown, ok)
	}
	if len(w.Steps) == 0 || !strings.Contains(w.Steps[0].Text, "It shows the same as the look under it") {
		t.Errorf("the top look's step does not say it shows the same as the look under it: %+v", w.Steps)
	}
	if w, _ := u.whyLook(u.gens.get(a), "base"); w.Lit != 0 {
		t.Errorf("the base: %d lit", w.Lit)
	}
}

// The stage's capture of a sampled frame converts each light's color as
// Process did: with the site's dithering and power limit on, the bytes it
// works out for the colors the stage was handed are the bytes it sent.
func TestTheCaptureSendsWhatTheStageSent(t *testing.T) {
	t.Parallel()
	a, u, _ := powerApp(t, 4) // the large site, its limits at a quarter
	busy(t, a)
	var handed []color.Color
	a.OnFrame(func(_ clock.Frame, buf *render.Buffer) {
		if a.Observed().Sampled {
			handed = slices.Clone(buf.Pix)
		}
	})
	at := later()
	u.power.Request()
	frameAt(t, a, 1, at)
	frameAt(t, a, 2, at.Add(25*time.Millisecond))
	c := a.Stage().(output.Capturer).Captured()
	if c == nil || c.Seq != 1 || handed == nil {
		t.Fatalf("no capture of frame 1: %+v", c)
	}
	var dst [4]byte
	held := 0
	for p := range handed {
		got, want := c.Bytes(int32(p), handed[p], dst[:]), c.Sent(int32(p))
		if !bytes.Equal(got, want) {
			t.Fatalf("light %d: the capture works out %v, the stage sent %v", p, got, want)
		}
		if len(want) > 0 && want[0] > 0 {
			held++
		}
	}
	t.Logf("%d lights checked, %d lit", len(handed), held)
}
