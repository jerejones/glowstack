// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
)

// The show editor's Undo and Redo (package E-show; decision 35, with
// decision 33 for redo; decision E9a.3 in docs/architecture.md).
//
// The session keeps one undo list for the editor, in the order the changes
// were made, across every show, and one redo list beside it. Every entry
// is a snapshot of exactly one show's entry in the drafts map, so the
// entries of one show are a stack of their own and stacks of different
// shows never touch each other's contents. An editor opened for show R
// (its root: the first of the trail, the one Put on puts on) offers the
// newest entry whose show is in R's scope: R and every show inside it at
// any depth, over the library overlaid with this session's drafts (the
// closure Save and show.put_on use). Entries of other shows are passed
// over and stay where they are. Two things couple shows, and both are
// checked on the result before anything is staged: an entry that would
// put a show inside itself, and one that would bring a draft back past
// the cap. Either is refused with its reason, changing nothing and keeping
// the entry; the engine never skips to an older one.
//
// offerOf is the one function that says what is offered: the mine topic's
// offers, the old fields, show.undo and show.redo all go through it, and
// apply is the one path that puts an offer's snapshot back, for both.

// maxEditUndo is how many steps of one show the editor's undo list keeps
// (decision 35, item 7): steps of a show nobody has open are not pushed
// out by work on another.
const maxEditUndo = 50

// stepIDs numbers every undo step and redo entry of every session, for the
// whole of one start of the server: it only goes up, so an id a screen
// names is never given again (as draftSerials, WP19 review 1, R1).
var stepIDs atomic.Uint64

// stepRef is the id of an entry as a screen names it.
func stepRef(id uint64) string { return "step-" + strconv.FormatUint(id, 10) }

// editStep is one step of the editor's undo list: show's draft before it.
// made says before is the library's show as it was copied for the draft's
// first change: undone, that leaves no draft, unless the draft has been
// saved since (its base moved), when it leaves a draft of that copy,
// changed against what was saved. saved says the show was saved after the
// step: undoing it goes back past the save. text is what the step did
// (editWords).
type editStep struct {
	id     uint64
	show   string
	before *draftState
	made   bool
	saved  bool
	text   string
}

// editRedo is one entry of the editor's redo list: what an undo of step
// replaced (after: show's draft as it was; nil when it had none), and the
// step, which a redo puts back on the undo list with a new id. A redo puts
// back exactly what the undo replaced, so its words are the step's own:
// what it will apply is what the step did (decision 33's addendum).
type editRedo struct {
	id    uint64
	show  string
	after *draftState
	step  editStep
}

// editList names one of the editor's two lists.
type editList bool

const (
	undoList editList = false
	redoList editList = true
)

// everyShow is the scope of the old show.undo (expect, no step) and of
// mine.editing.undo: every show, so the newest step of the list.
const everyShow = ""

// scopeOf is root's scope as all (an overlay) has it: root, and every show
// inside it at any depth, by key (newShow for the new show).
func scopeOf(all map[string]config.Show, root string) map[string]bool {
	in := map[string]bool{root: true}
	for _, s := range effects.ShowClosure(all, effectID(root)) {
		in[keyOf(s.ID)] = true
	}
	return in
}

// keyOf is the draft key of a show drawn under id.
func keyOf(id string) string {
	if id == draftID {
		return newShow
	}
	return id
}

// editOffer is what Undo or Redo offers for one root (offerOf).
type editOffer struct {
	list  editList
	at    int // its index in its list
	id    uint64
	show  string
	name  string // the show's name as this session has it
	text  string
	saved bool
	// put is what applying it leaves as show's draft (nil for none),
	// rebound to show; its version is given when it is applied.
	put *draftState
	// refused is why it can't be applied now; nil when it can. Go is the
	// show to open to undo what is in the way ("" for none).
	refused *ErrorDetail
	goTo    string
}

