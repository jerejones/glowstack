// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"slices"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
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

// descriptions are the looks' descriptions saved here, by look id, as
// descriptionsFile was last read (at the start and at each reload, under
// the data gate) or written (looks.describe, under the same gate). Readers
// load the published document and never wait (the build's decision 25).
type descriptions struct {
	cur atomic.Pointer[describedDoc]
}

// describedDoc is descriptionsFile as published: the descriptions, the
// bytes they were read from (nil: there was no file), which a write
// compares with the file on disk (decision 16), and why it does not load
// (nil when it does): a file that can't be read, isn't JSON or has another
// schema describes nothing, is kept as it is and is never written over
// until it is fixed and the config reloaded.
type describedDoc struct {
	looks map[string]config.Describe
	read  []byte
	err   error
}

// all returns the saved descriptions (not to be changed).
func (d *descriptions) all() map[string]config.Describe {
	if doc := d.cur.Load(); doc != nil {
		return doc.looks
	}
	return nil
}

// load reads descriptionsFile, with the data gate held, and publishes it.
// A missing file is an empty one. A file that can't be read, isn't JSON
// or has another schema describes nothing and is published with its error:
// no describe writes over it until it is fixed and the config reloaded.
func (d *descriptions) load(h app.Held) {
	doc := &describedDoc{looks: map[string]config.Describe{}}
	b, err := h.Read(descriptionsFile)
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		doc.read, doc.err = []byte{}, err
	default:
		doc.read = b
		var f descriptionsDoc
		switch err := json.Unmarshal(b, &f); {
		case err != nil:
			doc.err = err
		case f.Schema != descriptionsSchema:
			doc.err = fmt.Errorf("schema %d, want %d", f.Schema, descriptionsSchema)
		case f.Looks != nil:
			doc.looks = f.Looks
		}
	}
	if doc.err != nil {
		doc.looks = map[string]config.Describe{}
	}
	d.cur.Store(doc)
}

// errDescriptionsUnreadable is a describe refused because the file does
// not load.
var errDescriptionsUnreadable = errors.New(descriptionsFile + " doesn't load")

// set saves id's description (nil removes it), with the data gate held, at
// the deadline (last) or not at all, and publishes it. A file that does
// not load, or changed on disk since it was read, is not written over.
// after is what could not be done once it was replaced.
func (d *descriptions) set(h app.Held, id string, to *config.Describe, last func() error) (after, err error) {
	cur := d.cur.Load()
	if cur.err != nil {
		return nil, fmt.Errorf("%w (%v), so it wasn't written over", errDescriptionsUnreadable, cur.err)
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
	b, err := json.MarshalIndent(descriptionsDoc{Schema: descriptionsSchema, Looks: next}, "", "  ")
	if err != nil {
		return nil, err
	}
	data := append(b, '\n')
	return h.Keep(descriptionsFile, cur.read, data, last, func() {
		d.cur.Store(&describedDoc{looks: next, read: data})
	}, nil)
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
		name = cmp.Or(p.Name, names.Humanize(p.ID))
	} else if shows := cfg.ShowsInEffect(); slices.ContainsFunc(shows, func(s config.Show) bool { return s.ID == c.Look }) {
		i := slices.IndexFunc(shows, func(s config.Show) bool { return s.ID == c.Look })
		name = cmp.Or(shows[i].Name, names.Humanize(c.Look))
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
	// Saved under the data gate the command holds, at its deadline or not
	// at all; no house lock is taken (the build's decision 25).
	// The screens are told when the command is published (finalize marks
	// every topic), after the gate is let go: nothing is told inside it.
	after, err := x.u.described.set(x.held, c.Look, to, x.guard)
	switch {
	case errors.Is(err, errTooLate):
		return CommandReply{}, &errLateAtChange
	case errors.Is(err, errDescriptionsUnreadable):
		return CommandReply{}, &ErrorDetail{Code: "descriptions_unreadable", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed.",
			Fix: "Fix " + descriptionsFile + " in the data folder, then reload the config."}
	case errors.Is(err, app.ErrKeptChanged):
		return CommandReply{}, &ErrorDetail{Code: "descriptions_changed", Text: "That couldn't be saved (" + descriptionsFile + " changed on disk since Glowstack read it), so nothing changed.",
			Fix: "Reload the config to read it again, then try again."}
	case err != nil:
		return CommandReply{}, &ErrorDetail{Code: "not_saved", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed."}
	}
	if after != nil {
		x.savedNote = strings.ReplaceAll(after.Error(), "\n", "; ")
		x.u.log.Warn(descriptionsFile+" was replaced, but not all of it was kept safe", "problem", after)
	}
	text := x.by.Name() + " described " + name
	if to == nil {
		text = x.by.Name() + " put " + name + "'s description back to what Glowstack makes of it"
	}
	return CommandReply{IDs: []string{c.Look}, Text: text}, nil
}
