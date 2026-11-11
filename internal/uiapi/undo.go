// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// Undo by inverses (plan 3.2, "Undo groups"). Each session keeps its last
// maxSteps steps. A step is one command, or a run of the session's commands
// with the same group (a drag): for each look and dimmer it touched, how it
// was before the step and how the step left it. Undo puts each back as it
// was before, and touches nothing else.

// maxSteps is how far back a screen's undo goes (plan decision 9).
const maxSteps = 20

// undoStep is one step of a screen's undo.
type undoStep struct {
	group string
	items []undoItem
}

// undoItem is one thing a step changed: a look (look set) or a dimmer
// (dimmer set).
type undoItem struct {
	// look is the look's id. before is the look as it was before the step,
	// and place where it was in the stack; nil when the step put it on.
	// after is the look as the step left it; nil when the step took it off.
	look          string
	before, after *stack.Layer
	place         stack.Place

	dimmer *dimmerItem
}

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
	return "look/" + i.look
}

// addStep adds what a command did to its session's undo: a step of its
// own, or, when one of the session's steps has the same group, to that
// step, which then counts as the newest (keeping how each thing was before
// the group, and how it is now). A group is one step however its commands
// interleave with others.
func (t *sessions) addStep(s *session, group string, items []undoItem) {
	if len(items) == 0 {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if group != "" {
		if i := slices.IndexFunc(s.steps, func(st *undoStep) bool { return st.group == group }); i >= 0 {
			step := s.steps[i]
			s.steps = append(slices.Delete(s.steps, i, i+1), step)
			step.merge(items)
			return
		}
	}
	s.steps = append(s.steps, &undoStep{group: group, items: items})
	if len(s.steps) > maxSteps {
		s.steps = s.steps[len(s.steps)-maxSteps:]
	}
}

// merge adds a group's later changes to its step: a thing already in it
// keeps how it was before, and takes how it is now.
func (st *undoStep) merge(items []undoItem) {
	for _, it := range items {
		j := slices.IndexFunc(st.items, func(x undoItem) bool { return x.key() == it.key() })
		switch {
		case j < 0:
			st.items = append(st.items, it)
		case it.dimmer != nil:
			st.items[j].dimmer.after = it.dimmer.after
		default:
			st.items[j].after = it.after
		}
	}
}

// lastStep is the session's newest step, or nil.
func (t *sessions) lastStep(s *session) *undoStep {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(s.steps) == 0 {
		return nil
	}
	return s.steps[len(s.steps)-1]
}

// undoText is what the session's Undo would take back now, as its button
// says it, or nil when there is nothing.
func (u *ui) undoText(s *session) *string {
	step := u.sessions.lastStep(s)
	if step == nil {
		return nil
	}
	text := u.stepText(step)
	return &text
}

// stepText says what undoing a step does: "Take Warm white off Porch",
// "Set Porch back to 60%", or two of them joined; a longer step is counted.
func (u *ui) stepText(step *undoStep) string {
	var parts []string
	for _, it := range step.items {
		parts = append(parts, u.itemText(it))
	}
	switch len(parts) {
	case 1:
		return parts[0]
	case 2:
		return parts[0] + " and " + lowerFirst(parts[1])
	}
	return "Take back " + strconv.Itoa(len(parts)) + " changes"
}

func (u *ui) itemText(it undoItem) string {
	if d := it.dimmer; d != nil {
		return fmt.Sprintf("Set %s back to %s", u.dimmerName(d.zone), percent(d.before))
	}
	switch {
	case it.before == nil && it.after != nil:
		return fmt.Sprintf("Take %s off %s", u.app.LookName(*it.after), u.app.PlaceName(*it.after))
	case it.before != nil && it.after == nil:
		return fmt.Sprintf("Put %s back on %s", u.app.LookName(*it.before), u.app.PlaceName(*it.before))
	case it.before != nil && !stack.SamePlace(*it.before, *it.after):
		return fmt.Sprintf("Put %s back on %s", u.app.LookName(*it.before), u.app.PlaceName(*it.before))
	case it.before != nil:
		return fmt.Sprintf("Put %s on %s back as it was", u.app.LookName(*it.before), u.app.PlaceName(*it.before))
	}
	return "Take back a change"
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

func percent(v float64) string { return strconv.Itoa(int(math.Round(v*100))) + "%" }

func lowerFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToLower(s[:1]) + s[1:]
}

// undoRun is undo: take back this screen's newest step, and nothing else.
// If someone else changed what the step touched since, it asks first
// (needs_confirm) and, confirmed, puts it back as it was before the step
// all the same. A reorder is not a change here: E1 does not stamp a look
// that only moved, so nothing relies on it (decision E1.6).
func undoRun(x *run, _ any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	step := x.u.sessions.lastStep(x.s)
	if step == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_undo", Text: "There is nothing of this screen's to undo."}
	}
	text := x.u.stepText(step)
	if others := x.u.since(x.s, step); len(others) > 0 && !x.confirm {
		return CommandReply{}, &ErrorDetail{Code: "needs_confirm",
			Text: "Since your change, " + joinAnd(others) + ". Undo puts back what you changed as it was before.",
			Fix:  text + " anyway?"}
	}
	// The dimmers first, together: all of them or none.
	var dimmers []app.DimmerChange
	var ids []string
	for _, it := range step.items {
		if d := it.dimmer; d != nil {
			dimmers = append(dimmers, app.DimmerChange{Zone: d.zone, Level: d.before})
			ids = append(ids, d.zone)
		}
	}
	if len(dimmers) > 0 {
		if _, err := x.u.app.SetDimmers(x.by, dimmers, x.guard); err != nil {
			return CommandReply{}, refusal(err, "cannot_undo", "That can't be put back: "+err.Error()+".")
		}
	}
	// Then the looks, newest change first.
	for i := len(step.items) - 1; i >= 0; i-- {
		it := step.items[i]
		if it.dimmer != nil {
			continue
		}
		if err := x.restore(it.look, it.before, it.place); err != nil {
			// What was undone leaves the step; the rest stays for the
			// next Undo.
			x.u.sessions.keepItems(x.s, step, func(j int, it undoItem) bool { return j <= i && it.dimmer == nil })
			if errors.Is(err, errTooLate) {
				return CommandReply{}, &errLateAtChange
			}
			return CommandReply{}, &ErrorDetail{Code: "cannot_undo", Text: "That can't be put back: " + err.Error() + "."}
		}
		ids = append(ids, it.look)
	}
	x.u.sessions.popStep(x.s, step)
	return CommandReply{IDs: ids, Text: x.by.Name() + " undid: " + lowerFirst(text)}, nil
}

