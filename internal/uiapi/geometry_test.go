// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/binary"
	"encoding/json"
	"github.com/jerejones/glowstack/internal/uiapi/site"
	"math"
	"net/http"
	"testing"
)

// light is one row of the geometry table, read back.
type light struct {
	x, y, z float32
	strip   uint16
	flags   uint16
}

func readGeometry(t *testing.T, b []byte) (gen, count, strips uint32, lights []light) {
	t.Helper()
	if len(b) < site.GeometryHeader || string(b[:4]) != "GSG1" {
		t.Fatalf("header % x", b[:min(len(b), 16)])
	}
	gen, count, strips = binary.LittleEndian.Uint32(b[4:]), binary.LittleEndian.Uint32(b[8:]), binary.LittleEndian.Uint32(b[12:])
	if len(b) != 16+16*int(count) {
		t.Fatalf("%d bytes for %d lights", len(b), count)
	}
	for i := 0; i < int(count); i++ {
		o := 16 + 16*i
		f := func(k int) float32 { return math.Float32frombits(binary.LittleEndian.Uint32(b[o+4*k:])) }
		lights = append(lights, light{f(0), f(1), f(2), binary.LittleEndian.Uint16(b[o+12:]), binary.LittleEndian.Uint16(b[o+14:])})
	}
	return gen, count, strips, lights
}

func TestGeometry(t *testing.T) {
	t.Parallel()
	for _, siteName := range []string{"fictional", "fictional-large"} {
		t.Run(siteName, func(t *testing.T) {
			a := newSiteApp(t, siteName)
			srv := serve(t, a, Options{Files: built})
			res, body := get(t, srv.URL+"/api/ui/v1/geometry?gen=0")
			if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "application/octet-stream" || res.Header.Get("ETag") == "" {
				t.Fatalf("%d %v", res.StatusCode, res.Header)
			}
			gen, count, strips, lights := readGeometry(t, []byte(body))
			_, sbody := get(t, srv.URL+"/api/ui/v1/site?gen=0")
			var s Site
			if err := json.Unmarshal([]byte(sbody), &s); err != nil {
				t.Fatal(err)
			}
			if gen != 0 || int(count) != s.Lights || int(strips) != len(s.Strips) {
				t.Fatalf("gen %d, %d lights, %d strips; the site has %d and %d", gen, count, strips, s.Lights, len(s.Strips))
			}
			l := a.Current().Layout
			// Each strip's lights carry its index; the rest none.
			want := make([]uint16, count)
			for i := range want {
				want[i] = NoStrip
			}
			dead := 0
			for k, st := range s.Strips {
				for p := st.First; p <= st.Last; p++ {
					want[p] = uint16(k)
				}
				dead += st.Dead
			}
			gotDead := 0
			for i, lt := range lights {
				if lt.strip != want[i] {
					t.Fatalf("light %d: strip %d, want %d", i, lt.strip, want[i])
				}
				if lt.flags&site.FlagDead != 0 {
					if lt.strip != NoStrip {
						gotDead++
					}
					if !l.Pixels[i].Dead {
						t.Errorf("light %d flagged dead", i)
					}
				}
				px := l.Pixels[i]
				if px.HasPlan() && (lt.x != px.X || lt.y != px.Y || lt.z != px.Z) {
					t.Errorf("light %d at %v %v %v, want %v %v %v", i, lt.x, lt.y, lt.z, px.X, px.Y, px.Z)
				}
				if !px.HasPlan() && !math.IsNaN(float64(lt.x)) {
					t.Errorf("light %d has no position but %v", i, lt.x)
				}
			}
			if gotDead != dead {
				t.Errorf("%d dead lights on strips flagged, the site counts %d", gotDead, dead)
			}
			if res, _ := get(t, srv.URL+"/api/ui/v1/geometry?gen=9"); res.StatusCode != http.StatusConflict {
				t.Errorf("another generation: %d", res.StatusCode)
			}
		})
	}
}

// TestGeometryFlatSiteHasHeights checks that a flat site's lights all
// have positions, at the plan's height: the renderer draws it flat.
func TestGeometryFlatSiteHasHeights(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional")
	d := (&genCache{}).get(a)
	_, _, _, lights := readGeometry(t, d.geometry.body)
	onStrips := 0
	for _, lt := range lights {
		if lt.strip == NoStrip {
			continue
		}
		onStrips++
		if math.IsNaN(float64(lt.x)) || math.IsNaN(float64(lt.y)) || lt.z != 0 {
			t.Fatalf("light %+v", lt)
		}
	}
	if onStrips != 1082 {
		t.Errorf("%d lights on strips", onStrips)
	}
}
