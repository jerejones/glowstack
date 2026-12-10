// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// legacyFiles are an older Glowstack's data folder, beside anchors.yaml.
var legacyFiles = map[string]string{
	"schedule.json":     `{"schema": 1, "entries": []}`,
	"descriptions.json": `{"schema": 1, "looks": {"glitter": {"line": "Owner's"}}}`,
	"places.yaml":       "schema: 1\nnames:\n  yard: Garden\n",
	legacyLevels:        `{"schema": 1, "master": 0.5, "zones": {}}`,
	legacyDimmers:       `{"schema": 1, "lit": {"": 0.7}}`,
	legacyWLED:          `{"schema": 1, "presets": {"warm-white": 3}}`,
}

func writeLegacy(t *testing.T, dir string) {
	t.Helper()
	for name, text := range legacyFiles {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// folder is every file in dir with its contents.
func folder(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		out[e.Name()] = string(b)
	}
	return out
}

// An older data folder is moved to library.yaml and state.json at the
// start, before the config is loaded; the older files are left as they
// were, and what was in them is what the app now has.
func TestAnOlderDataFolderIsMigrated(t *testing.T) {
	t.Parallel()
	data := dataDir(t)
	writeLegacy(t, data)
	a, err := New(Options{ConfigDir: exampleConfig, DataDir: data, Clock: clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	got := folder(t, data)
	for name, text := range legacyFiles {
		if got[name] != text {
			t.Errorf("%s changed: %q", name, got[name])
		}
	}
	if b, err := config.ReadSection(data, config.LibDescribe); err != nil || !strings.Contains(string(b), "Owner's") {
		t.Errorf("describe: %s %v", b, err)
	}
	if b, err := config.ReadSection(data, config.LibPlaces); err != nil || !strings.Contains(string(b), "Garden") {
		t.Errorf("places: %s %v", b, err)
	}
	if m := a.Brightness().Master; m != 0.5 {
		t.Errorf("master %v, want 0.5", m)
	}
	if v, ok := a.LastLit(""); !ok || v != 0.7 {
		t.Errorf("last lit %v %v", v, ok)
	}
	if w := a.WLEDState(); !bytes.Contains(w, []byte("warm-white")) {
		t.Errorf("wled %s", w)
	}
}

// A data folder already in today's form is never written over, though
// older files lie beside it.
func TestMigrationNeverWritesOverToday(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	writeLegacy(t, data)
	lib := "schema: 1\nplaces:\n  schema: 1\n  names:\n    yard: Mine\n"
	state := `{"schema": 1, "layers": [], "dimmers": {"master": 0.25}}`
	os.WriteFile(filepath.Join(data, config.LibraryFileName), []byte(lib), 0o644)
	os.WriteFile(filepath.Join(data, StateFile), []byte(state), 0o644)
	did, err := Migrate(data)
	if err != nil || len(did) != 0 {
		t.Fatalf("did %v, %v", did, err)
	}
	got := folder(t, data)
	if got[config.LibraryFileName] != lib || got[StateFile] != state {
		t.Errorf("written over: %q %q", got[config.LibraryFileName], got[StateFile])
	}
}

// An older file that doesn't load, or a state.json that isn't an object,
// stops the migration with an error naming it, and nothing is written:
// once fixed, the next start migrates it whole.
func TestMigrationRefusesWhatDoesNotLoad(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		text string
	}{
		{legacyLevels, `{"schema": 1, "master": 0.`},
		{legacyDimmers, `{"schema": 2}`},
		{legacyWLED, `{"schema": 1, "presets": {"warm-white": 3}`},
		{legacyWLED, `{"schema": 1, "presets": {"porch": 7, "yard": "bad"}}`},
		{StateFile, `null`},
		{StateFile, `{"schema": 1, "layers": "bad"}`},
	}
	for _, tc := range cases {
		data := t.TempDir()
		writeLegacy(t, data)
		os.WriteFile(filepath.Join(data, tc.name), []byte(tc.text), 0o644)
		was := folder(t, data)
		if _, err := Migrate(data); err == nil || !strings.Contains(err.Error(), tc.name) {
			t.Errorf("%s %s: err %v, want one naming it", tc.name, tc.text, err)
		}
		got := folder(t, data)
		if len(got) != len(was) {
			t.Errorf("%s %s: files changed %v, want %v", tc.name, tc.text, keys(got), keys(was))
		}
		for k, v := range was {
			if got[k] != v {
				t.Errorf("%s %s: modified %s", tc.name, tc.text, k)
			}
		}
	}
}

// --check (ReadOnly) migrates nothing and writes nothing, even across a
// close that would save.
func TestReadOnlyWritesNothing(t *testing.T) {
	t.Parallel()
	data := dataDir(t)
	writeLegacy(t, data)
	was := folder(t, data)
	a, err := New(Options{ConfigDir: exampleConfig, DataDir: data, ReadOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Stack.Push(journal.API, stack.Layer{Owner: stack.OwnerCLI, Target: "porch", Effect: "solid",
		Params: map[string]any{"color": "#ff0000"}}); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	now := folder(t, data)
	if len(now) != len(was) {
		t.Fatalf("files %v, want %v", keys(now), keys(was))
	}
	for name, text := range was {
		if now[name] != text {
			t.Errorf("%s changed", name)
		}
	}
}

func keys(m map[string]string) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}

// boot: dark starts with no looks on, but keeps everything else of
// state.json: the dimmers, their last lit levels and the WLED state.
func TestBootDarkRestoresAllButTheLayers(t *testing.T) {
	t.Parallel()
	data := dataDir(t)
	doc := map[string]any{
		"schema": stack.SchemaVersion,
		"layers": []any{},
		"dimmers": map[string]any{"master": 0.4,
			"set_by": map[string]any{"": map[string]any{"by": map[string]any{"kind": "api"}, "at": "2026-01-01T00:00:00Z", "level": 0.4}}},
		"last_lit": map[string]float64{"": 0.9},
		"wled":     map[string]any{"schema": 1, "presets": map[string]int{"glitter": 4}},
	}
	// A layer on the house, as a running Glowstack saved it.
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	first, err := New(Options{ConfigDir: exampleConfig, DataDir: data, Clock: c})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := first.Stack.Push(journal.API, stack.Layer{Owner: stack.OwnerCLI, Target: "porch", Effect: "solid",
		Params: map[string]any{"color": "#ff0000"}}); err != nil {
		t.Fatal(err)
	}
	layers, err := first.Stack.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	var st struct {
		Layers json.RawMessage `json:"layers"`
	}
	if err := json.Unmarshal(layers, &st); err != nil {
		t.Fatal(err)
	}
	doc["layers"] = st.Layers
	b, _ := json.Marshal(doc)
	if err := os.WriteFile(filepath.Join(data, StateFile), b, 0o644); err != nil {
		t.Fatal(err)
	}
	for _, boot := range []string{"restore", BootDark} {
		cfg := copyExample(t)
		path := filepath.Join(cfg, "glowstack.yaml")
		y, _ := os.ReadFile(path)
		os.WriteFile(path, []byte(strings.Replace(string(y), "boot: restore", "boot: "+boot, 1)), 0o644)
		a, err := New(Options{ConfigDir: cfg, DataDir: data, Clock: c, ReadOnly: true})
		if err != nil {
			t.Fatal(err)
		}
		layersOn := len(a.Stack.List())
		if (boot == BootDark) != (layersOn == 0) {
			t.Errorf("boot %s: %d layers", boot, layersOn)
		}
		if m := a.Brightness().Master; m != 0.4 {
			t.Errorf("boot %s: master %v, want 0.4", boot, m)
		}
		if v, ok := a.LastLit(""); !ok || v != 0.9 {
			t.Errorf("boot %s: last lit %v %v", boot, v, ok)
		}
		if w := a.WLEDState(); !bytes.Contains(w, []byte("glitter")) {
			t.Errorf("boot %s: wled %s", boot, w)
		}
		a.Close()
	}
}
