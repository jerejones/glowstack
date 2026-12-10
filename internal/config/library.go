// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// LibraryFileName is the data folder's one file of what the app keeps
// about its library: saved looks (with their pins), shows, places,
// travels, the timed looks, the originals of config looks changed here
// and the looks' descriptions. Each is a section: the document its own
// file used to hold, schema and all, under its key.
const LibraryFileName = "library.yaml"

// The library's sections, in the order they are written.
const (
	LibPresets   = "presets"
	LibShows     = "shows"
	LibPlaces    = "places"
	LibTravels   = "travels"
	LibSchedule  = "schedule"
	LibOriginals = "originals"
	LibDescribe  = "describe"
)

var libSections = []string{LibPresets, LibShows, LibPlaces, LibTravels, LibSchedule, LibOriginals, LibDescribe}

// IsSection reports whether name is a section of library.yaml.
func IsSection(name string) bool { return slices.Contains(libSections, name) }

// jsonSections are the sections their readers decode as JSON: they are
// kept as YAML in the file and handed over as JSON.
var jsonSections = map[string]bool{LibSchedule: true, LibOriginals: true, LibDescribe: true}

// legacyLibraryFiles are the files each section was kept in before
// library.yaml, read once by the start's migration (ReadLegacyLibrary).
var legacyLibraryFiles = map[string]string{
	LibPresets: "presets.saved.yaml", LibShows: "shows.saved.yaml", LibPlaces: "places.yaml",
	LibTravels: "mappings.saved.yaml", LibSchedule: "schedule.json", LibOriginals: "library.json",
	LibDescribe: "descriptions.json",
}

// SplitLibrary reads library.yaml into its sections' documents: YAML for
// most, JSON for jsonSections. nil data is an empty library.
func SplitLibrary(data []byte) (map[string][]byte, error) {
	out := map[string][]byte{}
	if len(bytes.TrimSpace(data)) == 0 {
		return out, nil
	}
	dec := yaml.NewDecoder(bytes.NewReader(data))
	var root, more yaml.Node
	if err := dec.Decode(&root); err != nil {
		return nil, &Error{Pos: Pos{File: LibraryFileName}, Msg: strings.TrimPrefix(err.Error(), "yaml: ")}
	}
	if err := dec.Decode(&more); !errors.Is(err, io.EOF) {
		return nil, &Error{Pos: Pos{File: LibraryFileName, Line: more.Line}, Msg: "more than one YAML document; it is one"}
	}
	doc := root.Content[0]
	if doc.Kind != yaml.MappingNode {
		return nil, &Error{Pos: Pos{File: LibraryFileName, Line: doc.Line}, Msg: "want a mapping at the top level"}
	}
	for i := 0; i+1 < len(doc.Content); i += 2 {
		k, v := doc.Content[i], doc.Content[i+1]
		at := Pos{File: LibraryFileName, Line: k.Line, Col: k.Column}
		switch {
		case k.Value == "schema":
			if v.Value != "1" {
				return nil, &Error{Pos: at, Msg: "schema: want 1, got " + v.Value}
			}
			continue
		case !IsSection(k.Value):
			return nil, &Error{Pos: at, Msg: fmt.Sprintf("unknown section %q", k.Value)}
		case out[k.Value] != nil:
			return nil, &Error{Pos: at, Msg: k.Value + " is given twice"}
		}
		var b []byte
		var err error
		if jsonSections[k.Value] {
			var x any
			if err = v.Decode(&x); err == nil {
				b, err = json.MarshalIndent(x, "", "  ")
			}
		} else {
			b, err = marshal2(v)
		}
		if err != nil {
			return nil, &Error{Pos: at, Msg: k.Value + ": " + err.Error()}
		}
		out[k.Value] = b
	}
	return out, nil
}

// marshal2 is yaml.Marshal at the two-space indent Glowstack writes.
func marshal2(v *yaml.Node) ([]byte, error) {
	var b bytes.Buffer
	enc := yaml.NewEncoder(&b)
	enc.SetIndent(2)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	err := enc.Close()
	return b.Bytes(), err
}

