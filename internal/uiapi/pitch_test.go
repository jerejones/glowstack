// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// A look on the house says the meters per light the renderer turns its
// lengths in lights ("12 px") into: the engine's own, for every strip of
// the large site, a place of mixed pitches, part of a strip and a look on
// two places. A screen converts lights with nothing else (WP5 review 1, M6).
func TestHouseLookPitchIsTheRenderers(t *testing.T) {
	a := newSiteApp(t, "fictional-large")
	serve(t, a, Options{})
	u := (&rig{a: a}).uiOf()
	site := siteOf(t, a)
	runPitch := map[string]float64{}
	for _, r := range a.Current().Layout.Strips {
		runPitch[r.ID] = r.Pitch
	}
	type look struct {
		name            string
		targets, except []string
		want            float64 // 0: whatever the renderer says, checked against it below
	}
	var looks []look
	for _, st := range site.Strips {
		looks = append(looks, look{"strip " + st.ID, []string{"run:" + st.ID}, nil, runPitch[st.ID]})
	}
	var partial string
	for _, p := range site.Places {
		if len(p.Partial) > 0 {
			partial = p.ID
		}
	}
	looks = append(looks,
		look{"porch, of mixed pitches", []string{"porch"}, nil, 1.0 / 96},
		look{"part of a strip", []string{partial}, nil, 0},
		look{"two places", []string{"porch", "west-fence"}, nil, 0},
	)
	for _, l := range looks {
		a.Stack.Clear(journal.API)
		layer := stack.Layer{Effect: "solid", Params: map[string]any{"color": "#ffffff", "offset": "10 px"}}
		layer.SetPlace(l.targets, l.except)
		if _, err := a.Stack.Push(journal.API, layer); err != nil {
			t.Fatalf("%s: %v", l.name, err)
		}
		on := a.Stack.List()[0]
		L, err := a.Current().Engine.Inspect(&on)
		if err != nil {
			t.Fatalf("%s: %v", l.name, err)
		}
		got := u.house().Looks[0].Pitch
		if got <= 0 || got != L.Pitch {
			t.Errorf("%s: the house says %v m a light, the renderer %v", l.name, got, L.Pitch)
		}
		if l.want != 0 && got != l.want {
			t.Errorf("%s: %v m a light, want %v", l.name, got, l.want)
		}
		// And "10 px" is ten of them, as the renderer resolves it.
		if d := L.Common.Offset - 10*got; d > 1e-9 || d < -1e-9 {
			t.Errorf("%s: 10 px is %v m to the renderer, %v by the house's pitch", l.name, L.Common.Offset, 10*got)
		}
	}
}
