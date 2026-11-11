// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// What the house topic and the light path say must agree with the frame
// the renderer composes (review 1 of WP2, M1, M2 and S1). This test puts
// on a generated set of small stacks of solid looks on the fictional site,
// renders their frame with the engine and the compositor, and asserts, for
// every light, every strip and every look:
//
//   - a light of a look is covered (house: showing, hidden_by, covered per
//     column) exactly when that look, made opaque and bright with the
//     dimmers at 100%, cannot change the light's color: something above
//     hides it;
//   - a look lights a light (/why?look: lit, dark_strips; house:
//     not_showing) exactly when blackening that look changes the light in
//     the frame, with the dimmers as they are;
//   - a strip's lit lights (/why?strip: lit, dark_strips) are exactly the
//     ones the frame sends light to.
//
// The looks are drawn from six kinds (opaque, half strength, adding its
// light, black, at zero brightness, at zero strength) on five places (the
// whole house, a zone, a strip, part of a strip, and the whole house but
// one place), two to a stack in every order, and a fixed sample of three;
// with every dimmer at 100%, one zone at 0%, and (for a sample) the whole
// house at 0%. Everything is enumerated, so it runs the same every time.

// lookKind is one kind of look in the generated stacks.
type lookKind struct {
	name   string
	params func(color string) map[string]any
}

var agreeKinds = []lookKind{
	{"opaque", func(c string) map[string]any { return map[string]any{"color": c} }},
	{"half", func(c string) map[string]any { return map[string]any{"color": c, "opacity": 0.5} }},
	{"adds", func(c string) map[string]any { return map[string]any{"color": c, "blend": "add"} }},
	{"black", func(string) map[string]any { return map[string]any{"color": "#000000"} }},
	{"zero-brightness", func(c string) map[string]any { return map[string]any{"color": c, "brightness": 0} }},
	{"zero-strength", func(c string) map[string]any { return map[string]any{"color": c, "opacity": 0} }},
}

// agreePlaces are the places a look is put on: targets, and places taken
// off.
var agreePlaces = []struct {
	name            string
	targets, except []string
}{
	{"everything", []string{"everything"}, nil},
	{"yard", []string{"yard"}, nil},
	{"porch", []string{"porch"}, nil},
	{"part of the eave", []string{"shed-north"}, nil},
	{"everything but the porch", []string{"everything"}, []string{"porch"}},
}

var agreeColors = []string{"#ff2000", "#00c040", "#2040ff"}

type agreeLook struct{ kind, place int }

type agreeCase struct {
	looks  []agreeLook // bottom first
	zone   string      // a zone at 0%, or ""
	master float64
}

func (c agreeCase) String() string {
	s := ""
	for i, l := range c.looks {
		s += fmt.Sprintf("[%d %s on %s] ", i, agreeKinds[l.kind].name, agreePlaces[l.place].name)
	}
	return fmt.Sprintf("%szone 0%%: %q, house %v", s, c.zone, c.master)
}

func agreeCases() []agreeCase {
	var all []agreeLook
	for k := range agreeKinds {
		for p := range agreePlaces {
			all = append(all, agreeLook{k, p})
		}
	}
	var out []agreeCase
	n := 0
	for _, a := range all {
		for _, b := range all {
			out = append(out, agreeCase{looks: []agreeLook{a, b}, master: 1})
			out = append(out, agreeCase{looks: []agreeLook{a, b}, zone: "porch", master: 1})
			if n%7 == 0 {
				out = append(out, agreeCase{looks: []agreeLook{a, b}, master: 0})
			}
			n++
		}
	}
	// Three to a stack: a fixed stride through all 27,000.
	for i := 0; i < len(all)*len(all)*len(all); i += 53 {
		a, b, c := all[i/(len(all)*len(all))], all[i/len(all)%len(all)], all[i%len(all)]
		out = append(out, agreeCase{looks: []agreeLook{a, b, c}, master: 1})
		out = append(out, agreeCase{looks: []agreeLook{a, b, c}, zone: "porch", master: 1})
	}
	return out
}

