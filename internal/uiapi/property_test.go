// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"math/rand/v2"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/frames"
)

// Saving never changes the lights, by construction (decision 17): a look
// on the house, still fading out, or in a try-on owns the look it was
// given, and a library command changes only the library. The property:
// after any sequence of library commands, and after a stop at any moment
// of any of them followed by a start, every look plays exactly what it
// played before. It is checked on what the fake controllers receive and
// on a screen's own frames, and on each look as the engine expands it.

// lookWorld is a house with these looks on, each from the library: a
// config look (warm-white) on the porch, put on by a screen; a saved look
// with an override of its own (kept-red at half) on the shed, put on
// through /api/v1; another saved look (kept-green) on shed-north, taken
// off with an hour's fade, so it is still fading out; and screen B trying
// kept-red on everything, watching its own frames.
type lookWorld struct {
	r      *rig
	a, b   *screen
	twin   string // the data folder as it was before any command
	saved  []string
	fading string // the look fading out
}

func newLookWorld(t *testing.T) *lookWorld {
	t.Helper()
	w := &lookWorld{r: newRig(t, rigOptions{fakes: true})}
	w.a, w.b = w.r.screen("A"), w.r.screen("B")
	for _, c := range []struct{ name, color string }{{"Kept red", "#ff0000"}, {"Kept green", "#00ff00"}} {
		try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": c.color}}).must(t)
		w.saved = append(w.saved, w.a.do("looks.save", "", map[string]any{"item": try.Item, "name": c.name}).must(t).Look)
	}
	// Another screen puts the house's look on, so A's undo holds only
	// library steps: undoing a Put on rightly changes the lights.
	c := w.r.screen("C")
	c.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	c.do("tryon.put_on", "", c.withTry(nil)).must(t)
	if code := w.r.do("POST", w.r.url+"/api/v1/layers", map[string]any{"target": "shed", "preset": "kept-red", "params": map[string]any{"brightness": 0.5}}, nil); code != 201 {
		t.Fatalf("putting kept-red on through /api/v1: %d", code)
	}
	var fading struct{ ID string }
	if code := w.r.do("POST", w.r.url+"/api/v1/layers", map[string]any{"target": "shed-north", "preset": "kept-green", "params": map[string]any{"fade_out": "1 h"}}, &fading); code != 201 || fading.ID == "" {
		t.Fatalf("putting kept-green on through /api/v1: %d", code)
	}
	w.fading = fading.ID
	time.Sleep(400 * time.Millisecond) // the fades in end
	if code := w.r.do("DELETE", w.r.url+"/api/v1/layers/"+fading.ID, nil, nil); code/100 != 2 {
		t.Fatalf("taking kept-green off: %d", code)
	}
	// What a start finds: the house as it is now (the look fading out is
	// not kept), before any library command.
	if err := w.r.a.Stack.Save(w.r.a.Store); err != nil {
		t.Fatal(err)
	}
	w.twin = t.TempDir()
	copyTree(t, w.r.data, w.twin)
	w.b.watchMine("mine")
	w.b.do("tryon.start", "", map[string]any{"look": "kept-red"}).must(t)
	time.Sleep(300 * time.Millisecond)
	return w
}

// played is what the world plays now: the fakes' frames, B's own frame,
// and each look on the house as the engine expands it (the fading one is
// in the frames).
type played struct {
	yard, shed, mine []byte
	looks            string
}

func (w *lookWorld) played(t *testing.T) played {
	t.Helper()
	time.Sleep(150 * time.Millisecond) // frames after the last change
	var p played
	p.yard, _ = w.r.fakes["yard"].Frame()
	p.shed, _ = w.r.fakes["shed"].Frame()
	p.looks = houseLights(t, w.r)
	if w.b != nil {
		w.b.c.mu.Lock()
		for i := len(w.b.c.frames) - 1; i >= 0; i-- {
			if f := w.b.c.frames[i].msg; f[1]&frames.FlagOwn != 0 {
				p.mine = append([]byte(nil), f[frames.HeaderSize:]...)
				break
			}
		}
		w.b.c.mu.Unlock()
	}
	return p
}

// sameLight reports whether two frames are the same light: within the fakes'
// temporal dithering, and the fading look's dimming over the test (an
// hour's fade-out moves by under one level a second).
func sameLight(a, b []byte) bool {
	if len(a) != len(b) || len(a) == 0 {
		return false
	}
	for i := range a {
		if d := int(a[i]) - int(b[i]); d > 4 || d < -4 {
			return false
		}
	}
	return true
}

