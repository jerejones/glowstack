// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Draft shows and the rehearsal clock (slice E9a; decision E9a.1 in
// docs/architecture.md). Each screen may have one draft show: a show being
// made, or a copy of a saved one being changed, held by the server for
// that screen alone and drawn in its own frames (tryfeed.go), never on the
// house and never registered. The show.* commands change it; rehearse
// moves its clock; show.save keeps it in the library (showlib.go).
//
// A draft is an immutable value (draftState), replaced whole, as a try-on
// is: a command builds the next value inside the house transaction, with
// every check made (the show built, the look it draws checked by the
// engine), and stages it with House.Also, so it is put in place at the
// commit, after the deadline is checked, or not at all. The house is
// never changed and a draft command is no step of the screen's undo:
// the draft keeps its own list of what came before it, for show.undo.
//
// Its cues are kept bottom first, each with a key it keeps for good
// (moved, renamed or changed), and only its screen changes it; show.undo
// puts back a whole earlier draft, so a cue taken out comes back where it
// was. The rehearsal draws the draft as one layer that plays it, on the
// rehearsal clock: a clock.Preview of the house's clock that only this
// screen moves. A change of a speed is anchored at that clock's time (the
// drawn clock, as stack.SetDrawnClock gives a stack and the try-on's
// clock gives a try-on), so the pattern keeps its place as drawn. Its
// lifetimes and fades are its own: seeking or scrubbing it touches
// nothing on the house, whose looks end on the house's clock alone.

// showDraft is one screen's draft and its rehearsal clock.
type showDraft struct {
	state atomic.Pointer[draftState]
	// clock is the rehearsal clock: the time the draft is drawn at. Its
	// layer was made at origin, so the show's age is clock - origin.
	clock  *clock.Preview
	origin time.Time
	// loop loops the rehearsal, whatever the show's own setting.
	loop atomic.Bool
}

// draftState is a draft as it stands. It is never changed once made.
type draftState struct {
	// life names this draft from its show.open to its show.close or the
	// open that replaces it, and never another (draftLives): every
	// command that changes, rehearses or closes a draft names the life it
	// was pressed on, so one made for a draft since replaced is refused
	// (decision 19; WP19 review 2, M1). Edits in a row on one draft name
	// the same life, so they never refuse each other. Each version
	// (version) is one of its states.
	life    string
	version uint64
	// from is the saved show it was opened from ("" for a new one), source
	// that show's source then ("config", "saved" or "new"), and opened its
	// version then (effects.ShowVersion), to tell when someone else saved
	// it since.
	from, source, opened string
	spec                 config.Show // the show as drafted; ID is from, or draftID
	cues                 []string    // each cue's key, with spec.Cues
	acts                 []string    // each act's key, with spec.Acts
	// layer is what the rehearsal draws: the draft as a show, with its own
	// copy of it and its anchors. drawable is false while it can't be drawn
	// (no cues yet): problem says why.
	layer    stack.Layer
	drawable bool
	problem  string
	// prev is the draft before its newest change, and undo what taking that
	// change back says; depth counts how many are kept.
	prev  *draftState
	undo  string
	depth int
}

// draftSerials numbers every version of every draft, and partKeys every
// cue's and act's key, for the whole of one start of the server: they
// only go up, so a version or a key a screen names is never given again,
// to another draft or another screen's (decision 19; WP19 review 1, R1).
// A press made on a draft since replaced is refused, never applied to
// the draft there is now.
var draftSerials, partKeys, draftRevisions, draftLives atomic.Uint64

// newPartKey is a new cue's ("c") or act's ("a") key.
func newPartKey(kind string) string { return kind + strconv.FormatUint(partKeys.Add(1), 10) }

// draftID is the id a new show is drawn under until it is saved: no saved
// show or pattern can have it (a colon is not allowed in one made here).
const draftID = "draft:new"

// maxDraftUndo is how many earlier drafts show.undo can go back through.
const maxDraftUndo = 50