// offerOf is what the editor opened for root offers from list, as ed and
// the library (cfg) have it: the newest entry whose show is in root's
// scope (everyShow: the newest), with what applying it would leave and,
// when it can't be applied, why; nil for nothing. It is the one function
// that says what Undo and Redo offer (decision 35, item 4).
func offerOf(cfg *config.Config, ed *editing, root string, list editList) *editOffer {
	all := overlay(cfg, ed)
	var in map[string]bool
	if root != everyShow {
		in = scopeOf(all, root)
	}
	o := &editOffer{list: list, at: -1}
	if list == undoList {
		for i := len(ed.steps) - 1; i >= 0; i-- {
			if st := ed.steps[i]; in == nil || in[st.show] {
				o.at, o.id, o.show, o.text, o.saved = i, st.id, st.show, st.text, st.saved
				o.put = restored(cfg, ed, st.show, st.before, st.made)
				break
			}
		}
	} else {
		for i := len(ed.redos) - 1; i >= 0; i-- {
			if re := ed.redos[i]; in == nil || in[re.show] {
				o.at, o.id, o.show, o.text, o.saved = i, re.id, re.show, re.step.text, re.step.saved
				o.put = restored(cfg, ed, re.show, re.after, false)
				break
			}
		}
	}
	if o.at < 0 {
		return nil
	}
	o.name = humanShow(all, o.show)
	o.refused, o.goTo = checkPut(cfg, ed, o)
	return o
}

// humanShow is show key's name as all has it.
func humanShow(all map[string]config.Show, key string) string {
	if s, ok := all[effectID(key)]; ok {
		return showName(withID(s, key))
	}
	if key == newShow {
		return "New show"
	}
	return showName(config.Show{ID: key})
}

// restored is snap put back as show's draft, as ed has the show now (nil
// for no draft): its key, id, base and source are the show's, so a
// snapshot taken before a save as new goes to the new id (WP19b review 1,
// M2). A made snapshot leaves no draft unless the draft was saved since.
// Its version is 0 until it is applied.
func restored(cfg *config.Config, ed *editing, show string, snap *draftState, made bool) *draftState {
	if snap == nil {
		return nil
	}
	cur := ed.drafts[show]
	if made && (cur == nil || cur.base == snap.base) {
		return nil // the change that made the draft, not saved since: no draft
	}
	back := *snap
	back.key, back.version = show, 0
	back.spec.ID = effectID(show)
	switch {
	case cur != nil:
		// It saves where it is saved now: what the draft is about stays.
		back.base, back.source = cur.base, cur.source
	case back.key != snap.key:
		back.base, back.source = revision(showsByID(cfg.ShowsInEffect()), show), "saved"
		if _, mine := cfg.ConfigShow(show); mine {
			back.source = "config"
		}
	}
	return &back
}

// checkPut is why o can't be applied as things are (nil when it can),
// checked on the result before anything is staged (decision 35, item 3):
// a draft brought back past the cap, or a show put inside itself. Only
// the shows' graph is read: a show of this session's that can't be drawn
// yet vetoes nothing.
func checkPut(cfg *config.Config, ed *editing, o *editOffer) (*ErrorDetail, string) {
	if o.put != nil && ed.drafts[o.show] == nil && len(ed.drafts) >= maxDrafts {
		return tooManyDrafts(), ""
	}
	drafts := maps.Clone(ed.drafts)
	if drafts == nil {
		drafts = map[string]*draftState{}
	}
	if o.put == nil {
		delete(drafts, o.show)
	} else {
		drafts[o.show] = o.put
	}
	all := overlay(cfg, &editing{drafts: drafts})
	id := effectID(o.show)
	s, ok := all[id]
	if !ok {
		return nil, ""
	}
	for _, c := range s.Cues {
		if _, isShow := all[c.Effect]; !isShow || !containsShow(all, c.Effect, id) {
			continue
		}
		// The show to go to: the one that has o's show as a cue, inside
		// the cue's show (or the cue's show itself).
		holder := c.Effect
		for _, in := range effects.ShowClosure(all, c.Effect) {
			if slices.ContainsFunc(in.Cues, func(ic config.ShowCue) bool { return ic.Effect == id }) {
				holder = in.ID
				break
			}
		}
		who, what := humanShow(all, keyOf(holder)), humanShow(all, o.show)
		verb := "undone"
		if o.list == redoList {
			verb = "redone"
		}
		return &ErrorDetail{Code: "contains", Text: fmt.Sprintf("%s now has %s inside it, so this can't be %s: it would put %s inside itself.", who, what, verb, what),
			Fix: fmt.Sprintf("Open %s and take %s out of it first.", who, what)}, keyOf(holder)
	}
	return nil, ""
}

