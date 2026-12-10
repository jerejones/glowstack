// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package layout_test

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// MultiOutputFiles is a small made-up site whose strips take LEDs from
// several outputs: hop skips an output on controller a, span goes from a
// (backwards) onto b, and back runs against its offset order from b onto
// a.
var multiOutputFiles = map[string]string{
	config.ControllersFileName: `schema: 1
controllers:
  - { id: a, host: 192.0.2.1, outputs: [{ count: 10 }, { count: 10 }, { count: 10 }] }
  - { id: b, host: 192.0.2.2, outputs: [{ count: 10 }, { count: 5 }] }
`,
	config.LayoutFileName: `schema: 1
pitch: 1/10 m
strips:
  - id: hop
    controller: a
    outputs: [1, 3]
    path: [h0, h1, h2]
    anchors: [{ node: h1, offset: 12 }]
  - id: span
    outputs:
      - { controller: a, output: 2, leds: [0, 4], reverse: true }
      - { controller: b, output: 1 }
    path: [h2, s1, s2]
  - id: back
    controller: b
    outputs: [{ controller: a, output: 2, leds: [5, 9] }, 2]
    reverse: true
    path: [s2, t]
corners:
  - { id: h0 }
`,
	config.MappingsFileName: `schema: 1
flows:
  - { id: along, origin: h0 }
`,
}

