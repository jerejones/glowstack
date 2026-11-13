// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/storage"
)

// WP12 review 2: one test per finding.

// onReplace runs fn at the replace's last moment before its comparison,
// for the rest of the test.
func onReplace(t *testing.T, fn func(path string)) {
	storage.Replacing.Store(&fn)
	t.Cleanup(func() { storage.Replacing.Store(nil) })
}

// M1, as decision 16 states the promise: a hand edit that is on disk at
// the app's final comparison (here, saved after the new file was written
// and synced) is never overwritten; the command is refused and the file
// left alone. The same for a file there was none of. (An edit landing in
// the instant between the comparison and the rename can be lost; no test
// claims otherwise.)
func TestAnEditDuringTheWriteIsKept(t *testing.T) {
	// Not parallel: it sets the storage package's hooks, which every
	// test's writes would reach.
	for _, existing := range []bool{true, false} {
		r := newRig(t, rigOptions{})
		sc := r.screen("Hall phone")
		if existing {
			sc.do("place.rename", "r0", map[string]any{"place": "shed", "name": "Barn"}).must(t)
		}
		edit := "schema: 1\ncolumns: [shed] # the owner's\n"
		once := false
		onReplace(t, func(path string) {
			if !once {
				once = true
				os.WriteFile(path, []byte(edit), 0o644)
			}
		})
		sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Garden"}).refused(t, "places_changed")
		if got := readFile(t, r.placesFile()); got != edit {
			t.Errorf("existing %v: the edit is gone:\n%s", existing, got)
		}
		storage.Replacing.Store(nil)
		r.stop()
	}
}

// M1: an undo refused at the commit (here, too late) leaves an edit the
// owner saved meanwhile as they saved it: nothing of the app's is
// written, before or after.
func TestARefusedUndoLeavesTheOwnersEdit(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	sc.r.send("place.rename", sc.reqGroup("r1", "mixed"), map[string]any{"place": "shed", "name": "Barn"}).must(t)
	sc.r.send("quick_light", sc.reqGroup("q1", "mixed"), map[string]any{"place": "shed", "color": "white"}).must(t)
	u := r.uiOf()
	edit := "schema: 1\nnames: [the owner is typing\n"
	hold := func(string) {
		os.WriteFile(r.placesFile(), []byte(edit), 0o644)
		u.clock.skew.Add(int64(2 * commandMaxAge.Milliseconds()))
	}
	r.uiOf().hooks.committing.Store(&hold)
	defer r.uiOf().hooks.committing.Store(nil)
	a := sc.do("undo", "u1", nil)
	r.uiOf().hooks.committing.Store(nil)
	if a.status == 200 {
		t.Fatalf("undo answered %s", a.raw)
	}
	if got := readFile(t, r.placesFile()); got != edit {
		t.Errorf("the owner's edit is gone:\n%s", got)
	}
}

// M2: a places.yaml with more than one document, or anything after the
// first, is refused whole at load and at reload, says which line, and is
// never written over.
func TestPlacesFileIsOneDocument(t *testing.T) {
	t.Parallel()
	for _, text := range []string{
		"schema: 1\n---\nnames: [unfinished owner edit\n",
		"schema: 1\nnames: {yard: Garden}\n---\nschema: 1\n",
	} {
		data := t.TempDir()
		copyTree(t, "../../examples/fictional/data", data)
		os.WriteFile(filepath.Join(data, "places.yaml"), []byte(text), 0o644)
		r := newRig(t, rigOptions{data: data})
		if err := r.a.Current().Config.PlacesErr; err == nil || !strings.Contains(err.Error(), "places.yaml") {
			t.Errorf("%q loaded: %v", text, err)
		}
		if r.site().place(t, "yard").Renamed {
			t.Errorf("%q: its first document was used", text)
		}
		sc := r.screen("Hall phone")
		sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Garden"}).refused(t, "places_unreadable")
		r.do("POST", r.url+"/api/v1/reload", nil, nil)
		sc.do("place.rename", "r2", map[string]any{"place": "yard", "name": "Garden"}).refused(t, "places_unreadable")
		if got := readFile(t, r.placesFile()); got != text {
			t.Errorf("written over:\n%s", got)
		}
	}
}