// tooManyDrafts refuses a change that would make one more draft than a
// session holds.
func tooManyDrafts() *ErrorDetail {
	return &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("This screen already holds its own copies of %d shows, the most it holds, so that wasn't done.", maxDrafts),
		Fix: "Throw away this screen's copy of one of them: a show saved since loses nothing (saving keeps its copy, with its undo)."}
}

// apply is ed with o applied: the one path that puts an entry's snapshot
// back, for Undo and Redo. An undo takes its step off the undo list
// (that one, wherever it is; the others stay in their places) and keeps
// what it replaced as a redo entry; a redo takes its entry off the redo
// list and puts its step back on the undo list with a new id.
func (o *editOffer) apply(ed *editing) *editing {
	next := &editing{serial: editSerials.Add(1), drafts: maps.Clone(ed.drafts)}
	if next.drafts == nil {
		next.drafts = map[string]*draftState{}
	}
	cur := ed.drafts[o.show]
	if o.put == nil {
		delete(next.drafts, o.show)
	} else {
		put := *o.put
		put.version = draftSerials.Add(1)
		next.drafts[o.show] = &put
	}
	if o.list == undoList {
		next.steps = slices.Delete(slices.Clone(ed.steps), o.at, o.at+1)
		next.redos = append(slices.Clone(ed.redos), editRedo{id: stepIDs.Add(1), show: o.show, after: cur, step: ed.steps[o.at]})
		return next
	}
	step := ed.redos[o.at].step
	step.id = stepIDs.Add(1)
	next.redos = slices.Delete(slices.Clone(ed.redos), o.at, o.at+1)
	next.steps = withStep(ed.steps, step)
	return next
}

// withStep is steps with step added, the oldest step of its show forgotten
// past maxEditUndo.
func withStep(steps []editStep, step editStep) []editStep {
	out := append(slices.Clone(steps), step)
	n := 0
	for _, st := range out {
		if st.show == step.show {
			n++
		}
	}
	if n > maxEditUndo {
		i := slices.IndexFunc(out, func(st editStep) bool { return st.show == step.show })
		out = slices.Delete(out, i, i+1)
	}
	return out
}

// errNameTheOffer refuses an undo or a redo that doesn't name what the
// screen offered.
var errNameTheOffer = ErrorDetail{Code: "bad_request", Text: "Say which show the editor is open for (within) and which step it offered (step)."}

// errEditOfferChanged refuses an undo or a redo naming an entry other than
// the one offered now (decision 19).
var errEditOfferChanged = ErrorDetail{Code: "changed", Text: "What this would take back changed since this screen showed it, so nothing was done.",
	Fix: "Look at it again, and press again if you still want it."}

// showUndo is show.undo: with Within and Step, the step the editor opened
// for Within offered (decision 35), refused "changed" when the offer for
// Within, computed again here, is not that step. With Expect alone, the
// old shape (going: the editor on main sends it until FX4), the newest
// step of the list, as before, named by the list's version.
func showUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowUndo)
	if c.Step == "" && c.Within == "" {
		ed := x.s.editingOf()
		switch {
		case c.Expect == "":
			return CommandReply{}, &errNameTheOffer
		case c.Expect != editVersion(ed):
			return CommandReply{}, &errDraftChanged
		case len(ed.steps) == 0:
			return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing in the shows to undo."}
		}
		return x.applyOffer(everyShow, stepRef(ed.steps[len(ed.steps)-1].id), undoList)
	}
	if c.Within == "" || c.Step == "" {
		return CommandReply{}, &errNameTheOffer
	}
	return x.applyOffer(c.Within, c.Step, undoList)
}

// showRedo is show.redo: the redo entry the editor opened for Within
// offered, as show.undo's step (decision 35, item 8).
func showRedo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*ShowRedo)
	if c.Within == "" || c.Step == "" {
		return CommandReply{}, &errNameTheOffer
	}
	return x.applyOffer(c.Within, c.Step, redoList)
}

