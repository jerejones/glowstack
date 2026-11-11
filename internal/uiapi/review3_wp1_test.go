// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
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

// R7. Saving never changes the lights, whenever Glowstack stops: a save
// over a look on the house, and its undo, stopped at each of their steps
// (by copying the data folder there, as a stop would leave it) start
// again playing exactly what was played before.
func TestARestartAtAnyPointOfASaveKeepsTheLights(t *testing.T) {
	steps := []string{"recorded", "renamed", "swapped", "decided", "kept"}
	for _, undo := range []bool{false, true} {
		for _, step := range append(steps, "refused") {
			name := "save stopped at " + step
			if undo {
				name = "undo stopped at " + step
			}
			t.Run(name, func(t *testing.T) {
				r := newRig(t, rigOptions{})
				sc := r.screen("")
				sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
				sc.do("tryon.put_on", "", nil).must(t)
				r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "shed", "preset": "warm-white"}, nil)
				if err := r.a.Stack.Save(r.a.Store); err != nil {
					t.Fatal(err)
				}
				try := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}}).must(t)
				save := func() answer {
					return sc.do("looks.save", "", map[string]any{"item": try.Item, "replace": "warm-white"})
				}
				if undo {
					save().must(t)
					// The saved version (red) goes on too: the undo must
					// keep it red, as the save kept the others warm.
					r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "yard", "preset": "warm-white"}, nil)
					if err := r.a.Stack.Save(r.a.Store); err != nil {
						t.Fatal(err)
					}
				}
				before := houseLights(t, r)
				snap := t.TempDir()
				u := r.uiOf()
				fired := false
				hook := func(at string) {
					if at == step {
						fired = true
						copyTree(t, r.data, snap)
					}
				}
				app.SaveStep.Store(&hook)
				var a answer
				switch {
				case step == "refused":
					// Refused at the last moment: the guard at the rename.
					late := func() { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
					stop := func(at string) {
						if at == "recorded" {
							late()
						}
					}
					app.SaveStep.Store(&stop)
					if undo {
						a = sc.do("undo", "", nil)
					} else {
						a = save()
					}
					u.clock.skew.Store(0)
					a.refused(t, "stale")
					copyTree(t, r.data, snap)
					fired = true
				case undo:
					sc.do("undo", "", nil).must(t)
				default:
					save().must(t)
				}
				app.SaveStep.Store(nil)
				if !fired {
					t.Fatalf("the %s never reached %s", map[bool]string{false: "save", true: "undo"}[undo], step)
				}
				if got := houseLights(t, r); got != before {
					t.Fatalf("running, the house changed:\n%s\nwas:\n%s", got, before)
				}
				r.stop()
				again := newRig(t, rigOptions{data: snap})
				if got := houseLights(t, again); got != before {
					t.Fatalf("started again from the folder at %s, the house plays:\n%s\nit played:\n%s", step, got, before)
				}
			})
		}
	}
}

// R6. A look put on through /api/v1 while a save is being made resolves
// against one library: it is either kept with the others or put on as
// the new version, and the looks already on keep playing as they were.
func TestAnOldAPIPutDuringASaveSeesOneLibrary(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true})
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	sc.do("tryon.put_on", "", nil).must(t)
	shown(t, r.fakes["yard"], "warm on the porch", func(f []byte) bool { return len(f) >= 480*3 && warm(f[390*3:]) })
	try := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}}).must(t)

	// Hold the previews' lock, which the save takes after the house's, so
	// the save is in its decision when the old API puts a look on.
	held := r.a.Preview.Begin()
	saved := make(chan answer, 1)
	go func() { saved <- sc.do("looks.save", "", map[string]any{"item": try.Item, "replace": "warm-white"}) }()
	time.Sleep(100 * time.Millisecond) // the save waits at the previews' lock
	type putLook struct {
		id    string
		shows string // what it showed as the put was answered
	}
	put := make(chan putLook, 1)
	go func() {
		var l struct{ ID string }
		r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "shed", "preset": "warm-white"}, &l)
		on, _ := r.a.Stack.Get(l.ID)
		_, params, _ := r.a.Current().Engine.Expand(&on)
		put <- putLook{l.ID, fmt.Sprint(params)}
	}()
	time.Sleep(100 * time.Millisecond) // the put waits at the house's lock
	held.Abort()
	(<-saved).must(t)
	p := <-put
	// Whatever it showed when it went on, it shows still after the save,
	// and the look already on the porch stays warm (its hue: the power
	// limit may dim it).
	sc.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": true}).must(t)
	l, ok := r.a.Stack.Get(p.id)
	if !ok {
		t.Fatal("the put look isn't on")
	}
	if _, now, _ := r.a.Current().Engine.Expand(&l); fmt.Sprint(now) != p.shows {
		t.Fatalf("the look put on during the save changed under it: %v, then %v", p.shows, now)
	}
	time.Sleep(200 * time.Millisecond)
	if f, _ := r.fakes["yard"].Frame(); !warmHue(f[390*3:]) {
		t.Fatalf("the porch shows %v", f[390*3:390*3+3])
	}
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
