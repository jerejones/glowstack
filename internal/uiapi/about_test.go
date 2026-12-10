// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	uidesc "github.com/jerejones/glowstack/internal/uiapi/describe"
)

// mountedUI is the UI mounted on a, for tests that read its topics.
func mountedUI(t *testing.T, a *app.App) *ui {
	t.Helper()
	serve(t, a, Options{Practice: true})
	return uiFor(a)
}

// checkAbout checks that a look describes itself completely: a line, a
// tag, a travel kind, at most three main settings that are its pattern's,
// and a See-through reading.
func checkAbout(t *testing.T, a *app.App, who, pattern string, ab About) {
	t.Helper()
	if ab.Line == "" {
		t.Errorf("%s: no line", who)
	}
	if len(ab.Tags) == 0 {
		t.Errorf("%s: no tags", who)
	}
	kinds := []string{"flow", "local", "index", "axis", "radial", "route", "plan", "angular", "show"}
	if !slices.Contains(kinds, ab.TravelKind) {
		t.Errorf("%s: travel kind %q", who, ab.TravelKind)
	}
	if len(ab.Main) > lookdesc.MaxMain {
		t.Errorf("%s: %d main settings", who, len(ab.Main))
	}
	def, ok := a.Effects.Get(pattern)
	if !ok {
		t.Fatalf("%s: no pattern %q", who, pattern)
	}
	for _, m := range ab.Main {
		if _, ok := def.Param(m); !ok {
			t.Errorf("%s: main setting %q is not a setting of %s", who, m, pattern)
		}
	}
	if !slices.Contains([]string{"off", "mixes", "adds", "brighter", "tints"}, ab.SeeThrough.Mode) {
		t.Errorf("%s: see-through %+v", who, ab.SeeThrough)
	}
}

// Every look on both sites, in the library and put on the house, has a
// line, tags, a travel kind, at most three main settings and a See-through
// reading, with no describe in the config. On examples/fictional no tag
// is an engine type: a pattern's id or name, or a kind of travel.
func TestEveryLookDescribesItself(t *testing.T) {
	t.Parallel()
	for _, site := range []string{"fictional", "fictional-large"} {
		t.Run(site, func(t *testing.T) {
			a := newSiteApp(t, site)
			u := mountedUI(t, a)
			engine := map[string]bool{}
			for _, d := range a.Effects.All() {
				engine[strings.ToLower(d.ID)], engine[strings.ToLower(d.Name)] = true, true
			}
			for _, k := range []string{"flow", "local", "index", "axis", "radial", "route", "plan", "angular", "show", "composite"} {
				engine[k] = true
			}
			lib := u.library()
			shows := 0
			for _, l := range lib.Looks {
				checkAbout(t, a, l.ID, l.Pattern, l.About)
				if l.Show {
					shows++
				}
				if site == "fictional" {
					for _, tag := range l.Tags {
						if engine[strings.ToLower(tag)] {
							t.Errorf("%s: tag %q is an engine type", l.ID, tag)
						}
					}
				}
			}
			if shows == 0 {
				t.Error("the library lists no shows")
			}
			if site == "fictional-large" {
				// The generator describes some looks in the config.
				if l := find(t, lib.Looks, "hearth-glow"); l.Line != "A steady glow like a banked fire" || !l.Described {
					t.Errorf("hearth-glow: %+v", l.About)
				}
				if l := find(t, lib.Looks, "lighthouse-sweep"); !slices.Equal(l.Main, []string{"speed", "colors", "spacing"}) {
					t.Errorf("lighthouse-sweep: %+v", l.About)
				}
				if l := find(t, lib.Looks, "almanac"); l.Line != "A year in thirty short acts" || !l.Show {
					t.Errorf("almanac: %+v", l.About)
				}
			}
			// On the house: each look of the library, the shows included.
			everything := siteOf(t, a).Everything
			for i, l := range lib.Looks {
				if site == "fictional-large" && i%10 != 0 && !l.Show {
					continue // a sample of the 200 saved looks
				}
				layer := stack.Layer{Target: everything}
				if l.Show {
					layer.Effect = l.ID
				} else {
					layer.Preset = l.ID
				}
				if _, err := a.Stack.Push(journal.API, layer); err != nil {
					t.Fatalf("%s: %v", l.ID, err)
				}
			}
			for _, hl := range u.house().Looks {
				checkAbout(t, a, "house "+hl.Name, hl.Pattern, hl.About)
			}
		})
	}
}

