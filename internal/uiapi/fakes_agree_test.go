// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"log/slog"
	"maps"
	"slices"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"testing"
	"time"
)

// The cases review 1 of WP2 reproduced, against what the fake controllers
// are sent: a look at no strength, and one adding no light, over a lit
// one leave the strip lit; an opaque black look over it leaves it dark, and
// so does a black look over part of a strip, on that part only. /why says
// as many lights are lit as the fake shows.
func TestWhyAgreesWithTheFakes(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true})
	site := siteOf(t, r.a)
	// litOn counts the strip's lights its controller's fake shows lit.
	litOn := func(strip string) (int, bool) {
		s := site.Strips[slices.IndexFunc(site.Strips, func(x Strip) bool { return x.ID == strip })]
		c := site.Controllers[s.Controller]
		d := r.fakes[c.ID]
		ch := len(d.Config().Channels)
		b, _ := d.Frame()
		if len(b) < int(s.Last-c.First+1)*ch {
			return 0, false
		}
		n := 0
		for p := s.First; p <= s.Last; p++ {
			o := int(p-c.First) * ch
			if slices.ContainsFunc(b[o:o+ch], func(v byte) bool { return v > 0 }) {
				n++
			}
		}
		return n, true
	}
	settle := func(strip string, want int) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for {
			if n, ok := litOn(strip); ok && n == want {
				return
			}
			if time.Now().After(deadline) {
				n, _ := litOn(strip)
				t.Fatalf("%s: the fake shows %d lit, want %d", strip, n, want)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	base := r.pushLook("porch", "solid", map[string]any{"color": "#ff0000", "fade_in": "0 s", "fade_out": "0 s"})
	settle("porch", 90)
	for _, c := range []struct {
		name   string
		params map[string]any
		lit    int
	}{
		{"at no strength", map[string]any{"color": "#0000ff", "opacity": 0}, 90},
		{"adding no light", map[string]any{"color": "#0000ff", "blend": "add", "brightness": 0}, 90},
		{"black", map[string]any{"color": "#000000"}, 0},
	} {
		c.params["fade_in"], c.params["fade_out"] = "0 s", "0 s"
		top := r.pushLook("porch", "solid", c.params)
		settle("porch", c.lit)
		w := r.whyOf("strip=porch")
		if w.Lit != c.lit || (c.lit == 0) != (len(w.DarkStrips) == 1) {
			t.Errorf("%s: why says %d lit, dark %v; the fake shows %d", c.name, w.Lit, w.DarkStrips, c.lit)
		}
		if c.lit == 0 {
			if step, cause := w.first(); step != "look" || cause != "no_light" || w.Steps[0].Title != "The look: Solid darkens these lights" {
				t.Errorf("%s: %s %s %q", c.name, step, cause, w.Steps[0].Title)
			}
			if wt := r.whyOf("look=" + top); wt.Lit != 0 || r.houseLook(top).NotShowing == nil {
				t.Errorf("%s: the top look reads lit: %d", c.name, wt.Lit)
			}
			if wb := r.whyOf("look=" + base); wb.Lit != 0 || r.houseLook(base).Showing != "hidden" {
				t.Errorf("%s: the look under it reads lit: %d", c.name, wb.Lit)
			}
		} else if wb := r.whyOf("look=" + base); wb.Lit != 90 || r.houseLook(base).NotShowing != nil {
			t.Errorf("%s: the look under it reads %d lit", c.name, wb.Lit)
		}
		r.do("DELETE", r.url+"/api/v1/layers/"+top, nil, nil)
		settle("porch", 90)
	}
	r.clear()
	settle("porch", 0)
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
			ids = append(ids, r.pushLook("porch", effect, l))
		}
		// Let the frames settle, then read what the fake shows.
		time.Sleep(200 * time.Millisecond)
		n, _ := litOn("porch")
		w := r.whyOf("strip=porch")
		if w.Lit != n || (n == 0) != (len(w.DarkStrips) == 1) {
			t.Errorf("%s: why says %d lit, dark %v; the fake shows %d", c.name, w.Lit, w.DarkStrips, n)
		}
		lit := 0
		for _, id := range ids {
			lit = max(lit, r.whyOf("look="+id).Lit)
		}
		if lit > n {
			t.Errorf("%s: a look reads %d lit; the fake shows %d", c.name, lit, n)
		}
		if n == 0 {
			for _, id := range ids {
				if r.houseLook(id).NotShowing == nil {
					t.Errorf("%s: look %s has no amber line on a dark porch", c.name, id)
				}
			}
		}
		t.Logf("%s: %d of 90 lit", c.name, n)
		r.clear()
		settle("porch", 0)
	}
	// Part of a strip: a lit look on the whole eave, black over part of it.
	r.pushLook("shed", "solid", map[string]any{"color": "#00ff00", "fade_in": "0 s"})
	eave := site.Strips[slices.IndexFunc(site.Strips, func(x Strip) bool { return x.ID == "shed-eave" })]
	settle("shed-eave", eave.Lights)
	r.pushLook("shed-north", "solid", map[string]any{"color": "#000000", "fade_in": "0 s"})
	deadline := time.Now().Add(10 * time.Second)
	for n, _ := litOn("shed-eave"); n == eave.Lights && time.Now().Before(deadline); n, _ = litOn("shed-eave") {
		time.Sleep(20 * time.Millisecond)
	}
	n, _ := litOn("shed-eave")
	if w := r.whyOf("strip=shed-eave"); w.Lit != n || n == 0 || n == eave.Lights || len(w.DarkStrips) != 0 {
		t.Errorf("part of the eave: why says %d lit, dark %v; the fake shows %d of %d", w.Lit, w.DarkStrips, n, eave.Lights)
	}
}

