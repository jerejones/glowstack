// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// TestGapsAnswerIsWhatTheEngineDraws walks the catalog of both example
// sites and, for every pattern at its defaults, and for each pattern
// with an overlay setting with it on and off, renders frames on the
// whole house and checks the pattern's answer for that look against
// whether any light of the place was left transparent (decision E2.1).
// A light counts as left transparent where the look, alone on the house
// with blend over at full opacity, did not set it by itself (the
// compositor's Sole).
//
// Each pattern is checked once: the fictional site's catalog on it, and on
// the large site only the patterns the fictional site lacks (its own
// shows, whose acts take paths of their own).
func TestGapsAnswerIsWhatTheEngineDraws(t *testing.T) {
	t.Parallel()
	seen := map[string]bool{}
	for _, site := range []string{"fictional", "fictional-large"} {
		t.Run(site, func(t *testing.T) {
			a := newSiteApp(t, site)
			v := a.Current()
			everything := buildSite(v, a.Effects).Everything
			n := len(v.Layout.Pixels)
			checked := 0
			for _, d := range a.Effects.All() {
				if seen[d.ID] {
					continue
				}
				seen[d.ID] = true
				variants := []map[string]any{{}}
				if _, ok := d.Param("overlay"); ok {
					variants = []map[string]any{{"overlay": false}, {"overlay": true}}
				}
				for _, extra := range variants {
					params := map[string]any{render.ParamBlend: render.BlendOver}
					maps.Copy(params, extra)
					l := stack.Layer{ID: fmt.Sprintf("probe-%d", checked), Effect: d.ID, Target: everything, Params: params, Created: time.Unix(1_790_000_000, 0)}
					L, err := v.Engine.Inspect(&l)
					if err != nil {
						t.Fatalf("%s %v: %v", d.ID, extra, err)
					}
					want := L.Def.LeavesGaps(L.Params)
					layers := v.Engine.Resolve([]stack.Active{{Layer: l, Fade: 1}}, nil)
					if len(layers) != 1 {
						t.Fatalf("%s %v: did not resolve", d.ID, extra)
					}
					pix, err := v.Engine.Pixels(&l)
					if err != nil {
						t.Fatal(err)
					}
					// Frames through the look's first minutes, and through
					// a show's whole length: a show's gaps can come and go.
					length := 60.0
					if d.Extra != nil {
						length = 400
					}
					c := render.NewCompositor(n)
					buf := render.NewBuffer(n)
					sole := make([]int32, n)
					got := false
					for k := 0; k < 40 && !got; k++ {
						at := 0.25 + length*float64(k)/40
						c.Render(clock.Frame{Seq: uint64(k), T: L.Created + at, Dt: 0.025}, layers, buf)
						c.Sole(sole)
						for _, p := range pix {
							if sole[p] != 0 {
								got = true
								break
							}
						}
					}
					if got != want {
						t.Errorf("%s %v: LeavesGaps says %v; the frames %s", d.ID, extra, want, map[bool]string{true: "left a light transparent", false: "lit every light"}[got])
					}
					checked++
				}
			}
			t.Logf("%d patterns and settings checked", checked)
		})
	}
}
