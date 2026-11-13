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
)

// Saving never changes the lights, by construction (decision 17): a look
// on the house, still fading out, or in a try-on owns the look it was
// given (stack.Layer.Base, filled when it goes on by App.FillBase), the
// engine draws a look from what it owns, and a library command changes
// only the library: it does not reload, so the engine and every
// pattern's state stay as they are. So what plays is each look as the
// engine expands it, at the same generation: TestNoLibraryCommandChanges
// WhatPlays makes every library command once against the looks that are
// on and holds that to what it was, and stops Glowstack at each step of
// a save and starts it again.

// lookWorld is a house with these looks on, each from the library: a
// config look (warm-white) on the porch, put on by a screen; a saved look
// with an override of its own (kept-red at half) on the shed, put on
// through /api/v1; another saved look (kept-green) on shed-north, taken
// off with an hour's fade, so it is still fading out; and screen B trying
// kept-red on everything.
type lookWorld struct {
	r      *rig
	a, b   *screen
	twin   string // the data folder as it was before any command
	saved  []string
	fading string // the look fading out
}

func newLookWorld(t *testing.T) *lookWorld {
	t.Helper()
	w := &lookWorld{r: newRig(t, rigOptions{})}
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
	w.b.do("tryon.start", "", map[string]any{"look": "kept-red"}).must(t)
	return w
}

// played is what r plays: each look drawn on the house (the one fading out
// included) and in the try-ons of the screens given, as the engine expands
// it, and the generation the engine is at.
func played(t *testing.T, r *rig, trying ...*screen) string {
	t.Helper()
	var b strings.Builder
	v := r.a.Current()
	fmt.Fprintf(&b, "generation %d\n", v.Gen)
	say := func(what, id string, effect string, params any, areas, except []string) {
		raw, _ := json.Marshal([]any{id, areas, except, effect, params})
		fmt.Fprintf(&b, "%s %s\n", what, raw)
	}
	for _, act := range r.a.Stack.Frame(time.Now(), nil) {
		l := act.Layer
		effect, params, err := v.Engine.Expand(&l)
		if err != nil {
			t.Fatalf("look %s can't be drawn: %v", l.ID, err)
		}
		say(fmt.Sprintf("house (removing %v)", act.Removing), l.ID, effect, params, l.Areas(), l.Except)
	}
	u := r.uiOf()
	var sessions []*session
	for _, sc := range trying {
		sessions = append(sessions, u.sessions.get(sc.session.Session))
	}
	for _, s := range sessions {
		tr := s.try.Load()
		if !tr.has() {
			continue
		}
		for _, it := range tr.load().items {
			l := it.layer
			effect, params, err := v.Engine.Expand(&l)
			if err != nil {
				t.Fatalf("try-on look %s can't be drawn: %v", it.key, err)
			}
			say("try-on", it.key, effect, params, l.Areas(), l.Except)
		}
	}
	return b.String()
}

func TestTheLookWorldIsWhole(t *testing.T) {
	t.Parallel()
	w := newLookWorld(t)
	p := played(t, w.r, w.b)
	for _, want := range []string{
		"house (removing false) [\"",           // warm-white and kept-red
		"house (removing true) [\"" + w.fading, // kept-green fading out
		"try-on [",                             // B's kept-red
	} {
		if !strings.Contains(p, want) {
			t.Fatalf("the world lacks %q:\n%s", want, p)
		}
	}
	if n := w.r.a.Stack.Len(); n != 2 {
		t.Fatalf("%d looks on the house, want 2:\n%s", n, p)
	}
}

func TestNoLibraryCommandChangesWhatPlays(t *testing.T) {
	t.Parallel()
	w := newLookWorld(t)
	before := played(t, w.r, w.b)
	red, green := w.saved[0], w.saved[1]
	saveOver := func(look string) (string, map[string]any) {
		try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#123456"}}).must(t)
		return "looks.save", map[string]any{"item": try.Item, "replace": look}
	}
	// Each library command, on each kind of look that is on: a config
	// look on the house, a saved look on the house and in a try-on, a
	// saved look fading out; and on one that is not on.
	for _, step := range []func() (string, map[string]any){
		func() (string, map[string]any) { return saveOver("warm-white") },
		func() (string, map[string]any) { return saveOver(red) },
		func() (string, map[string]any) { return saveOver(green) },
		func() (string, map[string]any) {
			try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#654321"}}).must(t)
			return "looks.save", map[string]any{"item": try.Item, "name": "Another"}
		},
		func() (string, map[string]any) {
			return "looks.rename", map[string]any{"look": "warm-white", "name": "Named"}
		},
		func() (string, map[string]any) {
			return "looks.rename", map[string]any{"look": red, "name": "Named red"}
		},
		func() (string, map[string]any) { return "looks.duplicate", map[string]any{"look": red} },
		func() (string, map[string]any) {
			return "looks.favorite", map[string]any{"look": green, "favorite": true}
		},
		func() (string, map[string]any) { return "looks.restore", map[string]any{"look": "warm-white"} },
		func() (string, map[string]any) { return "looks.delete", map[string]any{"look": green} },
		func() (string, map[string]any) { return "looks.delete", map[string]any{"look": red} },
		func() (string, map[string]any) { return "undo", nil },
		func() (string, map[string]any) {
			return "looks.rename", map[string]any{"look": "glitter", "name": "Not on"}
		},
	} {
		name, fields := step()
		w.a.do(name, "", fields).must(t)
		if got := played(t, w.r, w.b); got != before {
			t.Fatalf("%s %v changed what plays:\n%s\nwas:\n%s", name, fields, got, before)
		}
	}
}

// Stopped at any step of a save over a look that is on, Glowstack starts
// again playing what the same house plays started from before the save:
// the looks it keeps own theirs in state.json, whatever the library file
// was when it stopped.
func TestAStopDuringASaveChangesNothingThatPlays(t *testing.T) {
	t.Parallel()
	for _, step := range []string{"staged", "renamed", "published"} {
		t.Run(step, func(t *testing.T) {
			w := newLookWorld(t)
			stopped := t.TempDir()
			took := false
			hook := func(at string) {
				if at == step && !took {
					took = true
					copyTree(t, w.r.data, stopped)
				}
			}
			w.r.a.SaveStep.Store(&hook)
			defer w.r.a.SaveStep.Store(nil)
			try := w.a.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#123456"}}).must(t)
			w.a.do("looks.save", "", map[string]any{"item": try.Item, "replace": w.saved[0]}).must(t)
			w.r.a.SaveStep.Store(nil)
			if !took {
				t.Fatalf("the save never reached %s", step)
			}
			w.r.stop()
			again := newRig(t, rigOptions{data: stopped})
			twin := newRig(t, rigOptions{data: w.twin})
			if got, want := houseLights(t, again), houseLights(t, twin); got != want {
				t.Fatalf("started again after %s:\n%s\nstarted from before the save:\n%s", step, got, want)
			}
		})
	}
}
