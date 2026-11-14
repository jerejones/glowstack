// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Draft shows (slice E9a; decision 32; decision E9a.1 in
// docs/architecture.md). A draft is this session's changes to one show,
// kept in a map by the show's id, with one more key, ":new", for the
// session's one new show not yet saved. Nothing opens or closes one: the
// first change to a show makes its draft (draftFor), a copy of the
// library's show with the change applied, as one staged state, replacing
// nothing; it ends only by show.discard, the session's end or a restart.
// Looking at a show sends nothing: the saved shows are published with
// their cues and acts (the shows topic), each with a key made from its
// place in the show that the draft keeps, so the cue a change began on is
// the same before and after the draft exists.
//
// The session's editing (drafts and the editor's one undo list, across
// every show) is an immutable value, replaced whole, as a try-on is: a
// command builds the next one, with every check made, and stages it
// (run.also), so it is put in place at the commit, after the deadline is
// checked, or not at all. The show commands are private (E-private): they
// run under their session's lock, not the house's. The house is
// never changed, and no show command but show.save and show.put_on is a
// step of the screen's own undo.
//
// Every show is drawn and checked as this session has it (asHad): the
// library's shows with this session's drafts in their place, so a change
// to a show inside another shows wherever it is used, in this session at
// once and for everyone once saved.

// newShow is the key of the session's one new show. No saved show's id
// can be it: an id begins with a letter or a digit (app.presetID), so a
// show called "new" in the config or saved here is a saved show like any
// other (WP19b review 1, M9).
const newShow = ":new"

// draftID is the id a new show is drawn under until it is saved: no saved
// show or pattern can have it (a colon is not allowed in one made here).
const draftID = "draft:new"

// maxDrafts is how many shows' drafts a session holds; a change that would
// make one more is refused, making nothing.
const maxDrafts = 16

// maxEditUndo is how many steps the editor's undo list keeps.
const maxEditUndo = 50

// editing is a session's show editing. It is never changed once made.
type editing struct {
	serial uint64                 // its version: every change makes a new one
	drafts map[string]*draftState // by show key: a saved show's id, or newShow
	steps  []editStep             // the editor's undo list, oldest first
}

// editStep is one step of the editor's undo list: show's draft before it
// (nil for none). made says before is the library's show as it was copied
// for the draft's first change: undone, that leaves no draft, unless the
// draft has been saved since (its base moved), when it leaves a draft of
// that copy, changed against what was saved.
type editStep struct {
	show   string
	before *draftState
	made   bool
	text   string
}

// draftState is one show's draft as it stands. It is never changed once
// made.
type draftState struct {
	key     string // a saved show's id, or newShow
	version uint64
	// base is the library's revision of the show (revision) when the
	// draft was made or last saved here, "" for a new show;
	// source is "config", "saved" or "new".
	base, source string
	spec         config.Show // the show as drafted; its ID is effectID(key)
	cues         []string    // each cue's key, with spec.Cues
	acts         []string    // each act's key, with spec.Acts
}

// draftSerials numbers every version of every draft, editSerials every
// version of every session's editing, and partKeys every key of a cue or
// act added to a draft, for the whole of one start of the server: they
// only go up, so a version or a key a screen names is never given again
// (decision 19; WP19 review 1, R1).
var draftSerials, editSerials, partKeys, draftRevisions atomic.Uint64

// newPartKey is a new cue's ("c") or act's ("a") key.
func newPartKey(kind string) string { return kind + strconv.FormatUint(partKeys.Add(1), 10) }

// libraryKeys are the keys of saved show key's cues ("cue-1.<rev>", …)
// and acts ("act-1.<rev>", …) as lib publishes it: made from their places
// and the whole of the document's revision, so the same for every
// publication of the same revision, never one newPartKey makes, and never
// one another revision publishes (but for a collision of SHA-256). A draft keeps the keys of the revision it was copied
// from, so a key a screen took from another revision finds nothing in it
// and is refused, never rebound to whatever is now at that place (WP19b
// review 1, M3).
func libraryKeys(lib map[string]config.Show, key string) (cues, acts []string) {
	s, rev := lib[key], revision(lib, key) // all of it (WP19b review 2, N1)
	cues = make([]string, len(s.Cues))
	for i := range s.Cues {
		cues[i] = "cue-" + strconv.Itoa(i+1) + "." + rev
	}
	acts = make([]string, len(s.Acts))
	for i := range s.Acts {
		acts[i] = "act-" + strconv.Itoa(i+1) + "." + rev
	}
	return cues, acts
}

// effectID is the id show key is drawn under.
func effectID(key string) string {
	if key == newShow {
		return draftID
	}
	return key
}

// noEditing is a session's editing before it has any: one value, never
// changed, so what is cached by it stays valid (WP19b review 1, S2).
var noEditing = &editing{}

// editingOf is the session's editing; never nil.
func (s *session) editingOf() *editing {
	if ed := s.edit.Load(); ed != nil {
		return ed
	}
	return noEditing
}

