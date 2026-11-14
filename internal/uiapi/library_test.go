// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// libLook is the library topic's look id, or nil.
func (sc *screen) libLook(v uint64, id string, ok func(*LibraryLook) bool) *LibraryLook {
	sc.r.t.Helper()
	var out *LibraryLook
	sc.c.until(5e9, "the library's "+id, func() bool {
		lib, _ := last(sc.c, func(t Topics) *Library { return t.Looks })
		if lib == nil || sc.c.v() < v {
			return false
		}
		out = nil
		for i := range lib.Looks {
			if lib.Looks[i].ID == id {
				out = &lib.Looks[i]
			}
		}
		return ok(out)
	})
	return out
}

func gone(l *LibraryLook) bool { return l == nil }

// Each library command and its undo, on a look from the config files and
// on saved ones. None of them changes the house stack.
func TestEveryLibraryCommandAndItsUndo(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	version := r.a.Stack.Version()
	same := func(what string) {
		t.Helper()
		if v := r.a.Stack.Version(); v != version {
			t.Fatalf("%s changed the house stack (%d to %d)", what, version, v)
		}
	}

	// A config look renamed is "Changed here"; it can't be deleted, it can
	// be restored, and the restore can be undone.
	ren := sc.do("looks.rename", "", map[string]any{"look": "warm-white", "name": "Porch warm"}).must(t)
	sc.libLook(ren.V, "warm-white", func(l *LibraryLook) bool {
		return l != nil && l.Name == "Porch warm" && l.Shadows && l.Source == "saved"
	})
	sc.do("looks.delete", "", map[string]any{"look": "warm-white"}).refused(t, "config_look")
	sc.do("looks.delete", "", map[string]any{"look": "glitter"}).refused(t, "config_look")
	res := sc.do("looks.restore", "", map[string]any{"look": "warm-white"}).must(t)
	sc.libLook(res.V, "warm-white", func(l *LibraryLook) bool {
		return l != nil && l.Name == "Warm white" && !l.Shadows && l.Source == "config"
	})
	sc.do("looks.restore", "", map[string]any{"look": "warm-white"}).refused(t, "not_changed")
	un := sc.do("undo", "", nil).must(t)
	sc.libLook(un.V, "warm-white", func(l *LibraryLook) bool { return l != nil && l.Name == "Porch warm" && l.Shadows })
	un = sc.do("undo", "", nil).must(t)
	sc.libLook(un.V, "warm-white", func(l *LibraryLook) bool { return l != nil && l.Name == "Warm white" && !l.Shadows })
	same("rename, restore and their undo")

	// Duplicate, delete, and the undo of each.
	dup := sc.do("looks.duplicate", "", map[string]any{"look": "glitter"}).must(t)
	if dup.Look != "glitter-copy" {
		t.Fatalf("duplicate made %q", dup.Look)
	}
	sc.libLook(dup.V, dup.Look, func(l *LibraryLook) bool {
		return l != nil && l.Name == "Glitter copy" && l.Source == "saved" && !l.Shadows
	})
	del := sc.do("looks.delete", "", map[string]any{"look": dup.Look}).must(t)
	sc.libLook(del.V, dup.Look, gone)
	un = sc.do("undo", "", nil).must(t)
	sc.libLook(un.V, dup.Look, func(l *LibraryLook) bool { return l != nil && l.Name == "Glitter copy" })
	un = sc.do("undo", "", nil).must(t)
	sc.libLook(un.V, dup.Look, gone)

	// Favorite, and its undo.
	fav := sc.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": true}).must(t)
	sc.libLook(fav.V, "glitter", func(l *LibraryLook) bool { return l != nil && l.Favorite })
	// Its undo says it is a favorite's (FX1, D31), not a look put back as it was.
	if fav.Undo == nil || *fav.Undo != "Take Glitter out of the favorites" {
		t.Errorf("a favorite's undo says %v", fav.Undo)
	}
	un = sc.do("undo", "", nil).must(t)
	sc.libLook(un.V, "glitter", func(l *LibraryLook) bool { return l != nil && !l.Favorite })

	// Save a try-on's look as a new one, and its undo.
	try := sc.do("tryon.start", "", map[string]any{"look": "glitter", "settings": map[string]any{"brightness": 0.5}}).must(t)
	save := sc.do("looks.save", "", map[string]any{"item": try.Item, "name": "Soft glitter"}).must(t)
	l := sc.libLook(save.V, save.Look, func(l *LibraryLook) bool { return l != nil })
	if l.Name != "Soft glitter" || l.Source != "saved" {
		t.Fatalf("saved %+v", l)
	}
	if p, _ := r.a.Current().Config.Preset(save.Look); p.Params["brightness"] != 0.5 {
		t.Errorf("saved settings %v", p.Params)
	}
	// A look saved here, starred and its star taken off: each undo says it is the favorite's (FX1, D31).
	for _, c := range []struct {
		on   bool
		want string
	}{{true, "Take Soft glitter out of the favorites"}, {false, "Make Soft glitter a favorite again"}} {
		if f := sc.do("looks.favorite", "", map[string]any{"look": save.Look, "favorite": c.on}).must(t); f.Undo == nil || *f.Undo != c.want {
			t.Errorf("favorite %v: its undo says %q, want %q", c.on, deref(f.Undo), c.want)
		}
	}
	sc.do("undo", "", nil).must(t)
	sc.do("undo", "", nil).must(t)
	un = sc.do("undo", "", nil).must(t)
	sc.libLook(un.V, save.Look, gone)
	same("the library's commands")

	// Without a data folder there is nowhere to keep a look; the history
	// has each change.
	var saved int
	for _, e := range r.history() {
		if e.What == journal.SaveLook || e.What == journal.DeleteLook {
			saved++
		}
	}
	if saved < 8 {
		t.Errorf("%d library entries in the history", saved)
	}
}

