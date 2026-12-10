// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package wled

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

func TestWLEDPresetWithTargetsExceptAndNonMainsegPS(t *testing.T) {
	f := newFixture(t)

	// Save a preset with targets and except.
	if _, _, err := f.a.SavePreset(journal.API, config.Preset{
		ID:      "shed-only",
		Name:    "Shed Only",
		Targets: []string{"shed"},
		Except:  []string{"shed-north"},
		Effect:  "solid",
		Params:  map[string]any{"color": "#ff0000"},
	}); err != nil {
		t.Fatal(err)
	}

	// Put a stray layer on segment 1 first so we verify applyPreset clears it.
	if _, err := f.a.Stack.Push(journal.API, stack.Layer{
		Owner: stack.WLEDOwner("front", 1), Target: "shed", Effect: "solid",
		Params: map[string]any{"color": "#0000ff"},
	}); err != nil {
		t.Fatal(err)
	}

	n, ok := f.d.presetNumber(f.a.Current().Config, "shed-only")
	if !ok {
		t.Fatal("preset shed-only has no WLED number")
	}

	// Apply preset via WLED with tt=20 (2.0 s fade-in).
	st := f.post(`{"ps":` + itoa(n) + `,"tt":20}`)
	if num(st["ps"]) != n {
		t.Fatalf("state ps = %v, want %d", st["ps"], n)
	}
	layers := f.a.Stack.List()
	if len(layers) != 1 {
		t.Fatalf("stack len = %d, want 1 (stray seg 1 layer should be cleared)", len(layers))
	}
	l := layers[0]
	if l.Preset != "shed-only" || !slices.Equal(l.Areas(), []string{"shed"}) || !slices.Equal(l.Except, []string{"shed-north"}) {
		t.Fatalf("layer place = %+v", l)
	}
	if l.Params["fade_in"] != "2 s" {
		t.Fatalf("fade_in = %v, want 2 s", l.Params["fade_in"])
	}

	// Also verify st.PS reports a shared preset when seg 0 is off and segs 1 & 2 share it.
	f.a.Stack.Clear(journal.API)
	for _, segIdx := range []int{1, 2} {
		area := f.a.Current().Config.Dimmers()[0].Segments[segIdx].Area
		if _, err := f.a.Stack.Push(journal.API, stack.Layer{
			Owner: stack.WLEDOwner("front", segIdx), Target: area, Preset: "shed-only",
		}); err != nil {
			t.Fatal(err)
		}
	}
	_, out := f.do(f.front, "GET", "/json/state", "")
	st = out.(map[string]any)
	if num(st["ps"]) != n {
		t.Fatalf("non-mainseg shared preset: ps = %v, want %d", st["ps"], n)
	}
}
