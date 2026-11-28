// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package describe manages saved look descriptions (descriptions.json) and
// resolves each look's description, tags, main settings, and travel kind.
package describe

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"slices"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

// File is where looks.describe saves, in the data folder. It is a new file,
// so presets.saved.yaml, which the old program reads, keeps its schema.
const File = "descriptions.json"

const schemaVersion = 1

type fileDoc struct {
	Schema int                        `json:"schema"`
	Looks  map[string]config.Describe `json:"looks"`
}

// Store holds the looks' descriptions saved here, by look id, as File was
// last read (at the start and at each reload, under the data gate) or
// written (looks.describe, under the same gate). Readers load the published
// document and never wait (the build's decision 25).
type Store struct {
	cur atomic.Pointer[doc]
}

type doc struct {
	looks map[string]config.Describe
	read  []byte
	err   error
}

// All returns the saved descriptions (not to be changed).
func (d *Store) All() map[string]config.Describe {
	if cur := d.cur.Load(); cur != nil {
		return cur.looks
	}
	return nil
}

// Load reads File, with the data gate held, and publishes it. A missing file
// is an empty one. A file that can't be read, isn't JSON or has another
// schema describes nothing and is published with its error: no describe
// writes over it until it is fixed and the config reloaded.
func (d *Store) Load(h app.Held) {
	cur := &doc{looks: map[string]config.Describe{}}
	b, err := h.Read(File)
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		cur.read, cur.err = []byte{}, err
	default:
		cur.read = b
		var f fileDoc
		switch err := json.Unmarshal(b, &f); {
		case err != nil:
			cur.err = err
		case f.Schema != schemaVersion:
			cur.err = fmt.Errorf("schema %d, want %d", f.Schema, schemaVersion)
		case f.Looks != nil:
			cur.looks = f.Looks
		}
	}
	if cur.err != nil {
		cur.looks = map[string]config.Describe{}
	}
	d.cur.Store(cur)
}

// ErrUnreadable is a describe refused because the file does not load.
var ErrUnreadable = errors.New(File + " doesn't load")

// Set saves id's description (nil removes it), with the data gate held, at
// the deadline (last) or not at all, and publishes it. A file that does
// not load, or changed on disk since it was read, is not written over.
// after is what could not be done once it was replaced.
func (d *Store) Set(h app.Held, id string, to *config.Describe, last func() error) (after, err error) {
	cur := d.cur.Load()
	if cur.err != nil {
		return nil, fmt.Errorf("%w (%v), so it wasn't written over", ErrUnreadable, cur.err)
	}
	next := maps.Clone(cur.looks)
	if next == nil {
		next = map[string]config.Describe{}
	}
	if to == nil {
		delete(next, id)
	} else {
		next[id] = *to
	}
	b, err := json.MarshalIndent(fileDoc{Schema: schemaVersion, Looks: next}, "", "  ")
	if err != nil {
		return nil, err
	}
	data := append(b, '\n')
	return h.Keep(File, cur.read, data, last, func() {
		d.cur.Store(&doc{looks: next, read: data})
	}, nil)
}

// About describes one look. l is the look as the engine resolves it (its
// pattern, settings and common settings; nil when it does not resolve),
// name its name, travel the name of the travel it names ("" for its
// place's own) and kind the kind of the travel it moves along. given are
// the descriptions set for it, most binding first.
func About(l *render.Layer, name, travel, kind string, given ...*config.Describe) wire.About {
	look := lookdesc.Look{Name: name, TravelKind: kind}
	look.Travel = travel
	if l != nil {
		look.Def, look.Values, look.Common = l.Def, l.Params, l.Common
	} else {
		look.Common = render.Common{Blend: render.BlendOver, Opacity: 1}
	}
	d := lookdesc.Derive(look)
	out := wire.About{Line: d.Line, Tags: d.Tags, Main: d.Main, TravelKind: kind, Moves: d.Moves}
	if out.TravelKind == "" {
		out.TravelKind = config.KindLocal
	}
	if l != nil && l.Def.Extra != nil {
		out.TravelKind = "show"
	}
	st := lookdesc.ReadSeeThrough(look.Def, look.Values, look.Common)
	out.SeeThrough = wire.SeeThrough{Mode: st.Mode, Amount: st.Amount, Gaps: st.Gaps}
	var line, tags, main bool
	for _, g := range given {
		if g == nil {
			continue
		}
		if g.Line != "" && !line {
			out.Line, line, out.Described = g.Line, true, true
		}
		if len(g.Tags) > 0 && !tags {
			out.Tags, tags, out.Described = slices.Clone(g.Tags), true, true
		}
		if len(g.Main) > 0 && !main {
			var m []string
			for _, s := range g.Main {
				if look.Def == nil {
					break
				}
				if _, ok := look.Def.Param(s); ok && !slices.Contains(m, s) && len(m) < lookdesc.MaxMain {
					m = append(m, s)
				}
			}
			if len(m) > 0 {
				out.Main, main, out.Described = m, true, true
			}
		}
	}
	return out
}

// TravelOf is the travel a look names and the kind of the travel it moves
// along: the one it names (by id or inline), else its place's (the
// engine's choice, Engine.Mapping).
func TravelOf(v app.View, l *render.Layer, sl *stack.Layer) (named, kind string) {
	if l != nil {
		switch c := l.Common; {
		case c.Inline != nil:
			if c.Inline.Flow != nil {
				return "", config.KindFlow
			}
			return "", c.Inline.Mapping.Kind
		case c.Mapping != "":
			named = c.Mapping
		}
	}
	id := named
	if id == "" {
		id = v.Engine.Mapping(sl)
	}
	if mp, ok := v.Mappings.Get(id); ok {
		kind = mp.Kind
	}
	return named, kind
}
