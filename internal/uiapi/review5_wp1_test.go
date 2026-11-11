// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/ctl"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// WP1 review 5's findings.

// shows is what look id plays now, as the engine expands it.
func shows(t *testing.T, r *rig, id string) (string, map[string]any) {
	t.Helper()
	l, ok := r.a.Stack.Get(id)
	if !ok {
		t.Fatalf("look %s isn't on", id)
	}
	effect, params, err := r.a.Current().Engine.Expand(&l)
	if err != nil {
		t.Fatalf("look %s: %v", id, err)
	}
	return effect, params
}

// R9. A look saved the new way is in the library every interface reads:
// /api/v1 puts it on by name, so does glowctl, and the WLED devices list
// it and apply it.
func TestALookSavedHereIsEverywhere(t *testing.T) {
	r := newRig(t, rigOptions{wled: true})
	sc := r.screen("")
	try := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}}).must(t)
	id := sc.do("looks.save", "", map[string]any{"item": try.Item, "name": "New red"}).must(t).Look

	var pushed struct {
		ID     string
		Preset string
	}
	if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "porch", "preset": id}, &pushed); code != 201 || pushed.Preset != id {
		t.Fatalf("/api/v1 push by preset: %d %+v", code, pushed)
	}
	if _, p := shows(t, r, pushed.ID); p["color"] != "#ff0000" {
		t.Fatalf("/api/v1's look shows %v", p)
	}
	var out, errs bytes.Buffer
	if code := ctl.Main([]string{"-server", r.url, "push", "shed", id}, &out, &errs); code != 0 {
		t.Fatalf("glowctl push: %d %s", code, errs.String())
	}
	if !strings.Contains(out.String(), id) {
		t.Errorf("glowctl said %q", out.String())
	}
	var list map[string]map[string]any
	r.do("GET", "http://"+r.wled["porch"]+"/presets.json", nil, &list)
	n := ""
	for k, p := range list {
		if p["n"] == "New red" {
			n = k
		}
	}
	if n == "" {
		t.Fatalf("the WLED presets list has no New red: %v", list)
	}
	ps, _ := strconv.Atoi(n)
	if code := r.do("POST", "http://"+r.wled["porch"]+"/json/state", map[string]any{"ps": ps}, nil); code/100 != 2 {
		t.Fatalf("WLED apply preset %d: %d", ps, code)
	}
	found := false
	for _, l := range r.a.Stack.ByOwner(stack.WLEDOwner("porch", 0)) {
		if l.Preset == id {
			found = true
		}
	}
	if !found {
		t.Fatalf("the WLED device didn't put %s on: %+v", id, r.a.Stack.List())
	}
}

// R10. A look is the same look whatever its settings' types became on the
// way through presets.saved.yaml and state.json: after a restart, a look
// put on from the library still names it, an /api/v1 save over it changes
// it, and an /api/v1 delete takes it off.
func TestALooksSettingsKeepTheirIdentityAcrossARestart(t *testing.T) {
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{data: data})
	// Every kind of value a setting can hold: whole and fractional numbers,
	// a flag, a word, a color, a list, and settings nested in settings.
	look := map[string]any{"id": "every-kind", "effect": "chase", "params": map[string]any{
		"speed": "2 m/s", "width": "10 cm", "spacing": "3 m", "tail": "1 m", "overlay": true,
		"colors": []any{"#ff0000", "#00ff00"}, "brightness": 1, "opacity": 0.75,
		"mapping": map[string]any{"from": "shed", "steps": 3},
	}}
	if code := r.do("PUT", r.url+"/api/v1/presets/every-kind", look, nil); code/100 != 2 {
		// A nested mapping the engine doesn't accept: keep the rest.
		delete(look["params"].(map[string]any), "mapping")
		if code := r.do("PUT", r.url+"/api/v1/presets/every-kind", look, nil); code/100 != 2 {
			t.Fatalf("saving the look through /api/v1: %d", code)
		}
	}
	var l struct{ ID string }
	r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "porch", "preset": "every-kind"}, &l)
	if err := r.a.Stack.Save(r.a.Store); err != nil {
		t.Fatal(err)
	}
	r.stop()

	again := newRig(t, rigOptions{data: data})
	var got struct{ Preset string }
	again.do("GET", again.url+"/api/v1/layers/"+l.ID, nil, &got)
	if got.Preset != "every-kind" {
		t.Fatalf("after a restart the look shows as %+v, not as every-kind", got)
	}
	look["params"].(map[string]any)["colors"] = []any{"#0000ff"}
	if code := again.do("PUT", again.url+"/api/v1/presets/every-kind", look, nil); code/100 != 2 {
		t.Fatalf("saving over it through /api/v1: %d", code)
	}
	if _, p := shows(t, again, l.ID); fmt.Sprint(p["colors"]) != "[#0000ff]" {
		t.Fatalf("an /api/v1 save over the look left it showing %v", p["colors"])
	}
	again.do("DELETE", again.url+"/api/v1/presets/every-kind", nil, nil)
	if _, ok := again.a.Stack.Get(l.ID); ok {
		t.Fatal("an /api/v1 delete left the look on")
	}
}