func TestWhatTheHouseSaysIsWhatTheLightsAreSent(t *testing.T) {
	a := newSiteApp(t, "fictional")
	u := mountedUI(t, a)
	g := u.gens.get(a)
	n := len(g.view.Layout.Pixels)
	comp := render.NewCompositor(n)
	buf := render.NewBuffer(n)
	probe := 0
	at := time.Unix(1_790_000_000, 0)
	// frame renders layers (top first) with the dimmers given.
	frame := func(layers []stack.Layer, master float64, zones map[string]float64) []color.Color {
		act := make([]stack.Active, len(layers))
		for i, l := range layers {
			probe++
			l.ID = fmt.Sprintf("probe-%d", probe)
			act[i] = stack.Active{Layer: l, Fade: 1}
		}
		rl := g.view.Engine.Resolve(act, nil)
		if len(rl) != len(layers) {
			t.Fatalf("%d of %d looks resolved", len(rl), len(layers))
		}
		comp.Master = float32(master)
		comp.Gain = nil
		if len(zones) > 0 {
			comp.Gain = make([]float32, n)
			for i := range comp.Gain {
				comp.Gain[i] = 1
			}
			for _, z := range g.view.Config.Zones {
				if v, ok := zones[z.ID]; ok {
					for _, p := range g.lights.zoneLights[z.ID] {
						comp.Gain[p] *= float32(v)
					}
				}
			}
		}
		comp.Render(clock.Frame{T: float64(at.Unix()) + 1, Dt: 0.025}, rl, buf)
		return slices.Clone(buf.Pix)
	}
	lit := func(c color.Color) bool { return c.R > 1e-6 || c.G > 1e-6 || c.B > 1e-6 || c.W > 1e-6 }
	differ := func(x, y color.Color) bool {
		d := func(a, b float32) bool { return a-b > 1e-6 || b-a > 1e-6 }
		return d(x.R, y.R) || d(x.G, y.G) || d(x.B, y.B) || d(x.W, y.W)
	}
	with := func(layers []stack.Layer, i int, set map[string]any) []stack.Layer {
		out := slices.Clone(layers)
		out[i].Params = maps.Clone(out[i].Params)
		maps.Copy(out[i].Params, set)
		return out
	}

	cases := agreeCases()
	failures := 0
	for ci, c := range cases {
		if failures > 400 {
			t.Fatal("too many failures")
		}
		a.Stack.Clear(journal.API)
		a.Stack.Frame(a.Clock.Now().Add(time.Hour), nil) // drops what was taken off
		setDimmers(t, a, c.master, c.zone)
		for i, l := range c.looks {
			params := agreeKinds[l.kind].params(agreeColors[i%len(agreeColors)])
			// No fades: a look taken off is gone at once, with no frame loop
			// running here to finish its fade.
			params["fade_in"], params["fade_out"] = "0 s", "0 s"
			sl := stack.Layer{Effect: "solid", Params: params, Created: at}
			pl := agreePlaces[l.place]
			sl.SetPlace(pl.targets, pl.except)
			if _, err := a.Stack.Push(journal.API, sl); err != nil {
				t.Fatalf("case %d: %v", ci, err)
			}
		}
		layers := a.Stack.List() // top first
		zones := map[string]float64{}
		if c.zone != "" {
			zones[c.zone] = 0
		}
		base := frame(layers, c.master, zones)
		h, paths := u.houseDetail()
		fail := func(format string, args ...any) {
			failures++
			t.Errorf("case %d, %v: %s", ci, c, fmt.Sprintf(format, args...))
		}
		for i, l := range layers {
			pix, _ := g.view.Engine.Pixels(&l)
			// What the frame says of this look.
			bright := with(layers, i, map[string]any{"brightness": 1.0, "opacity": 1.0, "color": "#ffffff"})
			dark := with(layers, i, map[string]any{"brightness": 1.0, "opacity": 1.0, "color": "#000000"})
			fb, fd := frame(bright, 1, nil), frame(dark, 1, nil)
			blackened := frame(with(layers, i, map[string]any{"color": "#000000"}), c.master, zones)
			lightsBy, covered := 0, 0
			darkStrips := map[string]bool{}
			litOn := map[string]bool{}
			lp := paths[i]
			if lp.id != l.ID {
				t.Fatalf("house order: %s, want %s", lp.id, l.ID)
			}
			for k, p := range pix {
				hidden := !differ(fb[p], fd[p])
				if hidden {
					covered++
				}
				houseSays := lp.coveredAt != nil && lp.coveredAt[k] == atCovered
				if houseSays != hidden {
					fail("look %d, light %d: house says covered %v, the frame %v", i, p, houseSays, hidden)
					break
				}
				s := g.site.Strips[g.lights.strip[p]].ID
				if differ(base[p], blackened[p]) {
					lightsBy++
					litOn[s] = true
				} else if !litOn[s] {
					darkStrips[s] = true
				}
			}
			for s := range litOn {
				delete(darkStrips, s)
			}
			hl := h.Looks[i]
			if want := showing(len(pix), covered); hl.Showing != want {
				fail("look %d: showing %q, the frame %q", i, hl.Showing, want)
			}
			if (len(hl.HiddenBy) > 0) != (covered > 0) {
				fail("look %d: hidden by %v with %d covered", i, hl.HiddenBy, covered)
			}
			if (hl.NotShowing == nil) != (lightsBy > 0) {
				fail("look %d: not showing %+v, and it lights %d lights", i, hl.NotShowing, lightsBy)
			}
			w, ok := u.whyLookIn(g, h, paths, l.ID)
			if !ok {
				t.Fatalf("no why for %s", l.ID)
			}
			if w.Lit != lightsBy {
				fail("look %d: why says %d lit, the frame %d", i, w.Lit, lightsBy)
			}
			var got []string
			for _, st := range g.site.Strips {
				if darkStrips[st.ID] {
					got = append(got, st.ID)
				}
			}
			if !slices.Equal(w.DarkStrips, got) && !(len(w.DarkStrips) == 0 && len(got) == 0) {
				fail("look %d: why's dark strips %v, the frame's %v", i, w.DarkStrips, got)
			}
			if (w.First < 0) != (w.Lit == w.Lights) {
				fail("look %d: first blocking step %d with %d of %d lit", i, w.First, w.Lit, w.Lights)
			}
			for _, st := range w.Steps {
				checkFix(t, st)
			}
			// The dimmer fix lights exactly the looks it says (S1): a look
			// lights more after the raise exactly when it is named.
			if fix := w.Steps[1].Fix; fix != nil && fix.Command == "dimmer.raise" {
				rs := u.raiseFor(liveView{a}, lp.lights, l.ID)
				master, after := c.master, maps.Clone(zones)
				for _, ch := range rs.changes {
					if ch.Zone == "" {
						master = ch.Level
					} else {
						after[ch.Zone] = ch.Level
					}
				}
				raisedFrame := frame(layers, master, after)
				var grew []string
				selfGrew := false
				for j := range layers {
					blk := frame(with(layers, j, map[string]any{"color": "#000000"}), c.master, zones)
					blkAfter := frame(with(layers, j, map[string]any{"color": "#000000"}), master, after)
					more := false
					pj, _ := g.view.Engine.Pixels(&layers[j])
					for _, p := range pj {
						if differ(raisedFrame[p], blkAfter[p]) && !differ(base[p], blk[p]) {
							more = true
							break
						}
					}
					if more && j == i {
						selfGrew = true
					} else if more {
						grew = append(grew, layers[j].ID)
					}
				}
				var named []string
				for _, al := range fix.AlsoLooks {
					named = append(named, al.ID)
				}
				if !slices.Equal(named, grew) && !(len(named) == 0 && len(grew) == 0) {
					fail("look %d: the fix says it also lights %v, the frame %v (%q)", i, named, grew, fix.Also)
				}
				if nothing := strings.HasPrefix(fix.Also, "Lights nothing"); nothing != (!selfGrew && len(grew) == 0) {
					fail("look %d: the fix says %q; it lights this look %v, others %v", i, fix.Also, selfGrew, grew)
				}
			}
		}
		for si, s := range g.site.Strips {
			n := 0
			for p := s.First; p <= s.Last; p++ {
				if lit(base[p]) {
					n++
				}
			}
			w, _ := u.whyStripIn(g, h, paths, si)
			if w.Lit != n {
				fail("strip %s: why says %d lit, the frame %d", s.ID, w.Lit, n)
			}
			if (len(w.DarkStrips) == 1) != (n == 0) {
				fail("strip %s: dark strips %v with %d lit", s.ID, w.DarkStrips, n)
			}
			if (w.First < 0) != (n == w.Lights) {
				fail("strip %s: first blocking step %d with %d of %d lit", s.ID, w.First, n, w.Lights)
			}
		}
	}
	setDimmers(t, a, 1, "")
	t.Logf("%d stacks", len(cases))
}

// setDimmers sets the whole house to master and every zone to 100%, but
// zone, which is set to 0%.
func setDimmers(t *testing.T, a *app.App, master float64, zone string) {
	t.Helper()
	if err := a.SetMaster(journal.API, master); err != nil {
		t.Fatal(err)
	}
	for _, z := range a.Current().Config.Zones {
		v := 1.0
		if z.ID == zone {
			v = 0
		}
		if err := a.SetZoneBrightness(journal.API, z.ID, v); err != nil {
			t.Fatal(err)
		}
	}
}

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
			if step, cause := w.first(); step != "look" || cause != "no_light" || w.Steps[0].Title != "The look: Solid is black" {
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
