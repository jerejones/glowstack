// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// writeLibrary writes sections as dataDir's library.yaml.
func writeLibrary(t *testing.T, dataDir string, sections map[string]string) {
	t.Helper()
	in := map[string][]byte{}
	for k, v := range sections {
		in[k] = []byte(v)
	}
	b, err := JoinLibrary(in)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, LibraryFileName), b, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLibraryRoundTrip(t *testing.T) {
	in := map[string][]byte{
		LibPresets:  []byte("# header\nschema: 1\npresets:\n  - { id: p, effect: solid }\n"),
		LibSchedule: []byte(`{"schema":1,"entries":[{"id":"a","days":[1,2],"at":"18:00"}]}`),
	}
	b, err := JoinLibrary(in)
	if err != nil {
		t.Fatal(err)
	}
	// JSON is written as block YAML; a YAML section keeps its style, but
	// not its file header.
	if strings.Contains(string(b), `{"`) || !strings.Contains(string(b), "{ id: p") && !strings.Contains(string(b), "{id: p") || strings.Contains(string(b), "# header") {
		t.Errorf("JSON not block YAML, a YAML section restyled, or its header kept:\n%s", b)
	}
	out, err := SplitLibrary(b)
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 2 {
		t.Fatalf("sections %v", out)
	}
	var sched struct {
		Schema  int
		Entries []struct {
			ID   string
			Days []int
			At   string
		}
	}
	if err := json.Unmarshal(out[LibSchedule], &sched); err != nil || sched.Schema != 1 || sched.Entries[0].At != "18:00" || len(sched.Entries[0].Days) != 2 {
		t.Errorf("schedule %s: %v", out[LibSchedule], err)
	}
	if f, err := DecodePresetsFile(LibPresets, out[LibPresets]); err != nil || f.Presets[0].ID != "p" {
		t.Errorf("presets %s: %v", out[LibPresets], err)
	}
	for name, bad := range map[string]string{
		"unknown section": "schema: 1\nlooks: {}\n",
		"bad schema":      "schema: 2\n",
		"twice":           "schema: 1\nshows: {schema: 1}\nshows: {schema: 1}\n",
		"two documents":   "schema: 1\n---\nshows: {schema: 1}\n",
		"unfinished":      "schema: 1\nplaces: {names: [\n",
	} {
		if _, err := SplitLibrary([]byte(bad)); err == nil {
			t.Errorf("%s: read", name)
		}
	}
}

func TestReadLegacyLibrary(t *testing.T) {
	dir := t.TempDir()
	if got, err := ReadLegacyLibrary(dir); err != nil || got != nil {
		t.Fatalf("empty dir: %v %v", got, err)
	}
	os.WriteFile(filepath.Join(dir, "places.yaml"), []byte("schema: 1\n"), 0o644)
	os.WriteFile(filepath.Join(dir, "schedule.json"), []byte(`{"schema":1}`), 0o644)
	got, err := ReadLegacyLibrary(dir)
	if err != nil || len(got) != 2 || string(got[LibPlaces]) != "schema: 1\n" {
		t.Fatalf("got %q %v", got, err)
	}
}
