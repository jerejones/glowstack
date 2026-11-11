// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// Sim.Sent is the frame loop's output path run on copies (review 5 of
// WP2): given a sample's stack, its dimmers, its instant and the copy of
// the stage as the frame found it, it sends what the frame sent, byte for
// byte, with the site's dithering and power limit, and with the limit
// recovering (its release smoothing) after a dark frame.
func TestSentIsWhatTheFrameSent(t *testing.T) {
	for _, c := range []struct {
		name  string
		edits []configEdit
		held  bool // the limit holds some light back
	}{
		{"dither, no limit", []configEdit{{"controllers.yaml", `max_ma: \d+`, "max_ma: 0"}}, false},
		{"dither and the site's limit", nil, true},
		{"a limit the content sets", []configEdit{{"controllers.yaml", `max_ma: 5000`, "max_ma: 605"}}, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRigWith(t, c.edits...)
			a := r.a
			zones := map[string]float64{"porch": 0.3}
			setLevels(t, a, 0.6, zones)
			for _, l := range []stack.Layer{
				{Effect: "solid", Target: "everything", Params: map[string]any{"color": "#ff8000"}},
				{Effect: "chase", Target: "porch", Params: map[string]any{"colors": []any{"#ffffff"}, "speed": "1 m/s", "width": "0.3 m", "spacing": "1 m"}},
				{Effect: "gradient", Target: "shed-north", Params: map[string]any{"palette": "Rainbow", "blend": "add"}},
				{Effect: "solid", Target: "everything", Params: map[string]any{"color": "#0000ff", "opacity": 0.5}},
			} {
				l.Params["fade_in"], l.Params["fade_out"] = "0 s", "0 s"
				if _, err := a.Stack.Push(journal.API, l); err != nil {
					t.Fatal(err)
				}
			}
			seq := uint64(0)
			start := r.clock.Now()
			// Dark first, so the limit is recovering when sampled.
			setLevels(t, a, 0, zones)
			r.samples(t, &seq, start)
			setLevels(t, a, 0.6, zones)
			sent := r.samples(t, &seq, start.Add(3*time.Second))
			win := r.u.measured.Window(a.Current().Gen)
			if len(win) == 0 {
				t.Fatal("no samples")
			}
			for k, m := range win[:2] {
				capt := m.Capture()
				if capt == nil {
					t.Fatal("no capture")
				}
				out := a.NewSim(a.HouseVersion()).Sent(m.Active(), 0.6, zones, m.Frame(), capt.Stage())
				fake := sent[len(sent)-1-k]
				held := false
				for g := range int32(len(a.Current().Layout.Pixels)) {
					held = held || capt.Held(g)
					if want := capt.Sent(g); !bytes.Equal(out.Light(g), want) {
						t.Fatalf("sample %d, light %d: Sent gives %v, the frame sent %v", k, g, out.Light(g), want)
					}
					if fake[g] != nil && !bytes.Equal(out.Light(g), fake[g]) {
						t.Fatalf("sample %d, light %d: Sent gives %v, the fake has %v", k, g, out.Light(g), fake[g])
					}
				}
				if held != c.held {
					t.Errorf("sample %d: the limit held a light back: %v", k, held)
				}
			}
		})
	}
}
