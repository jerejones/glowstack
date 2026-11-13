// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// porchShow is a one-cue show that paints the porch c.
func porchShow(c string) *config.Show {
	return &config.Show{Name: "Porch glow", Cues: []config.ShowCue{{Name: "glow", Effect: "solid", Target: "porch", Params: map[string]any{"color": c}}}}
}

// porchColor is the first porch light (yard controller index 390) as last
// sent.
func porchColor(t *testing.T, a *App, sink *recorder) []byte {
	t.Helper()
	if err := a.RenderFrame(a.Ticker.Next()); err != nil {
		t.Fatal(err)
	}
	sink.mu.Lock()
	defer sink.mu.Unlock()
	return append([]byte(nil), sink.last["yard"][390*3:390*3+3]...)
}

// A show saved in the app is registered at once, with no restart, and can
// be put on; it is there again after a restart. What is on keeps playing
// the show as it was given it: saving it again, deleting it, a restart,
// none of them change it; putting it on again does (decision 17, for
// shows). Measured from what is sent to the lights.
func TestASavedShowIsOnAtOnceAndWhatIsOnKeepsIt(t *testing.T) {
	data := dataDir(t)
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	start := func() (*App, *recorder) {
		sink := &recorder{}
		a, err := New(Options{ConfigDir: exampleConfig, DataDir: data, Clock: c, Sink: sink})
		if err != nil {
			t.Fatal(err)
		}
		return a, sink
	}
	a, sink := start()
	save := func(a *App, s *config.Show) {
		t.Helper()
		told, err := setSavedShow(a, journal.API, ShowChange{ID: "porch-glow", Show: s, What: journal.SaveShow, Text: "saved"})
		if err != nil {
			t.Fatal(err)
		}
		told()
	}
	save(a, porchShow("#ff0000"))
	def, ok := a.Effects.Get("porch-glow")
	if !ok || def.Version == "" {
		t.Fatal("a saved show isn't registered")
	}
	if def.WLED == nil || def.WLED.FX < effects.FXCustom {
		t.Errorf("a saved show has no WLED id: %+v", def.WLED)
	}
	fx := def.WLED.FX
	on, err := a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "porch-glow", Params: map[string]any{"fade_in": "0s"}})
	if err != nil {
		t.Fatal(err)
	}
	if on.Show == nil || on.Show.Version != def.Version {
		t.Fatalf("the show put on has no copy of its own: %+v", on.Show)
	}
	red := []byte{255, 0, 0}
	if got := porchColor(t, a, sink); string(got) != string(red) {
		t.Fatalf("put on: %v, want red", got)
	}

	save(a, porchShow("#0000ff"))
	if d, _ := a.Effects.Get("porch-glow"); d.Version == def.Version || d.WLED == nil || d.WLED.FX != fx {
		t.Errorf("saved again: version %s (was %s), binding %+v (was fx %d)", d.Version, def.Version, d.WLED, fx)
	}
	// A change of the layer's own (its brightness) builds it again.
	if _, err := a.Stack.Edit(journal.API, on.ID, func(l *stack.Layer) { l.Params = map[string]any{"fade_in": "0s", "brightness": 1.0} }); err != nil {
		t.Fatal(err)
	}
	c.Advance(time.Second)
	if got := porchColor(t, a, sink); string(got) != string(red) {
		t.Fatalf("after saving the show again: %v, want what was on (red)", got)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}

	a, sink = start()
	if d, ok := a.Effects.Get("porch-glow"); !ok || d.WLED == nil || d.WLED.FX != fx {
		t.Fatalf("after a restart the saved show isn't registered with its id: %v %+v", ok, d)
	}
	c.Advance(10 * time.Second) // past the restore's fade
	if got := porchColor(t, a, sink); string(got) != string(red) {
		t.Fatalf("after a restart: %v, want what was on (red)", got)
	}
	// Taken out of the library, it still plays as it was.
	told, err := setSavedShow(a, journal.API, ShowChange{ID: "porch-glow", What: journal.DeleteShow, Text: "deleted"})
	if err != nil {
		t.Fatal(err)
	}
	told()
	if _, ok := a.Effects.Get("porch-glow"); ok {
		t.Error("a deleted show is still registered")
	}
	if _, err := a.Stack.Edit(journal.API, on.ID, func(l *stack.Layer) { l.Params = map[string]any{"fade_in": "0s", "brightness": 0.999} }); err != nil {
		t.Fatalf("a show deleted from the library can't be changed where it is on: %v", err)
	}
	c.Advance(time.Second)
	if got := porchColor(t, a, sink); got[0] < 250 || got[2] != 0 {
		t.Fatalf("after deleting the show: %v, want what was on (red)", got)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	a, sink = start()
	c.Advance(10 * time.Second)
	if got := porchColor(t, a, sink); got[0] < 250 || got[2] != 0 {
		t.Fatalf("restarted after deleting the show: %v, want what was on (red)", got)
	}

	// Saved again and put on again: the new version.
	save(a, porchShow("#0000ff"))
	if _, err := a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "porch-glow", Params: map[string]any{"fade_in": "0s"}}); err != nil {
		t.Fatal(err)
	}
	c.Advance(time.Second)
	if got := porchColor(t, a, sink); string(got) != string([]byte{0, 0, 255}) {
		t.Fatalf("put on again: %v, want blue", got)
	}
	_ = a.Close()
}