// editVersion is the opaque version of the editing a screen is shown.
func editVersion(ed *editing) string { return "e" + strconv.FormatUint(ed.serial, 10) }

// draftVersion is the opaque version of a draft a screen is shown.
func draftVersion(st *draftState) string { return "s" + strconv.FormatUint(st.version, 10) }

// with is ed with key's draft st (nil: none) and step on its undo list
// (when given), the oldest forgotten past maxEditUndo.
func (ed *editing) with(key string, st *draftState, step *editStep) *editing {
	next := &editing{serial: editSerials.Add(1), drafts: maps.Clone(ed.drafts), steps: ed.steps}
	if next.drafts == nil {
		next.drafts = map[string]*draftState{}
	}
	if st == nil {
		delete(next.drafts, key)
	} else {
		next.drafts[key] = st
	}
	if step != nil {
		steps := append(slices.Clone(ed.steps), *step)
		if len(steps) > maxEditUndo {
			steps = steps[len(steps)-maxEditUndo:]
		}
		next.steps = steps
	}
	return next
}

// overlay is every show in effect as ed has them: the library's, each
// this session has a draft of in its draft's place, and its new show
// under draftID.
func overlay(cfg *config.Config, ed *editing) map[string]config.Show {
	all := showsByID(cfg.ShowsInEffect())
	for key, st := range ed.drafts {
		spec := st.spec
		spec.ID = effectID(key)
		all[spec.ID] = spec
	}
	return all
}

// errNoCues is why a show with no cues isn't drawn: a draft may have none
// yet.
var errNoCues = ErrorDetail{Code: "no_cues", Text: "It has no cues yet."}

// asHad is show key built as ed has it (the one place that does): the
// copy a layer plays, with every show inside it as this session has them,
// checked by the engine. It refuses a show there is none of, one with no
// cues (errNoCues), and one that can't be drawn, with the reason. The
// drawer, the seek, what is published and every change's check use it.
func (u *ui) asHad(v app.View, ed *editing, key string) (*stack.ShowCopy, *ErrorDetail) {
	all := overlay(v.Config, ed)
	id := effectID(key)
	spec, ok := all[id]
	if !ok && key == newShow {
		spec, ok = config.Show{ID: id}, true
	}
	switch {
	case !ok:
		return nil, &ErrorDetail{Code: "not_found", Text: "There is no show " + key + "."}
	case len(spec.Cues) == 0:
		return nil, &errNoCues
	}
	closure := effects.ShowClosure(all, id)
	cp := &stack.ShowCopy{Effect: id, Version: effects.ClosureVersion(closure), Shows: closure}
	if _, _, errs := effects.BuildShows(u.app.Effects.Get, closure); len(errs) > 0 {
		return nil, &ErrorDetail{Code: "bad_request", Text: "That can't be drawn: " + strings.TrimPrefix(errs[0].Error(), ":") + "."}
	}
	l := showLayer(cp, u.gens.get(u.app).site.Everything)
	if err := u.privEngine().Check(&l); err != nil {
		return nil, &ErrorDetail{Code: "bad_request", Text: "That can't be drawn: " + err.Error() + "."}
	}
	return cp, nil
}

// showLayer is a layer that plays cp alone on target, as a rehearsal
// draws it.
func showLayer(cp *stack.ShowCopy, target string) stack.Layer {
	return stack.Layer{ID: "rehearsal", Owner: stack.OwnerScreen, Target: target, Effect: cp.Effect, Show: cp,
		Params: map[string]any{"fade_in": "0s", "fade_out": "0s"}}
}

// fromLibrary is a draft of saved show key as the library has it in all:
// a copy, with the keys the shows topic publishes it with.
func fromLibrary(cfg *config.Config, all map[string]config.Show, key string) *draftState {
	s := all[key]
	st := &draftState{key: key, version: draftSerials.Add(1), base: revision(all, key), source: "config", spec: cloneShow(s)}
	if _, mine := cfg.ConfigShow(key); !mine {
		st.source = "saved"
	}
	st.spec.Pos, st.spec.Saved = config.Pos{}, false
	st.cues, st.acts = libraryKeys(all, key)
	return st
}

// drafting is a change's draft, found or made by draftFor.
type drafting struct {
	ed   *editing
	st   *draftState
	made bool   // st is the library's show, copied now: this change makes the draft
	obj  string // the prefix of the draft's values for Seq: "show/<key>/"
}

// showMark is the object a show's discard and save record their seq on
// (decision 32, item 3).
func showMark(key string) string { return "show/" + key }

// skippedBelow answers a change pressed before a discard or save of its
// show: it changes nothing, makes nothing and records nothing.
var skippedBelow = CommandReply{IDs: []string{}, Skipped: true,
	Text: "That was pressed before the show's changes were saved or thrown away, so it wasn't done"}

