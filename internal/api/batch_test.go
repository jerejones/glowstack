// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"net/http"
	"slices"
	"testing"
	"time"
)

func TestDeleteWithFadeOutQuery(t *testing.T) {
	f := newFixture(t, nil)
	id := f.push("porch", "#ff0000", map[string]any{"fade_in": "0s", "fade_out": "0s"})
	f.render(0)
	f.expect(f.porch, "100", "lit before delete")

	// DELETE /{id}?fade_out=2s overrides the layer's 0s fade_out.
	f.must(http.StatusNoContent, "DELETE", "/api/v1/layers/"+id+"?fade_out=2s", nil)
	f.render(time.Second)
	f.expect(f.porch, "~00", "mid-fade at 1s into 2s fade_out")
	f.render(2 * time.Second)
	f.expect(f.porch, "000", "dark after 2s fade_out")

	// DELETE /api/v1/layers?fade_out=0s clears immediately even when layer has a long fade_out.
	f.push("porch", "#00ff00", map[string]any{"fade_in": "0s", "fade_out": "30s"})
	f.render(0)
	f.expect(f.porch, "010", "lit before instant clear")
	f.must(http.StatusOK, "DELETE", "/api/v1/layers?fade_out=0s", nil)
	f.render(0)
	f.expect(f.porch, "000", "dark immediately with fade_out=0s")

	// Invalid fade_out returns 400.
	if code, _ := f.do("DELETE", "/api/v1/layers?fade_out=bogus", nil); code != http.StatusBadRequest {
		t.Fatalf("invalid fade_out: got %d, want 400", code)
	}
}

func TestPutLayersAtomicReplaceAndPresetTargets(t *testing.T) {
	f := newFixture(t, nil)

	// Save a preset with targets and except.
	saved := f.must(http.StatusCreated, "PUT", "/api/v1/presets/porch-less-north", map[string]any{
		"name":    "Porch & Shed less North",
		"targets": []string{"porch", "shed"},
		"except":  []string{"shed-north"},
		"effect":  "solid",
		"params":  map[string]any{"color": "#ff0000"},
	})
	if !slices.Equal(strs(saved["targets"]), []string{"porch", "shed"}) || !slices.Equal(strs(saved["except"]), []string{"shed-north"}) {
		t.Fatalf("saved preset targets/except: %v", saved)
	}

	// Start with an unrelated layer on yard.
	f.push("yard", "#0000ff", map[string]any{"fade_in": "0s", "fade_out": "30s"})

	// Atomic PUT /api/v1/layers replaces the stack, inherits preset targets/except,
	// clears the old layer immediately (fade_out=0s), and sets zone brightnesses.
	out := f.must(http.StatusOK, "PUT", "/api/v1/layers", map[string]any{
		"fade_out": "0s",
		"zones":    map[string]any{"front": 1, "porch": 1},
		"layers": []map[string]any{
			{"owner": "ha", "preset": "porch-less-north", "params": map[string]any{"fade_in": "0s"}},
		},
	})
	layers := out["layers"].([]any)
	if len(layers) != 1 {
		t.Fatalf("PUT layers count = %d, want 1", len(layers))
	}
	top := layers[0].(map[string]any)
	if top["preset"] != "porch-less-north" || !slices.Equal(strs(top["targets"]), []string{"porch", "shed"}) || !slices.Equal(strs(top["except"]), []string{"shed-north"}) {
		t.Fatalf("top layer = %v", top)
	}
	f.render(0)
	f.expect(f.porch, "100", "porch lit by preset")

	// All-or-nothing validation: a bad zone leaves the existing stack untouched.
	if code, _ := f.do("PUT", "/api/v1/layers", map[string]any{
		"zones":  map[string]any{"no-such-zone": 1},
		"layers": []map[string]any{},
	}); code != http.StatusBadRequest {
		t.Fatalf("bad zone PUT: got %d, want 400", code)
	}
	if f.app.Stack.Len() != 1 {
		t.Fatalf("failed PUT mutated stack: len=%d", f.app.Stack.Len())
	}
}