// A describe in the config replaces what is worked out, part by part; a
// main setting that is not the pattern's is left out.
func TestDescribeInTheConfig(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	copyTree(t, "../../examples/fictional/config", dir)
	p := filepath.Join(dir, "presets.yaml")
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	src := strings.Replace(string(b), "    name: Warm white\n", "    name: Warm white\n    describe: { line: Like a lantern, tags: [Cozy, Porch nights], main: [color, nonsense] }\n", 1)
	if src == string(b) {
		t.Fatal("the fixture changed: no Warm white to describe")
	}
	if err := os.WriteFile(p, []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	a := newSiteAppAt(t, dir)
	u := mountedUI(t, a)
	for _, l := range u.library().Looks {
		switch l.ID {
		case "warm-white":
			if l.Line != "Like a lantern" || !slices.Equal(l.Tags, []string{"Cozy", "Porch nights"}) || !slices.Equal(l.Main, []string{"color"}) || !l.Described {
				t.Errorf("described: %+v", l.About)
			}
		default:
			if l.Described {
				t.Errorf("%s reads as described: %+v", l.ID, l.About)
			}
		}
	}
}

// looks.describe saves to the data folder and wins over the config and
// what is worked out; with nothing set it removes what it saved. It
// changes nothing on the house.
func TestLooksDescribe(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	sc := r.screen("Hall phone")
	before := find(t, u.library().Looks, "warm-white").About
	v := r.a.Stack.Version()
	line := "Like a candle"
	reply := sc.do("looks.describe", "d1", map[string]any{"look": "warm-white", "line": line, "tags": []string{"Cozy"}}).must(t)
	if reply.Text != "Hall phone described Warm white" || reply.Undo != nil {
		t.Errorf("reply %+v", reply)
	}
	got := find(t, u.library().Looks, "warm-white").About
	if got.Line != line || !slices.Equal(got.Tags, []string{"Cozy"}) || !slices.Equal(got.Main, before.Main) || !got.Described {
		t.Errorf("after describe: %+v", got)
	}
	if r.a.Stack.Version() != v {
		t.Error("describing a look changed the house")
	}
	// Kept in the data folder, read again by a new start.
	b, err := config.ReadSection(r.data, descriptionsFile)
	if err != nil || !strings.Contains(string(b), line) {
		t.Errorf("%s: %q, %v", descriptionsFile, b, err)
	}
	var fresh uidesc.Store
	h, unlock := r.a.LockData()
	fresh.Load(h)
	unlock()
	if d := fresh.All()["warm-white"]; d.Line != line {
		t.Errorf("read again: %+v", d)
	}
	// Refusals.
	sc.do("looks.describe", "d2", map[string]any{"look": "nowhere", "line": "x"}).refused(t, "not_found")
	sc.do("looks.describe", "d3", map[string]any{"look": "warm-white", "main": []string{"a", "b", "c", "d"}}).refused(t, "bad_request")
	sc.do("looks.describe", "d4", map[string]any{"look": "warm-white", "tags": []string{" "}}).refused(t, "bad_request")
	// Nothing set: back to what is worked out.
	sc.do("looks.describe", "d5", map[string]any{"look": "warm-white"}).must(t)
	if got := find(t, u.library().Looks, "warm-white").About; got.Line != before.Line || got.Described {
		t.Errorf("after removing: %+v", got)
	}
	// A show can be described too.
	sc.do("looks.describe", "d6", map[string]any{"look": "evening", "line": "The whole evening"}).must(t)
	if got := find(t, u.library().Looks, "evening").About; got.Line != "The whole evening" {
		t.Errorf("show: %+v", got)
	}
}

func find(t *testing.T, looks []LibraryLook, id string) LibraryLook {
	t.Helper()
	i := slices.IndexFunc(looks, func(l LibraryLook) bool { return l.ID == id })
	if i < 0 {
		t.Fatalf("no look %s in the library", id)
	}
	return looks[i]
}

// pushLook puts a look on through /api/v1 and returns its id.
// It has no fade unless params give one: what shows is measured, and a
// look still fading in does not cover yet.
func (r *rig) pushLook(target, effect string, params map[string]any) string {
	r.t.Helper()
	if params == nil {
		params = map[string]any{}
	}
	for _, k := range []string{"fade_in", "fade_out"} {
		if _, ok := params[k]; !ok {
			params[k] = "0 s"
		}
	}
	var l struct{ ID string }
	if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": target, "effect": effect, "params": params}, &l); code/100 != 2 {
		r.t.Fatalf("push %s on %s: %d", effect, target, code)
	}
	return l.ID
}

