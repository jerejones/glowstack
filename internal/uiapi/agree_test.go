// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"math"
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

// What the house topic and the light path say must be what the renderer
// composes (reviews 1 and 2 of WP2). The app measures it from the frames
// the frame loop draws (measure.go). This test checks that measurement
// against an oracle that shares none of its code: whole frames rendered
// again by the engine and the compositor, with each look removed in turn,
// and with each look replaced by opaque white and by opaque black.
//
// For a generated set of small stacks on the fictional site it drives the
// app's own frame loop through two samples at two instants, then renders
// the oracle's frames at the same instants, and asserts, for every look
// and every light, that the look lights the light (removing it changes
// what is sent there, and what is sent is not black) in some sample, or is
// covered (white or black in its place sends the same) in every one, or
// neither; and that the house's showing, hidden_by and covered cells, its
// amber line, and /why?look's lit and dark strips agree. For every strip,
// /why?strip's lit lights and dark strips are the lights the oracle's
// frame sends light to, dimmers applied; and the dimmer fix names exactly
// the looks a raise would light more.
//
// The looks are solids in every blend (over at full and half strength,
// replace at half, add, max, multiply), black, at brightness 0 and at
// strength 0; effects that light only some lights (a still chase with
// gaps, over nothing or over its black background; Sparkle), only at some
// times (a chase with long gaps), never (a breath whose top is 0), with
// colors that vary along the strip (a gradient); a composite and a show.
// They go on four places, two to a stack in every order, in two color
// schemes (red, blue and white, whose channels are disjoint or shared;
// and white, white and red, for equal colors), and in a fixed sample of
// three; with the dimmers at 100%, one zone at 0% and the whole house at
// 0%. Everything is enumerated, so it runs the same every time.

type agreeKind struct {
	name   string
	effect string
	params func(color string) map[string]any
}

var agreeKinds = []agreeKind{
	{"opaque", "solid", func(c string) map[string]any { return map[string]any{"color": c} }},
	{"half", "solid", func(c string) map[string]any { return map[string]any{"color": c, "opacity": 0.5} }},
	{"replace-half", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "replace", "opacity": 0.5} }},
	{"adds", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "add"} }},
	{"max", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "max"} }},
	{"multiply", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "multiply"} }},
	{"black", "solid", func(string) map[string]any { return map[string]any{"color": "#000000"} }},
	{"zero-brightness", "solid", func(c string) map[string]any { return map[string]any{"color": c, "brightness": 0} }},
	{"zero-strength", "solid", func(c string) map[string]any { return map[string]any{"color": c, "opacity": 0} }},
	{"still-gaps", "chase", func(c string) map[string]any {
		return map[string]any{"colors": []any{c}, "speed": "0 m/s", "width": "0.2 m", "spacing": "1 m", "overlay": true}
	}},
	{"still-gaps-background", "chase", func(c string) map[string]any {
		return map[string]any{"colors": []any{c}, "speed": "0 m/s", "width": "0.2 m", "spacing": "1 m"}
	}},
	{"long-gaps", "chase", func(c string) map[string]any {
		return map[string]any{"colors": []any{c}, "speed": "1 m/s", "width": "0.1 m", "spacing": "30 m", "tail": "0 m", "overlay": true}
	}},
	{"breath-at-zero", "breathe", func(c string) map[string]any { return map[string]any{"color": c, "max": 0} }},
	{"sparkle", "sparkle", func(c string) map[string]any { return map[string]any{"color": c, "density": "20 /m/s"} }},
	{"gradient", "gradient", func(string) map[string]any { return map[string]any{"palette": "Rainbow"} }},
	{"composite", "glitter", func(string) map[string]any { return map[string]any{} }},
	{"show", "evening", func(string) map[string]any { return map[string]any{} }},
}

var agreePlaces = []struct {
	name            string
	targets, except []string
}{
	{"everything", []string{"everything"}, nil},
	{"porch", []string{"porch"}, nil},
	{"part of the eave", []string{"shed-north"}, nil},
	{"everything but the porch", []string{"everything"}, []string{"porch"}},
}