// draftFor is the one function every change of a show goes through to
// find or make its draft (decision 32): the marks first (a change pressed
// before a discard or save of the show, and arriving after it, is skipped,
// creating nothing); then this session's draft, if it has one; else the
// version the screen showed (base) against the library's (refused
// "changed" if the library has moved, decision 19), then the cap on how
// many drafts a session holds (refused, staging nothing), then a copy of
// the library's show, which the change is applied to and staged with as
// one state (changeDraft). A refusal stages nothing and records no
// ordering state: nothing here records anything.
func (x *run) draftFor(key, base string) (*drafting, *CommandReply, *ErrorDetail) {
	if key == "" {
		return nil, nil, &ErrorDetail{Code: "bad_request", Text: "Say which show this is for (show): its id, or :new for a new show."}
	}
	if x.below(showMark(key)) {
		return nil, &skippedBelow, nil
	}
	ed := x.s.editingOf()
	d := &drafting{ed: ed, obj: "show/" + key + "/"}
	if st := ed.drafts[key]; st != nil {
		d.st = st
		return d, nil, nil
	}
	cfg := x.u.app.Current().Config
	all := showsByID(cfg.ShowsInEffect())
	if key == newShow {
		d.st = &draftState{key: newShow, version: draftSerials.Add(1), source: "new", spec: config.Show{Name: "New show"}}
	} else {
		if _, ok := all[key]; !ok {
			return nil, nil, &ErrorDetail{Code: "not_found", Text: "There is no show " + key + " in the library."}
		}
		switch base {
		case "":
			return nil, nil, &ErrorDetail{Code: "bad_request", Text: "Say which version of the show this is for (base), as the screen showed it."}
		case revision(all, key):
		default:
			return nil, nil, &errDraftChanged
		}
	}
	if len(ed.drafts) >= maxDrafts {
		return nil, nil, &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("This screen already holds its own copies of %d shows, the most it holds, so that wasn't done.", maxDrafts),
			Fix: "Throw away this screen's copy of one of them: a show saved since loses nothing (saving keeps its copy, with its undo)."}
	}
	if key != newShow {
		d.st = fromLibrary(cfg, all, key)
	}
	d.made = true
	return d, nil, nil
}

// errDraftChanged refuses a command that named a version of a show or a
// draft other than the one there is (decision 19).
var errDraftChanged = ErrorDetail{Code: "changed", Text: "The show changed since this screen showed it, so that wasn't done.",
	Fix: "Look at it again, and press again if you still want it."}

// changeDraft stages d's draft with spec in place of its own, as the next
// version, checked as this session would then have it (a show that can
// be drawn, or one with no cues yet), and undo saying what taking the
// change back does: one state, the draft made by the change if it had
// none. It reports a show that can't be drawn.
func (x *run) changeDraft(d *drafting, spec config.Show, cues, acts []string, undo string) *ErrorDetail {
	was := d.st
	next := &draftState{key: was.key, version: draftSerials.Add(1), base: was.base, source: was.source, spec: spec, cues: cues, acts: acts}
	ed := d.ed.with(was.key, next, &editStep{show: was.key, before: was, made: d.made, text: undo})
	if hook := x.u.hooks.privateBuilding.Load(); x.priv && hook != nil {
		(*hook)()
	}
	if _, bad := x.u.asHad(x.u.app.Current(), ed, was.key); bad != nil && bad != &errNoCues {
		return bad
	}
	x.stageEditing(ed)
	return nil
}

// stageEditing puts ed in place as the session's editing at the command's
// commit, with the session's rehearsal built for it now, so the commit
// only swaps finished values in (WP19b review 1, S3). A change of a speed
// is anchored at the moment the command is made. A show command is
// private (E-private): it holds none of the house's locks while it builds,
// and builds with the private engine (privEngine).
func (x *run) stageEditing(ed *editing) {
	s := x.s
	r, next := x.u.slotFor(s, ed, x.renamed)
	u := x.u
	x.also(func() {
		s.edit.Store(ed)
		// Its edit is the newest there is; its config, unless the config
		// was published again since it was built (a reload, a save), when
		// the next read builds it again on both (WP19b review 2, M2).
		if v := u.app.Current(); r != nil && next.cfg == v.Config && next.gen == v.Gen {
			r.state.Store(next)
		}
	})
}

// unsaved reports whether draft st differs from its show as the library
// has it in all (a new show always does).
func unsaved(all map[string]config.Show, st *draftState) bool {
	if st.key == newShow {
		return true
	}
	saved, ok := all[st.key]
	return !ok || showHash(withID(st.spec, st.key)) != showHash(withID(saved, st.key))
}

// withID is s with id as its id, for comparing a draft with its show.
func withID(s config.Show, id string) config.Show {
	s.ID = id
	return s
}

// secs reads a show's duration ("12 s"); "" is 0.
func secs(s string) float64 {
	if s == "" {
		return 0
	}
	d, err := units.ParseDuration(s)
	if err != nil {
		return 0
	}
	return d.Seconds()
}

