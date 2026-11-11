// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/storage"
)

// WP12 review 3: one test per finding, and decision 16's previous
// generation.

// M1: places.yaml is read whole or not at all. A key given twice in any
// mapping the schema has (the file, names in block and flow form, order,
// a group), or an empty value where a name or a list item goes, refuses
// the file at load and at reload, naming the line; commands then write
// nothing, and the owner's bytes stay.
func TestPlacesFileWithAKeyTwiceIsRefused(t *testing.T) {
	t.Parallel()
	cases := map[string]string{
		"the file":        "schema: 1\nnames: {yard: Garden}\nnames: {shed: Barn}\n",
		"names":           "schema: 1\nnames:\n  yard: Garden\n  yard: Courtyard\n",
		"names, flow":     "schema: 1\nnames: {yard: Garden, yard: Courtyard}\n",
		"order":           "schema: 1\norder:\n  zones: [porch]\n  zones: [front]\n",
		"a group":         "schema: 1\ngroups:\n  - id: group:a\n    places: [shed, yard]\n    places: [shed, porch]\n",
		"a group's id":    "schema: 1\ngroups:\n  - id: group:a\n    id: group:b\n    places: [shed, yard]\n",
		"a null place":    "schema: 1\ngroups:\n  - id: group:a\n    places: [null, shed]\n",
		"a null order":    "schema: 1\norder: {zones: [~]}\n",
		"a null column":   "schema: 1\ncolumns: [null]\n",
		"a null mark":     "schema: 1\nexpected_off: [null]\n",
		"a null name key": "schema: 1\nnames: {~: Garden}\n",
	}
	for name, text := range cases {
		t.Run(name, func(t *testing.T) {
			data := t.TempDir()
			copyTree(t, "../../examples/fictional/data", data)
			if err := os.WriteFile(filepath.Join(data, "places.yaml"), []byte(text), 0o644); err != nil {
				t.Fatal(err)
			}
			r := newRig(t, rigOptions{data: data})
			check := func(when string) {
				t.Helper()
				err := r.a.Current().Config.PlacesErr
				if err == nil || !strings.Contains(err.Error(), "places.yaml:") {
					t.Errorf("%s: loaded (%v)", when, err)
				}
				if r.site().place(t, "yard").Renamed || r.site().place(t, "shed").Renamed {
					t.Errorf("%s: part of it was used", when)
				}
			}
			check("at load")
			sc := r.screen("Hall phone")
			sc.do("place.rename", "r1", map[string]any{"place": "porch", "name": "Veranda"}).refused(t, "places_unreadable")
			r.do("POST", r.url+"/api/v1/reload", nil, nil)
			check("after a reload")
			if got := readFile(t, r.placesFile()); got != text {
				t.Errorf("written over:\n%s", got)
			}
		})
	}
}

// M2: what can fail comes before the rename, and the rename is the
// commit. Here the data folder can't be opened for its sync (as the
// review's chmod did): the command is refused before anything is
// replaced, and the file, the app and the house agree; once the folder is
// readable again the same command is done. The same for an undo that
// takes back a name and a look together.
func TestAFailureBeforeTheRenameChangesNothing(t *testing.T) {
	// Not parallel: it sets the storage package's hooks, which every
	// test's writes would reach.
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	sc.r.send("place.rename", sc.reqGroup("r1", "mixed"), map[string]any{"place": "yard", "name": "Garden"}).must(t)
	on := sc.r.send("quick_light", sc.reqGroup("q1", "mixed"), map[string]any{"place": "yard", "color": "white"}).must(t).IDs[0]
	unreadable := func(string) { os.Chmod(r.data, 0o300) }
	t.Cleanup(func() { os.Chmod(r.data, 0o755) })
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{{"place.rename", map[string]any{"place": "shed", "name": "Barn"}}, {"undo", nil}} {
		disk := readFile(t, r.placesFile())
		onReplace(t, unreadable)
		a := sc.do(c.name, "x-"+c.name, c.fields)
		storage.Replacing.Store(nil)
		os.Chmod(r.data, 0o755)
		if a.status == 200 {
			t.Fatalf("%s answered %s with the folder unreadable", c.name, a.raw)
		}
		if got := readFile(t, r.placesFile()); got != disk {
			t.Errorf("%s was refused, but the file changed:\n%s", c.name, got)
		}
		if got := string(r.a.Current().Config.PlacesRead); got != disk {
			t.Errorf("%s: the app and the file disagree", c.name)
		}
		if _, still := r.a.Stack.Get(on); !still || r.site().place(t, "yard").Name != "Garden" {
			t.Errorf("%s: a refused command changed the house", c.name)
		}
	}
	sc.do("undo", "u2", nil).must(t)
	if _, still := r.a.Stack.Get(on); still || r.site().place(t, "yard").Name == "Garden" {
		t.Errorf("the undo did not take both back")
	}
}