// Saving over a look that is on the house never changes the lights: the
// look on keeps showing the look as it was, and the reply says so.
func TestSavingNeverChangesTheLights(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"look": "glitter", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	sc.do("tryon.put_on", "", sc.withTry(nil)).must(t)
	on := r.a.Stack.List()[0]
	before := func() (string, map[string]any) {
		e, p, err := r.a.Current().Engine.Expand(&on)
		if err != nil {
			t.Fatal(err)
		}
		return e, p
	}
	e0, p0 := before()
	try := sc.do("tryon.start", "", map[string]any{"look": "glitter", "settings": map[string]any{"brightness": 0.2}}).must(t)
	save := sc.do("looks.save", "", map[string]any{"item": try.Item, "replace": "glitter"}).must(t)
	if len(save.Kept) != 1 || save.Kept[0].ID != on.ID || !strings.Contains(save.Text, "stays as it was on Porch") {
		t.Fatalf("save said %+v", save)
	}
	on, _ = r.a.Stack.Get(on.ID)
	e1, p1, _ := r.a.Current().Engine.Expand(&on)
	if e1 != e0 || !reflect.DeepEqual(p1, p0) {
		t.Fatalf("the look on the house went from %s %v to %s %v", e0, p0, e1, p1)
	}
	sc.libLook(save.V, "glitter", func(l *LibraryLook) bool { return l != nil && l.Shadows })
	if p, _ := r.a.Current().Config.Preset("glitter"); p.Params["brightness"] != 0.2 {
		t.Errorf("the saved glitter is %v", p.Params)
	}
	// Deleting a saved look doesn't take it off either.
	again := sc.do("tryon.start", "", map[string]any{"look": "glitter"}).must(t)
	s2 := sc.do("looks.save", "", map[string]any{"item": again.Item, "name": "Second glitter"}).must(t)
	sc.do("tryon.start", "", map[string]any{"look": s2.Look}).must(t)
	sc.do("tryon.put_on", "", sc.withTry(nil)).must(t)
	n := r.a.Stack.Len()
	del := sc.do("looks.delete", "", map[string]any{"look": s2.Look}).must(t)
	if r.a.Stack.Len() != n || len(del.Kept) != 1 {
		t.Fatalf("delete left %d looks on (was %d), kept %+v", r.a.Stack.Len(), n, del.Kept)
	}
}

// When a config look's original changes in its file after it was changed
// here, the library says so.
func TestTheOriginalChangedUnderneath(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	r := newRig(t, rigOptions{config: cfg})
	sc := r.screen("")
	ren := sc.do("looks.rename", "", map[string]any{"look": "warm-white", "name": "Porch warm"}).must(t)
	sc.libLook(ren.V, "warm-white", func(l *LibraryLook) bool { return l != nil && l.Shadows && !l.OriginalChanged })
	file := filepath.Join(cfg, "presets.yaml")
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(strings.Replace(string(b), `color: "#ff9a40/c0"`, `color: "#ff8a30/c0"`, 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	sc.libLook(0, "warm-white", func(l *LibraryLook) bool { return l != nil && l.Shadows && l.OriginalChanged })
	res := sc.do("looks.restore", "", map[string]any{"look": "warm-white"}).must(t)
	sc.libLook(res.V, "warm-white", func(l *LibraryLook) bool { return l != nil && !l.Shadows && !l.OriginalChanged })
}

// Someone else's change since asks first; the command line has no undo.
func TestLibraryUndoAsksFirst(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("A"), r.screen("B")
	a.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t)
	b.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Twinkles"}).must(t)
	a.do("undo", "", nil).refused(t, "needs_confirm")
	req := a.req("")
	req.Confirm = true
	a.r.send("undo", req, nil).must(t)
	if p, _ := r.a.Current().Config.Preset("glitter"); p.Name != "Glitter" {
		t.Fatalf("after a confirmed undo: %q", p.Name)
	}
	if rep := r.send("looks.favorite", CommandRequest{}, map[string]any{"look": "glitter", "favorite": true}).must(t); rep.Undo != nil {
		t.Errorf("a session-less command has an undo: %v", *rep.Undo)
	}
}

func deref(s *string) string {
	if s == nil {
		return "<nil>"
	}
	return *s
}
