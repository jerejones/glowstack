// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package archcheck enforces Glowstack's Go architectural invariants via
// static AST inspection so eliminated entropy cannot creep back in.
package archcheck

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

const modulePrefix = "github.com/jerejones/glowstack/internal/"

// coreDomain packages must remain independent of HTTP/API/WLED/UI surfaces
// and of app wiring (internal/frames is excluded from the app rule because
// CaptureHouse wires onto app.App.OnFrame).
var coreDomain = map[string]bool{
	"asynclog":      true,
	"clock":         true,
	"color":         true,
	"config":        true,
	"describe":      true,
	"effects":       true,
	"engine":        true,
	"frames":        true,
	"journal":       true,
	"layout":        true,
	"names":         true,
	"output":        true,
	"output/ddp":    true,
	"output/health": true,
	"output/wire":   true,
	"palette":       true,
	"plan":          true,
	"preset":        true,
	"render":        true,
	"scene":         true,
	"schedule":      true,
	"stack":         true,
	"storage":       true,
	"strip":         true,
	"units":         true,
}

var surfaces = map[string]bool{
	"api":            true,
	"calibrate":      true,
	"ctl":            true,
	"fakewled":       true,
	"httpserver":     true,
	"mapview":        true,
	"uiapi":          true,
	"uiapi/claim":    true,
	"uiapi/describe": true,
	"uiapi/health":   true,
	"uiapi/hub":      true,
	"uiapi/power":    true,
	"uiapi/site":     true,
	"uiapi/wire":     true,
	"wled":           true,
}

func walkInternalGo(t *testing.T, mode parser.Mode, fn func(pkg, rel string, fset *token.FileSet, file *ast.File)) {
	t.Helper()
	root := filepath.Join("..")
	fset := token.NewFileSet()
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == "testdata" || d.Name() == "static" || strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".go") || strings.HasSuffix(d.Name(), "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		pkg := filepath.ToSlash(filepath.Dir(rel))
		if pkg == "archcheck" {
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, mode)
		if err != nil {
			t.Fatalf("parse %s: %v", rel, err)
		}
		fn(pkg, rel, fset, file)
		return nil
	})
	if err != nil {
		t.Fatalf("walk internal/: %v", err)
	}
}

func TestGoPackageLayering(t *testing.T) {
	walkInternalGo(t, parser.ImportsOnly, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		for _, imp := range file.Imports {
			p, err := strconv.Unquote(imp.Path.Value)
			if err != nil || !strings.HasPrefix(p, modulePrefix) {
				continue
			}
			target := strings.TrimPrefix(p, modulePrefix)
			if coreDomain[pkg] {
				if surfaces[target] {
					t.Errorf("%s: core domain package %q must not import surface package %q", rel, pkg, target)
				}
				if target == "app" && pkg != "frames" {
					t.Errorf("%s: core domain package %q must not import %q", rel, pkg, target)
				}
			}
			if pkg == "app" && surfaces[target] {
				t.Errorf("%s: app must not import surface package %q", rel, target)
			}
			if pkg == "httpserver" && surfaces[target] {
				t.Errorf("%s: httpserver must not import surface package %q", rel, target)
			}
			if (pkg == "uiapi" || strings.HasPrefix(pkg, "uiapi/")) && target == "api" {
				t.Errorf("%s: %s (v2) must not import legacy api (v1); extract shared domain logic instead", rel, pkg)
			}
			if strings.HasPrefix(pkg, "uiapi/") && target == "uiapi" {
				t.Errorf("%s: uiapi subpackage %q must not import parent uiapi", rel, pkg)
			}
			if pkg == "uiapi/wire" && target != "calibrate" {
				t.Errorf("%s: uiapi/wire must remain a leaf DTO package; unexpected import %q", rel, target)
			}
			if pkg == "api" && target == "wled" {
				t.Errorf("%s: api must not import wled; use shared app helpers instead", rel)
			}
		}
	})
}

func TestNoHandRolledCmpOr(t *testing.T) {
	walkInternalGo(t, 0, func(_ string, rel string, _ *token.FileSet, file *ast.File) {
		for _, decl := range file.Decls {
			fd, ok := decl.(*ast.FuncDecl)
			if !ok || fd.Recv != nil {
				continue
			}
			if fd.Name.Name == "cmpOr" || fd.Name.Name == "cmpOrStr" {
				t.Errorf("%s: hand-rolled %s; use stdlib cmp.Or instead", rel, fd.Name.Name)
			}
		}
	})
}

func TestCanonicalHTTPHelpers(t *testing.T) {
	checked := map[string]bool{
		"api":       true,
		"calibrate": true,
		"mapview":   true,
		"uiapi":     true,
	}
	walkInternalGo(t, 0, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		if !checked[pkg] {
			return
		}
		for _, decl := range file.Decls {
			fd, ok := decl.(*ast.FuncDecl)
			if !ok || fd.Recv != nil {
				continue
			}
			switch fd.Name.Name {
			case "writeJSON":
				t.Errorf("%s: duplicate writeJSON; use httpserver.WriteJSON or httpserver.WritePrettyJSON", rel)
			case "source", "sourceOf":
				t.Errorf("%s: duplicate %s; use httpserver.Source", rel, fd.Name.Name)
			}
		}
	})
}
