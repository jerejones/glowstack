// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// TestZoneGainsMultiply: dimmers multiply down the zone graph, and a light
// a dimmer reaches twice (a diamond) gets its level once.
func TestZoneGainsMultiply(t *testing.T) {
	dir := t.TempDir()
	for name, body := range map[string]string{
		config.ControllersFileName: "schema: 1\ncontrollers:\n  - { id: c, host: 192.0.2.1, outputs: [{ count: 2 }, { count: 2 }, { count: 2 }] }\n",
		config.LayoutFileName: `schema: 1
pitch: 1/10 m
strips:
  - { id: s1, controller: c, output: 1, path: [a, b] }
  - { id: s2, controller: c, output: 2, path: [b, d] }
  - { id: s3, controller: c, output: 3, path: [d, e] }
`,
		config.AreasFileName: `schema: 1
areas:
  - { id: mid, include: [s2] }
  - { id: left, include: [s1, { zone: mid }], dimmer: true }
  - { id: right, include: [{ zone: mid }, s3], dimmer: true }
  - { id: top, include: [{ zone: left }, { zone: right }], dimmer: true }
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
	// mid has no dimmer, so a level for it does nothing.
	got := zoneGains(cfg, l, map[string]float64{"left": 0.5, "right": 0.4, "top": 0.1, "mid": 0}, nil)
	want := []float64{0.05, 0.05, 0.02, 0.02, 0.04, 0.04}
	for i := range want {
		if math.Abs(float64(got[i])-want[i]) > 1e-6 {
			t.Errorf("gains %v, want %v", got, want)
			break
		}
	}
}
