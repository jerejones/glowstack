// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/storage"
)

// WP1 review 3's findings.

// houseLights is what each look on the house plays: its pattern and
// every setting, expanded, and where.
func houseLights(t *testing.T, r *rig) string {
	t.Helper()
	var b strings.Builder
	eng := r.a.Current().Engine
	for _, l := range r.a.Stack.List() {
		effect, params, err := eng.Expand(&l)
		if err != nil {
			t.Fatalf("look %s can't be drawn: %v", l.ID, err)
		}
		raw, _ := json.Marshal([]any{l.ID, l.Areas(), l.Except, effect, params})
		fmt.Fprintf(&b, "%s\n", raw)
	}
	return b.String()
}

// R2. A library change needs a store that stages its writes: one that can
// only write whole would put the write after the decision, so it is
// refused and nothing changes.
func TestALibraryChangeNeedsAStagingStore(t *testing.T) {
	r := newRig(t, rigOptions{store: func(s storage.Store) storage.Store { return wholeWrites{s} }})
	sc := r.screen("")
	sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).refused(t, "bad_request")
	if p, _ := r.a.Current().Config.Preset("glitter"); p.Name != "Glitter" {
		t.Fatalf("renamed through a store that can't stage: %q", p.Name)
	}
	if raw, _ := r.a.Store.Read(config.SavedPresetsFileName); len(raw) > 0 {
		t.Fatalf("written: %s", raw)
	}
}

// wholeWrites is a store that can only write a file whole.
type wholeWrites struct{ storage.Store }

// warmHue is a warm white at any brightness: red over green over blue,
// with green well above none (red alone is not).
func warmHue(rgb []byte) bool {
	r, g, b := int(rgb[0]), int(rgb[1]), int(rgb[2])
	return r > 40 && r >= g && g >= b && 3*g > r
}
