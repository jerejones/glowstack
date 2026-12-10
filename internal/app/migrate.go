// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// The files an older Glowstack kept its levels and WLED state in, beside
// state.json, now all in state.json.
const (
	legacyLevels  = "brightness.json"
	legacyDimmers = "dimmers.json"
	legacyWLED    = "wled.json"
)

// Migrate moves a data folder an older Glowstack wrote to today's files,
// before the config is loaded: library.yaml from the library's per-section
// files when it is missing, and state.json's levels and WLED state from
// their own files when it has none. A file already in today's form is
// never written over, and the older files are left as they are (an older
// Glowstack still reads them). Both targets are validated before either
// is written so a failed migration leaves the folder untouched.
func Migrate(dataDir string) ([]string, error) {
	if dataDir == "" {
		return nil, nil
	}
	libData, err := prepareLibrary(dataDir)
	if err != nil {
		return nil, err
	}
	stateData, err := prepareState(dataDir)
	if err != nil {
		return nil, err
	}
	var did []string
	if libData != nil {
		if err := storage.WriteFileAtomic(filepath.Join(dataDir, config.LibraryFileName), libData, 0o644); err != nil {
			return nil, err
		}
		did = append(did, "wrote "+config.LibraryFileName+" from the library's older files")
	}
	if stateData != nil {
		if err := storage.WriteFileAtomic(filepath.Join(dataDir, StateFile), stateData, 0o644); err != nil {
			return nil, err
		}
		did = append(did, "moved the dimmers and the WLED state into "+StateFile)
	}
	return did, nil
}

func exists(path string) (bool, error) {
	_, err := os.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}

func prepareLibrary(dataDir string) ([]byte, error) {
	if ok, err := exists(filepath.Join(dataDir, config.LibraryFileName)); ok || err != nil {
		return nil, err
	}
	sections, err := config.ReadLegacyLibrary(dataDir)
	if err != nil || sections == nil {
		return nil, err
	}
	data, err := config.JoinLibrary(sections)
	if err != nil {
		return nil, fmt.Errorf("migrating to %s: %w", config.LibraryFileName, err)
	}
	return data, nil
}

func prepareState(dataDir string) ([]byte, error) {
	var doc map[string]json.RawMessage
	var curState stack.State
	if ok, err := readJSON(dataDir, StateFile, &doc, &curState); err != nil {
		return nil, err
	} else if ok {
		if _, has := doc["dimmers"]; has {
			return nil, nil // already today's
		}
	}
	// Each older file there must load whole into the types that consume it:
	// one that doesn't is the owner's to fix, never moved over half read.
	var lv struct {
		Master *float64           `json:"master"`
		Zones  map[string]float64 `json:"zones"`
	}
	var dm struct {
		Master *Setter            `json:"master"`
		Zones  map[string]Setter  `json:"zones"`
		Lit    map[string]float64 `json:"lit"`
	}
	var wled json.RawMessage
	var wledCheck struct {
		Presets map[string]int `json:"presets"`
		Zones   map[string]struct {
			Bri int `json:"bri"`
		} `json:"zones"`
	}
	found := false
	for _, f := range []struct {
		name string
		dst  []any
	}{
		{legacyLevels, []any{&lv}},
		{legacyDimmers, []any{&dm}},
		{legacyWLED, []any{&wled, &wledCheck}},
	} {
		ok, err := readJSON(dataDir, f.name, f.dst...)
		if err != nil {
			return nil, err
		}
		found = found || ok
	}
	if !found {
		return nil, nil
	}
	d := dimmersDoc{Master: 1, Zones: lv.Zones, SetBy: dm.Zones}
	if lv.Master != nil {
		d.Master = *lv.Master
	}
	if dm.Master != nil {
		if d.SetBy == nil {
			d.SetBy = map[string]Setter{}
		}
		d.SetBy[""] = *dm.Master
	}
	if doc == nil {
		doc = map[string]json.RawMessage{"schema": json.RawMessage("1"), "layers": json.RawMessage("[]")}
	}
	put := func(k string, v any) error {
		b, err := json.Marshal(v)
		doc[k] = b
		return err
	}
	if err := put("dimmers", d); err != nil {
		return nil, err
	}
	if len(dm.Lit) > 0 {
		if err := put("last_lit", dm.Lit); err != nil {
			return nil, err
		}
	}
	if wled != nil {
		doc["wled"] = wled
	}
	return json.MarshalIndent(doc, "", "  ")
}

// readJSON decodes dataDir's file name into each dst and reports whether it
// is there. A file there must be a JSON object of schema 1; one that is not
// is an error naming it.
func readJSON(dataDir, name string, dst ...any) (bool, error) {
	b, err := os.ReadFile(filepath.Join(dataDir, name))
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err == nil {
		var head *struct {
			Schema int `json:"schema"`
		}
		switch err = json.Unmarshal(b, &head); {
		case err != nil:
		case head == nil:
			err = errors.New("null, want a JSON object")
		case head.Schema != 1:
			err = fmt.Errorf("schema %d, want 1", head.Schema)
		default:
			for _, v := range dst {
				if err = json.Unmarshal(b, v); err != nil {
					break
				}
			}
		}
	}
	if err != nil {
		return false, fmt.Errorf("%s: %w", name, err)
	}
	return true, nil
}

// readOnly is the data folder as --check sees it: read from the disk,
// written to memory only, so nothing it does changes the folder.
type readOnly struct {
	disk storage.Dir
	mem  storage.Memory
}

func (r *readOnly) Read(name string) ([]byte, error) {
	if b, err := r.mem.Read(name); err == nil {
		return b, nil
	}
	return r.disk.Read(name)
}

func (r *readOnly) Write(name string, data []byte) error { return r.mem.Write(name, data) }
