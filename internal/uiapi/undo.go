// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"maps"
	"math"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/color"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Undo by inverses (decisions F5a.5, F5a.11 and F5a.12). Each session keeps
// its last maxSteps steps. A step is one command, or a session's commands
// with the same group (a drag). For each look it records the values this
// screen set (each setting, the place, the lifetime, the owner, which look
// it shows), as they were before the step and as the step left them; for
// a look it put on or took off, the whole look. Undo puts back only those
// values, inside the command transaction, at once or not at all. It asks
// first when anyone else changed what the step covers since (marks.go).
//
// A session's steps, like its applied seqs, belong to the session's lock
// (session.cmd): only its commands read or change them.

// maxSteps is how far back a screen's undo goes (plan decision 9).
const maxSteps = 20

// undoStep is one step of a screen's undo.
type undoStep struct {
	id    string // stable while the step lives, never reused within a boot (decision 19)
	group string
	items []undoItem
	// kind is what the step changed, and so how it is undone.
	kind stepKind
	// did is what the step did, as its command said it, without who
	// ("put Warm white on Porch"); for an inverse, what applying the step
	// it takes back did. A redo of it says it only when the redo would
	// apply exactly that (say).
	did string
	// say, when set, is what applying this step does, in place of the
	// words its items make (applyText): for an inverse that puts back
	// exactly what the step it took back did, that step's did; for a
	// kept file's inverse that does not, its did and what it differs by
	// (decision 33, addendum: a redo says what it will apply, from the
	// inverse it holds, never only the undone command's sentence).
	say string
}

// stepKind is what a step changed: the house (looks and dimmers), the
// library (lib or show items), the places overlay and the travels (value
// items), or the schedule (timed items). A
// step holds one kind only (groupClash): each is undone by its own path,
// and only the house's runs inside the house transaction, so no undo
// writes a file with the house's locks held (the build's decision 25).
type stepKind int

const (
	stepOfHouse stepKind = iota
	stepOfLibrary
	stepOfPlaces
	stepOfSchedule
)

// kindOf is the kind of step an item makes.
func kindOf(it undoItem) stepKind {
	switch {
	case it.value != nil:
		return stepOfPlaces
	case it.lib != nil || it.show != nil:
		return stepOfLibrary
	case it.timed != nil:
		return stepOfSchedule
	}
	return stepOfHouse
}

// undoItem is one thing a step changed: a look, or a dimmer (dimmer set).
type undoItem struct {
	look string
	// putOn is set when the step put the look on.
	putOn bool
	// off, when the step took the look off, is it as it was then, with
	// its order key (stack.Layer.Key): undo puts it back by that key, so
	// it goes back where it was among the looks on, however many others
	// were taken off and put back meanwhile, in whatever order (the
	// build's decision 18, addendum; R14, N10).
	off *stack.Was
	// fields are the values the step set while the look was on, by key
	// (see value), each as before the step and as the step left it.
	fields map[string]fieldChange
	// after is the look as the step left it; nil when it took it off.
	after *stack.Layer

	dimmer *dimmerItem
	// value is a value of the places overlay (E7) or a controller's mark
	// (E5), kept in places.yaml (values.go). Its footprint is its things.
	value *valueItem
	// lib is a change to the library (library.go).
	lib *libItem
	// timed is a change to the schedule (schedule.go).
	timed *timedItem
	// show is a change to a show kept in the app (showlib.go).
	show *showItem

	// mark is the item's footprint and whether anyone else has changed
	// it since (marks.go); shared by copies of the step.
	mark *itemMark
}

// fieldChange is one value a step set.
type fieldChange struct{ before, after any }

// dimmerItem is a dimmer a step set: its zone ("" for the whole house), the
// level it had before and the level the step left it at.
type dimmerItem struct {
	zone          string
	before, after float64
}

// key names what an item changed, so a group's changes to one thing are
// one item.
func (i undoItem) key() string {
	if i.dimmer != nil {
		return "dimmer/" + i.dimmer.zone
	}
	if i.value != nil {
		return "value/" + i.value.key
	}
	if i.lib != nil {
		return "library/" + i.lib.id
	}
	if i.timed != nil {
		return "schedule/" + i.timed.key
	}
	if i.show != nil {
		return "show/" + i.show.id
	}
	return "look/" + i.look
}

// The values of a look a step can set, by key: "owner", "look" (its effect
// or preset), "name", "place", "lifetime", and "settings/<name>" for each
// of its own settings.

// absent is a setting the look does not set itself.
type absent struct{}

type placeValue struct{ targets, except []string }

// lookValue is which look a layer shows: its pattern, or the saved look
// and the version of it the layer owns (stack.Layer.Base).
type lookValue struct {
	effect, preset string
	base           *stack.Base
}

type lifeValue struct {
	For   time.Duration
	Until int64 // UnixNano; 0 for none
}

// fieldKeys are the values that differ between two forms of one look, in
// a fixed order.
func fieldKeys(a, b stack.Layer) []string {
	var keys []string
	for _, k := range []string{"owner", "look", "name", "place", "lifetime"} {
		if !reflect.DeepEqual(value(a, k), value(b, k)) {
			keys = append(keys, k)
		}
	}
	names := map[string]bool{}
	for k := range a.Params {
		names[k] = true
	}
	for k := range b.Params {
		names[k] = true
	}
	for _, k := range slices.Sorted(maps.Keys(names)) {
		if key := "settings/" + k; !reflect.DeepEqual(value(a, key), value(b, key)) {
			keys = append(keys, key)
		}
	}
	return keys
}

