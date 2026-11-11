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
	t.Parallel()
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

// Looks put on through /api/v1 while saves are made over the look they
// name each show, ever after, what they showed as they went on: a look
// owns the version it was given, whichever that was (decision 17; WP1
// review 3, R6).
func TestLooksPutOnDuringSavesKeepTheirVersion(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	type put struct{ id, shows string }
	puts := make(chan put, 64)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for range 30 {
			var l struct{ ID string }
			r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "shed", "preset": "warm-white"}, &l)
			on, _ := r.a.Stack.Get(l.ID)
			_, params, _ := r.a.Current().Engine.Expand(&on)
			puts <- put{l.ID, fmt.Sprint(params)}
		}
	}()
	for i := range 10 {
		try := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": fmt.Sprintf("#%02x0000", 20*i+10)}}).must(t)
		sc.do("looks.save", "", map[string]any{"item": try.Item, "replace": "warm-white"}).must(t)
	}
	<-done
	close(puts)
	for p := range puts {
		l, ok := r.a.Stack.Get(p.id)
		if !ok {
			t.Fatalf("look %s isn't on", p.id)
		}
		if _, params, _ := r.a.Current().Engine.Expand(&l); fmt.Sprint(params) != p.shows {
			t.Fatalf("look %s showed %s as it went on and shows %v now", p.id, p.shows, params)
		}
	}
}
