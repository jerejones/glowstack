// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package archcheck enforces Glowstack's Go architectural invariants via
// static AST inspection so eliminated entropy cannot creep back in.
package archcheck

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"os/exec"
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
	"clock":         true,
	"color":         true,
	"config":        true,
	"describe":      true,
	"effects":       true,
	"engine":        true,
	"frames":        true,
	"journal":       true,
	"layout":        true,
	"output":        true,
	"output/ddp":    true,
	"output/health": true,
	"output/wire":   true,
	"palette":       true,
	"render":        true,
	"scene":         true,
	"schedule":      true,
	"stack":         true,
	"storage":       true,
	"strip":         true,
	"units":         true,
}

var surfaces = map[string]bool{
	"httpapi":        true,
	"calibrate":      true,
	"ctl":            true,
	"fakewled":       true,
	"httpserver":     true,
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

// otherInternal lists non-domain, non-surface internal packages so
// TestGoPackageLayering fails closed when a new internal/ package is added.
var otherInternal = map[string]bool{
	"app":           true,
	"httpapi/tsgen": true,
	"uiapi/tsgen":   true,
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
			if path != root && (d.Name() == "testdata" || d.Name() == "static" || strings.HasPrefix(d.Name(), ".")) {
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
	seen := map[string]bool{}
	walkInternalGo(t, parser.ImportsOnly, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		if !seen[pkg] {
			seen[pkg] = true
			if !coreDomain[pkg] && !surfaces[pkg] && !otherInternal[pkg] {
				t.Errorf("%s: internal package %q is not classified in arch_test.go (coreDomain, surfaces, or otherInternal)", rel, pkg)
			}
		}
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
			if (pkg == "uiapi" || strings.HasPrefix(pkg, "uiapi/")) && target == "httpapi" {
				t.Errorf("%s: %s must not import httpapi; extract shared domain logic instead", rel, pkg)
			}
			if pkg == "httpapi" && (target == "uiapi" || strings.HasPrefix(target, "uiapi/")) {
				t.Errorf("%s: httpapi must not import %s; extract shared domain logic instead", rel, target)
			}
			// tsgen generates the UI's types from uiapi's: it is the one
			// subpackage that reads its parent.
			if strings.HasPrefix(pkg, "uiapi/") && pkg != "uiapi/tsgen" && target == "uiapi" {
				t.Errorf("%s: uiapi subpackage %q must not import parent uiapi", rel, pkg)
			}
			if pkg == "uiapi/wire" && target != "calibrate" {
				t.Errorf("%s: uiapi/wire must remain a leaf DTO package; unexpected import %q", rel, target)
			}
			if pkg == "httpapi" && target == "wled" {
				t.Errorf("%s: httpapi must not import wled; use shared app helpers instead", rel)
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
		"calibrate": true,
		"httpapi":   true,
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

// TestGoLicenseHeaderNotPackageDoc verifies that no Go file attaches its
// MPL-2.0 header as a package doc comment (requires a blank line before package).
func TestGoLicenseHeaderNotPackageDoc(t *testing.T) {
	walkInternalGo(t, parser.PackageClauseOnly|parser.ParseComments, func(_ string, rel string, _ *token.FileSet, file *ast.File) {
		if file.Doc != nil && strings.Contains(file.Doc.Text(), "Mozilla Public") {
			t.Errorf("%s: MPL-2.0 header is attached as package doc; add a blank line before 'package'", rel)
		}
	})
}

// TestEffectsDeterministic enforces that internal/effects takes time from its
// Context and randomness from hashes of its seed, never from math/rand,
// crypto/rand or wall-clock time.Now. Stateful effects follow this too.
func TestEffectsDeterministic(t *testing.T) {
	forbiddenImports := map[string]bool{
		"math/rand":    true,
		"math/rand/v2": true,
		"crypto/rand":  true,
	}
	walkInternalGo(t, 0, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		if pkg != "effects" {
			return
		}
		for _, imp := range file.Imports {
			p, err := strconv.Unquote(imp.Path.Value)
			if err == nil && forbiddenImports[p] {
				t.Errorf("%s: effect must not import %q; hash randomness from seed, pixel id and time", rel, p)
			}
		}
		ast.Inspect(file, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			if id, ok := sel.X.(*ast.Ident); ok && id.Name == "time" && sel.Sel.Name == "Now" {
				t.Errorf("%s: effect must not call time.Now(); use ctx.T / ctx.Params.Travel", rel)
			}
			return true
		})
	})
}

// TestNoDirectCompositorBrightness enforces that only app and render mutate
// Compositor.Master or Compositor.Gain; callers must go through App.SetMaster
// and App.SetZoneBrightness.
func TestNoDirectCompositorBrightness(t *testing.T) {
	walkInternalGo(t, 0, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		if pkg == "app" || pkg == "render" || pkg == "layout" {
			return
		}
		ast.Inspect(file, func(n ast.Node) bool {
			assign, ok := n.(*ast.AssignStmt)
			if !ok {
				return true
			}
			for _, lhs := range assign.Lhs {
				sel, ok := lhs.(*ast.SelectorExpr)
				if !ok {
					continue
				}
				if sel.Sel.Name == "Master" || sel.Sel.Name == "Gain" {
					t.Errorf("%s: direct assignment to .%s outside app/render; use App.SetMaster / App.SetZoneBrightness", rel, sel.Sel.Name)
				}
			}
			return true
		})
	})
}

// TestAppLocks enforces the app's lock design: the house is published as
// an atomic Snapshot, and the app has two locks, dataMu (the data gate)
// then stateMu (the levels). The only other mutexes are leaves that
// guard their own bookkeeping and never take another lock, and
// Scheduler.tick and undoHistory.mu, each taken before every other. The frame loop (RenderFrame)
// never takes the data gate.
func TestAppLocks(t *testing.T) {
	allowed := map[string]bool{
		"App.dataMu":     true,
		"levels.stateMu": true,
		"stats.mu":       true, // leaf: the frame counters
		"Scheduler.mu":   true, // leaf: the runner's bookkeeping
		"Scheduler.tick": true, // one tick at a time; taken first, held across the hooks (dataMu, stateMu)
		"undoHistory.mu": true, // one undoable change, Undo or Redo at a time; taken first
	}
	sawSnap := false
	walkInternalGo(t, 0, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		if pkg != "app" {
			return
		}
		for _, d := range file.Decls {
			switch d := d.(type) {
			case *ast.GenDecl:
				for _, sp := range d.Specs {
					ts, ok := sp.(*ast.TypeSpec)
					if !ok {
						continue
					}
					st, ok := ts.Type.(*ast.StructType)
					if !ok {
						continue
					}
					for _, f := range st.Fields.List {
						typ := types(f.Type)
						if ts.Name.Name == "App" && typ == "atomic.Pointer[Snapshot]" {
							sawSnap = true
						}
						if typ != "sync.Mutex" && typ != "sync.RWMutex" {
							continue
						}
						for _, n := range f.Names {
							if key := ts.Name.Name + "." + n.Name; !allowed[key] {
								t.Errorf("%s: mutex %s; the app has two locks, dataMu then stateMu", rel, key)
							}
						}
					}
				}
			case *ast.FuncDecl:
				if d.Name.Name != "RenderFrame" || d.Body == nil {
					continue
				}
				ast.Inspect(d.Body, func(n ast.Node) bool {
					if sel, ok := n.(*ast.SelectorExpr); ok && (sel.Sel.Name == "dataMu" || sel.Sel.Name == "LockData") {
						t.Errorf("%s: RenderFrame takes the data gate", rel)
					}
					return true
				})
			}
		}
	})
	if !sawSnap {
		t.Error("app.App has no snap atomic.Pointer[Snapshot]; the frame loop reads the house without a lock")
	}
}

// types renders a field type as source text (selectors, pointers and one
// level of generic instantiation, which is all TestAppLocks needs).
func types(e ast.Expr) string {
	switch e := e.(type) {
	case *ast.Ident:
		return e.Name
	case *ast.SelectorExpr:
		return types(e.X) + "." + e.Sel.Name
	case *ast.StarExpr:
		return "*" + types(e.X)
	case *ast.IndexExpr:
		return types(e.X) + "[" + types(e.Index) + "]"
	}
	return ""
}

// TestStorageWritesThroughStore enforces that persisted runtime writes go
// through internal/storage's atomic Store rather than raw os file writes.
func TestStorageWritesThroughStore(t *testing.T) {
	allowed := map[string]bool{
		"httpapi/tsgen": true,
		"storage":       true,
		"uiapi/tsgen":   true,
	}
	forbidden := map[string]bool{
		"WriteFile":  true,
		"Create":     true,
		"CreateTemp": true,
		"OpenFile":   true,
	}
	walkInternalGo(t, 0, func(pkg, rel string, _ *token.FileSet, file *ast.File) {
		if allowed[pkg] {
			return
		}
		ast.Inspect(file, func(n ast.Node) bool {
			// config.WriteSection stands in for the owner's editor in
			// tests: a hand edit, not a persisted runtime write.
			if fd, ok := n.(*ast.FuncDecl); ok && rel == "config/library.go" && fd.Name.Name == "WriteSection" {
				return false
			}
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			if id, ok := sel.X.(*ast.Ident); ok && id.Name == "os" && forbidden[sel.Sel.Name] {
				t.Errorf("%s: direct os.%s outside storage; persist through storage.Store", rel, sel.Sel.Name)
			}
			return true
		})
	})
}

// TestCheckScripts exercises scripts/check-license-headers.sh and
// scripts/check-no-site-data.sh on synthetic pass/fail fixtures.
func TestCheckScripts(t *testing.T) {
	repoRoot, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	runScript := func(script string, file string) error {
		cmd := exec.Command("bash", filepath.Join(repoRoot, "scripts", script), "--files", file)
		cmd.Dir = repoRoot
		return cmd.Run()
	}

	goodGo := write("good.go", "// This Source Code Form is subject to the terms of the Mozilla Public\n// License, v. 2.0. If a copy of the MPL was not distributed with this\n// file, You can obtain one at https://mozilla.org/MPL/2.0/.\n\npackage sample\n")
	if err := runScript("check-license-headers.sh", goodGo); err != nil {
		t.Errorf("valid Go header rejected: %v", err)
	}
	noBlankGo := write("noblank.go", "// This Source Code Form is subject to the terms of the Mozilla Public\n// License, v. 2.0. If a copy of the MPL was not distributed with this\n// file, You can obtain one at https://mozilla.org/MPL/2.0/.\npackage sample\n")
	if err := runScript("check-license-headers.sh", noBlankGo); err == nil {
		t.Errorf("Go header without blank line before package was not rejected")
	}
	badHeader := write("bad.ts", "export const x = 1;\n")
	if err := runScript("check-license-headers.sh", badHeader); err == nil {
		t.Errorf("TS file without MPL header was not rejected")
	}

	goodNet := write("good.yaml", "host: 192.0.2.21\nmac: 02:00:00:00:00:01\n")
	if err := runScript("check-no-site-data.sh", goodNet); err != nil {
		t.Errorf("RFC 5737 IP and locally administered MAC rejected: %v", err)
	}
	badIP := write("badip.yaml", fmt.Sprintf("host: %d.%d.%d.%d\n", 10, 0, 0, 1))
	if err := runScript("check-no-site-data.sh", badIP); err == nil {
		t.Errorf("RFC 1918 private LAN IP was not rejected")
	}
	badMAC := write("badmac.yaml", fmt.Sprintf("mac: %02x:%02x:%02x:%02x:%02x:%02x\n", 0x00, 0x11, 0x22, 0x33, 0x44, 0x55))
	if err := runScript("check-no-site-data.sh", badMAC); err == nil {
		t.Errorf("globally-administered MAC was not rejected")
	}
}