// value is one value of a look.
func value(l stack.Layer, key string) any {
	switch key {
	case "owner":
		return l.Owner
	case "look":
		return lookValue{l.Effect, l.Preset, l.Base}
	case "name":
		return l.Name
	case "place":
		return placeValue{l.Areas(), slices.Clone(l.Except)}
	case "lifetime":
		v := lifeValue{For: time.Duration(l.Lifetime.For)}
		if !l.Lifetime.Until.IsZero() {
			v.Until = l.Lifetime.Until.UnixNano()
		}
		return v
	}
	if name, ok := strings.CutPrefix(key, "settings/"); ok {
		if v, ok := l.Params[name]; ok {
			return v
		}
		return absent{}
	}
	return nil
}

// setValue sets one value of a look; the owner is EditOwner's.
func setValue(l *stack.Layer, key string, v any) {
	switch key {
	case "look":
		lk := v.(lookValue)
		l.Effect, l.Preset, l.Base = lk.effect, lk.preset, lk.base
	case "name":
		l.Name = v.(string)
	case "place":
		p := v.(placeValue)
		l.SetPlace(p.targets, p.except)
	case "lifetime":
		lv := v.(lifeValue)
		l.Lifetime = stack.Lifetime{For: units.Duration(lv.For)}
		if lv.Until != 0 {
			l.Lifetime.Until = time.Unix(0, lv.Until)
		}
	}
	if name, ok := strings.CutPrefix(key, "settings/"); ok {
		if _, gone := v.(absent); gone {
			delete(l.Params, name)
		} else {
			l.Params[name] = v
		}
	}
}

// edited is the undo item for a change of a look from was to now.
func edited(was, now stack.Layer) undoItem {
	it := undoItem{look: now.ID, after: &now, fields: map[string]fieldChange{}}
	for _, k := range fieldKeys(was, now) {
		it.fields[k] = fieldChange{before: value(was, k), after: value(now, k)}
	}
	return it
}

// tookOff is the undo item for a look taken off.
func (x *run) tookOff(was stack.Was) undoItem { return undoItem{look: was.Layer.ID, off: &was} }

// putOn is the undo item for a look put on.
func putOn(l stack.Layer) undoItem { return undoItem{look: l.ID, putOn: true, after: &l} }

// merge adds a later change of the same group to the item. A group keeps
// the earliest "before" of each thing it touches, and nothing a later
// command does removes it (review 12, R17):
//
//   - the look's presence: put on by the group stays put on; taken off by
//     the group keeps its first take-off's snapshot and order key, however
//     often it is put back (by someone else) and taken off again;
//   - each value: its before is the one from the group's first change of
//     it, or, for a value first set after the group took the look off,
//     the value in that take-off's snapshot (how it was before the group);
//   - a dimmer: its level before the group's first change.
//
// Only what the group has done since (after) follows the later command.
// Whether anyone else changed the thing in between is the mark's to know.
func (i *undoItem) merge(later undoItem) {
	if i.dimmer != nil {
		i.dimmer.after = later.dimmer.after
		return
	}
	if i.value != nil {
		// What it was before the group stays; the footprint grows by the
		// later command's (the mark's to know about anyone else).
		v := *i.value
		v.after = later.value.after
		if v.text == "" {
			v.text = later.value.text
		}
		if v.moved != later.value.moved {
			v.moved = "" // a group that moved more than one thing: its label reads the orders (E-words review 1, M1)
		}
		i.value = &v
		return
	}
	if later.off != nil {
		if i.off == nil {
			i.off = later.off
		}
		i.after = nil
		return
	}
	i.after = later.after
	if i.fields == nil {
		i.fields = map[string]fieldChange{}
	}
	for k, c := range later.fields {
		switch old, ok := i.fields[k]; {
		case ok:
			c.before = old.before
		case i.off != nil:
			c.before = value(i.off.Layer, k)
		}
		i.fields[k] = c
	}
	if later.putOn && i.off != nil && !i.putOn {
		// Put on again by the group (never yet: no command puts an id on
		// again): what differs from how it was before is a change.
		was := i.restored(i.off.Layer)
		for _, k := range fieldKeys(was, *later.after) {
			if _, ok := i.fields[k]; !ok {
				i.fields[k] = fieldChange{before: value(was, k), after: value(*later.after, k)}
			}
		}
	}
}

// restored is a look with this step's values put back as they were.
func (i undoItem) restored(l stack.Layer) stack.Layer {
	l.Params = maps.Clone(l.Params)
	if l.Params == nil {
		l.Params = map[string]any{}
	}
	for k, c := range i.fields {
		if k == "owner" {
			l.Owner = c.before.(string)
			continue
		}
		setValue(&l, k, c.before)
	}
	return l
}

// addStep adds what a command did to an undo list (a copy of a session's
// steps, cloneSteps): a step of its own, or, when one of the steps has the
// same group, to that step, which then counts as the newest. A group is
// one step however its commands interleave with others.
//
// It runs inside the command's transaction, with the house's locks held,
// so each new item's mark is registered before the commit lets anyone
// else change the house: nothing can fall between the change and its
// mark. An item a group's command joins gets a new mark, its old one's
// state and footprint with the new command's added, so a command that
// is not committed leaves the stored step's mark as it was.
func (u *ui) addStep(owner journal.By, s *session, steps []*undoStep, group string, items []undoItem, did string) []*undoStep {
	m := &u.marks
	if len(items) == 0 {
		return steps
	}
	if group != "" {
		if i := slices.IndexFunc(steps, func(st *undoStep) bool { return st.group == group }); i >= 0 {
			step := steps[i]
			step.did = did // the group's newest command says what it did
			steps = append(slices.Delete(steps, i, i+1), step)
			for _, it := range items {
				if j := slices.IndexFunc(step.items, func(x undoItem) bool { return x.key() == it.key() }); j >= 0 {
					x := &step.items[j]
					x.merge(it)
					x.mark = m.extend(x.mark, footprint(it))
				} else {
					m.mark(owner, s, &it)
					step.items = append(step.items, it)
				}
			}
			return steps
		}
	}
	step := &undoStep{id: strconv.FormatUint(u.stepIDs.Add(1), 10), group: group, items: items, kind: kindOf(items[0]), did: did}
	for n := range items {
		m.mark(owner, s, &items[n])
	}
	steps = append(steps, step)
	if len(steps) > maxSteps {
		steps = steps[len(steps)-maxSteps:]
	}
	return steps
}