// M2: after the rename nothing fails the command. If the folder's sync
// then fails, the change stands, the reply says it is not yet safe from a
// power cut, and the file, the app and the house agree: for a command and
// for an undo that takes back a name and a look together.
func TestAFailureAfterTheRenameIsNotARefusal(t *testing.T) {
	// Not parallel: it sets the storage package's hooks, which every
	// test's writes would reach.
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	fail := func(string) error { return errors.New("sync directory: injected") }
	storage.Renamed.Store(&fail)
	t.Cleanup(func() { storage.Renamed.Store(nil) })
	rep := sc.r.send("place.rename", sc.reqGroup("r1", "mixed"), map[string]any{"place": "yard", "name": "Garden"}).must(t)
	if !strings.Contains(rep.Text, "power cut") {
		t.Errorf("the reply doesn't say the change may not be safe: %q", rep.Text)
	}
	on := sc.r.send("quick_light", sc.reqGroup("q1", "mixed"), map[string]any{"place": "yard", "color": "white"}).must(t).IDs[0]
	agree := func(when string) {
		t.Helper()
		if got := readFile(t, r.placesFile()); got != string(r.a.Current().Config.PlacesRead) {
			t.Errorf("%s: the file and the app disagree:\n%s", when, got)
		}
	}
	agree("after the rename")
	sc.do("undo", "u1", nil).must(t)
	agree("after the undo")
	if _, still := r.a.Stack.Get(on); still || r.site().place(t, "yard").Renamed {
		t.Errorf("the undo did not take both back")
	}
	sc.do("place.rename", "r2", map[string]any{"place": "shed", "name": "Barn"}).must(t)
}

// M3: undoing the making of a group deletes it only if it is as this
// screen left it. Another screen moved it: undo asks first, and refused
// leaves it where they put it; confirmed, it goes.
func TestUndoingAGroupsMakingAsksIfItWasMoved(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{site: "fictional-large"})
	a, b := r.screen("A"), r.screen("B")
	first := a.do("place.group", "a1", map[string]any{"name": "First choice", "places": []string{"porch-rail", "tower"}}).must(t).IDs[0]
	b.do("place.move", "b1", map[string]any{"place": first, "before": "group:way-in"}).must(t)
	a.do("undo", "a2", nil).refused(t, "needs_confirm")
	if g := r.site().Groups; len(g) == 0 || g[0].ID != first {
		t.Errorf("after the question: %+v", g)
	}
	// Renamed by another screen: the same.
	second := a.do("place.group", "a3", map[string]any{"name": "Second choice", "places": []string{"porch-posts", "tower"}}).must(t).IDs[0]
	b.do("place.rename", "b2", map[string]any{"place": second, "name": "Second best"}).must(t)
	a.do("undo", "a4", nil).refused(t, "needs_confirm")
	sc := a
	sc.seq++
	req := sc.req("a5")
	req.Confirm = true
	sc.r.send("undo", req, nil).must(t)
	for _, g := range r.site().Groups {
		if g.ID == second {
			t.Errorf("a confirmed undo left the group")
		}
	}
}

// Decision 16: each write keeps the file it replaced as places.yaml.prev,
// one generation; the first write, with no file before, keeps none.
func TestAWriteKeepsThePreviousFile(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{data: data})
	sc := r.screen("Hall phone")
	sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Garden"}).must(t)
	if _, err := os.Stat(r.placesFile() + ".prev"); !os.IsNotExist(err) {
		t.Errorf("a .prev with no file before: %v", err)
	}
	first := readFile(t, r.placesFile())
	sc.do("place.rename", "r2", map[string]any{"place": "shed", "name": "Barn"}).must(t)
	if got := readFile(t, r.placesFile()+".prev"); got != first {
		t.Errorf(".prev is not the file the write replaced:\n%s", got)
	}
	second := readFile(t, r.placesFile())
	sc.do("place.rename", "r3", map[string]any{"place": "porch", "name": "Veranda"}).must(t)
	if got := readFile(t, r.placesFile()+".prev"); got != second {
		t.Errorf(".prev is not one generation:\n%s", got)
	}
}

// WP12 review 4.

