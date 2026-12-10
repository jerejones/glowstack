// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// lastEntries returns the newest n history entries, oldest first.
func (f *fixture) lastEntries(n int) []journal.Entry {
	es := f.app.Journal.Entries()
	return es[max(0, len(es)-n):]
}

func (f *fixture) layer(id string) stack.Layer {
	f.t.Helper()
	l, ok := f.app.Stack.Get(id)
	if !ok {
		f.t.Fatalf("no layer %s", id)
	}
	return l
}

func TestNativeAPIChangesAreTheAPIs(t *testing.T) {
	f := newFixture(t, nil)
	id := f.push("porch", "#ff0000", nil)
	if by := f.layer(id).ChangedBy; by != journal.API {
		t.Errorf("push: changed by %+v", by)
	}
	f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+id, map[string]any{"params": map[string]any{"color": "#00ff00"}})
	f.must(http.StatusOK, "PUT", "/api/v1/brightness", map[string]any{"master": 0.5, "zones": map[string]any{"porch": 0.25}})
	f.must(http.StatusNoContent, "DELETE", "/api/v1/layers/"+id, nil)

	es := f.lastEntries(5)
	var whats []string
	for _, e := range es {
		if e.By != journal.API {
			t.Errorf("%s by %+v, want the API", e.What, e.By)
		}
		whats = append(whats, string(e.What))
	}
	// The two dimmers may be recorded in either order.
	slices.Sort(whats[2:4])
	if got := strings.Join(whats, " "); got != "put_on change dimmer dimmer take_off" {
		t.Errorf("history %q", got)
	}
	if es[0].Text != "API put Solid on Porch" || es[4].Text != "API took Solid off Porch" {
		t.Errorf("texts %q / %q", es[0].Text, es[4].Text)
	}
	d := f.app.Dimmers()
	if d.Master.By != journal.API || d.Master.Level != 0.5 || d.Zones["porch"].By != journal.API || !d.Zones["porch"].At.Equal(t0) {
		t.Errorf("dimmers %+v", d)
	}
	if !d.Zones["front"].By.IsZero() {
		t.Errorf("front was never set but says %+v", d.Zones["front"].By)
	}
}

func TestGlowctlUserAgentIsTheCommandLine(t *testing.T) {
	f := newFixture(t, nil)
	req := httptest.NewRequest("POST", "/api/v1/layers",
		strings.NewReader(`{"target": "porch", "effect": "solid"}`))
	req.Header.Set("User-Agent", journal.CLIUserAgent)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var l Layer
	_ = json.Unmarshal(rec.Body.Bytes(), &l)
	if by := f.layer(l.ID).ChangedBy; by != journal.CLI {
		t.Errorf("changed by %+v", by)
	}
}

func TestUndoAndLibraryRecordWho(t *testing.T) {
	f := newFixture(t, nil)
	mark := f.must(http.StatusOK, "PUT", "/api/v1/undo", nil)
	f.push("porch", "#ff0000", nil)
	f.must(http.StatusOK, "POST", "/api/v1/undo", map[string]any{"id": mark["id"]})
	if e := f.lastEntries(1)[0]; e.What != journal.Reinstate || e.By != journal.API {
		t.Errorf("undo recorded as %+v", e)
	}
	f.must(http.StatusCreated, "PUT", "/api/v1/presets/test-red", map[string]any{"name": "Test red", "effect": "solid",
		"params": map[string]any{"color": "#ff0000"}})
	if e := f.lastEntries(1)[0]; e.What != journal.SaveLook || e.By != journal.API || e.Text != "API saved Test red" {
		t.Errorf("save recorded as %+v", e)
	}
}

// A lifetime ending is the timer's, and is recorded as it happens.
func TestLifetimeEndingIsTheTimers(t *testing.T) {
	f := newFixture(t, nil)
	id := f.push("porch", "#ff0000", map[string]any{"for": "10 s"})
	f.render(11 * time.Second)
	e := f.lastEntries(1)[0]
	if e.By != journal.Timer || e.What != journal.Expire || !slices.Equal(e.IDs, []string{id}) {
		t.Fatalf("expiry recorded as %+v", e)
	}
	if e.Text != "Time ran out for Solid on Porch" {
		t.Errorf("text %q", e.Text)
	}
}