// measured waits until n samples have measured the house as it is now
// (claim/record.go), asking the frame loop for them.
func (r *rig) measured(n int) {
	r.t.Helper()
	u := r.uiOf()
	deadline := time.Now().Add(10 * time.Second)
	for {
		u.power.request()
		time.Sleep(15 * time.Millisecond)
		win := u.measured.Window(r.a.Current().Gen)
		ver, at := r.a.HouseVersion(), 0
		for _, m := range win.Exact(r.a.Stack.List()) {
			if m.Version() == ver {
				at++
			}
		}
		if at >= n {
			return
		}
		if time.Now().After(deadline) {
			r.t.Fatalf("no %d samples of the house as it is", n)
		}
	}
}

// measureNow takes one sample through the frame loop of an app that is
// not running one.
func measureNow(t testing.TB, a *app.App, u *ui) {
	t.Helper()
	at := time.Now().Add(time.Second)
	u.power.request()
	frameAt(t, a, 1, at)
	frameAt(t, a, 2, at.Add(25*time.Millisecond))
}

// A sample asked for in the middle of a frame (here by an observer that
// runs before the sampler's) is taken whole from the next frame, never
// from the one already drawn without its covered lights (review 3 of
// WP2, M2): with two identical white looks on the porch, the top changes
// nothing sent, so it lights nothing.
func TestASampleIsAWholeFrame(t *testing.T) {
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
			u.power.request()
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
	if !ok || w.Lit != 0 || w.Unknown != 0 {
		t.Errorf("the top look: %d lit, %d unknown (%v)", w.Lit, w.Unknown, ok)
	}
	if w, _ := u.whyLook(u.gens.get(a), "base"); w.Lit != 0 {
		t.Errorf("the base: %d lit", w.Lit)
	}
}

// The stage's capture of a sampled frame converts each light's color as
// Process did: with the site's dithering and power limit on, the bytes it
// works out for the colors the stage was handed are the bytes it sent.
func TestTheCaptureSendsWhatTheStageSent(t *testing.T) {
	a, u, _ := powerApp(t, 4) // the large site, its limits at a quarter
	busy(t, a)
	var handed []color.Color
	a.OnFrame(func(_ clock.Frame, buf *render.Buffer) {
		if a.Observed().Sampled {
			handed = slices.Clone(buf.Pix)
		}
	})
	at := later()
	u.power.request()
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