// houseLook is a look in the house topic now.
func (r *rig) houseLook(id string) HouseLook {
	r.t.Helper()
	r.measured(1)
	for _, l := range r.uiOf().house().Looks {
		if l.ID == id {
			return l
		}
	}
	r.t.Fatalf("look %s is not in the house topic", id)
	return HouseLook{}
}

// See-through reads by the build's decisions, section 3: replace at full
// strength is Off; over at full strength is Off unless the look leaves
// gaps; below full strength both mix (the engine blends replace with what
// is under it by the amount: render.Blend).
func TestSeeThroughReading(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	for _, c := range []struct {
		effect string
		params map[string]any
		want   string
		gaps   bool
	}{
		{"sparkle", map[string]any{"blend": "over"}, "mixes", true},
		{"sparkle", map[string]any{"blend": "replace"}, "off", true},
		{"sparkle", map[string]any{"blend": "replace", "opacity": 0.5}, "mixes", true},
		{"solid", map[string]any{"blend": "over"}, "off", false},
		{"solid", map[string]any{"blend": "over", "opacity": 0.5}, "mixes", false},
		{"chase", map[string]any{"blend": "over", "overlay": true}, "mixes", true},
		{"chase", map[string]any{"blend": "over", "overlay": false}, "off", false},
		{"solid", map[string]any{"blend": "add"}, "adds", false},
		{"solid", map[string]any{"blend": "max"}, "brighter", false},
		{"solid", map[string]any{"blend": "multiply"}, "tints", false},
	} {
		id := r.pushLook("porch", c.effect, c.params)
		st := r.houseLook(id).SeeThrough
		if st.Mode != c.want || st.Gaps != c.gaps {
			t.Errorf("%s %v: %+v, want %s (gaps %v)", c.effect, c.params, st, c.want, c.gaps)
		}
	}
}

// What a screen is sent: each look's description in looks and house, and
// in house whether it shows and its cells.
func TestAboutOnTheSocket(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	under := r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	r.pushLook("everything", "solid", map[string]any{"color": "#0000ff"})
	r.measured(1)
	sc := r.screen("")
	first := sc.c.first()
	h, lib := first.Topics.House, first.Topics.Looks
	if h == nil || lib == nil || len(h.Looks) != 2 || len(lib.Looks) == 0 {
		t.Fatalf("first message: %+v", first.Topics)
	}
	for _, l := range lib.Looks {
		if l.Line == "" || len(l.Tags) == 0 || l.TravelKind == "" {
			t.Errorf("looks: %s: %+v", l.ID, l.About)
		}
	}
	bottom := h.Looks[1]
	if bottom.ID != under || bottom.Showing != "hidden" || bottom.NotShowing == nil || bottom.Line != "Still red" || len(bottom.Cells) == 0 {
		t.Errorf("house: %+v", bottom)
	}
}