// restore makes the look id what want says (nil: not on the house),
// whatever it is now: changed back in place, put back where it was (place)
// with its id, seed and owner, or taken off. It is the inverse every step
// is undone with.
func (x *run) restore(id string, want *stack.Layer, place stack.Place) error {
	cur, live := x.u.app.Stack.Get(id)
	switch {
	case want == nil && !live:
		return nil
	case want == nil:
		_, err := x.stack().Remove(x.by, id)
		if errors.Is(err, stack.ErrNotFound) {
			return nil
		}
		return err
	case !live:
		_, err := x.stack().PutBack(x.by, *want, place)
		return err
	case sameLook(cur, *want):
		return nil
	}
	fn := func(l *stack.Layer) {
		l.Name, l.Effect, l.Preset = want.Name, want.Effect, want.Preset
		l.Params = maps.Clone(want.Params)
		l.SetPlace(want.Areas(), want.Except)
		l.Lifetime = want.Lifetime
	}
	var err error
	if cur.Owner != want.Owner {
		_, _, err = x.stack().EditOwner(x.by, id, want.Owner, fn)
	} else {
		_, _, err = x.stack().Edit(x.by, id, fn)
	}
	return err
}

// since says what someone other than this screen changed, of what the step
// touched, after the step: each look or dimmer that is neither as the step
// left it nor already as it was before.
func (u *ui) since(s *session, step *undoStep) []string {
	mine := s.by()
	var out []string
	dimmers := u.app.Dimmers()
	for _, it := range step.items {
		if d := it.dimmer; d != nil {
			cur := dimmers.Master
			if d.zone != "" {
				cur = dimmers.Zones[d.zone]
			}
			if cur.Level != d.after && cur.Level != d.before && !cur.By.Is(mine) {
				out = append(out, fmt.Sprintf("%s set %s to %s", whoName(cur.By), u.dimmerName(d.zone), percent(cur.Level)))
			}
			continue
		}
		cur, live := u.app.Stack.Get(it.look)
		switch {
		case live && (it.after != nil && sameLook(cur, *it.after) || it.before != nil && sameLook(cur, *it.before)):
		case live && cur.ChangedBy.Is(mine):
		case live && it.after == nil:
			out = append(out, fmt.Sprintf("%s put %s back on", whoName(cur.ChangedBy), u.app.LookName(cur)))
		case live:
			out = append(out, fmt.Sprintf("%s changed %s", whoName(cur.ChangedBy), u.app.LookName(cur)))
		case it.after != nil && it.before != nil:
			out = append(out, fmt.Sprintf("%s took %s off", u.takenOffBy(it.look), u.app.LookName(*it.after)))
		}
	}
	return out
}