// Redo (decision 33). An undo applies a step's inverses; what they
// replaced is kept as that screen's redo entry: a step like any other,
// whose inverses put back what the undo took back, with the undone step's
// footprint and a mark of its own, registered at the undo's commit. A redo
// applies a redo entry's inverses by the same path an undo of its kind
// takes (the house's transaction, or the data gate for a kept file), and
// what they replaced goes back on the screen's undo list as the step it
// was, which Undo takes back again. Applying any step's inverses, by
// either, makes the step that takes them back: inverse. A screen's next
// change of its own (any step it registers that is not an undo or a
// redo) leaves it no redo. Nothing of it is on disk (decision 11).

// target is the step this undo or redo applies: the newest of the
// session's undo list, or of its redo list.
func (x *run) target() *undoStep {
	if x.redoing {
		if n := len(x.s.redos); n > 0 {
			return x.s.redos[n-1]
		}
		return nil
	}
	return x.s.lastStep()
}

// consume takes the step it applies off its list, at the commit (prepare).
func (x *run) consume() {
	pop := func(st []*undoStep) []*undoStep { return st[:len(st)-1] }
	if x.redoing {
		x.redoAfter = pop
		return
	}
	x.after = pop
}

// unconsume undoes consume, for a write that was refused.
func (x *run) unconsume() { x.after, x.redoAfter = nil, nil }

// inverse records the step that takes back what applying step did: items,
// each built from what it replaced. It goes on the redo list for an undo,
// back on the undo list for a redo (prepare). text is what applying step
// did (its words at the judgment), which the inverse keeps as its did.
//
// Its words (say) are step's own, what its command said, only when the
// inverse puts back exactly what step left (exactInverse). Otherwise
// someone else's change was replaced, or a part of step was not taken
// back: the house's inverse is said from its values (applyText), a saved
// look's from its entries (libText), and the other kept files' as step
// said it with what the inverse differs by (asLeft).
func (x *run) inverse(step *undoStep, text string, items []undoItem) {
	if len(items) == 0 {
		return
	}
	inv := &undoStep{items: items, kind: step.kind, did: names.LowerFirst(text)}
	switch {
	case exactInverse(step, items):
		inv.say = step.did
	case step.kind == stepOfPlaces || step.kind == stepOfSchedule || step.items[0].show != nil:
		inv.say = x.asLeft(step, items)
	}
	if x.redoing {
		x.pushUndo = inv
		return
	}
	x.pushRedo = inv
}

// exactInverse reports whether items, what applying step replaced, are
// exactly what step left: each of its items has its inverse, and each
// inverse puts back the value step's item set. Then applying the inverse
// does what step did, and may be said as step said it.
func exactInverse(step *undoStep, items []undoItem) bool {
	if len(items) != len(step.items) {
		return false // a part was not taken back
	}
	for _, o := range step.items {
		i := slices.IndexFunc(items, func(it undoItem) bool { return it.key() == o.key() })
		if i < 0 || !putsBack(o, items[i]) {
			return false
		}
	}
	return true
}

// putsBack reports whether inv, the inverse of applying o, puts back what
// o left.
func putsBack(o, inv undoItem) bool {
	switch {
	case o.dimmer != nil:
		return inv.dimmer != nil && inv.dimmer.before == o.dimmer.after
	case o.value != nil:
		return inv.value != nil && sameValue(inv.value.before, o.value.after)
	case o.lib != nil:
		return inv.lib != nil && sameLib(inv.lib.before, o.lib.after)
	case o.show != nil:
		return inv.show != nil && reflect.DeepEqual(inv.show.before, o.show.after)
	case o.timed != nil:
		return inv.timed != nil && reflect.DeepEqual(inv.timed.before, o.timed.after)
	case o.putOn:
		// o put the look on: its inverse puts it back as o left it.
		return o.after != nil && inv.off != nil && len(fieldKeys(*o.after, inv.off.Layer)) == 0
	case o.off != nil:
		return inv.putOn // o took it off: its inverse takes it off
	}
	if inv.fields == nil || len(inv.fields) != len(o.fields) {
		return false
	}
	for k, c := range o.fields {
		if ic, ok := inv.fields[k]; !ok || !reflect.DeepEqual(ic.before, c.after) {
			return false
		}
	}
	return true
}

// sameLib reports whether two entries of a saved look are the same look:
// the same saved version (by what it shows, wherever it was read from),
// favorite or not, and original.
func sameLib(a, b libState) bool {
	if a.pinned != b.pinned || a.orig != b.orig || (a.saved == nil) != (b.saved == nil) {
		return false
	}
	return a.saved == nil || presetHash(*a.saved) == presetHash(*b.saved)
}

// asLeft is what a kept file's inverse, items, that is not exactly what
// step did puts back: step's words, and that it is what was there when it
// was applied, a name it puts back that step did not leave, and the
// changes that marked it ("Renamed Yard to Garden, as it was when you
// undid it: named Lawn, after B renamed Garden"); or only the part its
// application took back.
func (x *run) asLeft(step *undoStep, items []undoItem) string {
	if step.did == "" {
		return ""
	}
	press, did := "undo", "undid"
	if x.redoing {
		press, did = "redo", "redid"
	}
	var said []string
	for _, t := range x.u.marks.setBy(step) {
		said = append(said, x.u.sayTouch(t))
	}
	var names []string
	for _, o := range step.items {
		i := slices.IndexFunc(items, func(it undoItem) bool { return it.key() == o.key() })
		if i < 0 || putsBack(o, items[i]) || items[i].value == nil {
			continue
		}
		v := items[i].value
		if kind, _, _ := strings.Cut(v.key, "/"); kind == "name" || kind == "tname" {
			if n, ok := v.before.(string); ok && n != "" {
				names = append(names, "named "+n)
			} else if ok {
				names = append(names, "with no name of its own")
			}
		}
	}
	out := step.did + ", as it was when you " + did + " it"
	if len(names) > 0 {
		out += ": " + joinAnd(names)
	}
	if len(said) == 0 {
		return out + ", only as far as your " + press + " took it back"
	}
	return out + ", after " + joinAnd(uniq(said))
}

