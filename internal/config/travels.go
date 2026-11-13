// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// TravelsFileName is the travels kept by the app (slice E4), in the data
// folder: travels made here, config travels changed here, the names and
// the order given them, and the ids of travels deleted here. It is read
// over mappings.yaml; mappings.yaml itself is never written.
const TravelsFileName = "mappings.saved.yaml"

// travelsHeader starts mappings.saved.yaml when Glowstack writes it.
const travelsHeader = `# Written by Glowstack: travels saved in the app, over mappings.yaml.
# Each entry under travels takes a mappings.yaml entry's fields; one with
# the id of a mappings.yaml entry is that travel changed here.
`

// SavedTravel is one travel kept by the app: a mappings.yaml entry's
// fields as given, and what they decode to (a flow or another kind).
type SavedTravel struct {
	ID string
	// Fields are the entry's fields, without its id, as written.
	Fields  map[string]any
	Flow    *Flow
	Mapping *Mapping
}

// Travels is what mappings.saved.yaml holds. Its zero value is no file.
type Travels struct {
	// Saved are the travels made here, and the config's changed here (an
	// entry with a mappings.yaml id), in the file's order.
	Saved []SavedTravel
	// Names are names given here, by travel id.
	Names map[string]string
	// Order is the order given here. An id not listed keeps the config's
	// order, after the listed ones.
	Order []string
	// Deleted are the ids of travels made here and deleted. A look that
	// names one travels each strip by itself (a `local` mapping by that
	// id), and no new travel takes the id. One the config files define
	// is the config's.
	Deleted []string
}

// IsZero reports whether t keeps nothing.
func (t Travels) IsZero() bool {
	return len(t.Saved) == 0 && len(t.Names) == 0 && len(t.Order) == 0 && len(t.Deleted) == 0
}

// Clone is a copy of t that shares nothing it can change. A saved
// travel's decoded form is never changed, so it is shared.
func (t Travels) Clone() Travels {
	out := Travels{Names: maps.Clone(t.Names), Order: slices.Clone(t.Order), Deleted: slices.Clone(t.Deleted)}
	for _, s := range t.Saved {
		s.Fields = maps.Clone(s.Fields)
		out.Saved = append(out.Saved, s)
	}
	return out
}

// Find is the index of the saved travel id, or -1.
func (t Travels) Find(id string) int {
	return slices.IndexFunc(t.Saved, func(s SavedTravel) bool { return s.ID == id })
}

// travelID is what a travel's id may be: a config id's characters.
var travelID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

// ValidTravelID reports whether id can name a travel kept here: a
// config id's characters, not a built-in's, and not an inline one's.
func ValidTravelID(id string) bool {
	return travelID.MatchString(id) && id != MappingLocal && id != MappingIndex && id != MappingPlan
}

// ParseTravel decodes and checks a travel's fields (a mappings.yaml
// entry's, without the id) as the travel id: the same decoder and checks
// as mappings.yaml. It checks the fields, not the layout.
func ParseTravel(id string, fields map[string]any) (SavedTravel, error) {
	f, m, err := parseFields(fields, id)
	if err != nil {
		return SavedTravel{}, InlineError(err)
	}
	clean := maps.Clone(fields)
	delete(clean, "id")
	return SavedTravel{ID: id, Fields: clean, Flow: f, Mapping: m}, nil
}

// TravelVersion is a travel's definition in one short word: equal fields
// give equal versions, wherever they come from. It is what a screen names
// when it acts on the travel it showed (the build's decision 19).
func TravelVersion(fields map[string]any) string {
	canon, err := canonicalFields(fields)
	if err != nil {
		canon = fmt.Appendf(nil, "%#v", fields)
	}
	sum := sha256.Sum256(canon)
	return hex.EncodeToString(sum[:8])
}

// travelsDoc is mappings.saved.yaml as written.
type travelsDoc struct {
	Schema  int               `yaml:"schema"`
	Travels []map[string]any  `yaml:"travels,omitempty"`
	Names   map[string]string `yaml:"names,omitempty"`
	Order   []string          `yaml:"order,omitempty"`
	Deleted []string          `yaml:"deleted,omitempty"`
}

