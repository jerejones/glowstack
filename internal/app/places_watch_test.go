// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
)

// Every change of the places is watched, with the data lock held (the
// build's decision 18): a command's write at its commit, with what it
// said it changed, and every reload, as a reload, whatever it changed
// (nothing included; WP12 review 8).
func TestEveryPlacesChangeIsWatched(t *testing.T) {
	t.Parallel()
	a := newFramer(t, clock.NewManual(levelsT0))
	var seen []string
	a.WatchPlaces(func(c PlacesChange) {
		if a.dataMu.TryLock() {
			a.dataMu.Unlock()
			t.Error("watched without the data lock held")
		}
		seen = append(seen, fmt.Sprint(c.By.Kind, ":", c.Reload, c.Things, c.Words, ":", a.Current().Config.Places.Names["yard"]))
	})
	// A command's write.
	h, unlock := a.LockData()
	_, told, err := h.SetPlaces(PlacesWrite{Places: config.Places{Names: map[string]string{"yard": "Garden"}}, By: journal.API,
		Text: "API renamed Yard", IDs: []string{"yard"}, Things: []string{"name:yard"}, Words: "renamed Yard"})
	unlock()
	if err != nil {
		t.Fatal(err)
	}
	told()
	// A reload of the same file: watched, with nothing changed.
	if _, err := a.Reload(); err != nil {
		t.Fatal(err)
	}
	// A hand edit, read by a reload.
	if err := config.WriteSection(a.Current().Config.DataDir, config.LibPlaces, []byte("schema: 1\nnames: {yard: Lawn}\n")); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Reload(); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(seen, ","); got != "api:false [name:yard]renamed Yard:Garden,system:true []:Garden,system:true []:Lawn" {
		t.Errorf("watched %q", got)
	}
}

// No writer of the overlay can bypass the watch: in this package, every
// function that puts a config in place (a.Config = …) after New, or
// replaces library.yaml's places (a Replace or a Keep not named as another kept
// file; Keep itself is the shared replace, its callers are checked),
// also tells the watch (placesChanged). One kind is
// not a writer of places: a library save (SetSavedLook), which puts in
// place the current config with only its library changed
// (Config.WithSaved), read and published under the data lock a places
// write also takes, and replaces no file through a Replacer; and a show
// save (SetSavedShow) the same way (Config.WithSavedShows), which
// replaces library.yaml's shows, not library.yaml's places. The effects registry's
// Replace puts no config in place.
func TestNoPlacesWriterBypassesTheWatch(t *testing.T) {
	t.Parallel()
	fset := token.NewFileSet()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, f, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range file.Decls {
			fn, ok := d.(*ast.FuncDecl)
			if !ok || fn.Body == nil || fn.Name.Name == "New" || fn.Name.Name == "Keep" {
				continue
			}
			writes, replaces, tells, library, shows := false, false, false, false, false
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				switch n := n.(type) {
				case *ast.AssignStmt:
					for _, l := range n.Lhs {
						if sel, ok := l.(*ast.SelectorExpr); ok && sel.Sel.Name == "Config" {
							writes = true
						}
					}
				case *ast.CallExpr:
					if sel, ok := n.Fun.(*ast.SelectorExpr); ok {
						switch sel.Sel.Name {
						case "Replace", "Keep":
							if x, ok := sel.X.(*ast.SelectorExpr); ok && x.Sel.Name == "Effects" {
								break // the registry's
							}
							if len(n.Args) > 0 {
								if f, ok := n.Args[0].(*ast.SelectorExpr); ok && f.Sel.Name != "LibPlaces" {
									break // another kept file, named
								}
							}
							writes, replaces = true, true
						case "placesChanged":
							tells = true
						case "WithSaved":
							library = true
						case "WithSavedShows":
							library, shows = true, true
						}
					}
				}
				return true
			})
			if writes && library && (!replaces || shows) {
				continue // the library's own: its places are the current config's
			}
			if writes {
				checked++
				if !tells {
					t.Errorf("%s: %s puts a config or places.yaml in place without telling the watch (placesChanged)", f, fn.Name.Name)
				}
			}
		}
	}
	if checked < 2 { // SetPlaces and swap
		t.Errorf("found %d writers; the check finds nothing", checked)
	}
}