// applyOffer applies what list offers the editor opened for root, when it
// is the entry named (step), and stages it; nothing is staged on a
// refusal, and the entry stays.
func (x *run) applyOffer(root, step string, list editList) (CommandReply, *ErrorDetail) {
	ed := x.s.editingOf()
	o := offerOf(x.u.app.Current().Config, ed, root, list)
	switch {
	case o == nil || stepRef(o.id) != step:
		return CommandReply{}, &errEditOfferChanged
	case o.refused != nil:
		return CommandReply{}, o.refused
	}
	x.stageEditing(o.apply(ed))
	done := "Undone"
	if list == redoList {
		done = "Redone"
	}
	if root != everyShow && o.show != root {
		done += " in " + o.name
	}
	return CommandReply{IDs: []string{}, Item: o.show, Text: done + ": " + o.text}, nil
}

// The editor's words: what a step did, in the design's form (what a person
// calls the thing, then what was done to it: "comets moved"), read after
// "Undo:", "Redo:", "Undone:", "Redone:" and "In {show}:". A step's show
// is not in its words: the screen says it when it is not the show in view.
// Kinds are the steps the editor makes; editWords is tested as a table.
const (
	wName     = "name"     // a show's name: was, now
	wSettings = "settings" // a show's settings: which, as words ("length")
	wCueAdd   = "cue.add"
	wCueMove  = "cue.move"
	wCueSet   = "cue.change"
	wCueName  = "cue.rename" // was, now
	wCueOut   = "cue.remove"
	wActAdd   = "act.add"
	wActSet   = "act.change"
	wActName  = "act.rename" // was, now
	wActOut   = "act.remove"
	wDiscard  = "discard"
)

// editWords is what a step of kind did, to the thing named (and, for a
// rename, what it is called now; for a show's settings, which, said).
func editWords(kind string, name string, more ...string) string {
	switch kind {
	case wName:
		return name + " renamed " + more[0]
	case wSettings:
		return upperFirst(joinAnd(more)) + " changed"
	case wCueAdd:
		return name + " added"
	case wCueMove:
		return name + " moved"
	case wCueSet:
		return name + " changed"
	case wCueName:
		return name + " renamed " + more[0]
	case wCueOut:
		return name + " taken out"
	case wActAdd:
		return actLabel(name) + " added"
	case wActSet:
		return actLabel(name) + " changed"
	case wActName:
		return actLabel(name) + " renamed " + more[0]
	case wActOut:
		return actLabel(name) + " taken out"
	case wDiscard:
		return "Changes thrown away"
	}
	panic("editWords: no words for " + kind)
}

// actLabel names an act: "Act Opening", or its name alone when the name
// already says act ("Act 2", "Second act"), so it never says it twice.
func actLabel(name string) string {
	for _, w := range strings.FieldsFunc(strings.ToLower(name), func(r rune) bool { return !unicode.IsLetter(r) }) {
		if w == "act" || w == "acts" {
			return name
		}
	}
	return "Act " + name
}

// editOffers is what an editor opened for each root offers (the mine
// topic's ShowEditing.Offers), by offerOf: for every show of the library,
// every draft, every show a step or a redo entry is of, and the new show;
// a root with nothing to offer is left out.
func editOffers(cfg *config.Config, ed *editing) map[string]ShowEditOffers {
	out := map[string]ShowEditOffers{}
	if len(ed.steps) == 0 && len(ed.redos) == 0 {
		return out
	}
	roots := map[string]bool{newShow: true}
	for _, s := range cfg.ShowsInEffect() {
		roots[s.ID] = true
	}
	for key := range ed.drafts {
		roots[key] = true
	}
	for _, st := range ed.steps {
		roots[st.show] = true
	}
	for _, re := range ed.redos {
		roots[re.show] = true
	}
	for root := range roots {
		o := ShowEditOffers{Undo: offerOf(cfg, ed, root, undoList).published(), Redo: offerOf(cfg, ed, root, redoList).published()}
		if o.Undo != nil || o.Redo != nil {
			out[root] = o
		}
	}
	return out
}

// published is o as a screen is sent it; nil for nothing.
func (o *editOffer) published() *ShowEditOffer {
	if o == nil {
		return nil
	}
	p := &ShowEditOffer{Step: stepRef(o.id), Show: o.show, Name: o.name, Text: o.text, Saved: o.saved}
	if o.refused != nil {
		p.Refused = &ShowEditRefusal{Code: o.refused.Code, Text: o.refused.Text, Fix: o.refused.Fix, Show: o.goTo}
	}
	return p
}