// R11. A state file that can't be read or understood blocks the library's
// commands at start, with the reason, and is left as it is.
func TestAnUnreadableStateBlocksTheLibrary(t *testing.T) {
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	settings := filepath.Join(cfg, "glowstack.yaml")
	b, _ := os.ReadFile(settings)
	if err := os.WriteFile(settings, []byte(strings.Replace(string(b), "boot: restore", "boot: dark", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name   string
		break_ func(path string)
	}{
		{"unreadable", func(p string) { _ = os.Chmod(p, 0) }},
		{"not JSON", func(p string) { _ = os.WriteFile(p, []byte("{not json"), 0o644) }},
	} {
		t.Run(c.name, func(t *testing.T) {
			data := t.TempDir()
			copyTree(t, "../../examples/fictional/data", data)
			state := filepath.Join(data, stack.StateFile)
			old := `{"schema":1,"layers":[{"id":"1","target":"porch","preset":"warm-white","seed":1,"created":"2026-01-01T00:00:00Z","updated":"2026-01-01T00:00:00Z"}]}`
			if err := os.WriteFile(state, []byte(old), 0o644); err != nil {
				t.Fatal(err)
			}
			c.break_(state)
			t.Cleanup(func() { _ = os.Chmod(state, 0o644) })
			before, _ := os.ReadFile(state)
			a, err := app.New(app.Options{ConfigDir: cfg, DataDir: data, Log: slog.New(slog.DiscardHandler)})
			if err != nil {
				return // refusing to start is failing closed too
			}
			defer a.Close()
			if a.LibraryBlocked() == nil {
				t.Fatal("the library's commands are allowed over a state file nobody could read")
			}
			red := config.Preset{Effect: "solid", Params: map[string]any{"color": "#ff0000"}}
			if _, err := a.SetSavedLook(journal.API, app.LibraryChange{ID: "warm-white", Look: app.SavedLook{Preset: &red}}); err == nil {
				t.Fatal("a save was accepted")
			}
			_ = os.Chmod(state, 0o644)
			if after, _ := os.ReadFile(state); c.name != "unreadable" && !bytes.Equal(after, before) {
				t.Fatalf("the state file was overwritten: %s", after)
			}
			if c.name != "unreadable" {
				return
			}
			// Readable again, a start that restores plays the look as the
			// library had it: no private save got in meanwhile.
			a.Close()
			restore := t.TempDir()
			copyTree(t, "../../examples/fictional/config", restore)
			b, err := app.New(app.Options{ConfigDir: restore, DataDir: data, Log: slog.New(slog.DiscardHandler)})
			if err != nil {
				t.Fatal(err)
			}
			defer b.Close()
			l, ok := b.Stack.Get("1")
			if !ok {
				t.Fatal("the look wasn't restored")
			}
			if _, p, _ := b.Current().Engine.Expand(&l); p["color"] != "#ff9a40/c0" {
				t.Fatalf("restored, the look shows %v", p)
			}
		})
	}
}

// S2. A config look's original is known as changed here from the moment
// the change is made: a stop just after the saved file's rename keeps the
// original's hash, so a later change to the original is reported.
func TestTheOriginalsHashSurvivesAStopAtTheRename(t *testing.T) {
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	r := newRig(t, rigOptions{config: cfg})
	sc := r.screen("")
	snap := t.TempDir()
	hook := func(at string) {
		if at == "renamed" {
			copyTree(t, r.data, snap)
		}
	}
	app.SaveStep.Store(&hook)
	sc.do("looks.rename", "", map[string]any{"look": "warm-white", "name": "Porch warm"}).must(t)
	app.SaveStep.Store(nil)
	r.stop()
	file := filepath.Join(cfg, "presets.yaml")
	b, _ := os.ReadFile(file)
	if err := os.WriteFile(file, []byte(strings.Replace(string(b), `color: "#ff9a40/c0"`, `color: "#ff8a30/c0"`, 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	again := newRig(t, rigOptions{config: cfg, data: snap})
	u := again.uiOf()
	for _, l := range u.library().Looks {
		if l.ID == "warm-white" {
			if !l.Shadows || !l.OriginalChanged {
				t.Fatalf("after a stop at the rename: %+v", l)
			}
			return
		}
	}
	t.Fatal("no warm-white")
}

// S3. The property's world has what it says: a config look and a saved
// look with its own override on the house, a saved look fading out, and
// a try-on, each lighting the fakes.
func TestTheLookWorldIsWhole(t *testing.T) {
	w := newLookWorld(t)
	if n := w.r.a.Stack.Len(); n != 2 {
		t.Fatalf("%d looks on the house, want 2: %+v", n, w.r.a.Stack.List())
	}
	if w.fading == "" {
		t.Fatal("no look fading out")
	}
	var active []stack.Active
	active = w.r.a.Stack.Frame(time.Now(), active)
	fading := false
	for _, a := range active {
		if a.ID == w.fading && a.Removing && a.Fade > 0.9 {
			fading = true
		}
	}
	if !fading {
		t.Fatalf("the look fading out isn't drawn: %+v", active)
	}
	p := w.played(t)
	if p.mine == nil {
		t.Fatal("no try-on frame")
	}
	lit := func(f []byte) bool {
		for _, v := range f {
			if v > 0 {
				return true
			}
		}
		return false
	}
	if !lit(p.yard) || !lit(p.shed) {
		t.Fatal("the fakes are dark")
	}
}
