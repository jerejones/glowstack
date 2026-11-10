// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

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
	l, err := f.app.Stack.Push(journal.Screen("s1", "Phone"), l)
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

// /api/v1 reports a set (targets, except, and target as the first of
// targets), never accepts one, and a target written there replaces it.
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

	// Neither field is accepted.
	for _, body := range []string{
		`{"targets": ["porch", "yard"], "effect": "solid"}`,
		`{"target": "porch", "except": ["porch"], "effect": "solid"}`,
	} {
		code, out := f.do("POST", "/api/v1/layers", body)
		if code != http.StatusBadRequest || !strings.Contains(out["error"].(string), "give target") {
			t.Errorf("push %s: %d %v", body, code, out)
		}
	}
	code, out := f.do("PATCH", "/api/v1/layers/"+set.ID, `{"except": []}`)
	if code != http.StatusBadRequest || !strings.Contains(out["error"].(string), "except") {
		t.Errorf("edit with except: %d %v", code, out)
	}

	// An edit that doesn't name a target keeps the set, and its order.
	f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+set.ID, map[string]any{"params": map[string]any{"color": "#00ff00"}})
	if got := f.layer(set.ID); !slices.Equal(got.Targets, set.Targets) || !slices.Equal(got.Except, set.Except) || f.ids("/api/v1/layers") != set.ID+","+single {
		t.Errorf("edit lost the set: %+v", got)
	}
	f.render(0)
	f.expect(f.porch, "010", "the set's porch")

	// Undo puts a set back exactly.
	mark := f.must(http.StatusOK, "PUT", "/api/v1/undo", nil)
	l = f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+set.ID, map[string]any{"target": "yard"})
	if l["target"] != "yard" || l["targets"] != nil || l["except"] != nil {
		t.Errorf("target didn't replace the set: %v", l)
	}
	f.render(0)
	f.expect(f.porch, "000", "the porch, once the look is only on the yard")
	f.must(http.StatusOK, "POST", "/api/v1/undo", map[string]any{"id": mark["id"]})
	if got := f.layer(set.ID); got.Target != "porch" || !slices.Equal(got.Targets, set.Targets) || !slices.Equal(got.Except, set.Except) {
		t.Errorf("undo: %+v", got)
	}

	// A restart keeps it.
	f.restart()
	if got := f.layer(set.ID); !slices.Equal(got.Targets, set.Targets) || !slices.Equal(got.Except, set.Except) || len(f.app.Restored) != 0 {
		t.Errorf("after a restart: %+v %v", got, f.app.Restored)
	}
	if e := f.lastEntries(3); !slices.ContainsFunc(e, func(e journal.Entry) bool { return e.Text == "API changed Solid on Porch and Shed, except Shed north" }) {
		t.Errorf("history %+v", e)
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
