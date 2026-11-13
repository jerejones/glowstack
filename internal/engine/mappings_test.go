// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package engine

import (
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// One frame, one set of mappings (WP11 review 1, S1): a travel saved
// while a frame is resolved, between one layer's build and the next's, is
// not in that frame; both layers draw the travel as it was, and the next
// frame draws both along the new one, each keeping its pattern. The
// interleaving is forced: the effect's factory, which a build calls after
// its mapping lookup, puts the new set in place for the first layer.
func TestAFrameUsesOneSetOfMappings(t *testing.T) {
	e, _, c := setup(t)
	old := e.mappings.Load()
	turned, err := layout.SolveSpatial(e.layout, &config.Mapping{ID: "east-west", Kind: config.KindAxis, Direction: []float64{0, 1, 0}})
	if err != nil {
		t.Fatal(err)
	}
	next := old.Replace(map[string]*layout.Mapping{"east-west": turned})
	first := true
	e.effects.MustRegister(&render.Def{ID: "swaps-mappings", Coords: render.CoordU, New: func() render.Effect {
		if first {
			first = false
			e.SetMappings(next)
		}
		return &counter{}
	}})
	active := []stack.Active{
		{Layer: stack.Layer{ID: "a", Target: "yard", Effect: "swaps-mappings", Created: c.Now(), Params: map[string]any{"mapping": "east-west"}}},
		{Layer: stack.Layer{ID: "b", Target: "yard", Effect: "swaps-mappings", Created: c.Now(), Params: map[string]any{"mapping": "east-west"}}},
	}
	was, _ := old.Get("east-west")
	e.ResolveWith(old, active, nil)
	if a, b := e.cache["a"].shape.mapping, e.cache["b"].shape.mapping; a != was || b != was {
		t.Fatal("one frame drew east-west as two travels")
	}
	effect := e.cache["a"].layer.Effect
	e.Resolve(active, nil)
	if a, b := e.cache["a"].shape.mapping, e.cache["b"].shape.mapping; a != turned || b != turned {
		t.Error("the next frame did not draw the saved travel")
	}
	if e.cache["a"].layer.Effect != effect {
		t.Error("following the saved travel restarted the pattern")
	}
}
