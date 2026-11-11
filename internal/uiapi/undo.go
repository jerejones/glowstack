// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"errors"
	"fmt"
	"maps"
	"math"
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
// values, inside the command transaction, so it reads the house as it is
// at the write and either changes it at once or not at all.
//
// A session's steps, like its applied seqs, belong to the command lock:
// only a command reads or changes them.

// maxSteps is how far back a screen's undo goes (plan decision 9).
const maxSteps = 20

// undoStep is one step of a screen's undo.
type undoStep struct {
	group string
	items []undoItem
}

// undoItem is one thing a step changed: a look, or a dimmer (dimmer set).
type undoItem struct {
	look string
	// putOn is set when the step put the look on.
	putOn bool
	// off, when the step took the look off, is it as it was then, and
	// where.
	off *stack.Was
	// fields are the values the step set while the look was on, by key
	// (see value), each as before the step and as the step left it.
	fields map[string]fieldChange
	// after is the look as the step left it; nil when it took it off.
	after *stack.Layer
	// was, for a change, is the look just before it: how a group's next
	// command found it, to see another hand's change in between (merge).
	was *stack.Layer
	// contested is set when another hand changed this look between two of
	// the group's commands (for a look the step put on).
	contested bool
	// presence is the look's presence revision (stack.Presence) as this
	// step's own put-on or take-off left it: undo takes that back only if
	// it is still the look's, so a later put-on or take-off by someone
	// else is never mistaken for this one.
	presence uint64

	dimmer *dimmerItem
	// value is a value kept in the data folder: one of the places
	// overlay's (E7) or a controller's mark (E5), undone as a look's
	// values are (values.go).
	value *valueItem
}

// fieldChange is one value a step set. contested is set when another hand
// set it between two of the group's commands: undo then asks first.
type fieldChange struct {
	before, after any
	contested     bool
}

// dimmerItem is a dimmer a step set: its zone ("" for the whole house), the
// level it had before and the level the step left it at.
type dimmerItem struct {
	zone          string
	before, after float64
	contested     bool // another hand set it between two of the group's commands
}

// key names what an item changed, so a group's changes to one thing are
// one item.
func (i undoItem) key() string {
	switch {
	case i.dimmer != nil:
		return "dimmer/" + i.dimmer.zone
	case i.value != nil:
		return "value/" + i.value.key
	}
	return "look/" + i.look
}

// The values of a look a step can set, by key: "owner", "look" (its effect
// or preset), "name", "place", "lifetime", and "settings/<name>" for each
// of its own settings.

// absent is a setting the look does not set itself.
type absent struct{}

type placeValue struct{ targets, except []string }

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
		return [2]string{l.Effect, l.Preset}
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
		lk := v.([2]string)
		l.Effect, l.Preset = lk[0], lk[1]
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
	it := undoItem{look: now.ID, after: &now, was: &was, fields: map[string]fieldChange{}}
	for _, k := range fieldKeys(was, now) {
		it.fields[k] = fieldChange{before: value(was, k), after: value(now, k)}
	}
	return it
}

// tookOff is the undo item for a look taken off, with the presence
// revision the take-off gave it.
func tookOff(was stack.Was, rev uint64) undoItem {
	return undoItem{look: was.Layer.ID, off: &was, presence: rev}
}

// putOn is the undo item for a look put on, with the presence revision
// putting it on gave it.
func putOn(l stack.Layer, rev uint64) undoItem {
	return undoItem{look: l.ID, putOn: true, after: &l, presence: rev}
}