// takenOffBy is who last took the look id off, from the history.
func (u *ui) takenOffBy(id string) string {
	entries := u.app.Journal.Entries()
	for i := len(entries) - 1; i >= 0; i-- {
		e := entries[i]
		if (e.What == journal.TakeOff || e.What == journal.TakeOffAll || e.What == journal.Expire || e.What == journal.Drop) &&
			(e.What == journal.TakeOffAll || slices.Contains(e.IDs, id)) {
			return whoName(e.By)
		}
	}
	return "Someone"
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
func sameLook(a, b stack.Layer) bool {
	return a.ID == b.ID && a.Name == b.Name && a.Owner == b.Owner && a.Effect == b.Effect && a.Preset == b.Preset &&
		stack.SamePlace(a, b) && a.Lifetime.For == b.Lifetime.For && a.Lifetime.Until.Equal(b.Lifetime.Until) &&
		(len(a.Params) == 0 && len(b.Params) == 0 || reflect.DeepEqual(a.Params, b.Params))
}

// popStep drops step from the session's undo once it is undone.
func (t *sessions) popStep(s *session, step *undoStep) {
	t.mu.Lock()
	defer t.mu.Unlock()
	s.steps = slices.DeleteFunc(s.steps, func(x *undoStep) bool { return x == step })
}

// keepItems keeps only the step's items keep says: the rest were undone.
func (t *sessions) keepItems(s *session, step *undoStep, keep func(int, undoItem) bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	var left []undoItem
	for j, it := range step.items {
		if keep(j, it) {
			left = append(left, it)
		}
	}
	step.items = left
	if len(left) == 0 {
		s.steps = slices.DeleteFunc(s.steps, func(x *undoStep) bool { return x == step })
	}
}

// joinAnd joins sentences with commas and "and".
func joinAnd(parts []string) string {
	if len(parts) < 2 {
		return strings.Join(parts, "")
	}
	return strings.Join(parts[:len(parts)-1], ", ") + " and " + parts[len(parts)-1]
}

// conflictSettle is conflict.settle: the look this screen is adjusting was
// changed elsewhere ("Changed on the kitchen tablet"), and the person
// chooses. "theirs" keeps the other change: the look leaves this screen's
// undo, so Undo never fights it. "mine" puts back the look as this
// screen's newest step left it, as a step of its own that Undo takes back.
func conflictSettle(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ConflictSettle)
	step, item := x.u.sessions.lastTouch(x.s, c.Look)
	if step == nil {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_settle", Text: "This screen hasn't changed that look."}
	}
	switch c.Keep {
	case "theirs":
		x.noUndo = true
		x.u.sessions.forgetLook(x.s, c.Look)
		name := c.Look
		if l, ok := x.u.app.Stack.Get(c.Look); ok {
			name = x.u.app.LookName(l)
		} else if item.after != nil {
			name = x.u.app.LookName(*item.after)
		}
		return CommandReply{IDs: []string{c.Look}, Text: "Kept the other change to " + name}, nil
	case "mine":
		if item.after == nil {
			return CommandReply{}, &ErrorDetail{Code: "nothing_to_settle", Text: "This screen took that look off; there is nothing of it to put back."}
		}
		cur, live := x.u.app.Stack.Get(c.Look)
		place, _ := x.u.app.Stack.PlaceOf(c.Look)
		if !live {
			place = item.place
		}
		if err := x.restore(c.Look, item.after, place); err != nil {
			return CommandReply{}, x.refused(err)
		}
		back := undoItem{look: c.Look, after: item.after, place: place}
		if live {
			back.before = &cur
		}
		x.undo = append(x.undo, back)
		return CommandReply{IDs: []string{c.Look}, Text: fmt.Sprintf("%s put %s back as it was", x.by.Name(), x.u.app.LookName(*item.after))}, nil
	}
	return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: `Keep "theirs" or "mine", not "` + c.Keep + `".`}
}

// lastTouch is the session's newest step that changed the look id, and its
// item for it.
func (t *sessions) lastTouch(s *session, id string) (*undoStep, undoItem) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for i := len(s.steps) - 1; i >= 0; i-- {
		for _, it := range s.steps[i].items {
			if it.dimmer == nil && it.look == id {
				return s.steps[i], it
			}
		}
	}
	return nil, undoItem{}
}

// forgetLook drops the look id from every step of the session's undo; a step
// left with nothing goes.
func (t *sessions) forgetLook(s *session, id string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, st := range s.steps {
		st.items = slices.DeleteFunc(st.items, func(it undoItem) bool { return it.dimmer == nil && it.look == id })
	}
	s.steps = slices.DeleteFunc(s.steps, func(st *undoStep) bool { return len(st.items) == 0 })
}