// pushStep puts step, an inverse, on a list as a step of its own: a new
// id, and a mark for each item, registered with the command's at its
// commit. The oldest past maxSteps goes.
func (u *ui) pushStep(owner journal.By, s *session, steps []*undoStep, step *undoStep) []*undoStep {
	step.id = strconv.FormatUint(u.stepIDs.Add(1), 10)
	for n := range step.items {
		u.marks.mark(owner, s, &step.items[n])
	}
	steps = append(steps, step)
	if len(steps) > maxSteps {
		steps = steps[len(steps)-maxSteps:]
	}
	return steps
}

// undoWords are the words of an undo's or a redo's replies.
type undoWords struct {
	verb, button, nothing, nothingCode string
	// done is what a part could not be ("taken back"); already says that
	// everything was as applying it would leave it.
	done, already string
}

// words are x's: an undo's, or a redo's.
func (x *run) words() undoWords {
	if x.redoing {
		return undoWords{verb: "redid", button: "Redo", nothing: "There is nothing of this screen's to redo.", nothingCode: "nothing_to_redo",
			done: "put back", already: "That was already as it was after the change, so there was nothing to put back"}
	}
	return undoWords{verb: "undid", button: "Undo", nothing: "There is nothing of this screen's to undo.", nothingCode: "nothing_to_undo",
		done: "taken back", already: "That was already as it was before, so there was nothing to take back"}
}

// stepWanted is the step an undo or a redo names (decision 19).
func stepWanted(a any) string {
	switch c := a.(type) {
	case *Undo:
		return c.Step
	case *Redo:
		return c.Step
	}
	return ""
}

// judgeStep is the checks every undo and redo makes first: it names a
// step, the step there is (decision 19), and nobody else has changed what
// it covers since, unless confirmed (decision 18). text is what applying
// it does; puts is what an undo of this kind says it does when it asks.
func (x *run) judgeStep(a any, puts string) (*undoStep, string, *ErrorDetail) {
	w := x.words()
	want := stepWanted(a)
	if want == "" {
		if !x.redoing {
			return nil, "", &ErrorDetail{Code: "bad_request", Text: "Undo must say which step it means (step: the undo_step this screen was showing)."}
		}
		return nil, "", &ErrorDetail{Code: "bad_request", Text: "Redo must say which step it means (step: the redo_step this screen had)."}
	}
	step := x.target()
	if step == nil {
		return nil, "", &ErrorDetail{Code: w.nothingCode, Text: w.nothing}
	}
	if step.id != want {
		if !x.redoing {
			return nil, "", &ErrorDetail{Code: "changed", Text: "What Undo would take back changed before your press arrived, so nothing was undone.",
				Fix: "Check what Undo says now."}
		}
		return nil, "", &ErrorDetail{Code: "changed", Text: "What Redo would put back changed before your press arrived, so nothing was redone.",
			Fix: "Check what Redo says now."}
	}
	text := x.u.applyText(step, x.redoing)
	if by := x.u.marks.setBy(step); len(by) > 0 && !x.confirm {
		var said []string
		for _, t := range by {
			said = append(said, x.u.sayTouch(t))
		}
		if x.redoing {
			return nil, "", redoAsks(said, text)
		}
		return nil, "", &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(uniq(said)) + ". " + puts,
			Fix:  text + " anyway?"}
	}
	return step, text, nil
}

// redoAsks is what a redo says when it asks first: who changed what it
// covers since the undo, and what it would put back over that.
func redoAsks(said []string, text string) *ErrorDetail {
	return &ErrorDetail{Code: "needs_confirm",
		Text: "Since your undo, " + joinAnd(uniq(said)) + ". Redo puts back what you undid (" + names.LowerFirst(text) + ") over that.",
		Fix:  "Redo it anyway?"}
}

// judgeStepNoMarks is judgeStep without its marks, for a kind of step that
// judges them inside its write (a show's, showUndoStep).
func (x *run) judgeStepNoMarks(a any) (*undoStep, string, *ErrorDetail) {
	confirm := x.confirm
	x.confirm = true
	defer func() { x.confirm = confirm }()
	return x.judgeStep(a, "")
}

// applyText is what applying a step does, as its button says it: its
// say when it has one; otherwise, on the redo list, what its items put
// back, from their values (redoItemText), and on the undo list, what
// undoing them does (stepText).
func (u *ui) applyText(step *undoStep, redo bool) string {
	switch {
	case step.say != "":
		return upperFirst(step.say)
	case redo:
		return u.partsText(step, u.redoItemText, "Put back what was undone")
	}
	return u.stepText(step)
}

