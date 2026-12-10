// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package layout_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
)

// zoneFiles is three strips of ten on one controller: s1 is 0–9, s2 is
// 10–19 and s3 is 20–29.
var zoneFiles = map[string]string{
	config.ControllersFileName: `schema: 1
controllers:
  - { id: c, host: 192.0.2.1, outputs: [{ count: 10 }, { count: 10 }, { count: 10 }] }
`,
	config.LayoutFileName: `schema: 1
pitch: 1/10 m
strips:
  - { id: s1, controller: c, output: 1, path: [a, b] }
  - { id: s2, controller: c, output: 2, path: [b, d] }
  - { id: s3, controller: c, output: 3, path: [d, e] }
`,
}

func loadZones(t *testing.T, areas string) (*config.Config, *layout.Layout, error) {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{config.AreasFileName: "schema: 1\n" + areas}
	for name, body := range zoneFiles {
		files[name] = body
	}
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cfg, err := config.Load(dir, "")
	if err != nil {
		return nil, nil, err
	}
	l, err := layout.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return cfg, l, nil
}

func zonePixels(t *testing.T, l *layout.Layout, id string) []int32 {
	t.Helper()
	a, ok := l.Area(id)
	if !ok {
		t.Fatalf("no zone %q", id)
	}
	return a.Pixels
}

func pixelRange(from, to int32) []int32 {
	var out []int32
	for p := from; p <= to; p++ {
		out = append(out, p)
	}
	return out
}

func dimmerIDs(cfg *config.Config) []string {
	var out []string
	for _, z := range cfg.Dimmers() {
		out = append(out, z.ID)
	}
	return out
}

// TestZoneGraph: zones include strips, strip ranges and other zones, to
// any depth; a zone may be in several, and a light reached twice (a
// diamond) is in the zone once.
func TestZoneGraph(t *testing.T) {
	cfg, l, err := loadZones(t, `zones:
  - { id: one, include: [s1] }
  - { id: two, include: [{ zone: one }, { strip: s2, to: 4 }] }
  - { id: three, include: [{ zone: one }, s3] }
  - id: top
    include: [{ zone: two }, { zone: three }]
    dimmer: true
  - { id: lamp, include: [{ strip: s3, after: 7 }], device: { mac: "02:00:00:00:00:01" } }
`)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := zonePixels(t, l, "two"), pixelRange(0, 14); !slices.Equal(got, want) {
		t.Errorf("two = %v, want %v", got, want)
	}
	want := append(pixelRange(0, 14), pixelRange(20, 29)...)
	if got := zonePixels(t, l, "top"); !slices.Equal(got, want) {
		t.Errorf("top = %v, want %v", got, want)
	}
	// Dimmers are opt-in (dimmer: true), or implied by a device.
	if got := dimmerIDs(cfg); !slices.Equal(got, []string{"top", "lamp"}) {
		t.Errorf("dimmers %v, want top and lamp", got)
	}
}

// TestZoneCycles: a zone that includes itself, directly or through
// others, is an error naming the chain.
func TestZoneCycles(t *testing.T) {
	for _, c := range []struct{ areas, want string }{
		{"areas:\n  - { id: a, include: [{ zone: a }] }\n", `zone "a" includes itself: a → a`},
		{`areas:
  - { id: a, include: [s1, { zone: b }] }
  - { id: b, include: [{ zone: c }] }
  - { id: c, include: [s2, { area: a }] }
`, `zone "a" includes itself: a → b → c → a`},
		// A zones: entry naming another zone takes that zone's lights.
		{"areas:\n  - { id: a, include: [{ zone: w }] }\nzones:\n  - { id: w, area: a }\n", `zone "a" includes itself: a → w → a`},
	} {
		_, _, err := loadZones(t, c.areas)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%q: err %v, want %q", c.areas, err, c.want)
		}
	}
}

// TestZonesFileCompat: areas.yaml's areas: and zones: lists still load. A
// zones: entry whose area is its own id is that area, with a dimmer; one
// that names another area wraps it, so both ids stay zones.
func TestZonesFileCompat(t *testing.T) {
	cfg, l, err := loadZones(t, `areas:
  - { id: porch, include: [s1] }
  - { id: everything, include: [{ area: porch }, s2, s3] }
zones:
  - id: front
    area: everything
    device: { mac: "02:00:00:00:00:01" }
    segments: [{ area: everything }, { zone: porch }]
  - { id: porch, area: porch, mapping: local }
`)
	if err != nil {
		t.Fatal(err)
	}
	if got := dimmerIDs(cfg); !slices.Equal(got, []string{"front", "porch"}) {
		t.Errorf("dimmers %v, want front (wrapping) and porch (merged), in file order", got)
	}
	ids := func(zs []config.Zone) (out []string) {
		for _, z := range zs {
			out = append(out, z.ID+"="+z.Area)
		}
		return out
	}
	if got := ids(cfg.Zones); !slices.Equal(got, []string{"porch=porch", "everything=everything", "front=everything"}) {
		t.Errorf("zones %v", got)
	}
	porch := cfg.Dimmers()[1]
	if porch.Mapping != "local" || len(porch.Include) != 1 {
		t.Errorf("merged porch %+v", porch)
	}
	if front := cfg.Dimmers()[0]; front.Segments[1].Area != "porch" || !front.Device.Present() {
		t.Errorf("front %+v", front)
	}
	// The wrapper shows everything's lights and makes no place of its own.
	if got := zonePixels(t, l, "everything"); !slices.Equal(got, pixelRange(0, 29)) {
		t.Errorf("everything = %v", got)
	}
	if _, ok := l.Area("front"); ok || len(l.Areas) != 2 {
		t.Errorf("front made a place: %d places", len(l.Areas))
	}

	for _, c := range []struct{ areas, want string }{
		{"zones:\n  - { id: z, area: nope }\n", `zone "z": unknown area "nope"`},
		{"areas:\n  - { id: a, include: [s1] }\nzones:\n  - { id: z, area: a, include: [s2] }\n", `zone "z": give area or include, not both`},
		{"areas:\n  - { id: a, include: [s1] }\nzones:\n  - { id: a, area: b }\n  - { id: b, area: a }\n", `duplicate zone id "a"`},
	} {
		if _, _, err := loadZones(t, c.areas); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%q: err %v, want %q", c.areas, err, c.want)
		}
	}
}