// DecodeTravelsFile reads mappings.saved.yaml strictly: one YAML document
// with schema 1 and no unknown field, each travel with an id of its own
// that is not a built-in's or a deleted one's, and fields that decode as
// a mappings.yaml entry's. Anything else is an error, and the file is not
// used.
func DecodeTravelsFile(data []byte) (Travels, error) {
	at := func(msg string, args ...any) error {
		return &Error{Pos: Pos{File: TravelsFileName}, Msg: fmt.Sprintf(msg, args...)}
	}
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	var doc travelsDoc
	if err := dec.Decode(&doc); err != nil && !errors.Is(err, io.EOF) {
		return Travels{}, at("%s", strings.TrimPrefix(err.Error(), "yaml: "))
	}
	var more yaml.Node
	if err := dec.Decode(&more); !errors.Is(err, io.EOF) {
		return Travels{}, at("more than one YAML document; %s is one document", TravelsFileName)
	}
	if doc.Schema != 1 {
		return Travels{}, at("schema: want 1, got %d", doc.Schema)
	}
	t := Travels{Names: doc.Names, Order: doc.Order, Deleted: doc.Deleted}
	for _, raw := range doc.Travels {
		id, _ := raw["id"].(string)
		switch {
		case !ValidTravelID(id):
			return Travels{}, at("travel %q: an id is letters, digits, '.', '_' and '-', and not local, index or plan", id)
		case t.Find(id) >= 0:
			return Travels{}, at("travel %s is listed twice", id)
		case slices.Contains(t.Deleted, id):
			return Travels{}, at("travel %s is both kept and deleted", id)
		}
		s, err := ParseTravel(id, raw)
		if err != nil {
			return Travels{}, at("travel %s: %s", id, strings.TrimPrefix(err.Error(), "inline mapping: "))
		}
		t.Saved = append(t.Saved, s)
	}
	for _, id := range t.Deleted {
		if !ValidTravelID(id) {
			return Travels{}, at("deleted: %q is not a travel's id", id)
		}
	}
	return t, nil
}