var agreeSchemes = [][]string{{"#ff0000", "#0000ff", "#ffffff"}, {"#ffffff", "#ffffff", "#ff0000"}}

type agreeLook struct{ kind, place int }

type agreeCase struct {
	looks  []agreeLook // bottom first
	scheme int
	zone   string // a zone at 0%, or ""
	master float64
}

func (c agreeCase) String() string {
	s := ""
	for i, l := range c.looks {
		s += fmt.Sprintf("[%d %s on %s] ", i, agreeKinds[l.kind].name, agreePlaces[l.place].name)
	}
	return fmt.Sprintf("%scolors %v, zone 0%%: %q, house %v", s, agreeSchemes[c.scheme], c.zone, c.master)
}

func agreeCases() []agreeCase {
	placePairs := [][2]int{{0, 0}, {0, 1}, {1, 0}, {2, 3}}
	var out []agreeCase
	n := 0
	for a := range agreeKinds {
		for b := range agreeKinds {
			for pi, pp := range placePairs {
				c := agreeCase{looks: []agreeLook{{a, pp[0]}, {b, pp[1]}}, scheme: (a + b + pi) % 2, master: 1}
				switch {
				case n%11 == 5:
					c.master = 0
				case n%3 == 1:
					c.zone = "porch"
				}
				out = append(out, c)
				n++
			}
		}
	}
	// Three to a stack: a fixed stride through every kind and place.
	all := len(agreeKinds) * len(agreePlaces)
	for i := 0; i < all*all*all; i += 401 {
		x, y, z := i/(all*all), i/all%all, i%all
		look := func(v int) agreeLook { return agreeLook{v / len(agreePlaces), v % len(agreePlaces)} }
		out = append(out, agreeCase{looks: []agreeLook{look(x), look(y), look(z)}, scheme: i % 2, zone: []string{"", "porch"}[i%2], master: 1})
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
	// frame renders the active looks (top first) at t, with no dimmers. A
	// look replaced for the oracle has an id of its own, so the engine
	// builds it afresh; the others keep theirs and their revision.
	frame := func(act []stack.Active, t time.Time) []color.Color {
		rl := g.view.Engine.Resolve(act, nil)
		comp.Master, comp.Gain = 1, nil
		comp.Render(clock.Frame{T: clock.Seconds(t), Time: t, Dt: 0.025}, rl, buf)
		return slices.Clone(buf.Pix)
	}
	gains := func(master float64, zones map[string]float64) []float32 {
		out := make([]float32, n)
		for p := range out {
			out[p] = float32(master)
		}
		for _, z := range g.view.Config.Zones {
			if v, ok := zones[z.ID]; ok {
				for _, p := range g.lights.zoneLights[z.ID] {
					out[p] *= float32(v)
				}
			}
		}
		return out
	}
	solid := func(l stack.Layer, c string) stack.Layer {
		l.Effect, l.Preset, l.Params = "solid", "", map[string]any{"color": c, "fade_in": "0 s", "fade_out": "0 s"}
		return l
	}

	cases := agreeCases()
	failures := 0
	seq := uint64(0)
	for ci, c := range cases {
		if failures > 40 {
			t.Fatal("too many failures")
		}
		fail := func(format string, args ...any) {
			failures++
			t.Errorf("case %d, %v: %s", ci, c, fmt.Sprintf(format, args...))
		}
		a.Stack.Clear(journal.API)
		start := time.Now()
		a.Stack.Frame(start.Add(time.Hour), nil) // drops what was taken off
		setDimmers(t, a, c.master, c.zone)
		for i, l := range c.looks {
			k := agreeKinds[l.kind]
			params := k.params(agreeSchemes[c.scheme][i])
			params["fade_in"], params["fade_out"] = "0 s", "0 s"
			sl := stack.Layer{Effect: k.effect, Params: params}
			pl := agreePlaces[l.place]
			sl.SetPlace(pl.targets, pl.except)
			if _, err := a.Stack.Push(journal.API, sl); err != nil {
				t.Fatalf("case %d: %v", ci, err)
			}
		}
		zones := map[string]float64{}
		if c.zone != "" {
			zones[c.zone] = 0
		}
		gainNow := gains(c.master, zones)
		// Two samples, at two instants 0.7 s apart, through the app's
		// own frame loop.
		times := []time.Time{start.Add(time.Second), start.Add(1700 * time.Millisecond)}
		var actives [][]stack.Active
		var scales [][]float32 // the power limit's scale per light, per sample
		for _, at := range times {
			u.power.request()
			seq++
			if err := a.RenderFrame(clock.Frame{Seq: seq, Time: at, T: clock.Seconds(at), Dt: 0.025}); err != nil {
				t.Fatal(err)
			}
			actives = append(actives, slices.Clone(a.Observed().Active))
			sc := make([]float32, n)
			for p := range sc {
				sc[p] = 1
			}
			if ls, ok := a.Stage().(output.LightScaler); ok {
				if s := ls.LightScales(); len(s.Class) == n {
					for p := range sc {
						sc[p] = s.Scale[s.Class[p]]
					}
				}
			}
			scales = append(scales, sc)
			seq++
			later := at.Add(25 * time.Millisecond)
			if err := a.RenderFrame(clock.Frame{Seq: seq, Time: later, T: clock.Seconds(later), Dt: 0.025}); err != nil {
				t.Fatal(err)
			}
		}
		h, paths := u.houseDetail()
		layers := a.Stack.List()
		// The oracle, per sample and per look.
		type oracle struct {
			full        []color.Color
			without     [][]color.Color
			white, dark [][]color.Color
		}
		var or []oracle
		for s, act := range actives {
			o := oracle{full: frame(act, times[s])}
			for i := range act {
				o.without = append(o.without, frame(slices.Delete(slices.Clone(act), i, i+1), times[s]))
				w, d := slices.Clone(act), slices.Clone(act)
				w[i].Layer, d[i].Layer = solid(w[i].Layer, "#ffffff/ff"), solid(d[i].Layer, "#000000")
				w[i].ID, d[i].ID = "oracle-white-"+w[i].ID, "oracle-black-"+d[i].ID
				o.white, o.dark = append(o.white, frame(w, times[s])), append(o.dark, frame(d, times[s]))
			}
			or = append(or, o)
		}
		for i, l := range layers {
			pix, _ := g.view.Engine.Pixels(&l)
			lp := paths[i]
			if lp.id != l.ID || !lp.measured {
				fail("look %d is not measured", i)
				continue
			}
			lightsBy := 0
			stripLit := map[int32]bool{}
			want := make([]uint8, len(pix))
			coveredN := 0
			for k, p := range pix {
				lit, hidden := false, true
				for s, o := range or {
					if oDiffers(o.full[p], o.without[i][p]) && sentAt(o.full[p], gainNow[p], scales[s][p]) {
						lit = true
					}
					if oDiffers(o.white[i][p], o.dark[i][p]) {
						hidden = false
					}
				}
				switch {
				case lit:
					want[k] = atNothing
				case hidden:
					want[k] = atCovered
					coveredN++
				default:
					want[k] = atNoLight
				}
				s := g.lights.strip[p]
				if lit && gainNow[p] > 0 {
					lightsBy++
					stripLit[s] = true
				} else if _, ok := stripLit[s]; !ok {
					stripLit[s] = false
				}
			}
			for k := range want {
				if lp.at[k] != want[k] {
					fail("look %d, light %d: measured %d, the oracle %d", i, pix[k], lp.at[k], want[k])
					break
				}
			}
			hl := h.Looks[i]
			if want := showing(len(pix), coveredN); hl.Showing != want {
				fail("look %d: showing %q, the oracle %q", i, hl.Showing, want)
			}
			if (len(hl.HiddenBy) > 0) != (coveredN > 0) {
				fail("look %d: hidden by %v with %d covered", i, hl.HiddenBy, coveredN)
			}
			_, wantCovered := g.lights.cells(pix, lookMeasure{ok: true, at: want})
			if !slices.Equal(hl.Covered, wantCovered) {
				fail("look %d: covered %v, the oracle %v", i, hl.Covered, wantCovered)
			}
			if (hl.NotShowing == nil) != (lightsBy > 0) {
				fail("look %d: not showing %+v, and it lights %d lights", i, hl.NotShowing, lightsBy)
			}
			w, _ := u.whyLookIn(g, h, paths, l.ID)
			if w.Lit != lightsBy {
				fail("look %d: why says %d lit, the oracle %d", i, w.Lit, lightsBy)
			}
			var dark []string
			for si, st := range g.site.Strips {
				if lit, seen := stripLit[int32(si)]; seen && !lit {
					dark = append(dark, st.ID)
				}
			}
			if !slices.Equal(w.DarkStrips, dark) && !(len(w.DarkStrips) == 0 && len(dark) == 0) {
				fail("look %d: why's dark strips %v, the oracle's %v", i, w.DarkStrips, dark)
			}
			for _, st := range w.Steps {
				checkFix(t, st)
			}
			// The dimmer fix lights exactly the looks it says.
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
				gainAfter := gains(master, after)
				var grew []string
				selfGrew := false
				for j, lj := range layers {
					pj, _ := g.view.Engine.Pixels(&lj)
					more := false
					for _, p := range pj {
						if gainNow[p] > 0 || gainAfter[p] == 0 {
							continue
						}
						for s, o := range or {
							if oDiffers(o.full[p], o.without[j][p]) && sentAt(o.full[p], gainAfter[p], scales[s][p]) {
								more = true
							}
						}
					}
					if more && j == i {
						selfGrew = true
					} else if more {
						grew = append(grew, lj.ID)
					}
				}
				var named []string
				for _, al := range fix.AlsoLooks {
					named = append(named, al.ID)
				}
				if !slices.Equal(named, grew) && !(len(named) == 0 && len(grew) == 0) {
					fail("look %d: the fix says it also lights %v, the oracle %v (%q)", i, named, grew, fix.Also)
				}
				if nothing := strings.HasPrefix(fix.Also, "Lights nothing"); nothing != (!selfGrew && len(grew) == 0) {
					fail("look %d: the fix says %q; it lights this look %v, others %v", i, fix.Also, selfGrew, grew)
				}
			}
		}
		for si, s := range g.site.Strips {
			lit := 0
			for p := s.First; p <= s.Last; p++ {
				for s, o := range or {
					if oSends(o.full[p].Scale(gainNow[p] * scales[s][p])) {
						lit++
						break
					}
				}
			}
			w, _ := u.whyStripIn(g, h, paths, si)
			if w.Lit != lit {
				fail("strip %s: why says %d lit, the oracle %d", s.ID, w.Lit, lit)
			}
			if (len(w.DarkStrips) == 1) != (lit == 0) {
				fail("strip %s: dark strips %v with %d lit", s.ID, w.DarkStrips, lit)
			}
			if (w.First < 0) != (lit == w.Lights) {
				fail("strip %s: first blocking step %d with %d of %d lit", s.ID, w.First, lit, w.Lights)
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

// The oracle's own reading of a color: what the output stage sends, linear
// light in 8 bits a channel, before its dithering.
func oByte(v float32) int {
	switch {
	case !(v > 0):
		return 0
	case v >= 1:
		return 255
	}
	return int(math.Round(float64(v) * 255))
}

func oSends(c color.Color) bool {
	return oByte(c.R) > 0 || oByte(c.G) > 0 || oByte(c.B) > 0 || oByte(c.W) > 0
}

func oDiffers(a, b color.Color) bool {
	return oByte(a.R) != oByte(b.R) || oByte(a.G) != oByte(b.G) || oByte(a.B) != oByte(b.B) || oByte(a.W) != oByte(b.W)
}

// sentAt reports whether a light of color c sends light with the dimmers'
// gain and the power limit's scale; under a dimmer at 0%, whether it would
// before the dimmers (the light path names the dimmer).
func sentAt(c color.Color, gain, scale float32) bool {
	if gain == 0 {
		return oSends(c)
	}
	return oSends(c.Scale(gain * scale))
}