// M4: two groups with one id are refused at load, naming the line: the
// site lists no group of them, and a command naming the id lights
// nothing of either.
func TestDuplicateGroupIDsAreRefused(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	text := "schema: 1\ngroups:\n  - id: group:entry\n    places: [shed, yard]\n  - id: group:entry\n    places: [porch, yard]\n"
	os.WriteFile(filepath.Join(data, "places.yaml"), []byte(text), 0o644)
	r := newRig(t, rigOptions{data: data})
	err := r.a.Current().Config.PlacesErr
	if err == nil || !strings.Contains(err.Error(), ":5") || !strings.Contains(err.Error(), "line 3") {
		t.Errorf("duplicate ids: %v", err)
	}
	if g := r.site().Groups; len(g) != 0 {
		t.Errorf("groups listed: %+v", g)
	}
	r.screen("Hall phone").do("quick_light", "q1", map[string]any{"place": "group:entry", "color": "white"}).refused(t, "not_found")
	if len(r.a.Stack.List()) != 0 {
		t.Errorf("a look went on: %+v", r.a.Stack.List())
	}
	r.do("POST", r.url+"/api/v1/reload", nil, nil)
	if r.a.Current().Config.PlacesErr == nil || len(r.site().Groups) != 0 {
		t.Errorf("after a reload the duplicate loads")
	}
	if got := readFile(t, r.placesFile()); got != text {
		t.Errorf("written over")
	}
}

// M4 and review 1's M2 at load: a group whose id the config uses refuses
// the whole overlay, naming the line, rather than leaving the group out.
func TestAGroupWithAConfigIDRefusesTheOverlay(t *testing.T) {
	t.Parallel()
	cfg := withArea(t, "  - id: group:entry\n    include: [porch]")
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	os.WriteFile(filepath.Join(data, "places.yaml"), []byte("schema: 1\nnames: {yard: Garden}\ngroups:\n  - id: group:entry\n    places: [shed, yard]\n"), 0o644)
	r := newRig(t, rigOptions{config: cfg, data: data})
	if err := r.a.Current().Config.PlacesErr; err == nil || !strings.Contains(err.Error(), ":4") {
		t.Errorf("a config id: %v", err)
	}
	if r.site().place(t, "yard").Renamed {
		t.Errorf("the overlay was used")
	}
}

// M3: the three screens of the review. A moves Second choice before
// First; B makes Third choice and moves it before First. A's undo either
// asks first, or puts Second back keeping Way in before Third and Third
// just before First.
func TestUndoKeepsAnOrderMadeSince(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{site: "fictional-large"})
	a, b, c := r.screen("A"), r.screen("B"), r.screen("C")
	first := c.do("place.group", "c1", map[string]any{"name": "First choice", "places": []string{"porch-rail", "tower"}}).must(t).IDs[0]
	second := c.do("place.group", "c2", map[string]any{"name": "Second choice", "places": []string{"porch-posts", "tower"}}).must(t).IDs[0]
	a.do("place.move", "a1", map[string]any{"place": second, "before": first}).must(t)
	third := b.do("place.group", "b1", map[string]any{"name": "Third choice", "places": []string{"porch-hoops", "tower"}}).must(t).IDs[0]
	b.do("place.move", "b2", map[string]any{"place": third, "before": first}).must(t)
	order := func() []string {
		var out []string
		for _, g := range r.site().Groups {
			out = append(out, g.ID)
		}
		return out
	}
	was := order()
	got := a.do("undo", "a2", nil)
	now := order()
	switch {
	case got.status != 200:
		if got.err.Code != "needs_confirm" || !slices.Equal(now, was) {
			t.Errorf("refused %s, order %v → %v", got.raw, was, now)
		}
	default:
		i := slices.Index(now, third)
		if !before(now, "group:way-in", third) || i+1 >= len(now) || now[i+1] != first {
			t.Errorf("undo moved B's order: %v → %v", was, now)
		}
	}
}

// crashPoint, in a child test, is where it exits during the undo.
const crashEnv = "GLOWSTACK_WP12_CRASH"