// durText writes seconds as a show's duration; 0 is "" (unset).
func durText(sec float64) string {
	if sec == 0 {
		return ""
	}
	return strconv.FormatFloat(sec, 'g', -1, 64) + " s"
}

// maxShowTime is the longest time a show's command takes: a day.
const maxShowTime = 24 * 3600

// checkTime refuses a time that isn't one.
func checkTime(what string, v float64) *ErrorDetail {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > maxShowTime {
		return &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("%s is %v seconds; it can be 0 to %d.", what, v, maxShowTime)}
	}
	return nil
}

// reservedCueNames are the show's own settings, which a cue can't be named.
var reservedCueNames = []string{"length", "loop", "rate", "background", "overlay", "hold"}

// cueName checks a cue's name among the draft's others (except, the cue it
// renames).
func cueName(spec config.Show, name string, except int) *ErrorDetail {
	if name == "" || len([]rune(name)) > maxLookName || strings.Contains(name, ".") {
		return &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A cue's name is 1 to %d characters, with no dot.", maxLookName)}
	}
	if slices.Contains(reservedCueNames, name) {
		return &ErrorDetail{Code: "bad_request", Text: "A cue can't be called " + name + ": it is one of the show's own settings."}
	}
	for i, c := range spec.Cues {
		if i != except && cmpOr(c.Name, c.Effect) == name {
			return &ErrorDetail{Code: "name_taken", Text: "There is already a cue called " + name + " in this show."}
		}
	}
	return nil
}

// maxCueNameTries bounds the search for a free cue name: base, then
// base-2 up to this.
const maxCueNameTries = 999

// newCueName is a name for a cue of base (a look's or pattern's id) that
// no cue of spec has: the id made a name, cut to leave room for a number,
// then the first of base, base-2, base-3, … that is free. The search is
// bounded; past it the name is refused with the reason (WP19 review 1,
// R5).
func newCueName(spec config.Show, base string) (string, *ErrorDetail) {
	base = strings.Trim(idWord.ReplaceAllString(strings.ToLower(base), "-"), "-")
	if base == "" || slices.Contains(reservedCueNames, base) {
		base = "cue"
	}
	room := maxLookName - len("-"+strconv.Itoa(maxCueNameTries))
	if len(base) > room {
		base = strings.Trim(base[:room], "-")
	}
	for n := 1; n <= maxCueNameTries; n++ {
		name := base
		if n > 1 {
			name = base + "-" + strconv.Itoa(n)
		}
		if cueName(spec, name, -1) == nil {
			return name, nil
		}
	}
	return "", &ErrorDetail{Code: "name_taken", Text: fmt.Sprintf("There are already %d cues called %s in this show.", maxCueNameTries, base),
		Fix: "Give the cue a name of its own."}
}

// cloneShow is a copy of s that can be changed without changing s.
func cloneShow(s config.Show) config.Show {
	s.Acts = slices.Clone(s.Acts)
	s.Cues = slices.Clone(s.Cues)
	for i := range s.Cues {
		s.Cues[i].Params = maps.Clone(s.Cues[i].Params)
	}
	if s.Hold != nil {
		h := *s.Hold
		s.Hold = &h
	}
	if s.Speed != nil {
		v := *s.Speed
		s.Speed = &v
	}
	return s
}

// showSet is show.set: the show's own settings.
func showSet(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowSet)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	spec := cloneShow(st.spec)
	var said []string
	if c.Name != nil && x.inOrder(d.obj+"name") {
		name := strings.TrimSpace(*c.Name)
		if name == "" || len([]rune(name)) > maxLookName {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A show's name is 1 to %d characters.", maxLookName)}
		}
		spec.Name = name
		said = append(said, "its name")
	}
	if c.Length != nil && x.inOrder(d.obj+"length") {
		if bad := checkTime("The length", *c.Length); bad != nil {
			return CommandReply{}, bad
		}
		spec.Length = durText(*c.Length)
		said = append(said, "its length")
	}
	loop := c.Loop != nil && x.inOrder(d.obj+"loop")
	if loop {
		spec.Loop = *c.Loop
		said = append(said, "what it does at its end")
	}
	if c.Hold != nil && x.inOrder(d.obj+"hold") {
		h := *c.Hold
		spec.Hold = &h
		if h {
			spec.Hold = nil
		}
		said = append(said, "what it does at its end")
	}
	if c.Speed != nil && x.inOrder(d.obj+"speed") {
		if s := *c.Speed; math.IsNaN(s) || s < 0 || s > 100 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A show's speed is 0 to 100."}
		}
		sp := *c.Speed
		spec.Speed = &sp
		if sp == 1 {
			spec.Speed = nil
		}
		said = append(said, "its speed")
	}
	if len(said) == 0 {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
	}
	if bad := x.changeDraft(d, spec, st.cues, st.acts, "Put back "+joinAnd(uniq(said))); bad != nil {
		return CommandReply{}, bad
	}
	if loop {
		// A rehearsal of the show takes its new setting; rehearse can say
		// otherwise again.
		on, s, key := *c.Loop, x.s, st.key
		x.also(func() {
			if r := s.rehearsal.Load(); r != nil && r.show == key {
				r.loop.Store(on)
			}
		})
	}
	return CommandReply{IDs: []string{}, Text: "Changed " + joinAnd(uniq(said))}, nil
}