// redoItemText says what applying a redo entry's item does, from the
// values it holds: what it sets, and where ("Set Porch to 70%", "Put
// Solid on Porch", "Move Solid to Shed", "Change Solid on Porch: Color
// blue"). A kept file's item other than a saved look's says nothing
// here: its step's say does (inverse).
func (u *ui) redoItemText(it undoItem) string {
	switch {
	case it.lib != nil:
		return libText(it.lib)
	case it.value != nil || it.timed != nil || it.show != nil:
		return ""
	case it.dimmer != nil:
		return fmt.Sprintf("Set %s to %s", u.dimmerName(it.dimmer.zone), percentText(it.dimmer.before))
	case it.putOn:
		if it.after == nil {
			return ""
		}
		return fmt.Sprintf("Take %s off %s", u.app.LookName(*it.after), u.app.PlaceName(*it.after))
	case it.off != nil:
		l := it.restored(it.off.Layer)
		return fmt.Sprintf("Put %s on %s", u.app.LookName(l), u.app.PlaceName(l))
	case it.after == nil:
		return ""
	}
	l := it.restored(*it.after) // the look as applying it leaves it
	var parts, values []string
	if _, moved := it.fields["place"]; moved {
		parts = append(parts, fmt.Sprintf("Move %s to %s", u.app.LookName(l), u.app.PlaceName(l)))
	}
	for _, k := range slices.Sorted(maps.Keys(it.fields)) {
		if t := u.valueText(l, k); t != "" && !slices.Contains(values, t) {
			values = append(values, t)
		}
	}
	if len(values) > 0 {
		parts = append(parts, fmt.Sprintf("Change %s on %s: %s", u.app.LookName(l), u.app.PlaceName(l), joinAnd(values)))
	}
	return joinAnd(parts)
}

// valueText is one value of a look as a redo says it sets it, in the
// screens' words (E-redo review 2, S3): a setting by the name the screens
// show it by (settingLabel, from the one dictionary, SettingLabels), and
// its value as the house says it where the house has a word for it: a
// share as a percentage ("Brightness 70%"), a travel or a palette by its
// name, a color by its name ("Color blue"), a length of time as a line
// says it, where that is exact ("Fades in over 2 s"). A value with no such
// word is not said: the setting alone says it changes ("Speed"). Never a
// raw value or an id. "" for its place (said as a move) and its owner.
func (u *ui) valueText(l stack.Layer, key string) string {
	switch key {
	case "place", "owner":
		return ""
	case "look":
		return "the look " + u.app.LookName(l)
	case "name":
		if l.Name == "" {
			return "no name of its own"
		}
		return "the name " + l.Name
	case "lifetime":
		switch {
		case !l.Lifetime.Until.IsZero():
			return "an end at " + l.Lifetime.Until.Format("3:04 pm")
		case l.Lifetime.For > 0:
			return "a lifetime of " + lookdesc.Duration(time.Duration(l.Lifetime.For).Seconds())
		}
		return "no end"
	}
	name := strings.TrimPrefix(key, "settings/")
	if last := name[strings.LastIndex(name, ".")+1:]; last == render.ParamBlend || last == render.ParamOpacity {
		return settingLabel("see-through") // two engine settings, one on the screens
	}
	label := settingLabel(name)
	v, ok := l.Params[name]
	if !ok {
		return label + " as the look has it"
	}
	if w := u.settingWord(l, name, v); w != "" {
		return label + " " + w // as the screens set them side by side
	}
	return label
}

// settingLabel is a setting's name as the screens show it: the last part
// of a part's setting, by SettingLabels, else its own name made readable,
// as ui/src/kit/labels.ts's labelFor.
func settingLabel(name string) string {
	last := name[strings.LastIndex(name, ".")+1:]
	if l, ok := SettingLabels[last]; ok {
		return l
	}
	t := strings.TrimSpace(strings.Join(strings.FieldsFunc(last, func(r rune) bool { return r == '_' || r == '-' }), " "))
	return upperFirst(t)
}

// settingWord is a setting's value in the house's words, by the kind of
// value the look's pattern declares it as; "" where the house has none.
func (u *ui) settingWord(l stack.Layer, name string, v any) string {
	cfg := u.app.Current().Config
	switch u.paramType(l, name) {
	case render.TFraction:
		switch f := v.(type) {
		case float64:
			return levelWords(f)
		case string:
			if p, err := units.ParseFraction(f); err == nil {
				return levelWords(float64(p))
			}
		}
	case render.TMapping:
		if id, ok := v.(string); ok {
			if id == "" {
				return "its place's own"
			}
			return travelName(cfg, id)
		}
	case render.TPalette:
		if id, ok := v.(string); ok {
			if p, ok := u.app.Palettes.Get(id); ok && p.Name != "" {
				return p.Name
			}
		}
	case render.TColor:
		if s, ok := v.(string); ok {
			if c, err := units.ParseColor(s); err == nil {
				return lookdesc.ColorName(color.Linear(c))
			}
		}
	case render.TDuration:
		if s, ok := v.(string); ok {
			// As a line says it, where that is the value exactly: a line
			// rounds past a minute, and a redo never says a value it does
			// not set.
			if d, err := units.ParseDuration(s); err == nil {
				if sec := time.Duration(d).Seconds(); sec == math.Trunc(sec) && (sec < 60 || math.Mod(sec, 60) == 0) {
					return lookdesc.Duration(sec)
				}
			}
		}
	}
	return ""
}

// paramType is the kind of value setting name of look l is, by its
// pattern's declaration (a composite's part's settings are its own,
// dotted) or the common settings'; "" when neither declares it.
func (u *ui) paramType(l stack.Layer, name string) render.ParamType {
	params := render.CommonParams
	if def, ok := u.app.Effects.Get(l.Effect); ok && def != nil {
		params = append(slices.Clone(def.Params), params...)
	}
	for _, p := range params {
		if p.Name == name {
			return p.Type
		}
	}
	return ""
}

// didText is what a command's reply says it did, without who: the words
// its step keeps for a redo.
func didText(by journal.By, text string) string {
	if name := by.Name(); name != "" {
		if rest, ok := strings.CutPrefix(text, name+" "); ok {
			return rest
		}
	}
	return names.LowerFirst(text)
}

// cloneSteps is a copy of an undo list that can be changed without
// changing the original: each step, its items, their values and dimmers.
// (The looks they point to are never changed; the marks are shared.)
func cloneSteps(steps []*undoStep) []*undoStep {
	out := make([]*undoStep, len(steps))
	for i, st := range steps {
		c := &undoStep{id: st.id, group: st.group, items: slices.Clone(st.items), kind: st.kind, did: st.did, say: st.say}
		for j := range c.items {
			it := &c.items[j]
			it.fields = maps.Clone(it.fields)
			if it.dimmer != nil {
				d := *it.dimmer
				it.dimmer = &d
			}
		}
		out[i] = c
	}
	return out
}