// merge adds a later change of the same group to the item: what it was
// before the group stays, and what it is now follows.
//
// How the later command found the thing is compared with how the group
// left it: a value someone else set in between is contested, and undo
// asks before taking it back past their value.
func (i *undoItem) merge(later undoItem) {
	switch {
	case i.dimmer != nil:
		if later.dimmer.before != i.dimmer.after {
			i.dimmer.contested = true
		}
		i.dimmer.after = later.dimmer.after
		return
	case i.value != nil:
		if !sameValue(later.value.before, i.value.after) {
			i.value.contested = true
		}
		i.value.after, i.value.at = later.value.after, later.value.at
		if i.value.text == "" {
			i.value.text = later.value.text
		}
		return
	}
	found := later.was
	if later.off != nil {
		found = &later.off.Layer
	}
	// How the group left the look: on (after), or taken off (off).
	prev := i.after
	if prev == nil && i.off != nil {
		prev = &i.off.Layer
	}
	if found != nil && prev != nil {
		for k, c := range i.fields {
			if !reflect.DeepEqual(value(*found, k), c.after) {
				c.contested = true
				i.fields[k] = c
			}
		}
		if i.putOn && !sameLook(*found, *prev) {
			i.contested = true
		}
	}
	if i.off != nil && later.off == nil && found != nil {
		// The group took the look off and finds it on: another hand put it
		// back (the API's undo can). The group goes on from the look as
		// they put it back, and undo asks before taking it back.
		i.off, i.contested = nil, true
		if i.after == nil {
			i.after = found
		}
	}
	if later.presence != 0 {
		i.presence = later.presence
	}
	if later.off != nil {
		i.off, i.after = later.off, nil
		return
	}
	if i.putOn {
		// The look as this screen put it on, with the values this screen
		// set since: not another hand's values in between, so undo can
		// tell they were changed.
		l := *i.after
		l.Params = maps.Clone(l.Params)
		if l.Params == nil {
			l.Params = map[string]any{}
		}
		for k, c := range later.fields {
			if k == "owner" {
				l.Owner = c.after.(string)
			} else {
				setValue(&l, k, c.after)
			}
		}
		i.after = &l
	} else {
		i.after = later.after
	}
	if i.fields == nil {
		i.fields = map[string]fieldChange{}
	}
	for k, c := range later.fields {
		if old, ok := i.fields[k]; ok {
			c.before = old.before
			c.contested = c.contested || old.contested
		}
		i.fields[k] = c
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
func addStep(steps []*undoStep, group string, items []undoItem) []*undoStep {
	if len(items) == 0 {
		return steps
	}
	if group != "" {
		if i := slices.IndexFunc(steps, func(st *undoStep) bool { return st.group == group }); i >= 0 {
			step := steps[i]
			steps = append(slices.Delete(steps, i, i+1), step)
			for _, it := range items {
				if j := slices.IndexFunc(step.items, func(x undoItem) bool { return x.key() == it.key() }); j >= 0 {
					step.items[j].merge(it)
				} else {
					step.items = append(step.items, it)
				}
			}
			return steps
		}
	}
	steps = append(steps, &undoStep{group: group, items: items})
	if len(steps) > maxSteps {
		steps = steps[len(steps)-maxSteps:]
	}
	return steps
}

// cloneSteps is a copy of an undo list that can be changed without
// changing the original: each step, its items, their values and dimmers.
// (The looks they point to are never changed.)
func cloneSteps(steps []*undoStep) []*undoStep {
	out := make([]*undoStep, len(steps))
	for i, st := range steps {
		c := &undoStep{group: st.group, items: slices.Clone(st.items)}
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

// pinSet is the looks the screens' undo steps refer to, as of a presence
// revision: what the stack keeps the presence revision of while they are
// off (stack.Stack.KeepPresence).
type pinSet struct {
	ids  map[string]bool
	asOf uint64
}

// pinned reports whether an off look's presence revision is still needed:
// an undo step refers to the look, or the revision is newer than the last
// time the steps were looked at (a command recording its step now). It
// runs with the stack's lock held, so it reads only the pin set.
func (u *ui) pinned(id string, rev uint64) bool {
	p := u.pins.Load()
	return p == nil || rev > p.asOf || p.ids[id]
}

// repin brings the pin set up to date with every screen's undo steps. The
// command lock is held, so no step changes meanwhile.
func (u *ui) repin() {
	asOf := u.app.Stack.PresenceSeq()
	ids := map[string]bool{}
	u.sessions.mu.Lock()
	for _, s := range u.sessions.byID {
		for _, st := range s.steps {
			for _, it := range st.items {
				if it.dimmer == nil {
					ids[it.look] = true
				}
			}
		}
	}
	u.sessions.mu.Unlock()
	u.pins.Store(&pinSet{ids: ids, asOf: asOf})
}

// lastStep is the session's newest step, or nil.
func (s *session) lastStep() *undoStep {
	if len(s.steps) == 0 {
		return nil
	}
	return s.steps[len(s.steps)-1]
}

// stepsText is what Undo would take back with this undo list, as its
// button says it, or nil when there is nothing.
func (u *ui) stepsText(steps []*undoStep) *string {
	if len(steps) == 0 {
		return nil
	}
	text := u.stepText(steps[len(steps)-1])
	return &text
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
	if d := it.dimmer; d != nil {
		return fmt.Sprintf("Set %s back to %s", u.dimmerName(d.zone), percentText(d.before))
	}
	switch {
	case it.putOn && it.off != nil:
		return ""
	case it.putOn:
		return fmt.Sprintf("Take %s off %s", u.app.LookName(*it.after), u.app.PlaceName(*it.after))
	case it.off != nil:
		l := it.restored(it.off.Layer)
		return fmt.Sprintf("Put %s back on %s", u.app.LookName(l), u.app.PlaceName(l))
	case it.after != nil:
		l := it.restored(*it.after)
		if _, moved := it.fields["place"]; moved {
			return fmt.Sprintf("Put %s back on %s", u.app.LookName(l), u.app.PlaceName(l))
		}
		return fmt.Sprintf("Put %s on %s back as it was", u.app.LookName(l), u.app.PlaceName(l))
	}
	return ""
}

// undoRun is undo: take back this screen's newest step, and nothing else,
// as one change. A value someone else changed since is a conflict: it
// answers needs_confirm, and confirmed puts the value back all the same.
// Anything else another hand changed is left as they made it; order is not
// compared (decision E1.6). What can't be taken back (a place a reload
// removed) is left out and said in the reply; a reply never says nothing
// changed when something did.
func undoRun(x *run, _ any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	step := x.s.lastStep()
	if step == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing of this screen's to undo."}
	}
	text := x.u.stepText(step)
	mine := x.mine
	h := x.h
	// A step is a list of independent inverses: for each look, its
	// presence (put on, taken off) and each value it set; for each dimmer,
	// its level. Each is judged on its own against the house as it is:
	// already as it was (nothing to do), applicable, or a conflict (asked
	// about first; confirmed, applied). Everything is judged first, then
	// changed.
	type action struct {
		item     int
		id       string
		do       func() error
		failed   string // what to say if it can't be done
		presence bool   // it puts the look on or takes it off
	}
	var acts []action
	var conflicts, left []string
	ask := func(sentence string) { conflicts = append(conflicts, sentence) }
	type positioned struct {
		at  uint64
		act action
	}
	var positions []positioned
	for n, it := range step.items {
		if v := it.value; v != nil {
			// A places value can't be judged while places.yaml doesn't
			// load (the app runs without it): the whole undo is refused,
			// lights included, until the owner fixes the file (review 4).
			if err := x.u.app.Current().Config.PlacesErr; err != nil {
				return CommandReply{}, notSaved(fmt.Errorf("%w (%v), so nothing was taken back", app.ErrPlacesUnreadable, err))
			}
			// A value kept in the data folder, as a look's: put back only
			// if it is still this step's, else ask first.
			cur := x.valueOf(v.key)
			if sameValue(cur, v.before) {
				continue
			}
			if !sameValue(cur, v.after) || v.contested {
				ask(x.u.valueConflict(v))
			}
			act := action{item: n, id: valueID(v), do: func() error { x.setValueOf(v.key, v.before); return nil }}
			if strings.HasPrefix(v.key, "order/") {
				// Places are put back where they were after the rest
				// (below).
				positions = append(positions, positioned{v.at, act})
			} else {
				acts = append(acts, act)
			}
			continue
		}
		if d := it.dimmer; d != nil {
			cur := h.Level(d.zone)
			if cur == d.before {
				continue // already as it was
			}
			// Say only what is known: who set the level it has now, or,
			// when it is as this screen left it, that someone changed it
			// between this screen's changes.
			if setter := h.Dimmer(d.zone).By; cur != d.after && !setter.Is(mine) {
				ask(fmt.Sprintf("%s set %s to %s", whoName(setter), x.u.dimmerName(d.zone), percentText(cur)))
			} else if cur != d.after || d.contested {
				ask(fmt.Sprintf("%s changed %s between your changes", x.u.otherHand(d.zone, mine), x.u.dimmerName(d.zone)))
			}
			acts = append(acts, action{item: n, id: d.zone, do: func() error { _, err := h.SetDimmer(x.by, d.zone, d.before); return err }})
			continue
		}
		cur, live := h.Stack.Get(it.look)
		// The presence inverse.
		var base stack.Layer // the look the value inverses are judged on
		putBack := false
		switch {
		case it.putOn && it.off != nil:
			continue // put on and taken off: nothing of it is left to undo
		case it.putOn:
			if !live {
				continue // already off: as it was
			}
			// Taking it off undoes this screen's putting it on (its values
			// go with it): ask if it is not as this screen left it, if
			// someone changed it between the group's commands, or if
			// someone else put it back or changed it last.
			if h.Stack.Presence(it.look) != it.presence {
				// Taken off and put back on since: by someone else.
				ask(fmt.Sprintf("%s put %s back on", whoName(h.Stack.PresenceBy(it.look)), x.u.app.LookName(cur)))
			} else if !sameLook(cur, *it.after) || it.contested || !cur.ChangedBy.Is(mine) {
				ask(fmt.Sprintf("%s changed %s", x.u.otherHand(it.look, mine), x.u.app.LookName(cur)))
			}
			acts = append(acts, action{item: n, id: it.look, presence: true, do: func() error { _, err := h.Stack.Remove(x.by, it.look); return err }})
			continue
		case it.off != nil && !live && h.Stack.Presence(it.look) != it.presence:
			// Off, but not by this step's take-off: someone else put it back
			// and took it off again. Their take-off is theirs: ask, and
			// confirmed, leave it off (its values go with it).
			ask(fmt.Sprintf("%s took %s off", whoName(h.Stack.PresenceBy(it.look)), x.u.app.LookName(it.off.Layer)))
			left = append(left, x.u.app.LookName(it.off.Layer)+" was taken off again since, so it was left off")
			continue
		case it.off != nil && !live:
			base, putBack = it.off.Layer, true // to put back, with the values below
		case it.off != nil:
			base = cur // someone else put it back: that inverse is already done
		case !live:
			// Someone else took it off since: ask; confirmed, it stays off,
			// and its values go with it.
			if it.after != nil {
				ask(fmt.Sprintf("%s took %s off", x.u.takenOffBy(it.look), x.u.app.LookName(*it.after)))
				left = append(left, x.u.app.LookName(*it.after)+" is no longer on, so it was left off")
			}
			continue
		default:
			base = cur
		}
		// The value inverses, each on its own.
		revert := map[string]any{}
		for _, k := range slices.Sorted(maps.Keys(it.fields)) {
			c := it.fields[k]
			v := value(base, k)
			if reflect.DeepEqual(v, c.before) {
				continue // already as it was
			}
			if !reflect.DeepEqual(v, c.after) || c.contested {
				// Neither this screen's nor what it was, or someone set it
				// between the group's commands: whoever changed the look
				// last (this screen may have, in another value).
				ask(fmt.Sprintf("%s changed %s", x.u.otherHand(it.look, mine), x.u.app.LookName(base)))
			}
			revert[k] = c.before
		}
		switch {
		case putBack:
			back, place := base, it.off.Place
			back.Params = maps.Clone(back.Params)
			if back.Params == nil {
				back.Params = map[string]any{}
			}
			for k, v := range revert {
				if k == "owner" {
					back.Owner = v.(string)
				} else {
					setValue(&back, k, v)
				}
			}
			acts = append(acts, action{item: n, id: it.look, presence: true, failed: fmt.Sprintf("%s could not be put back on %s", x.u.app.LookName(back), x.u.app.PlaceName(back)),
				do: func() error { _, err := h.Stack.PutBack(x.by, back, place); return err }})
		case len(revert) > 0:
			acts = append(acts, action{item: n, id: it.look, failed: fmt.Sprintf("%s could not be put back as it was", x.u.app.LookName(base)),
				do: func() error { return x.setValues(base, revert) }})
		}
	}
	// Positions last, once every group and name is back as it was, newest
	// first: the inverses of moves, in reverse.
	slices.SortFunc(positions, func(a, b positioned) int { return cmp.Compare(b.at, a.at) })
	for _, p := range positions {
		acts = append(acts, p.act)
	}
	if conflicts = uniq(conflicts); len(conflicts) > 0 && !x.confirm {
		return CommandReply{}, &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(conflicts) + ". Undo puts back what you changed as it was before.",
			Fix:  text + " anyway?"}
	}
	var ids, couldNot []string
	var failed []undoItem      // what could not be done stays in the step
	own := map[string]uint64{} // looks whose presence this undo changed: their new revisions
	for _, a := range acts {
		if err := a.do(); err != nil {
			if errors.Is(err, errTooLate) {
				return CommandReply{}, &errLateAtChange
			}
			couldNot = append(couldNot, a.failed+" ("+err.Error()+")")
			failed = append(failed, step.items[a.item])
			continue
		}
		if a.presence {
			own[a.id] = h.Stack.Presence(a.id)
		}
		ids = append(ids, a.id)
	}
	if len(ids) == 0 && len(couldNot) > 0 {
		return CommandReply{}, &ErrorDetail{Code: "cannot_undo", Text: "None of that could be taken back, so nothing changed: " + joinAnd(couldNot) + "."}
	}
	// The newest step is consumed when every inverse in it was applied or
	// already done; what could not be applied stays as the step.
	x.after = func(st []*undoStep) []*undoStep {
		// The look is back as this screen's earlier steps left it: its new
		// presence revision is theirs, made by this screen, so their own
		// undo is judged against it (not taken for someone else's).
		for _, older := range st[:len(st)-1] {
			for j := range older.items {
				if rev, ok := own[older.items[j].look]; ok && older.items[j].dimmer == nil && older.items[j].presence != 0 {
					older.items[j].presence = rev
				}
			}
		}
		if len(failed) > 0 {
			st[len(st)-1].items = failed
			return st
		}
		return st[:len(st)-1]
	}
	out := CommandReply{IDs: ids, Text: x.by.Name() + " undid: " + lowerFirst(text)}
	x.placesText = out.Text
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

// takenOffBy is who last took the look id off, from the history.
func (u *ui) takenOffBy(id string) string {
	who := "Someone"
	u.app.Journal.Backward(func(e journal.Entry) bool {
		if (e.What == journal.TakeOff || e.What == journal.TakeOffAll || e.What == journal.Expire || e.What == journal.Drop) &&
			(e.What == journal.TakeOffAll || slices.Contains(e.IDs, id)) {
			who = whoName(e.By)
			return false
		}
		return true
	})
	return who
}

// otherHand is who last changed the look id other than mine, from the
// history; "Someone else" when it is not known.
func (u *ui) otherHand(id string, mine journal.By) string {
	who := "Someone else"
	u.app.Journal.Backward(func(e journal.Entry) bool {
		if slices.Contains(e.IDs, id) && !e.By.Is(mine) {
			who = whoName(e.By)
			return false
		}
		return true
	})
	return who
}

// whoName is a source as the start of a sentence; "Someone" when it is not
// known.
func whoName(b journal.By) string {
	if b.IsZero() {
		return "Someone"
	}
	return b.Name()
}

// sameLook reports whether two layers show the same look in the same place
// with the same owner and lifetime: what a person would call unchanged.
// Their order in the stack, when they changed and their fades are not
// compared.
func sameLook(a, b stack.Layer) bool { return a.ID == b.ID && len(fieldKeys(a, b)) == 0 }

// conflictSettle is conflict.settle: the look this screen is adjusting was
// changed elsewhere ("Changed on the kitchen tablet"), and the person
// chooses. "theirs" keeps the other change: the look leaves this screen's
// undo, so Undo never fights it. "mine" puts back the values this screen's
// newest step set on it, as a step of its own that Undo takes back.
func conflictSettle(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ConflictSettle)
	item := x.s.lastTouch(c.Look)
	if item == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_settle", Text: "This screen hasn't changed that look."}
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

// lastTouch is a copy of the item of the session's newest step that
// changed the look id, or nil.
func (s *session) lastTouch(id string) *undoItem {
	for i := len(s.steps) - 1; i >= 0; i-- {
		for _, it := range s.steps[i].items {
			if it.dimmer == nil && it.look == id {
				return &it
			}
		}
	}
	return nil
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

func percentText(v float64) string { return strconv.Itoa(int(math.Round(v*100))) + "%" }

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
