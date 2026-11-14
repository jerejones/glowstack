// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"path/filepath"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// PlacesFileName is the places overlay in the data folder (slice E7):
// what the app keeps about places over areas.yaml. Which lights make a
// place, and its zone, stay areas.yaml's; this file only names, orders
// and groups them.
const PlacesFileName = "places.yaml"

// Places is the places overlay. Its zero value is no overlay: every place
// keeps the name made from its id and the config's order.
type Places struct {
	// Names are names given here, by place id: an area's id (a zone is
	// named by its own area's id), a strip's own id ("run:<strip>") or a
	// group's id.
	Names map[string]string `yaml:"names,omitempty" json:"names,omitempty"`
	// Also are other names a place is found by, by place id (FX1, D19): a
	// search for "doorstep" finds the porch. The place keeps its one
	// name; these are only for finding it.
	Also map[string][]string `yaml:"also,omitempty" json:"also,omitempty"`
	// Order is the order given here, by kind. An id not listed keeps the
	// config's order, after the listed ones.
	Order PlaceOrder `yaml:"order,omitempty" json:"order,omitempty"`
	// Groups are places made here of other places.
	Groups []PlaceGroup `yaml:"groups,omitempty" json:"groups,omitempty"`
	// Columns, when set, are the places that are the stack's columns,
	// taken before the rule picks the rest (decision E7.3). There is no
	// command for it: it is edited by hand.
	Columns []string `yaml:"columns,omitempty" json:"columns,omitempty"`
	// ExpectedOff are the controllers marked as switched off on purpose
	// (slice E5): a note, never a power command. They are kept here so
	// that everything a command keeps is one file, written at once.
	ExpectedOff []string `yaml:"expected_off,omitempty" json:"expected_off,omitempty"`
}

// PlaceOrder is the order given here: zones (by zone id) among zones,
// places (by place id) among the other places of their zone, groups among
// groups. A zone's own place can also be one of the stack's columns, so
// the kinds are kept apart.
type PlaceOrder struct {
	Zones  []string `yaml:"zones,omitempty" json:"zones,omitempty"`
	Places []string `yaml:"places,omitempty" json:"places,omitempty"`
	Groups []string `yaml:"groups,omitempty" json:"groups,omitempty"`
}

// IsZero reports whether no order is given.
func (o PlaceOrder) IsZero() bool {
	return len(o.Zones) == 0 && len(o.Places) == 0 && len(o.Groups) == 0
}

// Rank is where id comes in list: its index, or past the end.
func Rank(list []string, id string) int {
	if i := slices.Index(list, id); i >= 0 {
		return i
	}
	return len(list)
}

// PlaceGroup is a group made here: places used together. Places are
// place ids (a zone is its area's id and means the whole zone, whatever
// it comes to hold).
type PlaceGroup struct {
	Pos    Pos      `yaml:"-" json:"-"`
	ID     string   `yaml:"id" json:"id"`
	Places []string `yaml:"places" json:"places"`
}

// IsZero reports whether p is no overlay at all.
func (p Places) IsZero() bool {
	return len(p.Names) == 0 && len(p.Also) == 0 && p.Order.IsZero() && len(p.Groups) == 0 && len(p.Columns) == 0 && len(p.ExpectedOff) == 0
}

// Clone is a deep copy of p.
func (p Places) Clone() Places {
	out := Places{Names: maps.Clone(p.Names), Columns: slices.Clone(p.Columns), ExpectedOff: slices.Clone(p.ExpectedOff),
		Order: PlaceOrder{Zones: slices.Clone(p.Order.Zones), Places: slices.Clone(p.Order.Places), Groups: slices.Clone(p.Order.Groups)}}
	for _, g := range p.Groups {
		out.Groups = append(out.Groups, PlaceGroup{Pos: g.Pos, ID: g.ID, Places: slices.Clone(g.Places)})
	}
	if p.Also != nil {
		out.Also = make(map[string][]string, len(p.Also))
		for id, names := range p.Also {
			out.Also[id] = slices.Clone(names)
		}
	}
	return out
}

// Group is the group id, or nil.
func (p Places) Group(id string) *PlaceGroup {
	for i := range p.Groups {
		if p.Groups[i].ID == id {
			return &p.Groups[i]
		}
	}
	return nil
}

// PlacesFile is places.yaml.
type PlacesFile struct {
	Schema int `yaml:"schema"`
	Places `yaml:",inline"`
}