// lastStep is the session's newest step, or nil.
func (s *session) lastStep() *undoStep {
	if len(s.steps) == 0 {
		return nil
	}
	return s.steps[len(s.steps)-1]
}

// stepsText is what Undo would take back with this undo list, as its
// button says it, and that step's id; nil when there is nothing.
func (u *ui) stepsText(steps []*undoStep) (text, id *string) {
	if len(steps) == 0 {
		return nil, nil
	}
	step := steps[len(steps)-1]
	t := u.applyText(step, false)
	return &t, &step.id
}

// redoText is what Redo would put back with this redo list, and that
// entry's id; nil when there is nothing.
func (u *ui) redoText(redos []*undoStep) (text, id *string) {
	if len(redos) == 0 {
		return nil, nil
	}
	step := redos[len(redos)-1]
	t := u.applyText(step, true)
	return &t, &step.id
}

// stepText says what undoing a step does: each thing it puts back ("Take
// Warm white off Porch, set Porch back to 60% and …"); past four, the
// first three and how many more.
func (u *ui) stepText(step *undoStep) string {
	return u.partsText(step, u.itemText, "Take back a change that is already undone")
}

// partsText is a step's items, each said by say, as one sentence; none
// when no item says anything.
func (u *ui) partsText(step *undoStep, say func(undoItem) string, none string) string {
	var parts []string
	for _, it := range step.items {
		if t := say(it); t != "" {
			parts = append(parts, t)
		}
	}
	if len(parts) == 0 {
		return none
	}
	if len(parts) > 4 {
		parts = append(parts[:3], strconv.Itoa(len(parts)-3)+" more changes")
	}
	for i := 1; i < len(parts); i++ {
		parts[i] = names.LowerFirst(parts[i])
	}
	return joinAnd(parts)
}

func (u *ui) itemText(it undoItem) string {
	if v := it.value; v != nil {
		return v.text
	}
	if it.lib != nil {
		return libText(it.lib)
	}
	if it.timed != nil {
		return it.timed.text
	}
	if it.show != nil {
		return showText(it.show)
	}
	if d := it.dimmer; d != nil {
		return fmt.Sprintf("Set %s back to %s", u.dimmerName(d.zone), percentText(d.before))
	}
	switch {
	case it.putOn:
		l := it.after
		if l == nil {
			l = &it.off.Layer // put on and taken off again: off, if it is on
		}
		return fmt.Sprintf("Take %s off %s", u.app.LookName(*l), u.app.PlaceName(*l))
	case it.off != nil:
		l := it.restored(it.off.Layer)
		return fmt.Sprintf("Put %s back on %s", u.app.LookName(l), u.app.PlaceName(l))
	case it.after != nil:
		l := it.restored(*it.after)
		if _, moved := it.fields["place"]; moved {
			// A take-off from part of its place names the part it came off (FX1, D38): "back on Shed",
			// not the whole place it is on again.
			var off []string
			for _, e := range it.after.Except {
				if !slices.Contains(l.Except, e) {
					off = append(off, u.app.PlaceWord(e))
				}
			}
			if len(off) > 0 && slices.Equal(l.Areas(), it.after.Areas()) {
				return fmt.Sprintf("Put %s back on %s", u.app.LookName(l), joinAnd(off))
			}
			return fmt.Sprintf("Put %s back on %s", u.app.LookName(l), u.app.PlaceName(l))
		}
		return fmt.Sprintf("Put %s on %s back as it was", u.app.LookName(l), u.app.PlaceName(l))
	}
	return ""
}

// undoRun is undo: take back this screen's newest step, and nothing else,
// as one change (decision F5a.12). If anyone else has changed anything the
// step covers since, it asks (needs_confirm), saying who and what;
// confirmed, or not asked, it applies the step's inverses to whatever is
// there. An inverse already as it was is skipped; one that cannot apply (a
// look no longer on, a place a reload removed) is left out and said. The
// step is consumed either way; a reply never says nothing changed when
// something did.
func undoRun(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	step, text, bad := x.judgeStep(a, "Undo puts back what you changed as it was before.")
	if bad != nil {
		return CommandReply{}, bad
	}
	w := x.words()
	h := x.h
	var ids, couldNot, left []string
	var inv []undoItem // what it replaced, item by item: the step that takes it back
	apply := func(id, failed string, do func() error) error {
		if err := do(); err != nil {
			if errors.Is(err, errTooLate) {
				return err
			}
			couldNot = append(couldNot, failed+" ("+err.Error()+")")
			return nil
		}
		ids = append(ids, id)
		return nil
	}
	for _, it := range step.items {
		var err error
		if d := it.dimmer; d != nil {
			if was := h.Level(d.zone); was != d.before {
				err = apply(d.zone, "", func() error {
					if _, err := h.SetDimmer(x.by, d.zone, d.before); err != nil {
						return err
					}
					inv = append(inv, undoItem{dimmer: &dimmerItem{zone: d.zone, before: was, after: d.before}})
					return nil
				})
			}
		} else {
			err = x.undoLook(it, apply, &left, &inv)
		}
		if err != nil {
			return CommandReply{}, &errLateAtChange
		}
	}
	if len(ids) == 0 && len(couldNot) > 0 {
		return CommandReply{}, &ErrorDetail{Code: "cannot_" + strings.ToLower(w.button), Text: "None of that could be " + w.done + ", so nothing changed: " + joinAnd(couldNot) + "."}
	}
	x.consume()
	x.inverse(step, text, inv)
	out := CommandReply{IDs: ids, Text: x.by.Name() + " " + w.verb + ": " + names.LowerFirst(text)}
	rest := append(couldNot, left...)
	switch {
	case len(ids) == 0 && len(rest) > 0:
		out.Text = "Nothing was changed back: " + joinAnd(rest)
	case len(ids) == 0:
		out.Text = w.already
	case len(rest) > 0:
		out.Text += ". Some of it could not be " + w.done + ": " + joinAnd(rest)
	}
	return out, nil
}