// JoinLibrary writes sections as library.yaml.
func JoinLibrary(sections map[string][]byte) ([]byte, error) {
	doc := &yaml.Node{Kind: yaml.MappingNode}
	add := func(k string, v *yaml.Node) {
		doc.Content = append(doc.Content, &yaml.Node{Kind: yaml.ScalarNode, Value: k}, v)
	}
	add("schema", &yaml.Node{Kind: yaml.ScalarNode, Value: "1"})
	for _, name := range libSections {
		data, ok := sections[name]
		if !ok {
			continue
		}
		var n yaml.Node
		if err := yaml.Unmarshal(data, &n); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		if len(n.Content) == 0 {
			continue
		}
		v := n.Content[0]
		// The section's own file header, which yaml gives the document,
		// its value or its first key.
		n.HeadComment, v.HeadComment = "", ""
		if v.Kind == yaml.MappingNode && len(v.Content) > 0 {
			v.Content[0].HeadComment = ""
		}
		if jsonSections[name] {
			blockStyle(v)
		}
		add(name, v)
	}
	var b bytes.Buffer
	b.WriteString("# Written by Glowstack: what the app keeps of its library. Edit with care.\n")
	enc := yaml.NewEncoder(&b)
	enc.SetIndent(2)
	if err := enc.Encode(doc); err != nil {
		return nil, err
	}
	if err := enc.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// blockStyle writes a section read from JSON as plain block YAML (the
// encoder still quotes what must be).
func blockStyle(n *yaml.Node) {
	n.Style = 0
	if n.Kind == yaml.MappingNode || n.Kind == yaml.SequenceNode {
		if len(n.Content) == 0 {
			n.Style = yaml.FlowStyle // {} and []
		}
		for _, c := range n.Content {
			blockStyle(c)
		}
	}
}

// ReadLegacyLibrary reads the per-section files in dataDir, as sections:
// nil when there are none. A file that can't be read is an error.
func ReadLegacyLibrary(dataDir string) (map[string][]byte, error) {
	var out map[string][]byte
	for _, name := range libSections {
		data, err := os.ReadFile(filepath.Join(dataDir, legacyLibraryFiles[name]))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if out == nil {
			out = map[string][]byte{}
		}
		out[name] = data
	}
	return out, nil
}

// loadLibrary reads the data folder's library.yaml into c.Library, then
// puts over's staged sections (or a whole staged file) in place.
func (c *Config) loadLibrary(over map[string][]byte) error {
	c.Library = map[string][]byte{}
	if c.DataDir == "" {
		return nil
	}
	data, ok := over[LibraryFileName]
	if !ok {
		var err error
		data, err = readFile(filepath.Join(c.DataDir, LibraryFileName))
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return &Error{Pos: Pos{File: LibraryFileName}, Msg: err.Error()}
		}
	}
	lib, err := SplitLibrary(data)
	if err != nil {
		return err
	}
	for _, s := range libSections {
		if b, ok := over[s]; ok {
			lib[s] = b
		}
	}
	c.Library = lib
	return nil
}

// ReadSection reads one section of dataDir's library.yaml, as its own
// document (what a hand edit or a test looks at). A missing section is
// fs.ErrNotExist.
func ReadSection(dataDir, name string) ([]byte, error) {
	data, err := os.ReadFile(filepath.Join(dataDir, LibraryFileName))
	if err != nil {
		return nil, err
	}
	lib, err := SplitLibrary(data)
	if err != nil {
		return nil, err
	}
	b, ok := lib[name]
	if !ok {
		return nil, fmt.Errorf("%s: no %s: %w", LibraryFileName, name, fs.ErrNotExist)
	}
	return b, nil
}

// WriteSection sets one section of dataDir's library.yaml (nil removes
// it), as a hand edit would.
func WriteSection(dataDir, name string, data []byte) error {
	path := filepath.Join(dataDir, LibraryFileName)
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	lib, err := SplitLibrary(old)
	if err != nil {
		return err
	}
	if data == nil {
		delete(lib, name)
	} else {
		lib[name] = data
	}
	out, err := JoinLibrary(lib)
	if err != nil {
		return err
	}
	return os.WriteFile(path, out, 0o644) // a hand edit: no store, no hooks
}