// M5: a restart at any point of an undo that takes back a name and a mark
// together finds both taken back or neither: they are one file, replaced
// once. The child process exits just before the replace, or just after.
func TestARestartDuringAnUndoIsWholeOrNothing(t *testing.T) {
	t.Parallel()
	for _, point := range []string{"before", "after"} {
		data := t.TempDir()
		copyTree(t, "../../examples/fictional/data", data)
		cmd := exec.Command(os.Args[0], "-test.run=^TestCrashChild$", "-test.count=1")
		cmd.Env = append(os.Environ(), crashEnv+"="+point+":"+data)
		out, err := cmd.CombinedOutput()
		if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 73 {
			t.Fatalf("%s: the child did not exit at the point: %v\n%s", point, err, out)
		}
		a, err := app.New(app.Options{ConfigDir: "../../examples/fictional/config", DataDir: data, Log: slog.New(slog.DiscardHandler)})
		if err != nil {
			t.Fatal(err)
		}
		p := a.Current().Config.Places
		renamed, marked := p.Names["yard"] == "Garden", slices.Contains(p.ExpectedOff, "shed")
		_ = a.Close()
		want := point == "before" // before the replace: neither taken back
		if renamed != want || marked != want {
			t.Errorf("a restart %s the replace: renamed %v, marked %v", point, renamed, marked)
		}
	}
}

// TestCrashChild is the child of TestARestartDuringAnUndoIsWholeOrNothing.
func TestCrashChild(t *testing.T) {
	// Not parallel: it sets the storage package's hooks, which every
	// test's writes would reach.
	spec := os.Getenv(crashEnv)
	if spec == "" {
		t.Skip("run by TestARestartDuringAnUndoIsWholeOrNothing")
	}
	point, data, _ := strings.Cut(spec, ":")
	no := false
	f := &fakeHealth{h: map[string]output.ControllerHealth{"shed": {Reachable: &no, Sending: true}}}
	r := newRig(t, rigOptions{data: data, sink: func(*app.App) (output.Sink, error) { return f, nil }})
	sc := r.screen("Hall phone")
	sc.r.send("place.rename", sc.reqGroup("r1", "mixed"), map[string]any{"place": "yard", "name": "Garden"}).must(t)
	sc.r.send("controller.mark_off", sc.reqGroup("m1", "mixed"), map[string]any{"controller": "shed", "off": true}).must(t)
	exit := func(string) { os.Exit(73) }
	if point == "before" {
		onReplace(t, func(string) { os.Exit(73) })
	} else {
		r.uiOf().hooks.failAfterCommit.Store(&exit)
	}
	sc.do("undo", "u1", nil)
	t.Fatal("the undo returned")
}

// S1: a config place whose id starts with "group:" gives back its
// config name: what it is comes from the config, not the prefix.
func TestAConfigPlaceWithAGroupIDGetsItsNameBack(t *testing.T) {
	t.Parallel()
	cfg := withArea(t, "  - id: group:entry\n    include: [porch]")
	r := newRig(t, rigOptions{config: cfg})
	sc := r.screen("Hall phone")
	name := r.site().place(t, "group:entry").Name
	sc.do("place.rename", "r1", map[string]any{"place": "group:entry", "name": "Entrance"}).must(t)
	sc.do("place.rename", "r2", map[string]any{"place": "group:entry", "name": ""}).must(t)
	if p := r.site().place(t, "group:entry"); p.Renamed || p.Name != name {
		t.Errorf("after the config's name: %+v", p)
	}
}

// S2: a place command whose deadline passes while its file is written is
// refused, and the file is not replaced: the deadline is the last check
// before the rename.
func TestAWriteAfterItsDeadlineIsRefused(t *testing.T) {
	// Not parallel: it sets the storage package's hooks, which every
	// test's writes would reach.
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	u := r.uiOf()
	onReplace(t, func(string) { u.clock.skew.Add(int64(2 * commandMaxAge.Milliseconds())) })
	sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Garden"}).refused(t, "stale")
	if got := readFile(t, r.placesFile()); strings.Contains(got, "Garden") {
		t.Errorf("written after its deadline:\n%s", got)
	}
	if r.site().place(t, "yard").Renamed {
		t.Errorf("renamed after its deadline")
	}
}