// placesUndo takes back a step of places values (values.go), outside the
// house transaction, with the data gate held from the judgment to the
// marks (the build's decision 25): it asks first if any item of the step
// is marked (every change of the places, a reload included, marks under
// the same gate, so the answer cannot go stale before the write);
// confirmed, or not asked, it puts back each value not already as it was,
// orders last, and the command writes places.yaml once (keepPlaces). The
// step is consumed either way.
func placesUndo(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	step, text, bad := x.judgeStep(a, "Undo puts back what you changed as it was before.")
	if bad != nil {
		return CommandReply{}, bad
	}
	w := x.words()
	// A places value can't be put back while places.yaml doesn't load
	// (the app runs without it): the undo is refused until the owner
	// fixes the file. So with a travel and mappings.saved.yaml.
	if err := x.u.app.Current().Config.PlacesErr; err != nil && slices.ContainsFunc(step.items, func(it undoItem) bool { return !isTravelKey(it.value.key) }) {
		return CommandReply{}, notSaved(fmt.Errorf("%w (%v), so nothing was %s", app.ErrPlacesUnreadable, err, w.done))
	}
	if err := x.u.app.Current().Config.TravelsErr; err != nil && slices.ContainsFunc(step.items, func(it undoItem) bool { return isTravelKey(it.value.key) }) {
		return CommandReply{}, notSaved(fmt.Errorf("%w (%v), so nothing was %s", app.ErrTravelsUnreadable, err, w.done))
	}
	var ids []string
	var inv []undoItem // what it replaced: the step that takes it back (decision 33)
	put := func(v *valueItem) {
		was := x.valueOf(v.key)
		if sameValue(was, v.before) {
			return
		}
		x.setValueOf(v.key, v.before)
		ids = append(ids, valueID(v))
		// The same value, its footprint and its words: what taking this
		// back says is what the step it was says (twice inverted).
		inv = append(inv, undoItem{value: &valueItem{key: v.key, before: was, after: v.before, things: v.things, text: v.text, moved: keptMoved(v, was), made: v.made}})
	}
	// Orders go back last, once the groups and names are.
	var positions []*valueItem
	for _, it := range step.items {
		v := it.value
		if strings.HasPrefix(v.key, "order/") {
			positions = append(positions, v)
		} else {
			put(v)
		}
	}
	for _, v := range positions {
		put(v)
	}
	x.consume()
	x.inverse(step, text, inv)
	x.placesText = x.by.Name() + " " + w.verb + ": " + names.LowerFirst(text)
	x.travelsText = x.placesText
	if len(ids) == 0 {
		return CommandReply{IDs: ids, Text: w.already}, nil
	}
	return CommandReply{IDs: ids, Text: x.placesText}, nil
}

// undoLook applies one look's inverses to the look as it is: a put-on
// takes it off; a take-off puts it back with the values as they were
// before the step (or, when it is on again, sets those values); a change
// sets the values back.
func (x *run) undoLook(it undoItem, apply func(id, failed string, do func() error) error, left *[]string, inv *[]undoItem) error {
	h := x.h
	cur, live := h.Stack.Get(it.look)
	switch {
	case it.putOn:
		// Put on (and perhaps taken off again) by the step: before it, the
		// look was not on, so if it is on now it is taken off.
		if !live {
			return nil // already off
		}
		return apply(it.look, "", func() error {
			was, err := h.Stack.Remove(x.by, it.look)
			if err == nil {
				// Taking it back puts it back as it was, by its key.
				*inv = append(*inv, undoItem{look: it.look, off: &was})
			}
			return err
		})
	case it.off != nil && !live:
		back := it.restored(it.off.Layer) // with its key
		place := it.off.Place
		if x.u.hooks.putBackByPosition.Load() {
			back.Key = stack.Key{}
		}
		return apply(it.look, fmt.Sprintf("%s could not be put back on %s", x.u.app.LookName(back), x.u.app.PlaceName(back)),
			func() error {
				l, err := h.Stack.PutBack(x.by, back, place)
				if err == nil {
					*inv = append(*inv, putOn(l)) // taking it back takes it off
				}
				return err
			})
	case !live:
		if it.after != nil {
			*left = append(*left, x.u.app.LookName(*it.after)+" is no longer on, so it was left off")
		}
		return nil
	}
	revert := map[string]any{}
	for k, c := range it.fields {
		if !reflect.DeepEqual(value(cur, k), c.before) {
			revert[k] = c.before
		}
	}
	if len(revert) == 0 {
		return nil // already as it was
	}
	return apply(it.look, fmt.Sprintf("%s could not be put back as it was", x.u.app.LookName(cur)),
		func() error {
			now, err := x.setValuesNow(cur, revert)
			if err == nil && now != nil {
				// What it set, from what it replaced.
				back := undoItem{look: it.look, after: now, fields: map[string]fieldChange{}}
				for k, v := range revert {
					back.fields[k] = fieldChange{before: value(cur, k), after: v}
				}
				*inv = append(*inv, back)
			}
			return err
		})
}

// setValues sets some of a look's values in the transaction, its owner
// with EditOwner.
func (x *run) setValues(cur stack.Layer, vals map[string]any) error {
	_, err := x.setValuesNow(cur, vals)
	return err
}