// errNoDraft refuses a show command on a screen with no draft open.
var errNoDraft = ErrorDetail{Code: "no_show", Text: "This screen has no show open.", Fix: "Open a show, or start a new one."}

// errDraftChanged refuses a command that named a version of the draft
// other than the one there is (decision 19).
var errDraftChanged = ErrorDetail{Code: "changed", Text: "The show changed since this screen showed it, so that wasn't done.",
	Fix: "Look at it again, and press again if you still want it."}

// draftOf is the session's draft, nil for none.
func (s *session) draftOf() *showDraft { return s.show.Load() }

// load is the draft as it stands; nil for none.
func (d *showDraft) load() *draftState {
	if d == nil {
		return nil
	}
	return d.state.Load()
}

// draftVersion is the opaque version a screen is shown and names.
func draftVersion(st *draftState) string { return "s" + strconv.FormatUint(st.version, 10) }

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

// effectID is the id the draft is drawn under.
func (st *draftState) effectID() string { return cmpOr(st.spec.ID, draftID) }

// changeDraft is the draft with spec in place of its own, drawn again (made,
// checked and anchored at the rehearsal clock's time), and undo saying
// what taking the change back does. A spec that can't be drawn for a
// reason other than having no cues is refused.
func (x *run) changeDraft(d *showDraft, st *draftState, spec config.Show, cues, acts []string, undo string) (*draftState, *ErrorDetail) {
	next := &draftState{life: st.life, from: st.from, source: st.source, opened: st.opened, spec: spec, cues: cues, acts: acts,
		prev: st, undo: undo, depth: st.depth + 1}
	if next.depth > maxDraftUndo {
		// Forget the oldest: copy the chain up to the limit.
		next.prev = trimDraft(st, maxDraftUndo-1)
		next.depth = maxDraftUndo
	}
	if bad := x.u.drawDraft(d, st, next); bad != nil {
		return nil, bad
	}
	return next, nil
}

// trimDraft is st with at most keep earlier drafts behind it, as copies.
func trimDraft(st *draftState, keep int) *draftState {
	c := *st
	if keep <= 0 || st.prev == nil {
		c.prev, c.depth = nil, 0
		return &c
	}
	c.prev = trimDraft(st.prev, keep-1)
	c.depth = c.prev.depth + 1
	return &c
}

// drawDraft makes next's layer: the draft as a show it owns a copy of,
// checked by the engine, its anchors carried on from was's at the
// rehearsal clock's time.
func (u *ui) drawDraft(d *showDraft, was, next *draftState) *ErrorDetail {
	v := u.app.Current()
	if len(next.spec.Cues) == 0 {
		next.drawable, next.problem = false, "It has no cues yet."
		next.layer = was.layer
		return nil
	}
	id := next.effectID()
	spec := next.spec
	spec.ID = id
	all := showsByID(v.Config.ShowsInEffect())
	all[id] = spec
	closure := effects.ShowClosure(all, id)
	cp := &stack.ShowCopy{Effect: id, Version: effects.ClosureVersion(closure), Shows: closure}
	if _, _, errs := effects.BuildShows(u.app.Effects.Get, closure); len(errs) > 0 {
		return &ErrorDetail{Code: "bad_request", Text: "That can't be drawn: " + strings.TrimPrefix(errs[0].Error(), ":") + "."}
	}
	l := was.layer
	l.Effect, l.Preset, l.Base, l.Show = id, "", nil, cp
	l.Params = map[string]any{"fade_in": "0s", "fade_out": "0s"}
	l.Revision = draftRevisions.Add(1) // a new one for every draft drawn, for the engines' caches
	if err := v.Engine.Check(&l); err != nil {
		return &ErrorDetail{Code: "bad_request", Text: "That can't be drawn: " + err.Error() + "."}
	}
	if was.drawable {
		v.Engine.Reanchor(was.layer, &l, d.clock.Now())
	} else {
		l.Phase = nil
	}
	next.layer, next.drawable, next.problem = l, true, ""
	return nil
}