// cueOf is the index of cue key in st, or a refusal.
func cueOf(st *draftState, key string) (int, *ErrorDetail) {
	i := slices.Index(st.cues, key)
	if i < 0 {
		return -1, &ErrorDetail{Code: "not_found", Text: "That cue isn't in this show any more."}
	}
	return i, nil
}

// cueWords names a cue.
func cueWords(c config.ShowCue) string { return cmpOr(c.Name, c.Effect) }

// splitLook is a saved look's settings as a cue holds them: its pattern's
// own, and what a cue keeps of the rest (its travel, direction, blend and
// opacity); the others (brightness, fades) are a layer's, not a cue's.
func splitLook(c *config.ShowCue, params map[string]any) {
	common, own := render.SplitParams(params)
	c.Params = own
	if m, ok := common[render.ParamMapping]; ok {
		c.Mapping = m
	}
	if b, ok := common[render.ParamBlend].(string); ok {
		c.Blend = b
	}
	if r, ok := common["reverse"].(bool); ok {
		c.Reverse = r
	}
	if o, ok := common["opacity"].(float64); ok {
		c.Opacity = &o
	}
}

// containsShow reports whether show id, as the library has it, contains
// show inner at any depth (or is it).
func containsShow(all map[string]config.Show, id, inner string) bool {
	if id == inner {
		return true
	}
	for _, s := range effects.ShowClosure(all, id) {
		if s.ID == inner {
			return true
		}
	}
	return false
}

// checkPlace checks a cue's place: "" (the show's whole place) or an area.
func (x *run) cuePlace(place string) *ErrorDetail {
	if place == "" {
		return nil
	}
	if _, ok := x.u.app.Current().Layout.Area(place); !ok {
		return &ErrorDetail{Code: "not_found", Text: "There is no place " + place + " a cue can be on.",
			Fix: "A cue is on one place of the config's; a group made here is several."}
	}
	return nil
}

// showCueAdd is show.cue.add.
func showCueAdd(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowCueAdd)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	u := x.u
	cfg := u.app.Current().Config
	var cue config.ShowCue
	switch {
	case (c.Look == "") == (c.Pattern == ""):
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A cue is a saved look (look) or a pattern (pattern)."}
	case c.Look != "":
		p, ok := cfg.Preset(c.Look)
		if !ok {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no look " + c.Look + "."}
		}
		cue.Effect = p.Effect
		splitLook(&cue, maps.Clone(p.Params))
	default:
		if _, ok := u.app.Effects.Get(c.Pattern); !ok {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no pattern " + c.Pattern + "."}
		}
		cue.Effect = c.Pattern
	}
	// Loops of shows are refused against the shows as this session has
	// them: the new cue's show must not contain this one at any depth.
	all := overlay(cfg, d.ed)
	if _, isShow := all[cue.Effect]; isShow && containsShow(all, cue.Effect, effectID(st.key)) {
		return CommandReply{}, &ErrorDetail{Code: "contains", Text: "It contains this show, so it can't go inside it."}
	}
	for _, t := range []struct {
		what string
		v    float64
	}{{"The start", c.At}, {"The length", c.For}, {"The fade in", c.FadeIn}, {"The fade out", c.FadeOut}} {
		if bad := checkTime(t.what, t.v); bad != nil {
			return CommandReply{}, bad
		}
	}
	if bad := x.cuePlace(c.Place); bad != nil {
		return CommandReply{}, bad
	}
	spec := cloneShow(st.spec)
	name := strings.TrimSpace(c.Name)
	if name == "" {
		base := cue.Effect
		if c.Look != "" {
			base = c.Look
		}
		var bad *ErrorDetail
		if name, bad = newCueName(spec, base); bad != nil {
			return CommandReply{}, bad
		}
	} else if bad := cueName(spec, name, -1); bad != nil {
		return CommandReply{}, bad
	}
	cue.Name, cue.Target = name, c.Place
	cue.At, cue.For, cue.FadeIn, cue.FadeOut = durText(c.At), durText(c.For), durText(c.FadeIn), durText(c.FadeOut)
	if cue.Params == nil && len(c.Settings) > 0 {
		cue.Params = map[string]any{}
	}
	for k, v := range c.Settings {
		if v == nil {
			delete(cue.Params, k)
		} else {
			cue.Params[k] = v
		}
	}
	at := len(spec.Cues)
	if c.Before != "" {
		i, bad := cueOf(st, c.Before)
		if bad != nil {
			return CommandReply{}, bad
		}
		at = i
	}
	key := newPartKey("c")
	spec.Cues = slices.Insert(spec.Cues, at, cue)
	cues := slices.Insert(slices.Clone(st.cues), at, key)
	if bad := x.changeDraft(d, spec, cues, st.acts, "Take "+name+" out"); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Item: key, Text: "Added " + name}, nil
}

