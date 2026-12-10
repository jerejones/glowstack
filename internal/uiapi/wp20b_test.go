// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
)

// WP20b: a cue's brightness through the engine. show.cue.change sets it
// (0–1; 1 is full, written as none), the view says it, this screen's own
// rehearsal draws it, the one undo list takes it back, and Save keeps it
// in library.yaml's shows, from which the saved show reads it again.
func TestACuesBrightnessIsChangedDrawnUndoneAndSaved(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	a := r.screen("A")
	a.watchRehearsal(newShow)
	a.newShowCalled("Dim walk")
	cue := a.do("show.cue.add", "", a.of(newShow, map[string]any{"pattern": "solid", "place": "porch", "for": 60.0,
		"settings": map[string]any{"color": "#0000ff"}})).must(t).Item
	blueAt := func(what string) byte {
		t.Helper()
		clk.Advance(time.Second)
		fr := a.ownFrame(newShow)
		if fr == nil {
			t.Fatalf("%s: no frame", what)
		}
		return fr.RGB[994*3+2]
	}
	full := blueAt("full")
	viewed := func() float64 {
		t.Helper()
		m := a.mineAt(0, "the cue as shown", func(m *Mine) bool {
			return m.Editing != nil && len(m.Editing.Shows) == 1 && len(m.Editing.Shows[0].Cues) == 1
		})
		return m.Editing.Shows[0].Cues[0].Brightness
	}
	if b := viewed(); b != 1 || full < 200 {
		t.Fatalf("a new cue: brightness %v, the porch's blue %d; want 1 and full", b, full)
	}

	a.do("show.cue.change", "", a.of(newShow, map[string]any{"cue": cue, "brightness": 0.25})).must(t)
	if st := a.draft(newShow); st.spec.Cues[0].Brightness == nil || *st.spec.Cues[0].Brightness != 0.25 {
		t.Fatalf("the cue in the draft: %v", st.spec.Cues[0].Brightness)
	}
	a.mineAt(0, "brightness 0.25 shown", func(m *Mine) bool {
		return m.Editing != nil && len(m.Editing.Shows) == 1 && len(m.Editing.Shows[0].Cues) == 1 && m.Editing.Shows[0].Cues[0].Brightness == 0.25
	})
	if dim := blueAt("a quarter"); dim == 0 || dim >= full-40 {
		t.Errorf("a quarter's blue %d against full %d: want dimmer, not none", dim, full)
	}

	// The one undo list takes it back.
	a.do("show.undo", "", map[string]any{"expect": a.undoShown()}).must(t)
	if st := a.draft(newShow); st.spec.Cues[0].Brightness != nil {
		t.Errorf("undone: %v, want none (full)", *st.spec.Cues[0].Brightness)
	}
	if b := blueAt("undone"); b != full {
		t.Errorf("undone: blue %d, want %d", b, full)
	}

	// 0 to 1 only; 1 is written as none.
	for _, bad := range []float64{-0.1, 1.5} {
		if out := a.do("show.cue.change", "", a.of(newShow, map[string]any{"cue": cue, "brightness": bad})); out.err.Code != "bad_request" {
			t.Errorf("brightness %v: %+v, want bad_request", bad, out.err)
		}
	}
	a.do("show.cue.change", "", a.of(newShow, map[string]any{"cue": cue, "brightness": 0.5})).must(t)
	a.do("show.cue.change", "", a.of(newShow, map[string]any{"cue": cue, "brightness": 1.0})).must(t)
	if st := a.draft(newShow); st.spec.Cues[0].Brightness != nil {
		t.Errorf("set to 1: %v, want none", *st.spec.Cues[0].Brightness)
	}

	// Saved, it is in the file and in the saved show.
	a.do("show.cue.change", "", a.of(newShow, map[string]any{"cue": cue, "brightness": 0.25})).must(t)
	saved := a.do("show.save", "", a.saving(newShow, "Dim walk")).must(t).Look
	if b, err := config.ReadSection(r.data, config.LibShows); err != nil || !strings.Contains(string(b), "brightness: 0.25") {
		t.Fatalf("shows: %v\n%s", err, b)
	}
	for _, s := range r.a.Current().Config.ShowsInEffect() {
		if s.ID == saved {
			if c := s.Cues[0]; c.Brightness == nil || *c.Brightness != 0.25 {
				t.Errorf("the saved show's cue: %v", c.Brightness)
			}
			return
		}
	}
	t.Fatalf("no saved show %q", saved)
}

// BenchmarkRehearsalFrameDimmed is BenchmarkRehearsalFrame with every cue of
// the thirty-act show at half its own brightness (WP20b), set through the
// engine's own show.cue.change: the cost of the per-cue scale on the frame
// path, against the same frame with none.
func BenchmarkRehearsalFrameDimmed(b *testing.B) {
	a, u, s := benchUI(b)
	lib := showsByID(a.Current().Config.ShowsInEffect())
	keys, _ := libraryKeys(lib, "almanac")
	base := revision(lib, "almanac")
	half := 0.5
	for i, k := range keys {
		x := &run{u: u, s: s, priv: true}
		x.house()
		c := &ShowCueChange{Show: "almanac", Cue: k, Brightness: &half}
		if i == 0 {
			c.Base = base
		}
		if _, bad := showCueChange(x, c); bad != nil {
			b.Fatal(bad.Text)
		}
		for _, fn := range x.alsos {
			fn()
		}
	}
	r := u.newRehearsal(s, "almanac")
	s.rehearsal.Store(r)
	draw := newTryDraw(u, s, "almanac")
	b.ReportAllocs()
	i := 0
	for b.Loop() {
		r.clock.Seek(r.origin.Add(time.Duration(170_000+i*25) * time.Millisecond))
		if draw.frame() == nil {
			b.Fatal("no frame")
		}
		i++
	}
}