// shows.saved.yaml is written as places.yaml is (decision 16): a file
// that doesn't load is never written over; one changed on disk since it
// was read is refused; a reload reads it again and registers its shows
// without a restart.
func TestTheSavedShowsFile(t *testing.T) {
	data := dataDir(t)
	a, err := New(Options{ConfigDir: exampleConfig, DataDir: data})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	path := filepath.Join(data, config.SavedShowsFileName)
	put := func(s *config.Show) error {
		_, err := setSavedShow(a, journal.API, ShowChange{ID: "porch-glow", Show: s, What: journal.SaveShow})
		return err
	}
	if err := put(porchShow("#ff0000")); err != nil {
		t.Fatal(err)
	}
	// A hand edit while running: refused, and the file left as edited.
	edited := "schema: 1\nshows:\n  - id: hand-made\n    cues:\n      - effect: solid\n        params: { color: \"#00ff00\" }\n"
	if err := os.WriteFile(path, []byte(edited), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := put(porchShow("#0000ff")); !errors.Is(err, ErrShowsChanged) {
		t.Fatalf("a write over a hand edit: %v, want ErrShowsChanged", err)
	}
	if b, _ := os.ReadFile(path); string(b) != edited {
		t.Fatal("the hand edit was written over")
	}
	// A reload reads it, and registers its show at once.
	if _, err := a.Reload(); err != nil {
		t.Fatal(err)
	}
	if _, ok := a.Effects.Get("hand-made"); !ok {
		t.Error("a reload didn't register the show edited in by hand")
	}
	if _, ok := a.Effects.Get("porch-glow"); ok {
		t.Error("a reload left a show the file no longer has")
	}
	// A file that doesn't load: a warning; the app won't write over it.
	if err := os.WriteFile(path, []byte("schema: 1\nshows: [ {id: x, colour: red} ]\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Reload(); err != nil {
		t.Fatalf("a saved-shows file that doesn't load stopped the reload: %v", err)
	}
	if err := put(porchShow("#0000ff")); !errors.Is(err, ErrShowsUnreadable) {
		t.Fatalf("a write over a file that doesn't load: %v", err)
	}
	// A show that can't be played is refused before anything is written.
	for name, bad := range map[string]*config.Show{
		"no such pattern": {Cues: []config.ShowCue{{Effect: "no-such-pattern"}}},
		"no such place":   {Cues: []config.ShowCue{{Effect: "solid", Target: "no-such-place"}}},
		"inside itself":   {Cues: []config.ShowCue{{Effect: "porch-glow"}}},
	} {
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		if _, err := a.Reload(); err != nil {
			t.Fatal(err)
		}
		if err := put(bad); !errors.Is(err, ErrBadShow) {
			t.Errorf("%s: %v, want ErrBadShow", name, err)
		}
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Errorf("%s: written all the same", name)
		}
	}
}

// A config with twenty shows loads, and the first sixteen keep their WLED
// ids (F2's engine bug).
func TestAConfigWithTwentyShowsLoads(t *testing.T) {
	cfg := copyExample(t)
	p := filepath.Join(cfg, config.PresetsFileName)
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	var more strings.Builder
	for i := range 20 {
		fmt.Fprintf(&more, "  - id: twenty-%02d\n    cues: [ { effect: solid, for: 1 s } ]\n", i)
	}
	text := strings.Replace(string(b), "\nshows:\n", "\nshows:\n"+more.String(), 1)
	if text == string(b) {
		t.Fatal("the example has no shows: to add to")
	}
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	a, err := New(Options{ConfigDir: cfg})
	if err != nil {
		t.Fatalf("a config with twenty more shows doesn't load: %v", err)
	}
	bound := 0
	for _, d := range effects.WLEDEffects(a.Effects) {
		if d.WLED.FX >= effects.FXCustom {
			bound++
		}
	}
	if bound != 256-effects.FXCustom {
		t.Errorf("%d custom WLED ids bound, want all 16", bound)
	}
	first, _ := a.Effects.Get("twenty-00")
	last, _ := a.Effects.Get("twenty-19")
	if first.WLED == nil || last.WLED != nil {
		t.Errorf("the first new show is bound to %+v and the last to %+v; want the first bound, the last not", first.WLED, last.WLED)
	}
}

// setSavedShow is SetSavedShow with the data gate taken for it, as a
// command takes it.
func setSavedShow(a *App, by journal.By, c ShowChange) (func(), error) {
	h, unlock := a.LockData()
	defer unlock()
	return h.SetSavedShow(by, c)
}