// showCueChange is show.cue.change.
func showCueChange(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowCueChange)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	i, bad := cueOf(st, c.Cue)
	if bad != nil {
		return CommandReply{}, bad
	}
	spec := cloneShow(st.spec)
	cue := &spec.Cues[i]
	was := cueWords(*cue)
	obj := d.obj + "cue/" + c.Cue + "/"
	changed := false
	setTime := func(what, field string, v *float64, dst *string) *ErrorDetail {
		if v == nil || !x.inOrder(obj+field) {
			return nil
		}
		if bad := checkTime(what, *v); bad != nil {
			return bad
		}
		*dst, changed = durText(*v), true
		return nil
	}
	for _, f := range []struct {
		what, field string
		v           *float64
		dst         *string
	}{{"The start", "at", c.At, &cue.At}, {"The length", "for", c.For, &cue.For},
		{"The fade in", "fade_in", c.FadeIn, &cue.FadeIn}, {"The fade out", "fade_out", c.FadeOut, &cue.FadeOut}} {
		if bad := setTime(f.what, f.field, f.v, f.dst); bad != nil {
			return CommandReply{}, bad
		}
	}
	if c.Name != nil && x.inOrder(obj+"name") {
		name := strings.TrimSpace(*c.Name)
		if bad := cueName(spec, name, i); bad != nil {
			return CommandReply{}, bad
		}
		// Its settings are kept under its name: the anchors of its speeds
		// go with it.
		cue.Name, changed = name, true
	}
	if c.Place != nil && x.inOrder(obj+"place") {
		if bad := x.cuePlace(*c.Place); bad != nil {
			return CommandReply{}, bad
		}
		cue.Target, changed = *c.Place, true
	}
	if c.Travel != nil && x.inOrder(obj+"travel") {
		if *c.Travel == "" {
			cue.Mapping = nil
		} else {
			cue.Mapping = *c.Travel
		}
		changed = true
	}
	if c.Blend != nil && x.inOrder(obj+"blend") {
		blend := *c.Blend
		if blend != "" && !slices.Contains([]string{"over", "replace", "add", "max", "multiply"}, blend) {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A cue's blend is over, replace, add, max or multiply."}
		}
		cue.Blend, changed = blend, true
	}
	if c.Opacity != nil && x.inOrder(obj+"opacity") {
		if o := *c.Opacity; math.IsNaN(o) || o < 0 || o > 1 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A cue's opacity is 0 to 1."}
		}
		o := *c.Opacity
		cue.Opacity, changed = &o, true
		if o == 1 {
			cue.Opacity = nil
		}
	}
	if c.Brightness != nil && x.inOrder(obj+"brightness") {
		if b := *c.Brightness; math.IsNaN(b) || b < 0 || b > 1 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A cue's brightness is 0 to 1."}
		}
		b := *c.Brightness
		cue.Brightness, changed = &b, true
		if b == 1 {
			cue.Brightness = nil // full, as a cue without it: the file stays as it was
		}
	}
	if c.Reverse != nil && x.inOrder(obj+"reverse") {
		cue.Reverse, changed = *c.Reverse, true
	}
	for k, v := range c.Settings {
		if !x.inOrder(obj + "settings/" + k) {
			continue
		}
		if cue.Params == nil {
			cue.Params = map[string]any{}
		}
		if v == nil {
			delete(cue.Params, k)
		} else {
			cue.Params[k] = v
		}
		changed = true
	}
	if !changed {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
	}
	if cue.Name != "" && cue.Name != was {
		// A rehearsal of the show keeps its anchors by the cue's name:
		// carried to the new one as it is drawn again.
		x.renamed = &[3]string{st.key, was, cue.Name}
	}
	if bad := x.changeDraft(d, spec, st.cues, st.acts, "Put "+was+" back as it was"); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Item: c.Cue, Text: "Changed " + cueWords(*cue)}, nil
}