// M1: two keys that decode to the same name are one key given twice,
// however each is written (plain, quoted, a binary tag, base64 spaced
// differently): refused at load and at reload with both lines, and the
// owner's file is never written, by a command or by an undo.
func TestKeysThatDecodeToOneNameAreRefused(t *testing.T) {
	t.Parallel()
	for name, text := range map[string]string{
		"plain, binary":  "schema: 1\nnames:\n  yard: Garden\n  !!binary eWFyZA==: Courtyard\n",
		"binary, plain":  "schema: 1\nnames:\n  !!binary eWFyZA==: Courtyard\n  yard: Garden\n",
		"binary, binary": "schema: 1\nnames:\n  !!binary eWFyZA==: Garden\n  !!binary eWFy ZA==: Courtyard\n",
		"plain, quoted":  "schema: 1\nnames:\n  yard: Garden\n  \"y\\x61rd\": Courtyard\n",
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("Hall phone")
			// An undo step from before the file is installed: undo must
			// refuse to write it too.
			sc.r.send("place.rename", sc.reqGroup("r0", "mixed"), map[string]any{"place": "porch", "name": "Veranda"}).must(t)
			on := sc.r.send("quick_light", sc.reqGroup("q0", "mixed"), map[string]any{"place": "porch", "color": "white"}).must(t).IDs[0]
			if err := os.WriteFile(r.placesFile(), []byte(text), 0o644); err != nil {
				t.Fatal(err)
			}
			r.do("POST", r.url+"/api/v1/reload", nil, nil)
			// Refused, at the second key's line, naming the first's where the
			// two decode to one name (a key that decodes to no name at all is
			// refused at its own line).
			err := r.a.Current().Config.PlacesErr
			if err == nil || !strings.Contains(err.Error(), "places.yaml:4") ||
				!strings.Contains(err.Error(), "line 3") && !strings.Contains(err.Error(), "a key must be a name") {
				t.Fatalf("after a reload: %v", err)
			}
			sc.do("place.rename", "r1", map[string]any{"place": "shed", "name": "Barn"}).refused(t, "places_unreadable")
			if a := sc.do("undo", "u1", nil); a.status == 200 {
				t.Errorf("undo answered %s", a.raw)
			}
			if _, still := r.a.Stack.Get(on); !still {
				t.Errorf("a refused undo took the look off")
			}
			if got := readFile(t, r.placesFile()); got != text {
				t.Errorf("written over:\n%s", got)
			}
			// And at a start.
			r.stop()
			r2 := newRig(t, rigOptions{data: r.data})
			if err := r2.a.Current().Config.PlacesErr; err == nil {
				t.Errorf("loaded at a start")
			}
		})
	}
}

// M2: a group deleted and made again is a different group, even with the
// same id, name and places. A's undo of its making asks first and,
// refused, leaves C's group; confirmed, it goes. The same in a grouped
// step.
func TestUndoingAMakingSparesAGroupMadeAgain(t *testing.T) {
	t.Parallel()
	for _, grouped := range []bool{false, true} {
		r := newRig(t, rigOptions{site: "fictional-large"})
		a, b, c := r.screen("A"), r.screen("B"), r.screen("C")
		send := func(sc *screen, name, id string, fields map[string]any) answer {
			if grouped && sc == a {
				return sc.r.send(name, sc.reqGroup(id, "G"), fields)
			}
			return sc.do(name, id, fields)
		}
		send(a, "place.rename", "a0", map[string]any{"place": "porch", "name": "Veranda"})
		id := send(a, "place.group", "a1", map[string]any{"name": "First choice", "places": []string{"porch-rail", "tower"}}).must(t).IDs[0]
		b.do("place.ungroup", "b1", map[string]any{"place": id}).must(t)
		if again := c.do("place.group", "c1", map[string]any{"name": "First choice", "places": []string{"porch-rail", "tower"}}).must(t).IDs[0]; again != id {
			t.Fatalf("made again as %s, not %s", again, id)
		}
		has := func() bool {
			for _, g := range r.site().Groups {
				if g.ID == id {
					return true
				}
			}
			return false
		}
		a.do("undo", "a2", nil).refused(t, "needs_confirm")
		if !has() {
			t.Fatalf("grouped %v: the question deleted C's group", grouped)
		}
		a.seq++
		req := a.req("a3")
		req.Confirm = true
		a.r.send("undo", req, nil).must(t)
		if has() {
			t.Errorf("grouped %v: a confirmed undo left the group", grouped)
		}
		r.stop()
	}
}
