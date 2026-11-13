// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"

	"github.com/jerejones/glowstack/internal/preset"
)

// catalogFixture is where the front end's unit tests read the catalog: the
// large fictional site's patterns with their settings, the settings common
// to every pattern, and every saved look's pattern and values. Its test
// (ui/src/kit/catalog.test.ts) holds that the generated settings screen
// has one control for every setting of every pattern, and reads every
// saved look's values.
const catalogFixture = "../../ui/src/kit/testdata/catalog.json"

type catalogLook struct {
	ID     string         `json:"id"`
	Name   string         `json:"name,omitempty"`
	Effect string         `json:"effect"`
	Params map[string]any `json:"params,omitempty"`
}

type catalog struct {
	Patterns       []Pattern     `json:"patterns"`
	CommonSettings []Setting     `json:"common_settings"`
	Looks          []catalogLook `json:"looks"`
}

// TestCatalogFixtureIsCurrent fails when the catalog the front end's tests
// read is not what the server says now. GLOWSTACK_UPDATE_CATALOG=1 writes
// it afresh.
func TestCatalogFixtureIsCurrent(t *testing.T) {
	a := newSiteApp(t, "fictional-large")
	site := siteOf(t, a)
	c := catalog{Patterns: site.Patterns, CommonSettings: site.CommonSettings}
	for _, p := range preset.New(a.Current().Config.Presets).List() {
		c.Looks = append(c.Looks, catalogLook{ID: p.ID, Name: p.Name, Effect: p.Effect, Params: p.Params})
	}
	want, err := json.MarshalIndent(c, "", " ")
	if err != nil {
		t.Fatal(err)
	}
	want = append(want, '\n')
	if os.Getenv("GLOWSTACK_UPDATE_CATALOG") == "1" {
		if err := os.WriteFile(catalogFixture, want, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	got, err := os.ReadFile(catalogFixture)
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("%s is not the server's catalog now; write it afresh: GLOWSTACK_UPDATE_CATALOG=1 go test ./internal/uiapi -run TestCatalogFixtureIsCurrent", catalogFixture)
	}
}