// showCueMove is show.cue.move: a cue goes under another, or on top.
func showCueMove(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowCueMove)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	i, bad := cueOf(st, c.Cue)
	if bad != nil {
		return CommandReply{}, bad
	}
	if c.Before == c.Cue {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
	}
	// The cues' order is one value of the show's, ordered by seq as its
	// settings are: a move pressed before one already made, of any cue,
	// is skipped (WP19b review 1, M8). Acts have no order of their own to
	// move: they are kept in order of their start, which is a setting.
	if !x.inOrder(d.obj + "cues/order") {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "That was pressed before another move of the cues, so it wasn't done"}, nil
	}
	spec := cloneShow(st.spec)
	cue := spec.Cues[i]
	cues := slices.Clone(st.cues)
	spec.Cues = slices.Delete(spec.Cues, i, i+1)
	cues = slices.Delete(cues, i, i+1)
	at := len(cues)
	if c.Before != "" {
		at = slices.Index(cues, c.Before)
		if at < 0 {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "The cue to put it under isn't in this show any more."}
		}
	}
	spec.Cues = slices.Insert(spec.Cues, at, cue)
	cues = slices.Insert(cues, at, c.Cue)
	if slices.Equal(cues, st.cues) {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
	}
	if bad := x.changeDraft(d, spec, cues, st.acts, "Put "+cueWords(cue)+" back where it was"); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Item: c.Cue, Text: "Moved " + cueWords(cue)}, nil
}

// showPartRemove is show.cue.remove and show.act.remove.
func showPartRemove(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowPart)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	if (c.Cue == "") == (c.Act == "") {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Take out one cue (cue) or one act (act)."}
	}
	spec := cloneShow(st.spec)
	if c.Cue != "" {
		i, bad := cueOf(st, c.Cue)
		if bad != nil {
			return CommandReply{}, bad
		}
		name := cueWords(spec.Cues[i])
		spec.Cues = slices.Delete(spec.Cues, i, i+1)
		if bad := x.changeDraft(d, spec, slices.Delete(slices.Clone(st.cues), i, i+1), st.acts, "Put "+name+" back"); bad != nil {
			return CommandReply{}, bad
		}
		return CommandReply{IDs: []string{}, Item: c.Cue, Text: "Took " + name + " out"}, nil
	}
	i := slices.Index(st.acts, c.Act)
	if i < 0 {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "That act isn't in this show any more."}
	}
	name := spec.Acts[i].Name
	spec.Acts = slices.Delete(spec.Acts, i, i+1)
	if bad := x.changeDraft(d, spec, st.cues, slices.Delete(slices.Clone(st.acts), i, i+1), "Put the act "+name+" back"); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Item: c.Act, Text: "Took the act " + name + " out"}, nil
}

// actName checks an act's name among the draft's others.
func actName(spec config.Show, name string, except int) *ErrorDetail {
	if name == "" || len([]rune(name)) > maxLookName {
		return &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("An act's name is 1 to %d characters.", maxLookName)}
	}
	for i, a := range spec.Acts {
		if i != except && a.Name == name {
			return &ErrorDetail{Code: "name_taken", Text: "There is already an act called " + name + " in this show."}
		}
	}
	return nil
}

// sortActs puts acts (and their keys) in order of their start.
func sortActs(acts []config.ShowAct, keys []string) {
	idx := make([]int, len(acts))
	for i := range idx {
		idx[i] = i
	}
	slices.SortStableFunc(idx, func(a, b int) int {
		x, y := secs(acts[a].At), secs(acts[b].At)
		switch {
		case x < y:
			return -1
		case x > y:
			return 1
		}
		return 0
	})
	ca, ck := slices.Clone(acts), slices.Clone(keys)
	for i, j := range idx {
		acts[i], keys[i] = ca[j], ck[j]
	}
}

// showActAdd is show.act.add.
func showActAdd(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowActAdd)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	spec := cloneShow(st.spec)
	name := strings.TrimSpace(c.Name)
	if bad := actName(spec, name, -1); bad != nil {
		return CommandReply{}, bad
	}
	if bad := checkTime("The start", c.At); bad != nil {
		return CommandReply{}, bad
	}
	if bad := checkTime("The length", c.For); bad != nil {
		return CommandReply{}, bad
	}
	key := newPartKey("a")
	spec.Acts = append(spec.Acts, config.ShowAct{Name: name, At: durText(c.At), For: durText(c.For)})
	acts := append(slices.Clone(st.acts), key)
	sortActs(spec.Acts, acts)
	if bad := x.changeDraft(d, spec, st.cues, acts, "Take the act "+name+" out"); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Item: key, Text: "Added the act " + name}, nil
}

// showActChange is show.act.change.
func showActChange(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowActChange)
	d, skip, bad := x.draftFor(c.Show, c.Base)
	if bad != nil || skip != nil {
		return orSkip(skip), bad
	}
	st := d.st
	i := slices.Index(st.acts, c.Act)
	if i < 0 {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "That act isn't in this show any more."}
	}
	spec := cloneShow(st.spec)
	act := &spec.Acts[i]
	was := act.Name
	obj := d.obj + "act/" + c.Act + "/"
	changed := false
	if c.Name != nil && x.inOrder(obj+"name") {
		name := strings.TrimSpace(*c.Name)
		if bad := actName(spec, name, i); bad != nil {
			return CommandReply{}, bad
		}
		act.Name, changed = name, true
	}
	if c.At != nil && x.inOrder(obj+"at") {
		if bad := checkTime("The start", *c.At); bad != nil {
			return CommandReply{}, bad
		}
		act.At, changed = durText(*c.At), true
	}
	if c.For != nil && x.inOrder(obj+"for") {
		if bad := checkTime("The length", *c.For); bad != nil {
			return CommandReply{}, bad
		}
		act.For, changed = durText(*c.For), true
	}
	if !changed {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
	}
	name := act.Name
	acts := slices.Clone(st.acts)
	sortActs(spec.Acts, acts)
	if bad := x.changeDraft(d, spec, st.cues, acts, "Put the act "+was+" back as it was"); bad != nil {
		return CommandReply{}, bad
	}
	return CommandReply{IDs: []string{}, Item: c.Act, Text: "Changed the act " + name}, nil
}