// DecodePlacesFile reads places.yaml strictly: exactly one YAML document
// of the expected shape (Load's checks: schema 1, no unknown field), a
// group's id unique and its places named, nothing after the document.
// Anything else is an error naming the line, and the file is not used.
func DecodePlacesFile(data []byte) (*PlacesFile, error) {
	if err := strictDocument(PlacesFileName, data); err != nil {
		return nil, err
	}
	var f PlacesFile
	if err := decodeFile(PlacesFileName, data, &f).Err(); err != nil {
		return nil, err
	}
	seen := map[string]Pos{}
	for _, g := range f.Groups {
		switch {
		case g.ID == "":
			return nil, &Error{Pos: g.Pos, Msg: "a group needs an id"}
		case len(g.Places) == 0:
			return nil, &Error{Pos: g.Pos, Msg: "group " + g.ID + " has no places"}
		}
		if at, dup := seen[g.ID]; dup {
			return nil, &Error{Pos: g.Pos, Msg: fmt.Sprintf("group %s is here and at line %d; a group's id is one group", g.ID, at.Line)}
		}
		seen[g.ID] = g.Pos
	}
	for id, names := range f.Also {
		for _, n := range names {
			if strings.TrimSpace(n) == "" {
				return nil, &Error{Msg: "place " + id + " has an empty other name"}
			}
		}
	}
	return &f, nil
}

const placesHeader = `# Written by Glowstack: places named, ordered and grouped in the app.
# Which lights make a place, and its zone, are set in areas.yaml.
`

// EncodePlacesFile writes p as places.yaml, readable by Load.
func EncodePlacesFile(p Places) ([]byte, error) {
	var b bytes.Buffer
	b.WriteString(placesHeader)
	enc := yaml.NewEncoder(&b)
	enc.SetIndent(2)
	if err := enc.Encode(PlacesFile{Schema: 1, Places: p}); err != nil {
		return nil, err
	}
	if err := enc.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// loadPlaces reads places.yaml from the data dir. A file that does not
// load is a warning, never an error: it is the app's and the owner's
// notes, and must never stop the lights. Its bytes are kept either way.
func (c *Config) loadPlaces() {
	if c.DataDir == "" {
		return
	}
	data, err := readFile(filepath.Join(c.DataDir, PlacesFileName))
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		c.PlacesErr = err
		c.PlacesRead = []byte{}
	} else {
		c.PlacesRead = data
		var f *PlacesFile
		if f, err = DecodePlacesFile(data); err == nil {
			c.Places = f.Places
		} else {
			c.PlacesErr = err
		}
	}
	if c.PlacesErr != nil {
		c.Warnings = append(c.Warnings, &Error{Pos: Pos{File: PlacesFileName},
			Msg: "doesn't load, so places keep their config names and order, and the app won't write over it: " + c.PlacesErr.Error()})
	}
}

// strictDocument refuses anything but exactly one YAML document whose
// every key is given once and every value is written (strictNodes).
func strictDocument(file string, data []byte) error {
	dec := yaml.NewDecoder(bytes.NewReader(data))
	var first, more yaml.Node
	if err := dec.Decode(&first); err != nil && !errors.Is(err, io.EOF) {
		return &Error{Pos: Pos{File: file}, Msg: strings.TrimPrefix(err.Error(), "yaml: ")}
	}
	switch err := dec.Decode(&more); {
	case err == nil:
		return &Error{Pos: Pos{File: file, Line: more.Line}, Msg: "a second YAML document; " + file + " is one document"}
	case !errors.Is(err, io.EOF):
		return &Error{Pos: Pos{File: file}, Msg: "after the first document: " + strings.TrimPrefix(err.Error(), "yaml: ")}
	}
	return strictNodes(file, &first)
}

// strictNodes refuses, anywhere in the document, a key given twice in one
// mapping (naming both lines) and an empty value: places.yaml is read
// whole or not at all, so nothing in it is ever silently dropped or made
// up when the app writes it again (WP12 review 3, M1).
func strictNodes(file string, n *yaml.Node) error {
	at := func(n *yaml.Node, msg string) error {
		return &Error{Pos: Pos{File: file, Line: n.Line, Col: n.Column}, Msg: msg}
	}
	switch n.Kind {
	case yaml.DocumentNode, yaml.SequenceNode:
		for _, c := range n.Content {
			if err := strictNodes(file, c); err != nil {
				return err
			}
		}
	case yaml.MappingNode:
		keys := map[string]int{}
		for i := 0; i+1 < len(n.Content); i += 2 {
			k, v := n.Content[i], n.Content[i+1]
			if k.Kind != yaml.ScalarNode || k.Tag == "!!null" || k.Value == "" {
				return at(k, "a key must be a name")
			}
			// A key is the name it decodes to, as the decoder reads it, so
			// two spellings of one name (quoted, escaped, a binary tag) are
			// one key given twice (WP12 review 4, M1).
			var name string
			if err := k.Decode(&name); err != nil || name == "" {
				return at(k, "a key must be a name")
			}
			if line, dup := keys[name]; dup {
				return at(k, fmt.Sprintf("%q is given here and at line %d; a key is given once", name, line))
			}
			keys[name] = k.Line
			if err := strictNodes(file, v); err != nil {
				return err
			}
		}
	case yaml.ScalarNode:
		if n.Tag == "!!null" {
			return at(n, "an empty value; leave the key out instead")
		}
	case yaml.AliasNode:
		return at(n, "an alias; write the value out")
	}
	return nil
}
