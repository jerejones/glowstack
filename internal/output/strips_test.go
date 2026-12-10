// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package output

import (
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
)

// A strip over outputs that skip one, and a strip that goes from one
// controller onto another, land their lights at the right controller
// indices and are metered on both controllers.
func TestStripsOverSeveralOutputs(t *testing.T) {
	dir := t.TempDir()
	for name, body := range map[string]string{
		config.ControllersFileName: `schema: 1
controllers:
  - { id: a, host: 192.0.2.1, channels: rgb, power: { led_ma: { r: 10, g: 10, b: 10 } }, outputs: [{ count: 10 }, { count: 10 }, { count: 10 }] }
  - { id: b, host: 192.0.2.2, channels: rgb, power: { led_ma: { r: 10, g: 10, b: 10 } }, outputs: [{ count: 10 }] }
`,
		config.LayoutFileName: `schema: 1
pitch: 1/10 m
strips:
  - { id: hop, controller: a, outputs: [1, 3], path: [h0, h1] }
  - id: span
    outputs: [{ controller: a, output: 2, reverse: true }, { controller: b, output: 1 }]
    path: [h1, s1]
`,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cfg, err := config.Load(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	l, err := layout.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	p, err := NewPipeline(l, cfg)
	if err != nil {
		t.Fatal(err)
	}
	// Light each strip's k-th pixel along its path at red k+1 (of 255).
	buf := render.NewBuffer(len(l.Pixels))
	for _, r := range l.Strips {
		for k, g := range r.Pixels {
			buf.Pix[g] = color.Color{R: float32(k+1) / 255, A: 1}
		}
	}
	p.RequestStrips()
	frames := run(t, p, l, buf, 1, 1)
	red := map[string][]int{}
	for _, f := range frames {
		for i := 0; i < len(f.Data); i += f.Channels {
			red[f.ID] = append(red[f.ID], int(f.Data[i]))
		}
	}
	want := map[string][]int{
		// hop: outputs 1 and 3 (1–10, 11–20); span: output 2 backwards (1–10).
		"a": {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20},
		// span carries on onto b (11–20).
		"b": {11, 12, 13, 14, 15, 16, 17, 18, 19, 20},
	}
	for id, w := range want {
		if got := red[id]; len(got) != len(w) {
			t.Fatalf("%s: %v, want %v", id, got, w)
		} else {
			for i := range w {
				if math.Abs(float64(got[i]-w[i])) > 1 {
					t.Fatalf("%s: %v, want %v", id, got, w)
				}
			}
		}
	}
	// Each strip draws for all of its lights, on whichever controller.
	strips := p.Power().Strips
	if len(strips) != 2 {
		t.Fatalf("strips %+v", strips)
	}
	for _, s := range strips {
		sum := 0.0
		for k := 1; k <= 20; k++ {
			sum += 10 * float64(k) / 255
		}
		if math.Abs(s.DrawnMA-sum) > 0.5 {
			t.Errorf("strip %s draws %.2f mA, want %.2f", s.Run, s.DrawnMA, sum)
		}
	}
}
