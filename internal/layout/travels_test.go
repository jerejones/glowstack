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

// The travels kept by the app go over mappings.yaml when the config
// loads: a config travel changed here takes the config's place (its
// order kept), one made here is added, a deleted id is each strip by
// itself unless the config files define it. One that no longer solves
// on the layout never stops the load: a config travel changed here falls
// back to the config's, one made here to each strip by itself, each with
// a warning.
func TestSavedTravelsGoOverTheConfigs(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	saved := `schema: 1
travels:
  - { id: front-sweep, origin: gate-w }
  - { id: from-gate, origin: no-such-node }
  - { id: drift, kind: radial, center: shed-se }
  - { id: lost, kind: radial, center: no-such-node }
deleted: [gone, east-west]
`
	if err := os.WriteFile(filepath.Join(data, config.TravelsFileName), []byte(saved), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load("../../examples/fictional/config", data)
	if err != nil {
		t.Fatal(err)
	}
	var flows []string
	for _, f := range cfg.Flows {
		flows = append(flows, f.ID+":"+f.Origin)
	}
	if want := []string{"front-sweep:gate-w", "from-gate:no-such-node"}; !slices.Equal(flows, want) {
		t.Errorf("flows %v, want %v", flows, want)
	}
	l, err := layout.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	ms, err := layout.SolveMappings(l, cfg)
	if err != nil {
		t.Fatalf("a saved travel that doesn't fit stopped the load: %v", err)
	}
	kind := func(id string) string {
		m, ok := ms.Get(id)
		if !ok {
			return "none"
		}
		return m.Kind
	}
	for id, want := range map[string]string{"front-sweep": "flow", "from-gate": "flow", "drift": "radial", "lost": "local", "gone": "local", "east-west": "axis"} {
		if got := kind(id); got != want {
			t.Errorf("%s is %s, want %s", id, got, want)
		}
	}
	if m, _ := ms.Get("from-gate"); m.Flow == nil || l.Corners[m.Flow.Origin].ID != "gate-w" {
		t.Error("a changed config travel that doesn't fit did not fall back to the config's")
	}
	if got := ms.Warnings.Error(); !strings.Contains(got, "from-gate as saved here doesn't fit") || !strings.Contains(got, "lost as saved here doesn't fit") {
		t.Errorf("warnings: %s", got)
	}
	// Replace keeps every other mapping as it was.
	drift, _ := ms.Get("drift")
	next := ms.Replace(map[string]*layout.Mapping{"lost": drift})
	a, _ := ms.Get("front-sweep")
	b, _ := next.Get("front-sweep")
	if a != b || kind("lost") != "local" {
		t.Error("Replace changed a mapping it was not given, or the set it was made from")
	}
	if m, _ := next.Get("lost"); m != drift {
		t.Error("Replace did not put the mapping given in place")
	}
}
