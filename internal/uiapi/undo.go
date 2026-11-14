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
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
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
func (u *ui) addStep(owner journal.By, s *session, steps []*undoStep, group string, items []undoItem) []*undoStep {
	m := &u.marks
	if len(items) == 0 {
		return steps
	}
	if group != "" {
		if i := slices.IndexFunc(steps, func(st *undoStep) bool { return st.group == group }); i >= 0 {
			step := steps[i]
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
	step := &undoStep{id: strconv.FormatUint(u.stepIDs.Add(1), 10), group: group, items: items, kind: kindOf(items[0])}
	for n := range items {
		m.mark(owner, s, &items[n])
	}
	steps = append(steps, step)
	if len(steps) > maxSteps {
		steps = steps[len(steps)-maxSteps:]
	}
	return steps
}

// cloneSteps is a copy of an undo list that can be changed without
// changing the original: each step, its items, their values and dimmers.
// (The looks they point to are never changed; the marks are shared.)
func cloneSteps(steps []*undoStep) []*undoStep {
	out := make([]*undoStep, len(steps))
	for i, st := range steps {
		c := &undoStep{id: st.id, group: st.group, items: slices.Clone(st.items), kind: st.kind}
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
	t := u.stepText(step)
	return &t, &step.id
}

// stepText says what undoing a step does: each thing it puts back ("Take
// Warm white off Porch, set Porch back to 60% and …"); past four, the
// first three and how many more.
func (u *ui) stepText(step *undoStep) string {
	var parts []string
	for _, it := range step.items {
		if t := u.itemText(it); t != "" {
			parts = append(parts, t)
		}
	}
	if len(parts) == 0 {
		return "Take back a change that is already undone"
	}
	if len(parts) > 4 {
		parts = append(parts[:3], strconv.Itoa(len(parts)-3)+" more changes")
	}
	for i := 1; i < len(parts); i++ {
		parts[i] = lowerFirst(parts[i])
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
			// A take-off from part of its place names the part it came off (FX1, D38): "back on Office",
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
	want := a.(*Undo).Step
	if want == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Undo must say which step it means (step: the undo_step this screen was showing)."}
	}
	step := x.s.lastStep()
	if step == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing of this screen's to undo."}
	}
	// The step the screen showed at the press, judged here, in the
	// transaction: if it is no longer the newest, the server must not
	// choose another for it (decision 19).
	if step.id != want {
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "What Undo would take back changed before your press arrived, so nothing was undone.",
			Fix: "Check what Undo says now."}
	}
	text := x.u.stepText(step)
	if by := setBy(step); len(by) > 0 && !x.confirm {
		var said []string
		for _, t := range by {
			said = append(said, x.u.sayTouch(t))
		}
		return CommandReply{}, &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(uniq(said)) + ". Undo puts back what you changed as it was before.",
			Fix:  text + " anyway?"}
	}
	h := x.h
	var ids, couldNot, left []string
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
			if h.Level(d.zone) != d.before {
				err = apply(d.zone, "", func() error { _, err := h.SetDimmer(x.by, d.zone, d.before); return err })
			}
		} else {
			err = x.undoLook(it, apply, &left)
		}
		if err != nil {
			return CommandReply{}, &errLateAtChange
		}
	}
	if len(ids) == 0 && len(couldNot) > 0 {
		return CommandReply{}, &ErrorDetail{Code: "cannot_undo", Text: "None of that could be taken back, so nothing changed: " + joinAnd(couldNot) + "."}
	}
	x.after = func(st []*undoStep) []*undoStep { return st[:len(st)-1] }
	out := CommandReply{IDs: ids, Text: x.by.Name() + " undid: " + lowerFirst(text)}
	rest := append(couldNot, left...)
	switch {
	case len(ids) == 0 && len(rest) > 0:
		out.Text = "Nothing was changed back: " + joinAnd(rest)
	case len(ids) == 0:
		out.Text = "That was already as it was before, so there was nothing to take back"
	case len(rest) > 0:
		out.Text += ". Some of it could not be taken back: " + joinAnd(rest)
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
	step := x.s.lastStep()
	switch want := a.(*Undo).Step; {
	case want == "":
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Undo must say which step it means (step: the undo_step this screen was showing)."}
	case step.id != want:
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "What Undo would take back changed before your press arrived, so nothing was undone.",
			Fix: "Check what Undo says now."}
	}
	text := x.u.stepText(step)
	if by := setBy(step); len(by) > 0 && !x.confirm {
		var said []string
		for _, t := range by {
			said = append(said, x.u.sayTouch(t))
		}
		return CommandReply{}, &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(uniq(said)) + ". Undo puts back what you changed as it was before.",
			Fix:  text + " anyway?"}
	}
	// A places value can't be put back while places.yaml doesn't load
	// (the app runs without it): the undo is refused until the owner
	// fixes the file. So with a travel and mappings.saved.yaml.
	if err := x.u.app.Current().Config.PlacesErr; err != nil && slices.ContainsFunc(step.items, func(it undoItem) bool { return !isTravelKey(it.value.key) }) {
		return CommandReply{}, notSaved(fmt.Errorf("%w (%v), so nothing was taken back", app.ErrPlacesUnreadable, err))
	}
	if err := x.u.app.Current().Config.TravelsErr; err != nil && slices.ContainsFunc(step.items, func(it undoItem) bool { return isTravelKey(it.value.key) }) {
		return CommandReply{}, notSaved(fmt.Errorf("%w (%v), so nothing was taken back", app.ErrTravelsUnreadable, err))
	}
	var ids []string
	// Orders go back last, once the groups and names are.
	var positions []*valueItem
	for _, it := range step.items {
		v := it.value
		if strings.HasPrefix(v.key, "order/") {
			positions = append(positions, v)
		} else if !sameValue(x.valueOf(v.key), v.before) {
			x.setValueOf(v.key, v.before)
			ids = append(ids, valueID(v))
		}
	}
	for _, v := range positions {
		if !sameValue(x.valueOf(v.key), v.before) {
			x.setValueOf(v.key, v.before)
			ids = append(ids, valueID(v))
		}
	}
	x.after = func(st []*undoStep) []*undoStep { return st[:len(st)-1] }
	x.placesText = x.by.Name() + " undid: " + lowerFirst(text)
	x.travelsText = x.placesText
	if len(ids) == 0 {
		return CommandReply{IDs: ids, Text: "That was already as it was before, so there was nothing to take back"}, nil
	}
	return CommandReply{IDs: ids, Text: x.placesText}, nil
}

