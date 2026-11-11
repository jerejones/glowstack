// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"bytes"
	"maps"
	"slices"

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
	// Order is the order given here: zones among zones, places inside
	// their zone, groups among groups. Each kind is sorted by where its
	// ids come in this list; an id not listed keeps the config's order,
	// after the listed ones.
	Order []string `yaml:"order,omitempty" json:"order,omitempty"`
	// Groups are places made here of other places.
	Groups []PlaceGroup `yaml:"groups,omitempty" json:"groups,omitempty"`
	// Columns, when set, are the places that are the stack's columns,
	// taken before the rule picks the rest (decision E7.3). There is no
	// command for it: it is edited by hand.
	Columns []string `yaml:"columns,omitempty" json:"columns,omitempty"`
}

// PlaceGroup is a group made here: places used together. Places are
// place ids (a zone is its area's id and means the whole zone, whatever
// it comes to hold).
type PlaceGroup struct {
	ID     string   `yaml:"id" json:"id"`
	Places []string `yaml:"places" json:"places"`
}

// IsZero reports whether p is no overlay at all.
func (p Places) IsZero() bool {
	return len(p.Names) == 0 && len(p.Order) == 0 && len(p.Groups) == 0 && len(p.Columns) == 0
}

// Clone is a deep copy of p.
func (p Places) Clone() Places {
	out := Places{Names: maps.Clone(p.Names), Order: slices.Clone(p.Order), Columns: slices.Clone(p.Columns)}
	for _, g := range p.Groups {
		out.Groups = append(out.Groups, PlaceGroup{ID: g.ID, Places: slices.Clone(g.Places)})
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

// DecodePlacesFile reads places.yaml with Load's checks.
func DecodePlacesFile(data []byte) (*PlacesFile, error) {
	var f PlacesFile
	if err := decodeFile(PlacesFileName, data, &f).Err(); err != nil {
		return nil, err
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