// showsByID is shows by id.
func showsByID(shows []config.Show) map[string]config.Show {
	m := make(map[string]config.Show, len(shows))
	for _, s := range shows {
		m[s.ID] = s
	}
	return m
}

// commit stages next as the draft, at the command's commit.
func (x *run) commitDraft(d *showDraft, next *draftState) {
	x.h.Also(func() {
		next.version = draftSerials.Add(1)
		d.state.Store(next)
	})
}

// draftFor is the screen's draft for a command that changes it.
func (x *run) draftFor(life string) (*showDraft, *draftState, *ErrorDetail) {
	d := x.s.draftOf()
	st := d.load()
	switch {
	case life == "":
		return nil, nil, &ErrorDetail{Code: "bad_request", Text: "Say which show this is for (draft), as the screen showed it."}
	case st == nil || st.life != life:
		// The one shared guard, inside the command's transaction: a
		// press made on a draft since closed or replaced changes nothing
		// of the draft there is now.
		return nil, nil, &errDraftReplaced
	}
	return d, st, nil
}

// errDraftReplaced refuses a command made for a draft that is no longer
// this screen's (decision 19).
var errDraftReplaced = ErrorDetail{Code: "changed", Text: "That was for a show this screen no longer has open, so nothing changed.",
	Fix: "Look at the show that is open now, and press again if you still want it."}

// unsaved reports whether draft st differs from the show it was opened
// from (a new show always does), as the library has it in cfg.
func unsaved(cfg *config.Config, st *draftState) bool {
	if st.from == "" {
		return true
	}
	saved, ok := showsByID(cfg.ShowsInEffect())[st.from]
	return !ok || showHash(withID(st.spec, st.from)) != showHash(withID(saved, st.from))
}

// showOpen is show.open: the draft becomes a copy of a saved show, or a
// new one. Its rehearsal starts at 0:00, paused.
func showOpen(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowOpen)
	u := x.u
	cfg := u.app.Current().Config
	// Replacing a draft with changes not saved names it, as the screen
	// showed it: a press made on another draft never discards this one.
	if was := x.s.draftOf().load(); was != nil && c.Replace != was.life && unsaved(cfg, was) {
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "This screen's show has changes that aren't kept, and the press was made on another show, so nothing changed.",
			Fix: "Look at the show that is open now: keep it, or open the other again."}
	}
	// Paused first, then the origin read: the draft's age is exactly 0
	// when it opens (a clock read before the pause has moved on by it).
	d := &showDraft{clock: clock.NewPreview(u.app.Clock)}
	d.clock.Pause()
	d.origin = d.clock.Now()
	st := &draftState{source: "new", life: "d" + strconv.FormatUint(draftLives.Add(1), 10)}
	if c.Show != "" {
		all := showsByID(cfg.ShowsInEffect())
		s, ok := all[c.Show]
		if !ok {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no show " + c.Show + "."}
		}
		st.from, st.spec, st.opened = c.Show, cloneShow(s), effects.ShowVersion(all, c.Show)
		st.source = "config"
		if _, mine := cfg.ConfigShow(c.Show); !mine {
			st.source = "saved"
		}
		st.spec.Pos, st.spec.Saved = config.Pos{}, false
	} else {
		name := strings.TrimSpace(c.Name)
		if name == "" {
			name = "New show"
		}
		if len([]rune(name)) > maxLookName {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A show's name is at most %d characters.", maxLookName)}
		}
		st.spec = config.Show{Name: name}
	}
	for range st.spec.Cues {
		st.cues = append(st.cues, newPartKey("c"))
	}
	for range st.spec.Acts {
		st.acts = append(st.acts, newPartKey("a"))
	}
	st.layer = stack.Layer{ID: "rehearsal", Owner: stack.OwnerScreen, Target: u.gens.get(u.app).site.Everything,
		Seed: rand.Uint64() | 1, Created: d.origin, Updated: d.origin}
	if bad := u.drawDraft(d, &draftState{layer: st.layer}, st); bad != nil {
		return CommandReply{}, bad
	}
	// The rehearsal loops as the show does, until the screen says
	// otherwise (rehearse loop): what is drawn and what the clock says
	// are the same from the start (WP19 review 1, R4).
	d.loop.Store(st.spec.Loop)
	s := x.s
	x.h.Also(func() {
		st.version = draftSerials.Add(1)
		d.state.Store(st)
		s.show.Store(d)
	})
	x.then = u.tries.assign
	return CommandReply{IDs: []string{st.from}, Text: "Opened " + cmpOr(st.spec.Name, names.Humanize(st.from)) + " here"}, nil
}

