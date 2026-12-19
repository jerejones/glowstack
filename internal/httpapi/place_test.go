// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// pushSet puts a solid look on targets less except, as a screen would
// (the API itself takes only target).
func (f *fixture) pushSet(color string, targets, except []string) stack.Layer {
	f.t.Helper()
	l := stack.Layer{Effect: "solid", Params: map[string]any{"color": color, "fade_in": "0s", "fade_out": "0s"}}
	l.SetPlace(targets, except)
	l, err := f.app.Stack.Push(journal.By{Kind: journal.KindAPI, Label: "Phone"}, l)
	if err != nil {
		f.t.Fatal(err)
	}
	return l
}

func strs(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

// /api/v1 reports and accepts a set (targets, except, and target as the first
// of targets), and a plain target edit replaces it.
func TestAPIReportsASetAndTargetReplacesIt(t *testing.T) {
	f := newFixture(t, nil)
	single := f.push("yard", "#0000ff", nil)
	set := f.pushSet("#ff0000", []string{"porch", "shed"}, []string{"shed-north"})

	l := f.must(http.StatusOK, "GET", "/api/v1/layers/"+set.ID, nil)
	if l["target"] != "porch" || !slices.Equal(strs(l["targets"]), []string{"porch", "shed"}) || !slices.Equal(strs(l["except"]), []string{"shed-north"}) {
		t.Errorf("set reply %v", l)
	}
	if l := f.must(http.StatusOK, "GET", "/api/v1/layers/"+single, nil); l["targets"] != nil || l["except"] != nil {
		t.Errorf("a one-area look gained a set: %v", l)
	}

	// Pushing with targets and except creates a place set; invalid combinations are rejected.
	pushed := f.must(http.StatusCreated, "POST", "/api/v1/layers", map[string]any{
		"targets": []string{"porch", "shed"},
		"except":  []string{"shed-north"},
		"effect":  "solid",
	})
	if pushed["target"] != "porch" || !slices.Equal(strs(pushed["targets"]), []string{"porch", "shed"}) || !slices.Equal(strs(pushed["except"]), []string{"shed-north"}) {
		t.Errorf("pushed set reply %v", pushed)
	}
	f.must(http.StatusNoContent, "DELETE", "/api/v1/layers/"+pushed["id"].(string), nil)

	if code, out := f.do("POST", "/api/v1/layers", `{"target": "porch", "targets": ["porch"], "effect": "solid"}`); code != http.StatusBadRequest || !strings.Contains(out["error"].(string), "not both") {
		t.Errorf("push with both target and targets: %d %v", code, out)
	}
	if code, out := f.do("POST", "/api/v1/layers", `{"target": "porch", "except": ["porch"], "effect": "solid"}`); code != http.StatusBadRequest {
		t.Errorf("push empty place: %d %v", code, out)
	}

	// An edit that doesn't name a target keeps the set, and its order.
	f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+set.ID, map[string]any{"params": map[string]any{"color": "#00ff00"}})
	if got := f.layer(set.ID); !slices.Equal(got.Targets, set.Targets) || !slices.Equal(got.Except, set.Except) || f.ids("/api/v1/layers") != set.ID+","+single {
		t.Errorf("edit lost the set: %+v", got)
	}
	f.render(0)
	f.expect(f.porch, "010", "the set's porch")

	// Undo puts a set back exactly.
	l = f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+set.ID, map[string]any{"target": "yard"})
	if l["target"] != "yard" || l["targets"] != nil || l["except"] != nil {
		t.Errorf("target didn't replace the set: %v", l)
	}
	f.render(0)
	f.expect(f.porch, "000", "the porch, once the look is only on the yard")
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	if got := f.layer(set.ID); got.Target != "porch" || !slices.Equal(got.Targets, set.Targets) || !slices.Equal(got.Except, set.Except) {
		t.Errorf("undo: %+v", got)
	}

	// Editing except alone keeps targets intact.
	l = f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+set.ID, map[string]any{"except": []string{}})
	if !slices.Equal(strs(l["targets"]), []string{"porch", "shed"}) || l["except"] != nil {
		t.Errorf("edit clearing except: %v", l)
	}
	f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+set.ID, map[string]any{"except": []string{"shed-north"}})
	if e := f.lastEntries(5); !slices.ContainsFunc(e, func(e journal.Entry) bool { return e.Text == "API changed Solid on Porch and Shed, except Shed north" }) {
		t.Errorf("history %+v", e)
	}

	// A restart keeps it.
	f.restart()
	if got := f.layer(set.ID); !slices.Equal(got.Targets, set.Targets) || !slices.Equal(got.Except, set.Except) || len(f.app.Restored) != 0 {
		t.Errorf("after a restart: %+v %v", got, f.app.Restored)
	}
}

