// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// Looks describe themselves (slice E2; decisions E2.1 to E2.4 in
// docs/architecture.md). Every look, in the library and on the house, has
// a line, tags, a travel kind, at most three main settings and a
// See-through reading. Each of the line, the tags and the main settings
// comes from the first of: what looks.describe saved in the data folder
// (descriptionsFile), the config's `describe`, and what internal/describe
// works out from the look.

// descriptionsFile is where looks.describe saves, in the data folder. It
// is a new file, so presets.saved.yaml, which the old program reads,
// keeps its schema.
const descriptionsFile = "descriptions.json"

// descriptionsSchema is descriptionsFile's schema number.
const descriptionsSchema = 1

// descriptionsDoc is descriptionsFile's content.
type descriptionsDoc struct {
	Schema int                        `json:"schema"`
	Looks  map[string]config.Describe `json:"looks"`
}

// descriptions are the looks' descriptions saved here, by look id, read
// once and kept; only looks.describe changes the file.
type descriptions struct {
	mu     sync.Mutex
	loaded bool
	looks  map[string]config.Describe
}

// all returns the saved descriptions (not to be changed).
func (d *descriptions) all(store storage.Store) map[string]config.Describe {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.loaded {
		d.loaded = true
		d.looks = map[string]config.Describe{}
		// A file that is missing or does not read describes nothing: the
		// looks are described as if it were absent until it is fixed, or a
		// describe replaces it.
		if b, err := store.Read(descriptionsFile); err == nil {
			var doc descriptionsDoc
			if json.Unmarshal(b, &doc) == nil && doc.Looks != nil {
				d.looks = doc.Looks
			}
		}
	}
	return d.looks
}

// set saves id's description (nil removes it) and returns the one it had.
func (d *descriptions) set(store storage.Store, id string, to *config.Describe) (was *config.Describe, err error) {
	cur := d.all(store)
	d.mu.Lock()
	defer d.mu.Unlock()
	next := make(map[string]config.Describe, len(cur)+1)
	for k, v := range cur {
		next[k] = v
	}
	if old, ok := cur[id]; ok {
		was = &old
	}
	if to == nil {
		delete(next, id)
	} else {
		next[id] = *to
	}
	b, err := json.MarshalIndent(descriptionsDoc{Schema: descriptionsSchema, Looks: next}, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := store.Write(descriptionsFile, append(b, '\n')); err != nil {
		return nil, err
	}
	d.looks = next
	return was, nil
}

// about describes one look. l is the look as the engine resolves it (its
// pattern, settings and common settings; nil when it does not resolve),
// name its name, travel the name of the travel it names ("" for its
// place's own, travelWord) and
// kind the kind of the travel it moves along. given are the descriptions
// set for it, most binding first.
func about(l *render.Layer, name, travel, kind string, given ...*config.Describe) About {
	look := lookdesc.Look{Name: name, TravelKind: kind}
	look.Travel = travel
	if l != nil {
		look.Def, look.Values, look.Common = l.Def, l.Params, l.Common
	} else {
		look.Common = render.Common{Blend: render.BlendOver, Opacity: 1}
	}
	d := lookdesc.Derive(look)
	out := About{Line: d.Line, Tags: d.Tags, Main: d.Main, TravelKind: kind, Moves: d.Moves}
	if out.TravelKind == "" {
		out.TravelKind = config.KindLocal
	}
	if l != nil && l.Def.Extra != nil {
		out.TravelKind = "show"
	}
	st := lookdesc.ReadSeeThrough(look.Def, look.Values, look.Common)
	out.SeeThrough = SeeThrough{Mode: st.Mode, Amount: st.Amount, Gaps: st.Gaps}
	// What is given replaces what was worked out, part by part, the first
	// that sets a part winning.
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
			// Only the pattern's own settings, at most three.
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

// travelWord is the travel id as a sentence names it: the name given it
// here, else its id in words; "" for none.
func travelWord(cfg *config.Config, id string) string {
	if id == "" {
		return ""
	}
	return travelName(cfg, id)
}

// travelOf is the travel a look names and the kind of the travel it moves
// along: the one it names (by id or inline), else its place's (the
// engine's choice, Engine.Mapping).
func travelOf(v app.View, l *render.Layer, sl *stack.Layer) (named, kind string) {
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

// lookDescribe is looks.describe: save how a look or a show is described,
// in the data folder. It changes no light and nothing on the house.
func lookDescribe(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LooksDescribe)
	x.noUndo = true
	cfg := x.u.app.Current().Config
	name := ""
	if p, ok := cfg.Preset(c.Look); ok {
		name = cmpOr(p.Name, names.Humanize(p.ID))
	} else if shows := cfg.ShowsInEffect(); slices.ContainsFunc(shows, func(s config.Show) bool { return s.ID == c.Look }) {
		i := slices.IndexFunc(shows, func(s config.Show) bool { return s.ID == c.Look })
		name = cmpOr(shows[i].Name, names.Humanize(c.Look))
	} else {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no look " + c.Look + "."}
	}
	var to *config.Describe
	if c.Line != nil || c.Tags != nil || c.Main != nil {
		to = &config.Describe{Tags: c.Tags, Main: c.Main}
		if c.Line != nil {
			to.Line = strings.TrimSpace(*c.Line)
		}
		if len(to.Main) > lookdesc.MaxMain {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A look has at most %d main settings.", lookdesc.MaxMain)}
		}
		for _, t := range to.Tags {
			if strings.TrimSpace(t) == "" {
				return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A tag can't be empty."}
			}
		}
	}
	// Saved when the house transaction commits (run.write), so a command
	// refused late saves nothing.
	x.write = func() (func(), error) {
		was, err := x.u.described.set(x.u.app.Store, c.Look, to)
		if err != nil {
			return nil, err
		}
		x.u.hub.mark(topicLooks, topicHouse)
		return func() { _, _ = x.u.described.set(x.u.app.Store, c.Look, was) }, nil
	}
	text := x.by.Name() + " described " + name
	if to == nil {
		text = x.by.Name() + " put " + name + "'s description back to what Glowstack makes of it"
	}
	return CommandReply{IDs: []string{c.Look}, Text: text}, nil
}