// showClose is show.close: the draft is put away, unsaved changes and all.
func showClose(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	if _, _, bad := x.draftFor(a.(*ShowClose).Draft); bad != nil {
		return CommandReply{}, bad
	}
	s := x.s
	x.h.Also(func() { s.show.Store(nil) })
	x.then = x.u.tries.assign
	return CommandReply{IDs: []string{}, Text: "Put the show away"}, nil
}

// showSet is show.set: the show's own settings.
func showSet(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowSet)
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
	spec := cloneShow(st.spec)
	var said []string
	if c.Name != nil && x.inOrder("show/name") {
		name := strings.TrimSpace(*c.Name)
		if name == "" || len([]rune(name)) > maxLookName {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A show's name is 1 to %d characters.", maxLookName)}
		}
		spec.Name = name
		said = append(said, "its name")
	}
	if c.Length != nil && x.inOrder("show/length") {
		if bad := checkTime("The length", *c.Length); bad != nil {
			return CommandReply{}, bad
		}
		spec.Length = durText(*c.Length)
		said = append(said, "its length")
	}
	loop := c.Loop != nil && x.inOrder("show/loop")
	if loop {
		spec.Loop = *c.Loop
		said = append(said, "what it does at its end")
	}
	if c.Hold != nil && x.inOrder("show/hold") {
		h := *c.Hold
		spec.Hold = &h
		if h {
			spec.Hold = nil
		}
		said = append(said, "what it does at its end")
	}
	if c.Speed != nil && x.inOrder("show/speed") {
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
	next, bad := x.changeDraft(d, st, spec, st.cues, st.acts, "Put back "+joinAnd(uniq(said)))
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
	if loop {
		// The rehearsal takes the show's new setting; rehearse can say
		// otherwise again.
		on := *c.Loop
		x.h.Also(func() { d.loop.Store(on) })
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
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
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
	all := showsByID(cfg.ShowsInEffect())
	if _, isShow := all[cue.Effect]; isShow && st.from != "" && containsShow(all, cue.Effect, st.from) {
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
	next, bad := x.changeDraft(d, st, spec, cues, st.acts, "Take "+name+" out")
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
	return CommandReply{IDs: []string{}, Item: key, Text: "Added " + name}, nil
}

// showCueChange is show.cue.change.
func showCueChange(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowCueChange)
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
	i, bad := cueOf(st, c.Cue)
	if bad != nil {
		return CommandReply{}, bad
	}
	spec := cloneShow(st.spec)
	cue := &spec.Cues[i]
	was := cueWords(*cue)
	obj := "cue/" + c.Cue + "/"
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
	from := st
	if cue.Name != "" && cue.Name != was {
		// The draft's layer keeps its anchors by the cue's name.
		from = renamedAnchors(st, was, cue.Name)
	}
	next, bad := x.changeDraft(d, from, spec, st.cues, st.acts, "Put "+was+" back as it was")
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
	return CommandReply{IDs: []string{}, Item: c.Cue, Text: "Changed " + cueWords(*cue)}, nil
}

// renamedAnchors is st with its layer's anchors of cue from carried to
// its new name, as a copy: st is shared with its readers.
func renamedAnchors(st *draftState, from, to string) *draftState {
	if len(st.layer.Phase) == 0 {
		return st
	}
	ph := clock.Anchors{}
	for k, v := range st.layer.Phase {
		if rest, ok := strings.CutPrefix(k, from+"."); ok {
			k = to + "." + rest
		}
		ph[k] = v
	}
	c := *st
	c.layer.Phase = ph
	return &c
}

// showCueMove is show.cue.move: a cue goes under another, or on top.
func showCueMove(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowCueMove)
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
	i, bad := cueOf(st, c.Cue)
	if bad != nil {
		return CommandReply{}, bad
	}
	if c.Before == c.Cue {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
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
	next, bad := x.changeDraft(d, st, spec, cues, st.acts, "Put "+cueWords(cue)+" back where it was")
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
	return CommandReply{IDs: []string{}, Item: c.Cue, Text: "Moved " + cueWords(cue)}, nil
}

// showPartRemove is show.cue.remove and show.act.remove.
func showPartRemove(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowPart)
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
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
		next, bad := x.changeDraft(d, st, spec, slices.Delete(slices.Clone(st.cues), i, i+1), st.acts, "Put "+name+" back")
		if bad != nil {
			return CommandReply{}, bad
		}
		x.commitDraft(d, next)
		return CommandReply{IDs: []string{}, Item: c.Cue, Text: "Took " + name + " out"}, nil
	}
	i := slices.Index(st.acts, c.Act)
	if i < 0 {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "That act isn't in this show any more."}
	}
	name := spec.Acts[i].Name
	spec.Acts = slices.Delete(spec.Acts, i, i+1)
	next, bad := x.changeDraft(d, st, spec, st.cues, slices.Delete(slices.Clone(st.acts), i, i+1), "Put the act "+name+" back")
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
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
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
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
	next, bad := x.changeDraft(d, st, spec, st.cues, acts, "Take the act "+name+" out")
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
	return CommandReply{IDs: []string{}, Item: key, Text: "Added the act " + name}, nil
}

