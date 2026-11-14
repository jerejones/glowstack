// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"
)

// Every show change a command makes registers its undo items at the
// write's marking point (WP19 review 1, R3): every app.ShowChange this
// package makes gives Commit, or is made in a function that hands it to
// setShow, which gives it Commit (checked here too); and one that undoes
// gives Check, so the item is registered, and undo's marks judged, with
// the shows' locks held.
func TestEveryShowWriteRegistersAtTheMarkingPoint(t *testing.T) {
	fset := token.NewFileSet()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	found := 0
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
			// Whether it hands its change to setShow, and, for setShow,
			// whether it sets the change's Commit.
			viaSetShow, setsCommit := false, false
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				switch n := n.(type) {
				case *ast.CallExpr:
					if sel, ok := n.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "setShow" {
						viaSetShow = true
					}
				case *ast.AssignStmt:
					for _, l := range n.Lhs {
						if sel, ok := l.(*ast.SelectorExpr); ok && sel.Sel.Name == "Commit" {
							setsCommit = true
						}
					}
				}
				return true
			})
			if fn.Name.Name == "setShow" && !setsCommit {
				t.Errorf("setShow doesn't give its change Commit")
			}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				lit, ok := n.(*ast.CompositeLit)
				if !ok {
					return true
				}
				sel, ok := lit.Type.(*ast.SelectorExpr)
				if !ok || sel.Sel.Name != "ShowChange" {
					return true
				}
				found++
				keys := map[string]bool{}
				for _, e := range lit.Elts {
					if kv, ok := e.(*ast.KeyValueExpr); ok {
						if id, ok := kv.Key.(*ast.Ident); ok {
							keys[id.Name] = true
						}
					}
				}
				if !keys["Commit"] && !viaSetShow {
					t.Errorf("%s: %s writes a show without registering its undo at the marking point (Commit)", fset.Position(lit.Pos()), fn.Name.Name)
				}
				if strings.Contains(strings.ToLower(fn.Name.Name), "undo") && !keys["Check"] {
					t.Errorf("%s: %s undoes a show change without judging its marks at the marking point (Check)", fset.Position(lit.Pos()), fn.Name.Name)
				}
				return true
			})
		}
	}
	if found < 2 {
		t.Errorf("found %d show writes; the check finds nothing", found)
	}
}
