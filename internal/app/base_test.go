// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"encoding/json"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/stack"
)

// A look is the same look whether its settings were read from the YAML
// library or from a layer's base in state.json, for a value of every kind
// of setting (render.ParamType), and different when a value differs.
func TestALookIsTheSameThroughYAMLAndJSON(t *testing.T) {
	t.Parallel()
	yaml := `schema: 1
presets:
  - id: every-kind
    effect: chase
    params:
      length: 0.5 m
      speed: 1 m/s
      duration: 250 ms
      rate: 2 /s
      density: 0.5 /m/s
      fraction: 1
      percent: 50%
      angle: 90
      degrees: 90 deg
      color: "#ff0000"
      colors: ["#ff0000", "#00ff00/80"]
      palette: [{at: 0, color: "#000000"}, {at: 1, color: "#ffffff"}]
      mapping: {kind: linear, from: [0, 0, 0], to: [1, 0, 0], steps: 3}
      enum: forward
      bool: true
      seed: 7
      int: 3
      number: 2
      fractional: 0.25
      list: [{a: 1, b: x}, {a: 2.5, b: [1, 2]}]
`
	f, err := config.DecodePresetsFile(config.SavedPresetsFileName, []byte(yaml))
	if err != nil {
		t.Fatal(err)
	}
	library := *baseOf(f.Presets[0])
	// As state.json gives it back.
	raw, err := json.Marshal(library)
	if err != nil {
		t.Fatal(err)
	}
	var stored stack.Base
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	if !sameLook(library, stored) {
		t.Fatalf("the same look read back from state.json is another:\n%#v\n%#v", library.Params, stored.Params)
	}
	for _, k := range []string{"fraction", "angle", "number", "list", "palette"} {
		other := stored
		other.Params = map[string]any{}
		for kk, v := range stored.Params {
			other.Params[kk] = v
		}
		other.Params[k] = "something else"
		if sameLook(library, other) {
			t.Errorf("a look whose %s differs is the same look", k)
		}
	}
}