// EncodeTravelsFile writes t as mappings.saved.yaml, readable by
// DecodeTravelsFile.
func EncodeTravelsFile(t Travels) ([]byte, error) {
	doc := travelsDoc{Schema: 1, Names: t.Names, Order: t.Order, Deleted: t.Deleted}
	for _, s := range t.Saved {
		entry := maps.Clone(s.Fields)
		if entry == nil {
			entry = map[string]any{}
		}
		entry["id"] = s.ID
		doc.Travels = append(doc.Travels, entry)
	}
	var b bytes.Buffer
	b.WriteString(travelsHeader)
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

// loadTravels reads mappings.yaml's entries as written (for each config
// travel's fields) and the data folder's mappings.saved.yaml (from over
// when it holds it). A saved file that does not load is a warning, never
// an error: the config's travels are used, and the file is never written
// over until it is fixed. Its bytes are kept either way.
func (c *Config) loadTravels(over map[string][]byte) {
	c.ownFlows, c.ownMappings = slices.Clone(c.Flows), slices.Clone(c.Mappings)
	c.ownFields = map[string]map[string]any{}
	if data, err := os.ReadFile(filepath.Join(c.Dir, MappingsFileName)); err == nil {
		var raw struct {
			Flows    []map[string]any `yaml:"flows"`
			Mappings []map[string]any `yaml:"mappings"`
		}
		if yaml.Unmarshal(data, &raw) == nil {
			for _, e := range append(raw.Flows, raw.Mappings...) {
				if id, _ := e["id"].(string); id != "" {
					fields := maps.Clone(e)
					delete(fields, "id")
					c.ownFields[id] = fields
				}
			}
		}
	}
	if c.DataDir == "" {
		c.mergeTravels()
		return
	}
	data, ok := over[TravelsFileName]
	if !ok {
		var err error
		data, err = os.ReadFile(filepath.Join(c.DataDir, TravelsFileName))
		switch {
		case errors.Is(err, fs.ErrNotExist):
			c.mergeTravels()
			return
		case err != nil:
			c.TravelsErr, c.TravelsRead = err, []byte{}
		}
	}
	if c.TravelsErr == nil {
		c.TravelsRead = data
		c.Travels, c.TravelsErr = DecodeTravelsFile(data)
	}
	if c.TravelsErr != nil {
		c.Travels = Travels{}
		c.Warnings = append(c.Warnings, &Error{Pos: Pos{File: TravelsFileName},
			Msg: "doesn't load, so the config's travels are used, and the app won't write over it: " + c.TravelsErr.Error()})
	}
	c.mergeTravels()
}

// mergeTravels makes Flows and Mappings the config's own with the saved
// travels over them: a saved travel with a config id takes its place
// (whatever its kind), any other is added, and a deleted id the config
// does not define is a `local` mapping, so a look that names it travels
// each strip by itself.
func (c *Config) mergeTravels() {
	c.Flows, c.Mappings = slices.Clone(c.ownFlows), slices.Clone(c.ownMappings)
	for _, s := range c.Travels.Saved {
		// In the config's place when it stays the same sort; else last.
		fi := slices.IndexFunc(c.Flows, func(f Flow) bool { return f.ID == s.ID })
		mi := slices.IndexFunc(c.Mappings, func(m Mapping) bool { return m.ID == s.ID })
		if s.Flow != nil {
			f := *s.Flow
			f.Pos = Pos{File: TravelsFileName}
			if fi >= 0 {
				c.Flows[fi] = f
				continue
			}
			if mi >= 0 {
				c.Mappings = slices.Delete(c.Mappings, mi, mi+1)
			}
			c.Flows = append(c.Flows, f)
			continue
		}
		m := *s.Mapping
		m.Pos = Pos{File: TravelsFileName}
		if mi >= 0 {
			c.Mappings[mi] = m
			continue
		}
		if fi >= 0 {
			c.Flows = slices.Delete(c.Flows, fi, fi+1)
		}
		c.Mappings = append(c.Mappings, m)
	}
	for _, id := range c.Travels.Deleted {
		if c.TravelFromConfig(id) || c.Travels.Find(id) >= 0 {
			continue
		}
		c.Mappings = append(c.Mappings, Mapping{Pos: Pos{File: TravelsFileName}, ID: id, Kind: KindLocal})
	}
}

// WithTravels is c with t as the data folder's saved travels (read as
// read, the file's bytes) in place of the ones it was loaded with, and
// nothing else changed: the travels a travel command publishes, without
// a reload.
func (c *Config) WithTravels(t Travels, read []byte) *Config {
	out := *c
	out.Travels, out.TravelsRead, out.TravelsErr = t.Clone(), read, nil
	out.mergeTravels()
	return &out
}

// TravelFromConfig reports whether the config files (mappings.yaml)
// define the travel id.
func (c *Config) TravelFromConfig(id string) bool {
	return slices.ContainsFunc(c.ownFlows, func(f Flow) bool { return f.ID == id }) ||
		slices.ContainsFunc(c.ownMappings, func(m Mapping) bool { return m.ID == id })
}

// TravelOriginal is the config files' own travel id, as a flow or another
// kind, and its fields as written; ok is false when they define none.
func (c *Config) TravelOriginal(id string) (f *Flow, m *Mapping, fields map[string]any, ok bool) {
	for i := range c.ownFlows {
		if c.ownFlows[i].ID == id {
			return &c.ownFlows[i], nil, c.ownFields[id], true
		}
	}
	for i := range c.ownMappings {
		if c.ownMappings[i].ID == id {
			return nil, &c.ownMappings[i], c.ownFields[id], true
		}
	}
	return nil, nil, nil, false
}

// TravelFields is a travel's definition as in use, as a mappings.yaml
// entry's fields (without its id): the saved one, else the config's.
// A built-in or a deleted travel has its kind alone.
func (c *Config) TravelFields(id string) map[string]any {
	if i := c.Travels.Find(id); i >= 0 {
		return maps.Clone(c.Travels.Saved[i].Fields)
	}
	if _, _, fields, ok := c.TravelOriginal(id); ok && fields != nil {
		return maps.Clone(fields)
	}
	for _, m := range c.Mappings {
		if m.ID == id {
			return map[string]any{"kind": m.Kind}
		}
	}
	return map[string]any{"kind": id} // local, index, plan
}

// TravelSaved reports whether the travel in use as id is the data
// folder's (made here, or changed here).
func (c *Config) TravelSaved(id string) bool { return c.Travels.Find(id) >= 0 }