func loadMultiOutput(t *testing.T) (*config.Config, *layout.Layout) {
	t.Helper()
	dir, data := t.TempDir(), t.TempDir()
	for name, body := range multiOutputFiles {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// The calibrated anchor counts along span: its 7th LED is b:2.
	anchors := "schema: 1\nanchors:\n  - { run: span, node: s1, offset: 7, pixels: 15 }\n"
	if err := os.WriteFile(filepath.Join(data, config.AnchorsFileName), []byte(anchors), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(dir, data)
	if err != nil {
		t.Fatal(err)
	}
	l, err := layout.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return cfg, l
}

// stripLEDs names a strip's pixels as controller:index, in path order.
func stripLEDs(l *layout.Layout, id string) []string {
	ri, _ := l.StripIndex(id)
	var out []string
	for _, g := range l.Strips[ri].Pixels {
		px := l.Pixels[g]
		out = append(out, fmt.Sprintf("%s:%d", l.Controllers[px.Controller].ID, px.Index))
	}
	return out
}

func seq(ctl string, from, to int) []string {
	var out []string
	step := 1
	if to < from {
		step = -1
	}
	for i := from; ; i += step {
		out = append(out, fmt.Sprintf("%s:%d", ctl, i))
		if i == to {
			return out
		}
	}
}

func TestStripsOverSeveralOutputs(t *testing.T) {
	t.Parallel()
	_, l := loadMultiOutput(t)
	for id, want := range map[string][]string{
		"hop":  append(seq("a", 0, 9), seq("a", 20, 29)...),
		"span": append(seq("a", 14, 10), seq("b", 0, 9)...),
		"back": append(seq("b", 14, 10), seq("a", 19, 15)...),
	} {
		if got := stripLEDs(l, id); fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("%s: %v, want %v", id, got, want)
		}
	}
	for id, want := range map[string]int{"hop": 2, "span": 2, "back": 2} {
		ri, _ := l.StripIndex(id)
		r := &l.Strips[ri]
		if len(r.Stretches) != want || r.Contiguous() || r.Count != len(r.Pixels) {
			t.Errorf("%s: %d stretches, count %d of %d pixels", id, len(r.Stretches), r.Count, len(r.Pixels))
		}
		// Every pixel knows its strip and its distance along it.
		for k, g := range r.Pixels {
			px := l.Pixels[g]
			if px.Strip != int32(ri) || r.K(g) != k {
				t.Fatalf("%s pixel %d: strip %d, k %d", id, k, px.Strip, r.K(g))
			}
			if want := (float64(k) + 0.5) * 0.1; math.Abs(float64(px.StripDist)-want) > 1e-4 {
				t.Fatalf("%s pixel %d at %.3f m, want %.3f", id, k, px.StripDist, want)
			}
		}
	}
	// Anchor offsets count along the strip in offset order: hop's 12th LED
	// is on output 3, span's 7th on controller b.
	for _, c := range []struct {
		run, node, led string
		at             float64
	}{{"hop", "h1", "a:22", 12.5}, {"span", "s1", "b:2", 7.5}} {
		ri, _ := l.StripIndex(c.run)
		r := &l.Strips[ri]
		found := false
		for _, a := range r.Anchors {
			if l.Corners[a.Corner].ID == c.node {
				found = true
				g := r.Pixels[int(a.At)]
				led := fmt.Sprintf("%s:%d", l.Controllers[l.Pixels[g].Controller].ID, l.Pixels[g].Index)
				if a.At != c.at || led != c.led {
					t.Errorf("%s/%s at %v (%s), want %v (%s)", c.run, c.node, a.At, led, c.at, c.led)
				}
			}
		}
		if !found {
			t.Errorf("%s/%s: no anchor", c.run, c.node)
		}
	}
}

// A travel from h0 reaches every pixel in path order, across outputs and
// controllers.
func TestTravelAcrossOutputs(t *testing.T) {
	t.Parallel()
	cfg, l := loadMultiOutput(t)
	ms, err := layout.SolveMappings(l, cfg)
	if err != nil {
		t.Fatal(err)
	}
	m, ok := ms.Get("along")
	if !ok {
		t.Fatal("no travel along")
	}
	prev := float32(-1)
	for _, id := range []string{"hop", "span", "back"} {
		ri, _ := l.StripIndex(id)
		for k, g := range l.Strips[ri].Pixels {
			if m.U[g] <= prev {
				t.Fatalf("%s pixel %d: u %.4f after %.4f", id, k, m.U[g], prev)
			}
			prev = m.U[g]
		}
	}
}

func TestStripOutputErrors(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct{ name, strip, want string }{
		{"overlap", "{ id: x, controller: a, outputs: [1, { output: 1, leds: [3, 4] }], path: [p, q] }", "overlaps run x at a:3–4"},
		{"unknown controller", "{ id: x, outputs: [{ controller: z, output: 1 }], path: [p, q] }", `unknown controller "z"`},
		{"leds outside", "{ id: x, controller: a, outputs: [{ output: 2, leds: [0, 10] }], path: [p, q] }", "leds [0, 10] outside output 2's 0–9"},
		{"both keys", "{ id: x, controller: a, output: 1, path: [p, q] }\n  - { id: y, controller: b, output: 1, path: [q, r] }\nruns: []", `give "strips" or "runs", not both`},
		{"anchor offset", "{ id: x, controller: a, outputs: [1, 3], path: [p, q, r], anchors: [{ node: q, offset: 20 }] }", "offset 20 outside run \"x\"'s 0–19"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			files := map[string]string{
				config.ControllersFileName: multiOutputFiles[config.ControllersFileName],
				config.LayoutFileName:      "schema: 1\npitch: 1/10 m\nstrips:\n  - " + tt.strip + "\n",
			}
			for name, body := range files {
				if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			cfg, err := config.Load(dir, "")
			if err == nil {
				_, err = layout.Build(cfg)
			}
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error = %v, want %q", err, tt.want)
			}
		})
	}
}

// TestAreaOffsetOffRun: an area's numeric offset past a run's last LED is
// an error, even where counting on from that LED lands on another of the
// run's outputs (offset 25 of outputs [2, 1] would be a:15, its offset 5).
func TestAreaOffsetOffRun(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	files := map[string]string{
		config.ControllersFileName: multiOutputFiles[config.ControllersFileName],
		config.LayoutFileName:      "schema: 1\npitch: 1/10 m\nstrips:\n  - { id: x, controller: a, outputs: [2, 1], path: [p, q] }\n",
		config.AreasFileName:       "schema: 1\nareas:\n  - { id: z, include: [{ run: x, from: 25 }] }\n",
	}
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cfg, err := config.Load(dir, "")
	if err == nil {
		_, err = layout.Build(cfg)
	}
	if want := "run x has no offset 25 (it has 0–19)"; err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("error = %v, want %q", err, want)
	}
}