// A reload that can no longer show a look drops it. When a preset delete
// caused the reload, the drop is the deleter's; a reload on its own is
// the reload's.
func TestReloadDroppingALook(t *testing.T) {
	f := newFixture(t, nil)
	f.must(http.StatusCreated, "PUT", "/api/v1/presets/test-red", map[string]any{"effect": "solid"})
	id := f.must(http.StatusCreated, "POST", "/api/v1/layers", map[string]any{"target": "porch", "preset": "test-red"})["id"].(string)
	f.must(http.StatusOK, "DELETE", "/api/v1/presets/test-red", nil)
	es := f.lastEntries(2)
	if es[0].By != journal.API || es[0].What != journal.Drop || !slices.Equal(es[0].IDs, []string{id}) {
		t.Errorf("drop recorded as %+v", es[0])
	}
	if es[1].By != journal.API || es[1].What != journal.DeleteLook {
		t.Errorf("delete recorded as %+v", es[1])
	}

	// The same through a config change and POST /reload.
	id = f.push("shed-west", "#00ff00", nil)
	areas := filepath.Join(f.config, "areas.yaml")
	b, _ := os.ReadFile(areas)
	src := strings.Replace(string(b), "  - id: shed-west\n", "  - id: shed-side\n", 1)
	if src == string(b) {
		t.Fatal("areas.yaml has no shed-west area to rename")
	}
	if err := os.WriteFile(areas, []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	f.must(http.StatusOK, "POST", "/api/v1/reload", nil)
	e := f.lastEntries(1)[0]
	if e.By != journal.Reload || e.What != journal.Drop || !slices.Equal(e.IDs, []string{id}) {
		t.Errorf("reload drop recorded as %+v", e)
	}
}

// The history and who set the dimmers survive a restart, in state.json's
// dimmers.
func TestHistoryAndDimmersSurviveARestart(t *testing.T) {
	f := newFixture(t, nil)
	f.push("porch", "#ff0000", nil)
	f.must(http.StatusOK, "PUT", "/api/v1/brightness", map[string]any{"zones": map[string]any{"porch": 0.25}})
	f.restart()
	if es := f.app.Journal.Entries(); len(es) != 2 || es[1].What != journal.Dimmer {
		t.Fatalf("history after restart %+v", es)
	}
	if d := f.app.Dimmers(); d.Zones["porch"].By != journal.API || d.Zones["porch"].Level != 0.25 {
		t.Errorf("dimmers after restart %+v", d)
	}
	b, err := os.ReadFile(filepath.Join(f.data, app.StateFile))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct{ Dimmers map[string]any }
	_ = json.Unmarshal(b, &doc)
	raw := doc.Dimmers
	var keys []string
	for k := range raw {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	if !slices.Equal(keys, []string{"master", "set_by", "zones"}) {
		t.Errorf("state.json %s", b)
	}
}

// The layer replies have exactly the fields they had before.
func TestLayerReplyFieldsUnchanged(t *testing.T) {
	f := newFixture(t, nil)
	out := f.must(http.StatusCreated, "POST", "/api/v1/layers", map[string]any{"target": "porch", "effect": "solid",
		"params": map[string]any{"color": "#ff0000"}, "for": "1 h", "owner": "cli"})
	var keys []string
	for k := range out {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	want := []string{"created", "effect", "expires", "id", "lifetime", "owner", "params", "position", "seed", "target", "updated"}
	if !slices.Equal(keys, want) {
		t.Errorf("layer reply keys %v, want %v", keys, want)
	}
}

// /api/v1/undo stamps only the looks it changes; the others keep who
// changed them.
func TestUndoKeepsWhoChangedUntouchedLooks(t *testing.T) {
	f := newFixture(t, nil)
	req := httptest.NewRequest("POST", "/api/v1/layers", strings.NewReader(`{"target": "shed", "effect": "solid"}`))
	req.Header.Set("User-Agent", journal.CLIUserAgent)
	f.h.ServeHTTP(httptest.NewRecorder(), req)
	kept := f.app.Stack.List()[0].ID
	mark := f.must(http.StatusOK, "PUT", "/api/v1/undo", nil)
	added := f.push("porch", "#ff0000", nil)
	f.must(http.StatusOK, "POST", "/api/v1/undo", map[string]any{"id": mark["id"]})
	if by := f.layer(kept).ChangedBy; by != journal.CLI {
		t.Errorf("untouched look now changed by %+v", by)
	}
	e := f.lastEntries(1)[0]
	if e.What != journal.Reinstate || !slices.Equal(e.IDs, []string{added}) {
		t.Errorf("undo recorded as %+v", e)
	}
}

// A look a restart can no longer show is recorded as dropped at start; one
// whose time ran out while the program was off, as expired.
func TestRestartDropsAreRecorded(t *testing.T) {
	f := newFixture(t, nil)
	soon := f.push("porch", "#ff0000", map[string]any{"for": "10 s"})
	gone := f.push("shed-west", "#00ff00", nil)
	if err := f.app.Close(); err != nil {
		t.Fatal(err)
	}
	areas := filepath.Join(f.config, "areas.yaml")
	b, _ := os.ReadFile(areas)
	if err := os.WriteFile(areas, []byte(strings.Replace(string(b), "  - id: shed-west\n", "  - id: shed-side\n", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	f.clock.Advance(time.Minute)
	f.start()
	es := f.lastEntries(2)
	if es[0].By != journal.Start || es[0].What != journal.Expire || !slices.Equal(es[0].IDs, []string{soon}) {
		t.Errorf("expired at start recorded as %+v", es[0])
	}
	if es[1].By != journal.Start || es[1].What != journal.Drop || !slices.Equal(es[1].IDs, []string{gone}) ||
		es[1].Text != "Glowstack dropped Solid on Shed west, which it can no longer show" {
		t.Errorf("dropped at start recorded as %+v", es[1])
	}
}

func TestPinAndUnpinSaySo(t *testing.T) {
	f := newFixture(t, nil)
	f.must(http.StatusCreated, "PUT", "/api/v1/presets/test-red", map[string]any{"name": "Test red", "effect": "solid"})
	f.must(http.StatusOK, "PATCH", "/api/v1/presets/test-red/pin", map[string]any{"pinned": true})
	f.must(http.StatusOK, "PATCH", "/api/v1/presets/test-red/pin", map[string]any{"pinned": false})
	es := f.lastEntries(2)
	if es[0].What != journal.PinLook || es[0].Text != "API pinned Test red" ||
		es[1].What != journal.UnpinLook || es[1].Text != "API unpinned Test red" {
		t.Errorf("pins recorded as %+v", es)
	}
}

// If a level was changed by hand in state.json, who set that dimmer is no
// longer known.
func TestDimmerSetterDroppedWhenTheLevelMoved(t *testing.T) {
	f := newFixture(t, nil)
	f.must(http.StatusOK, "PUT", "/api/v1/brightness", map[string]any{"master": 0.5, "zones": map[string]any{"porch": 0.25, "front": 0.75}})
	if err := f.app.Close(); err != nil {
		t.Fatal(err)
	}
	// A hand edit that sets porch to 40%.
	path := filepath.Join(f.data, app.StateFile)
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	doc["dimmers"].(map[string]any)["zones"].(map[string]any)["porch"] = 0.4
	if b, err = json.Marshal(doc); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
	f.start()
	d := f.app.Dimmers()
	if d.Master.By != journal.API || d.Zones["front"].By != journal.API {
		t.Errorf("unchanged dimmers lost their setter: %+v", d)
	}
	if !d.Zones["porch"].By.IsZero() || d.Zones["porch"].Level != 0.4 {
		t.Errorf("porch, changed by the old binary, still names %+v", d.Zones["porch"])
	}
}
