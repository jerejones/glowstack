// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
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
	a := newFramer(t, clock.NewManual(levelsT0))
	var seen []string
	a.WatchPlaces(func(c PlacesChange) {
		if a.reloadMu.TryLock() {
			a.reloadMu.Unlock()
			t.Error("watched without the data lock held")
		}
		seen = append(seen, fmt.Sprint(c.By.Kind, ":", c.Reload, c.Things, c.Words, ":", a.Config.Places.Names["yard"]))
	})
	// A command's write.
	unlock := a.LockData()
	notify, err := a.Change(nil, func(h *House) error {
		h.SetPlaces(config.Places{Names: map[string]string{"yard": "Garden"}}, nil, journal.API, "API renamed Yard", []string{"yard"}, []string{"name:yard"}, "renamed Yard")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	notify()
	unlock()
	// A reload of the same file: watched, with nothing changed.
	if _, err := a.Reload(); err != nil {
		t.Fatal(err)
	}
	// A hand edit, read by a reload.
	if err := os.WriteFile(filepath.Join(a.Config.DataDir, config.PlacesFileName), []byte("schema: 1\nnames: {yard: Lawn}\n"), 0o644); err != nil {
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
// replaces places.yaml, also tells the watch (placesChanged).
func TestNoPlacesWriterBypassesTheWatch(t *testing.T) {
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
			if !ok || fn.Body == nil || fn.Name.Name == "New" {
				continue
			}
			writes, tells := false, false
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
						case "Replace":
							writes = true
						case "placesChanged":
							tells = true
						}
					}
				}
				return true
			})
			if writes {
				checked++
				if !tells {
					t.Errorf("%s: %s puts a config or places.yaml in place without telling the watch (placesChanged)", f, fn.Name.Name)
				}
			}
		}
	}
	if checked < 2 { // writePlaces and reloadPreserving
		t.Errorf("found %d writers; the check finds nothing", checked)
	}
}