// undoLook applies one look's inverses to the look as it is: a put-on
// takes it off; a take-off puts it back with the values as they were
// before the step (or, when it is on again, sets those values); a change
// sets the values back.
func (x *run) undoLook(it undoItem, apply func(id, failed string, do func() error) error, left *[]string) error {
	h := x.h
	cur, live := h.Stack.Get(it.look)
	switch {
	case it.putOn:
		// Put on (and perhaps taken off again) by the step: before it, the
		// look was not on, so if it is on now it is taken off.
		if !live {
			return nil // already off
		}
		return apply(it.look, "", func() error { _, err := h.Stack.Remove(x.by, it.look); return err })
	case it.off != nil && !live:
		back := it.restored(it.off.Layer) // with its key
		place := it.off.Place
		if x.u.hooks.putBackByPosition.Load() {
			back.Key = stack.Key{}
		}
		return apply(it.look, fmt.Sprintf("%s could not be put back on %s", x.u.app.LookName(back), x.u.app.PlaceName(back)),
			func() error { _, err := h.Stack.PutBack(x.by, back, place); return err })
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
		func() error { return x.setValues(cur, revert) })
}

// setValues sets some of a look's values in the transaction, its owner
// with EditOwner.
func (x *run) setValues(cur stack.Layer, vals map[string]any) error {
	fn := func(l *stack.Layer) {
		for k, v := range vals {
			if k != "owner" {
				setValue(l, k, v)
			}
		}
	}
	var err error
	if owner, ok := vals["owner"]; ok {
		_, _, err = x.h.Stack.EditOwner(x.by, cur.ID, owner.(string), fn)
	} else {
		_, _, err = x.h.Stack.Edit(x.by, cur.ID, fn)
	}
	if errors.Is(err, stack.ErrTakenOff) {
		return nil
	}
	return err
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

func lowerFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToLower(s[:1]) + s[1:]
}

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