// orSkip is a change's answer when draftFor skipped it.
func orSkip(skip *CommandReply) CommandReply {
	if skip != nil {
		return *skip
	}
	return CommandReply{}
}

// showUndo is show.undo: the newest step of the editor's undo list taken
// back, whichever show it is in. The draft goes back to what it was
// before the step; the step that made a draft leaves none, unless the
// draft was saved since, when the show is left changed against what was
// saved (a save is a checkpoint, and the library is never touched here).
func showUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowUndo)
	ed := x.s.editingOf()
	switch {
	case c.Expect == "":
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which version of the editor's undo this is for (expect), as the screen showed it."}
	case c.Expect != editVersion(ed):
		return CommandReply{}, &errDraftChanged
	case len(ed.steps) == 0:
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing in the shows to undo."}
	}
	step := ed.steps[len(ed.steps)-1]
	cur := ed.drafts[step.show]
	// A step's snapshot is content; the show it belongs to is the step's
	// (a save as new moves the steps to the new id): rebound here, so
	// the draft put back is the step's show's (WP19b review 1, M2).
	back := *step.before
	back.key, back.version = step.show, draftSerials.Add(1)
	back.spec.ID = effectID(step.show)
	switch {
	case cur != nil:
		// It saves where it is saved now: what the draft is about stays.
		back.base, back.source = cur.base, cur.source
	case back.key != step.before.key:
		cfg := x.u.app.Current().Config
		back.base, back.source = revision(showsByID(cfg.ShowsInEffect()), step.show), "saved"
		if _, mine := cfg.ConfigShow(step.show); mine {
			back.source = "config"
		}
	}
	var put *draftState = &back
	if step.made && (cur == nil || cur.base == step.before.base) {
		put = nil // the change that made the draft, not saved since: no draft
	}
	next := ed.with(step.show, put, nil)
	next.steps = slices.Clone(ed.steps[:len(ed.steps)-1])
	x.stageEditing(next)
	return CommandReply{IDs: []string{}, Item: step.show, Text: "Undid: " + lowerFirst(step.text)}, nil
}

// showDiscard is show.discard: this session's changes to one show thrown
// away, as a step of the editor's undo list. It is an end: it names the
// version shown, and records its seq as the show's mark, also when there
// is no draft, so a change pressed before it and arriving after it is
// skipped (decision 32, item 3).
func showDiscard(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowDiscard)
	if c.Show == "" || c.Expect == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which show (show) and which version of it (expect), as the screen showed it."}
	}
	ed := x.s.editingOf()
	st := ed.drafts[c.Show]
	if st == nil {
		shown := newShow
		if c.Show != newShow {
			shown = revision(showsByID(x.u.app.Current().Config.ShowsInEffect()), c.Show)
		}
		if c.Expect != shown {
			return CommandReply{}, &errDraftChanged
		}
		x.mark(showMark(c.Show))
		return CommandReply{IDs: []string{}, Skipped: true, Text: "There were no changes to throw away"}, nil
	}
	if c.Expect != draftVersion(st) {
		return CommandReply{}, &errDraftChanged
	}
	x.mark(showMark(c.Show))
	name := showName(withID(st.spec, c.Show))
	x.stageEditing(ed.with(c.Show, nil, &editStep{show: c.Show, before: st, text: "Bring back the changes to " + name}))
	return CommandReply{IDs: []string{}, Item: c.Show, Text: "Threw away the changes to " + name}, nil
}

// revision names saved show key's document as the library has it in lib:
// everything a person can edit and that is written to the file (its name,
// settings, acts and cues), and nothing of the shows inside it; "" for
// none. It is what a first change's base, a draft's base, Moved and a
// save's check compare (WP19b review 1, M1). What is drawn and put on is
// named by the closure's version (effects.ShowVersion), which leaves the
// acts out, since they draw nothing.
func revision(lib map[string]config.Show, key string) string {
	s, ok := lib[key]
	if !ok || key == newShow {
		return ""
	}
	return showHash(withID(s, key)) // all of its SHA-256
}

// showsByID is shows by id.
func showsByID(shows []config.Show) map[string]config.Show {
	m := make(map[string]config.Show, len(shows))
	for _, s := range shows {
		m[s.ID] = s
	}
	return m
}