// A reload that loses an area in a set drops the look, as it does a look
// on that area alone.
func TestReloadDroppingAnAreaOfASet(t *testing.T) {
	f := newFixture(t, nil)
	set := f.pushSet("#ff0000", []string{"porch", "shed"}, []string{"shed-west"})
	areas := filepath.Join(f.config, "areas.yaml")
	b, err := os.ReadFile(areas)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(areas, []byte(strings.Replace(string(b), "  - id: shed-west\n", "  - id: shed-side\n", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	out := f.must(http.StatusOK, "POST", "/api/v1/reload", nil)
	if _, ok := f.app.Stack.Get(set.ID); ok || !strings.Contains(fmtJSON(out), `no area \"shed-west\" to take off`) {
		t.Fatalf("after its area went: on %v, reply %v", ok, out)
	}
}

func fmtJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestTakeOffHerePixels(t *testing.T) {
	f := newFixture(t, nil)
	f.push("everything", "#0000ff", nil)
	id := f.push("everything", "#ff0000", nil)
	path := "/api/v1/layers/" + id
	f.must(200, "PATCH", path, `{"remove_area":"porch"}`)
	f.must(200, "PATCH", path, `{"remove_area":"shed-north"}`)
	f.render(0)
	north, _ := f.app.Current().Layout.Area("shed-north")
	west, _ := f.app.Current().Layout.Area("shed-west")
	f.expect(f.porch, "001", "earlier exclusion")
	f.expect(north.Pixels[0], "001", "child shows underlying blue")
	f.expect(west.Pixels[0], "100", "rest of shed stays red")
	v := f.app.Stack.Version()
	f.must(400, "PATCH", path, `{"remove_area":"porch"}`)
	f.must(400, "PATCH", path, `{"remove_area":"yard","targets":["yard"]}`)
	f.must(400, "PATCH", path, `{"remove_area":"yard","add_area":"porch"}`)
	if f.app.Stack.Version() != v {
		t.Fatal("stale or conflicting change applied")
	}
	f.must(200, "PATCH", path, `{"add_area":"porch"}`)
	f.render(0)
	f.expect(f.porch, "100", "porch restored")
	f.expect(north.Pixels[0], "001", "unrelated exclusion kept")
	f.must(204, "PATCH", path, `{"remove_area":"everything"}`)
	f.render(0)
	f.expect(f.porch, "001", "top layer gone")
	if _, ok := f.app.Stack.Get(id); ok {
		t.Fatal("fully excluded layer still live")
	}
}

func TestTakeOffHereOverlap(t *testing.T) {
	f := newFixture(t, nil)
	f.push("everything", "#0000ff", nil)
	l := f.pushSet("#ff0000", []string{"shed-north", "porch", "shed"}, nil)
	path := "/api/v1/layers/" + l.ID
	f.must(400, "PATCH", path, `{"remove_area":"yard"}`)
	f.must(200, "PATCH", path, `{"remove_area":"shed"}`)
	f.render(0)
	north, _ := f.app.Current().Layout.Area("shed-north")
	f.expect(north.Pixels[0], "001", "overlapping target excluded")
	f.expect(f.porch, "100", "other target unchanged")
	if got := f.layer(l.ID); got.Target != "porch" {
		t.Fatalf("unlit first target: %v", got)
	}
	f.must(400, "PATCH", path, `{"add_area":"shed-north"}`)
}

func TestTakeOffHereGroup(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("zones/back", `{"zones":["yard","shed"]}`)
	id := f.pushSet("#ff0000", []string{"porch", "shed"}, nil).ID
	path := "/api/v1/layers/" + id
	out := f.must(200, "PATCH", path, `{"remove_area":"back"}`)
	if !slices.Equal(strs(out["except"]), []string{"shed"}) {
		t.Fatalf("took off unrelated group members: %v", out)
	}
	f.must(400, "PATCH", path, `{"remove_area":"back"}`)
	f.must(200, "PATCH", path, `{"add_area":"back"}`)
	f.render(0)
	yard, _ := f.app.Current().Layout.Area("yard")
	f.expect(yard.Pixels[0], "100", "group member added")
	f.expect(f.shed, "100", "excluded member restored")
}