// setValuesNow is setValues, and the look as it left it (nil when it was
// taken off meanwhile).
func (x *run) setValuesNow(cur stack.Layer, vals map[string]any) (*stack.Layer, error) {
	fn := func(l *stack.Layer) {
		for k, v := range vals {
			if k != "owner" {
				setValue(l, k, v)
			}
		}
	}
	var err error
	var now stack.Layer
	if owner, ok := vals["owner"]; ok {
		now, _, err = x.h.Stack.EditOwner(x.by, cur.ID, owner.(string), fn)
	} else {
		now, _, err = x.h.Stack.Edit(x.by, cur.ID, fn)
	}
	if errors.Is(err, stack.ErrTakenOff) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &now, nil
}

// whoName is a source as the start of a sentence; "Someone" when it is not
// known.
func whoName(b journal.By) string {
	if b.IsZero() {
		return "Someone"
	}
	return b.Name()
}

// conflictSettle is conflict.settle: the look this screen is adjusting was
// changed elsewhere ("Changed on the kitchen tablet"), and the person
// chooses. "theirs" keeps the other change: the look leaves this screen's
// undo, so Undo never fights it. "mine" puts back the values this screen's
// newest step set on it, as a step of its own that Undo takes back.
func conflictSettle(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ConflictSettle)
	if c.Keep != "theirs" && c.Keep != "mine" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: `Keep "theirs" or "mine", not "` + c.Keep + `".`}
	}
	if c.Expect == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Name the conflict this answers (expect: its version, as this screen had it)."}
	}
	step, item := x.s.lastTouch(c.Look)
	if item == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_settle", Text: "This screen hasn't changed that look."}
	}
	// The conflict the screen showed at the press, judged here, in the
	// transaction: if this screen's step on the look changed or ended
	// since, the server must not choose what to put back or drop for it
	// (decision 19).
	if conflictVersion(step, *item) != c.Expect {
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "The change to settle is not the one your screen showed when you pressed, so nothing was changed.",
			Fix: "Check what the screen says now."}
	}
	cur, live := x.h.Stack.Get(c.Look)
	switch c.Keep {
	case "theirs":
		x.noUndo = true
		x.after = func(st []*undoStep) []*undoStep { return forgetLook(st, c.Look) }
		name := c.Look
		if live {
			name = x.u.app.LookName(cur)
		} else if item.after != nil {
			name = x.u.app.LookName(*item.after)
		}
		return CommandReply{IDs: []string{c.Look}, Text: "Kept the other change to " + name}, nil
	case "mine":
		if !live || item.after == nil {
			return CommandReply{}, &ErrorDetail{Code: "nothing_to_settle", Text: "That look isn't on, so there is nothing of yours to put back on it."}
		}
		vals := map[string]any{}
		if item.putOn {
			for _, k := range fieldKeys(cur, *item.after) {
				vals[k] = value(*item.after, k)
			}
		} else {
			for k, ch := range item.fields {
				vals[k] = ch.after
			}
		}
		if err := x.setValues(cur, vals); err != nil {
			return CommandReply{}, x.refused(err)
		}
		now, _ := x.h.Stack.Get(c.Look)
		if it := edited(cur, now); len(it.fields) > 0 {
			x.undo = append(x.undo, it)
		}
		return CommandReply{IDs: []string{c.Look}, Text: fmt.Sprintf("%s put %s back as it was", x.by.Name(), x.u.app.LookName(now))}, nil
	}
	return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: `Keep "theirs" or "mine", not "` + c.Keep + `".`}
}

// lastTouch is the id of the session's newest step that changed the look
// id, and a copy of its item for it; nil when none did.
func (s *session) lastTouch(id string) (string, *undoItem) {
	for i := len(s.steps) - 1; i >= 0; i-- {
		for _, it := range s.steps[i].items {
			if it.dimmer == nil && it.look == id {
				return s.steps[i].id, &it
			}
		}
	}
	return "", nil
}

// conflictVersion names a conflict as a screen is shown it (Conflict.Version):
// the step, the look, and what the step left on it (every value it set,
// as before and after, and the look as it left it). Anything that would
// change what "Put mine back" puts back, or what "Keep theirs" drops,
// changes it: a later command of the same step, a newer step, an undo.
func conflictVersion(step string, it undoItem) string {
	h := fnv.New64a()
	w := func(v any) {
		b, _ := json.Marshal(v)
		h.Write(b)
		h.Write([]byte{0})
	}
	w(step)
	w(it.look)
	w(it.putOn)
	keys := slices.Sorted(maps.Keys(it.fields))
	for _, k := range keys {
		w(k)
		w(it.fields[k].before)
		w(it.fields[k].after)
	}
	if it.after != nil {
		w(*it.after)
	}
	return step + "." + strconv.FormatUint(h.Sum64(), 36)
}

// forgetLook drops the look id from every step of an undo list (a copy);
// a step left with nothing goes.
func forgetLook(steps []*undoStep, id string) []*undoStep {
	for _, st := range steps {
		st.items = slices.DeleteFunc(st.items, func(it undoItem) bool { return it.dimmer == nil && it.look == id })
	}
	return slices.DeleteFunc(steps, func(st *undoStep) bool { return len(st.items) == 0 })
}

// dimmerName is a dimmer as a person names it.
func (u *ui) dimmerName(zone string) string {
	if zone == "" {
		return "the whole house"
	}
	for _, z := range u.app.Current().Config.Zones {
		if z.ID == zone {
			return u.app.PlaceWord(z.Area)
		}
	}
	return u.app.PlaceWord(zone)
}

// percentText is a dimmer level in words: levelWords, the one formatter.
func percentText(v float64) string { return levelWords(v) }

// joinAnd joins parts with commas and "and".
func joinAnd(parts []string) string {
	if len(parts) < 2 {
		return strings.Join(parts, "")
	}
	return strings.Join(parts[:len(parts)-1], ", ") + " and " + parts[len(parts)-1]
}

// uniq is parts without repeats, in order.
func uniq(parts []string) []string {
	var out []string
	for _, p := range parts {
		if !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	return out
}
