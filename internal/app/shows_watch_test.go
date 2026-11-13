// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"
)

// No writer of the shows can bypass their marking point (the build's
// decision 18; WP19 review 1, R3): in this package, every function that
// changes the registered shows (registerShows) or puts in place a config
// with other saved shows (WithSavedShows) also tells the watch
// (showsChanged), and SetSavedShow calls the command's Check before it
// writes (Keep) and its Commit after it tells the watch, with its locks
// held.
func TestNoShowsWriterBypassesTheWatch(t *testing.T) {
	fset := token.NewFileSet()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	writers := 0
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
			if !ok || fn.Body == nil {
				continue
			}
			var calls []string
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				if c, ok := n.(*ast.CallExpr); ok {
					if sel, ok := c.Fun.(*ast.SelectorExpr); ok {
						calls = append(calls, sel.Sel.Name)
					}
				}
				if sel, ok := n.(*ast.SelectorExpr); ok && (sel.Sel.Name == "Check" || sel.Sel.Name == "Commit") {
					if x, ok := sel.X.(*ast.Ident); ok && x.Name == "c" {
						calls = append(calls, "c."+sel.Sel.Name)
					}
				}
				return true
			})
			has := func(name string) int {
				for i, c := range calls {
					if c == name {
						return i
					}
				}
				return -1
			}
			if has("registerShows") < 0 && has("WithSavedShows") < 0 {
				continue
			}
			writers++
			tell := has("showsChanged")
			if tell < 0 {
				t.Errorf("%s: %s changes the shows without telling the watch (showsChanged)", f, fn.Name.Name)
			}
			if fn.Name.Name == "SetSavedShow" {
				if c := has("c.Check"); c < 0 || c > has("Keep") {
					t.Errorf("SetSavedShow doesn't call the command's Check before its write")
				}
				if c := has("c.Commit"); c < 0 || c < tell {
					t.Errorf("SetSavedShow doesn't call the command's Commit after telling the watch")
				}
			}
		}
	}
	if writers < 2 { // SetSavedShow and syncShows
		t.Errorf("found %d writers; the check finds nothing", writers)
	}
}