// showActChange is show.act.change.
func showActChange(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowActChange)
	d, st, bad := x.draftFor(c.Draft)
	if bad != nil {
		return CommandReply{}, bad
	}
	i := slices.Index(st.acts, c.Act)
	if i < 0 {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "That act isn't in this show any more."}
	}
	spec := cloneShow(st.spec)
	act := &spec.Acts[i]
	was := act.Name
	obj := "act/" + c.Act + "/"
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
	next, bad := x.changeDraft(d, st, spec, st.cues, acts, "Put the act "+was+" back as it was")
	if bad != nil {
		return CommandReply{}, bad
	}
	x.commitDraft(d, next)
	return CommandReply{IDs: []string{}, Item: c.Act, Text: "Changed the act " + name}, nil
}

// showUndo is show.undo: the draft goes back to what it was before its
// newest change.
func showUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowExpect)
	d := x.s.draftOf()
	st := d.load()
	if st == nil {
		return CommandReply{}, &errNoDraft
	}
	if c.Expect == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which version of the show this is for (expect), as the screen showed it."}
	}
	if c.Expect != draftVersion(st) {
		return CommandReply{}, &errDraftChanged
	}
	if st.prev == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing in this show to undo."}
	}
	back := *st.prev
	// It saves where it was saved: what the draft is about now stays.
	back.from, back.source, back.opened, back.spec.ID = st.from, st.source, st.opened, st.spec.ID
	// The earlier draft, drawn again from here: its anchors carried on
	// from the draft as it is, so nothing jumps.
	if bad := x.u.drawDraft(d, st, &back); bad != nil {
		return CommandReply{}, bad
	}
	text := st.undo
	x.commitDraft(d, &back)
	return CommandReply{IDs: []string{}, Text: "Undid: " + lowerFirst(text)}, nil
}
