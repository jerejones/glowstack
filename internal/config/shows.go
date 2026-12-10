// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"bytes"
	"fmt"
)

// ShowsFile is library.yaml's shows.
type ShowsFile struct {
	Schema int    `yaml:"schema"`
	Shows  []Show `yaml:"shows"`
	// Originals are, for each show from presets.yaml changed here, a hash
	// of the original as it was when first changed, so the app can say
	// when the original changed underneath (decision O4).
	Originals map[string]string `yaml:"originals,omitempty"`
}

// DecodeShowsFile reads library.yaml's shows strictly: one YAML document of
// the expected shape (schema 1, no unknown field, no key twice, no empty
// value), each show with an id given once and checked as Load checks the
// config's (times, acts, blends; not its areas, which CheckShow does).
func DecodeShowsFile(data []byte) (*ShowsFile, error) {
	if err := strictDocument(LibShows, data); err != nil {
		return nil, err
	}
	var f ShowsFile
	if err := decodeFile(LibShows, data, &f).Err(); err != nil {
		return nil, err
	}
	seen := map[string]Pos{}
	v := &validator{}
	for i := range f.Shows {
		s := &f.Shows[i]
		if s.ID == "" {
			return nil, &Error{Pos: s.Pos, Msg: "a show needs an id"}
		}
		if at, dup := seen[s.ID]; dup {
			return nil, &Error{Pos: s.Pos, Msg: fmt.Sprintf("show %s is here and at line %d; a show's id is one show", s.ID, at.Line)}
		}
		seen[s.ID] = s.Pos
		s.Saved = true
		v.show(s, nil)
	}
	// Areas are not known here: drop what only says an area is unknown.
	var errs Errors
	for _, e := range v.errs {
		if !bytes.Contains([]byte(e.Msg), []byte("unknown area")) {
			errs = append(errs, e)
		}
	}
	if err := errs.Err(); err != nil {
		return nil, err
	}
	return &f, nil
}

const showsHeader = `# Written by Glowstack: shows made or changed in the app. A show here
# with the id of one in presets.yaml is the app's version of it.
`

// EncodeShowsFile writes f as library.yaml's shows, readable by Load.
func EncodeShowsFile(f ShowsFile) ([]byte, error) {
	f.Schema = 1
	if f.Shows == nil {
		f.Shows = []Show{}
	}
	return encodeYAML(showsHeader, f)
}

// loadSavedShows reads library.yaml's shows from the data dir. A file that
// does not load is a warning, never an error, as the places section's is: the
// config's shows still load, and the app won't write over it. Its bytes
// are kept either way, so a write can tell it changed on disk since.
func (c *Config) loadSavedShows() {
	data, ok := c.Library[LibShows]
	if !ok {
		return
	}
	c.SavedShowsRead = data
	if f, err := DecodeShowsFile(data); err == nil {
		c.SavedShows = *f
	} else {
		c.SavedShowsErr = err
	}
	if c.SavedShowsErr != nil {
		c.Warnings = append(c.Warnings, &Error{Pos: Pos{File: LibShows},
			Msg: "doesn't load, so the shows made in the app aren't there, and the app won't write over it: " + c.SavedShowsErr.Error()})
	}
}

// ConfigShow is the show id as presets.yaml has it.
func (c *Config) ConfigShow(id string) (*Show, bool) {
	for i := range c.Shows {
		if c.Shows[i].ID == id {
			return &c.Shows[i], true
		}
	}
	return nil, false
}

// SavedShow is the show id as library.yaml's shows has it.
func (c *Config) SavedShow(id string) (*Show, bool) {
	for i := range c.SavedShows.Shows {
		if c.SavedShows.Shows[i].ID == id {
			return &c.SavedShows.Shows[i], true
		}
	}
	return nil, false
}

// ShowsInEffect are the shows the app plays: presets.yaml's, each in the
// app's version where it was changed here, then the shows made here.
func (c *Config) ShowsInEffect() []Show {
	out := make([]Show, 0, len(c.Shows)+len(c.SavedShows.Shows))
	for _, s := range c.Shows {
		if v, ok := c.SavedShow(s.ID); ok {
			out = append(out, *v)
			continue
		}
		out = append(out, s)
	}
	for _, s := range c.SavedShows.Shows {
		if _, ok := c.ConfigShow(s.ID); !ok {
			out = append(out, s)
		}
	}
	return out
}

// WithSavedShows is c with f as the data folder's library.yaml's shows, read
// as read, and nothing else changed: the shows a show command publishes,
// without a reload.
func (c *Config) WithSavedShows(f ShowsFile, read []byte) *Config {
	out := *c
	out.SavedShows, out.SavedShowsRead, out.SavedShowsErr = f, read, nil
	return &out
}