func samePlayed(t *testing.T, what string, got, want played) {
	t.Helper()
	if !sameLight(got.yard, want.yard) || !sameLight(got.shed, want.shed) {
		t.Fatalf("%s: the fakes receive other light", what)
	}
	if want.mine != nil && !sameLight(got.mine, want.mine) {
		t.Fatalf("%s: the try-on's own frames changed", what)
	}
	if got.looks != want.looks {
		t.Fatalf("%s: the looks on the house resolve otherwise:\n%s\nwas:\n%s", what, got.looks, want.looks)
	}
}

// libraryMove is one random library command, as screen A sends it.
func (w *lookWorld) libraryMove(t *testing.T, rnd *rand.Rand) string {
	t.Helper()
	// Mostly the looks that are on (warm-white on the porch, kept-red on
	// the shed and in B's try-on, kept-green fading out), now and then one
	// that isn't.
	looks := append([]string{"warm-white", "warm-white", "glitter"}, w.saved...)
	looks = append(looks, w.saved...)
	look := looks[rnd.IntN(len(looks))]
	color := fmt.Sprintf("#%06x", rnd.IntN(1<<24))
	var name string
	var fields map[string]any
	switch rnd.IntN(10) {
	case 0, 1, 2:
		try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": color}}).must(t)
		name, fields = "looks.save", map[string]any{"item": try.Item, "replace": look}
	case 9:
		try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": color}}).must(t)
		name, fields = "looks.save", map[string]any{"item": try.Item, "name": "Look " + color}
	case 3:
		name, fields = "looks.rename", map[string]any{"look": look, "name": "Named " + color}
	case 4:
		name, fields = "looks.duplicate", map[string]any{"look": look}
	case 5:
		name, fields = "looks.delete", map[string]any{"look": look}
	case 6:
		name, fields = "looks.restore", map[string]any{"look": look}
	default:
		name = "undo"
	}
	a := w.a.do(name, "", fields)
	return fmt.Sprintf("%s %v: %d %s", name, fields, a.status, a.err.Code)
}

func TestNoLibraryCommandChangesWhatPlays(t *testing.T) {
	steps := []string{"staged", "renamed", "published"}
	for seed := range uint64(12) {
		t.Run(fmt.Sprint("seed ", seed), func(t *testing.T) {
			rnd := rand.New(rand.NewPCG(seed, 17))
			w := newLookWorld(t)
			before := w.played(t)

			// The stop: at a step of the first command, a save over a look
			// that is on, which passes every step; the data folder as it is
			// there.
			n := 6
			stopAt, stopStep := 0, steps[rnd.IntN(len(steps))]
			stopped := t.TempDir()
			var took bool
			var log []string
			for i := range n {
				if i == stopAt {
					hook := func(at string) {
						if at == stopStep && !took {
							took = true
							copyTree(t, w.r.data, stopped)
						}
					}
					app.SaveStep.Store(&hook)
				}
				if i == 0 {
					// Every run saves over a look that is on first: on the
					// porch, on the shed and in B's try-on, or fading out.
					on := []string{"warm-white", "kept-red", "kept-green"}[seed%3]
					try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#123456"}}).must(t)
					a := w.a.do("looks.save", "", map[string]any{"item": try.Item, "replace": on}).must(t)
					log = append(log, "looks.save over "+on+": "+a.Text)
				} else {
					log = append(log, w.libraryMove(t, rnd))
				}
				app.SaveStep.Store(nil)
				samePlayed(t, fmt.Sprintf("after %v", log), w.played(t), before)
			}
			if !took {
				t.Fatalf("the save never reached %s", stopStep)
			}
			w.r.stop()

			// Started again from the stop, the house plays what the same
			// house plays started from before any command.
			again := &lookWorld{r: newRig(t, rigOptions{fakes: true, data: stopped})}
			twin := &lookWorld{r: newRig(t, rigOptions{fakes: true, data: w.twin})}
			time.Sleep(400 * time.Millisecond) // the fades in end
			samePlayed(t, fmt.Sprintf("started again after %s of %v", stopStep, log), again.played(t), twin.played(t))
		})
	}
}
