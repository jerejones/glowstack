// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
)

// A step's label (E-words, rule 1): what the step did, in the design's
// form, what a person calls the thing and then a past participle ("Warm
// white put on", "Timed Aurora off", "Porch set to 70%"), so it reads
// after "Undo:", "Undone:", "Redo:" and "Redone:" and is true before and
// after. Two forms: the label, short, for the button; the full form, with
// where, for the line said once it is done or undone ("Warm white put on
// Porch").
//
// A label is worked out from the step's items, never from a command's
// sentence: each item holds the values before and after. On the undo list
// it goes from before to after, what was done; on the redo list from after
// (what is there now) to before (what the redo applies), what it will do.
// So a redo always says what it will apply (decision 33, addendum): an
// exact inverse reads as its step did, an inexact one as what it holds.

// labelSide is which way a step is read: done, from its items' before to
// their after (the undo list); or to be done, from after to before (the
// redo list).
type labelSide bool

const (
	sideDone   labelSide = true
	sideToRedo labelSide = false
)

// saidPart is one item said: a look put on or taken off (verb, with the look
// and where, so several are said together), or a sentence of its own.
type saidPart struct {
	verb        string // "put on", "taken off", or "" for a sentence
	look, where string
	label, full string
}

// labelsOf are the newest step's label and full form on a list, nil when
// the list is empty.
func (u *ui) labelsOf(steps []*undoStep, side labelSide) (label, full *string) {
	if len(steps) == 0 {
		return nil, nil
	}
	l, f := u.stepLabel(steps[len(steps)-1], side)
	return &l, &f
}

// stepLabel is a step's label and full form, read from side.
func (u *ui) stepLabel(step *undoStep, side labelSide) (label, full string) {
	// A group's name, which the step's name item holds: the group may be
	// gone from the site once the step is undone.
	named := map[string]string{}
	for _, it := range step.items {
		if v := it.value; v != nil && (strings.HasPrefix(v.key, "name/") || strings.HasPrefix(v.key, "tname/")) {
			for _, n := range []any{v.after, v.before} {
				if n, ok := n.(string); ok && n != "" {
					named[v.key] = n // a group's or a travel's name, by its item's key
					break
				}
			}
		}
	}
	var parts []saidPart
	for _, it := range step.items {
		if p, ok := u.itemPart(it, side, named); ok {
			parts = append(parts, p)
		}
	}
	return joinParts(parts)
}

// joinParts says several parts as one label and one full form: looks put
// on (or taken off) together ("Red comet and Warm white put on"; past two,
// "3 looks put on"), and past one kind, the first and how many more.
func joinParts(parts []saidPart) (label, full string) {
	if len(parts) == 0 {
		return "A change that is already as it was", "A change that is already as it was"
	}
	var groups []string // the verbs in order of first use, then sentences
	byVerb := map[string][]saidPart{}
	var labels, fulls []string
	for _, p := range parts {
		if p.verb == "" {
			labels, fulls = append(labels, p.label), append(fulls, p.full)
			continue
		}
		if _, ok := byVerb[p.verb]; !ok {
			groups = append(groups, p.verb)
		}
		byVerb[p.verb] = append(byVerb[p.verb], p)
	}
	var gl, gf []string
	for _, v := range groups {
		ps := byVerb[v]
		if len(ps) == 1 {
			gl, gf = append(gl, ps[0].label), append(gf, ps[0].full)
			continue
		}
		var looks, wheres []string
		for _, p := range ps {
			looks = append(looks, p.look)
			wheres = append(wheres, p.look+" on "+p.where)
		}
		if len(ps) == 2 {
			gl = append(gl, joinAnd(looks)+" "+v)
		} else {
			gl = append(gl, strconv.Itoa(len(ps))+" looks "+v)
		}
		gf = append(gf, capList(wheres)+" "+v)
	}
	labels, fulls = append(gl, labels...), append(gf, fulls...)
	if len(labels) == 1 {
		return labels[0], fulls[0]
	}
	// Past one kind, the first and how many more; a first that is several
	// looks is said as their count, so the label stays one part long.
	if len(groups) > 0 && len(byVerb[groups[0]]) > 1 {
		labels[0] = strconv.Itoa(len(byVerb[groups[0]])) + " looks " + groups[0]
	}
	label = labels[0] + " and " + more(len(labels)-1)
	if len(fulls) <= 3 {
		return label, joinAnd(fulls)
	}
	return label, strings.Join(fulls[:3], ", ") + " and " + more(len(fulls)-3)
}

// capList is at most three things, then how many more.
func capList(xs []string) string {
	if len(xs) <= 3 {
		return joinAnd(xs)
	}
	return strings.Join(xs[:3], ", ") + " and " + strconv.Itoa(len(xs)-3) + " more"
}

func more(n int) string {
	if n == 1 {
		return "1 more change"
	}
	return strconv.Itoa(n) + " more changes"
}

// itemPart is one item said from side; false when it says nothing (a
// value another item of the step speaks for, or nothing that differs).
func (u *ui) itemPart(it undoItem, side labelSide, named map[string]string) (saidPart, bool) {
	switch {
	case it.dimmer != nil:
		to := it.dimmer.after
		if side == sideToRedo {
			to = it.dimmer.before
		}
		s := upperFirst(u.dimmerName(it.dimmer.zone)) + " set to " + levelWords(to)
		return saidPart{label: s, full: s}, true
	case it.value != nil:
		return u.valuePart(it.value, side, named)
	case it.lib != nil:
		from, to := it.lib.before, it.lib.after
		if side == sideToRedo {
			from, to = to, from
		}
		s := u.libDone(it.lib.id, from, to)
		return saidPart{label: s, full: s}, true
	case it.show != nil:
		from, to := it.show.before, it.show.after
		if side == sideToRedo {
			from, to = to, from
		}
		s := showDone(it.show.name, from, to)
		return saidPart{label: s, full: s}, true
	case it.timed != nil:
		from, to := it.timed.before, it.timed.after
		if side == sideToRedo {
			from, to = to, from
		}
		return u.timedPart(it.timed.key, from, to)
	}
	return u.lookPart(it, side)
}

// lookPart is a look item said from side: put on, taken off (everywhere or
// from saidPart of its place), moved, or a setting changed.
func (u *ui) lookPart(it undoItem, side labelSide) (saidPart, bool) {
	// Whether the look was on before the step, and is after it, and the
	// look in each state.
	beforeOn := !it.putOn
	afterOn := it.after != nil
	base, ok := it.layer()
	if !ok {
		return saidPart{}, false
	}
	beforeL, afterL := it.restored(base), base
	fromOn, toOn, from, to := beforeOn, afterOn, beforeL, afterL
	if side == sideToRedo {
		fromOn, toOn, from, to = afterOn, beforeOn, afterL, beforeL
	}
	look := func(l stack.Layer) string { return u.app.LookName(l) }
	switch {
	case !fromOn && toOn:
		return saidPart{verb: "put on", look: look(to), where: u.app.PlaceName(to),
			label: look(to) + " put on", full: look(to) + " put on " + u.app.PlaceName(to)}, true
	case fromOn && !toOn:
		return saidPart{verb: "taken off", look: look(from), where: u.app.PlaceName(from),
			label: look(from) + " taken off", full: look(from) + " taken off " + u.app.PlaceName(from)}, true
	case !fromOn:
		return saidPart{}, false // put on and taken off again: nothing to say
	}
	keys := fieldKeys(from, to)
	keys = slices.DeleteFunc(keys, func(k string) bool { return k == "owner" })
	name, where := look(to), u.app.PlaceName(to)
	switch {
	case len(keys) == 0:
		return saidPart{}, false
	case len(keys) == 1 && keys[0] == "place":
		if off := u.offPart(from, to); off != "" {
			s := name + " taken off " + off
			return saidPart{label: s, full: s}, true
		}
		return saidPart{label: name + " moved", full: name + " moved to " + where}, true
	case len(keys) == 1 && strings.HasPrefix(keys[0], "settings/"):
		// The setting as the screens pair it with its value: its label,
		// then the value where the house has a word for it (valueText).
		said := u.valueText(to, keys[0])
		if !u.saysValue(to, keys[0]) {
			// A setting's caption with no word for its value is not a
			// phrase of its own ("Shifted along by"): the look changed
			// (E-words review 1, S1).
			return saidPart{label: name + " changed", full: name + " on " + where + " changed"}, true
		}
		return saidPart{label: name + " changed: " + said, full: name + " on " + where + " changed: " + said}, true
	}
	return saidPart{label: name + " changed", full: name + " on " + where + " changed"}, true
}

// saysValue reports whether valueText says a value for the setting key of
// l, or a phrase complete without one: a word for its value, See-through,
// or that the look no longer sets it.
func (u *ui) saysValue(l stack.Layer, key string) bool {
	name := strings.TrimPrefix(key, "settings/")
	if last := name[strings.LastIndex(name, ".")+1:]; last == "blend" || last == "opacity" {
		return true
	}
	v, ok := l.Params[name]
	return !ok || u.settingWord(l, name, v) != ""
}

// layer is the look an item is about, as the step left it (or, taken off
// by the step, as it was then); false for an item about no look.
func (i undoItem) layer() (stack.Layer, bool) {
	switch {
	case i.after != nil:
		return *i.after, true
	case i.off != nil:
		return i.off.Layer, true
	}
	return stack.Layer{}, false
}

// offPart is the saidPart of its place a look was taken off, going from from
// to to, in words ("Office"); "" when to is not from less some of it.
func (u *ui) offPart(from, to stack.Layer) string {
	fa, ta := from.Areas(), to.Areas()
	var off []string
	switch {
	case slices.Equal(fa, ta):
		for _, e := range to.Except {
			if !slices.Contains(from.Except, e) {
				off = append(off, u.app.PlaceWord(e))
			}
		}
		if len(off) == 0 || slices.ContainsFunc(from.Except, func(e string) bool { return !slices.Contains(to.Except, e) }) {
			return ""
		}
	case slices.Equal(from.Except, to.Except) && len(ta) < len(fa) && !slices.ContainsFunc(ta, func(a string) bool { return !slices.Contains(fa, a) }):
		for _, a := range fa {
			if !slices.Contains(ta, a) {
				off = append(off, u.app.PlaceWord(a))
			}
		}
	default:
		return ""
	}
	return joinAnd(off)
}

// valuePart is a places, travels or controller value said from side. A
// value with no words of its own (a side effect another item of the step
// speaks for: a new group's name and place in the order) says nothing.
func (u *ui) valuePart(v *valueItem, side labelSide, named map[string]string) (saidPart, bool) {
	if v.text == "" {
		return saidPart{}, false
	}
	from, to := v.before, v.after
	if side == sideToRedo {
		from, to = to, from
	}
	kind, id, _ := strings.Cut(v.key, "/")
	cfg := u.app.Current().Config
	var s string
	switch kind {
	case "name":
		was, now := u.placeNameAs(id, from), u.placeNameAs(id, to)
		s = was + " renamed " + now
	case "tname":
		was, now := travelNameAs(id, from), travelNameAs(id, to)
		s = was + " renamed " + now
	case "group":
		name := cmp.Or(named["name/"+id], u.placeNameAs(id, nil))
		switch {
		case isNone(from):
			s = "Group " + name + " made"
		case isNone(to):
			s = "Group " + name + " deleted"
		default:
			s = "Group " + name + " changed"
		}
	case "also":
		s = u.app.PlaceWord(id) + "'s other names changed"
	case "order":
		if moved := orderMoved(v.moved, from, to); moved != "" {
			if id == "travel" {
				s = travelName(cfg, moved) + " moved in the list"
			} else {
				s = u.app.PlaceWord(moved) + " moved in the list"
			}
		} else {
			s = "The order changed"
		}
	case "travel":
		name := cmp.Or(named["tname/"+id], travelName(cfg, id))
		f, _ := from.(travelDef)
		t, _ := to.(travelDef)
		switch {
		case t.Gone && !f.Gone:
			s = name + " deleted"
		case f.Gone && !t.Gone:
			// Only a travel's making goes from none to one: the undo of a
			// deletion is no step, and the redo of an undone deletion
			// deletes (E-words review 1, M2). A copy says what of.
			s = name + " " + cmp.Or(v.made, "made")
		case t.Fields == nil && f.Fields != nil:
			s = name + "'s original restored" // the config's own definition again
		default:
			s = name + " changed"
		}
	case "mark":
		name := u.controllerName(id)
		if off, _ := to.(bool); off {
			s = name + " marked as expected off"
		} else {
			s = name + " no longer marked as expected off"
		}
	default:
		s = "The places changed" // a value with no words of its own yet: never "already as it was"
	}
	return saidPart{label: s, full: s}, true
}

// orderMoved is the one thing a change of an order moves, from the order
// before to the order after: the command's own subject (moved) only when
// it is what this transition moves, else what the two orders show, else
// "" (E-words review 1, M1). An order the overlay did not list (none
// before) cannot be checked, and keeps the command's subject.
func orderMoved(moved string, from, to any) string {
	f, _ := from.([]string)
	t, _ := to.([]string)
	if len(f) == 0 || len(t) == 0 {
		return moved
	}
	if moved != "" && slices.Contains(f, moved) && slices.Contains(t, moved) && !slices.Equal(f, t) {
		without := func(xs []string) []string {
			return slices.DeleteFunc(slices.Clone(xs), func(x string) bool { return x == moved })
		}
		if slices.Equal(without(f), without(t)) {
			return moved
		}
	}
	return movedIn(from, to)
}

// isNone reports whether a value is unset: nil, or an empty list.
func isNone(v any) bool {
	if v == nil {
		return true
	}
	r := reflect.ValueOf(v)
	return (r.Kind() == reflect.Slice || r.Kind() == reflect.Map) && r.Len() == 0
}

// placeNameAs is a place's name as a value of its name holds it: the value
// given, else (none, or "") its name in the config files, else its id in
// words.
func (u *ui) placeNameAs(id string, v any) string {
	if n, ok := v.(string); ok && n != "" {
		return n
	}
	s := u.gens.get(u.app).site
	switch p, g, st := findPlace(s, id); {
	case p != nil:
		return cmp.Or(p.ConfigName, p.Name)
	case g != nil:
		return cmp.Or(g.ConfigName, g.Name)
	case st != nil:
		return st.Name
	}
	return names.Humanize(id)
}

// travelNameAs is a travel's name as a value of its name holds it.
func travelNameAs(id string, v any) string {
	if n, ok := v.(string); ok && n != "" {
		return n
	}
	return names.Humanize(id)
}

// movedIn is the one id whose move turns order from into order to; "" when
// no single move does.
func movedIn(from, to any) string {
	f, _ := from.([]string)
	t, _ := to.([]string)
	if len(f) != len(t) || slices.Equal(f, t) {
		return ""
	}
	for _, id := range t {
		without := func(xs []string) []string {
			return slices.DeleteFunc(slices.Clone(xs), func(x string) bool { return x == id })
		}
		if slices.Contains(f, id) && slices.Equal(without(f), without(t)) {
			return id
		}
	}
	return ""
}

// libDone says a saved look's change from one entry to another: an
// entry with no saved version is the config's own look, when the config
// has one, else no look at all.
func (u *ui) libDone(id string, from, to libState) string {
	orig, inConfig := configOriginal(u.app.Current().Config, id)
	nameOf := func(st libState) string {
		switch {
		case st.saved != nil && st.saved.Name != "":
			return st.saved.Name
		case st.saved == nil && inConfig && orig.Name != "":
			return orig.Name
		}
		return names.Humanize(id)
	}
	exists := func(st libState) bool { return st.saved != nil || inConfig }
	from_, to_ := nameOf(from), nameOf(to)
	switch {
	case !exists(from) && exists(to):
		return to_ + " saved"
	case exists(from) && !exists(to):
		return from_ + " deleted"
	case from.pinned != to.pinned && sameLib(libState{saved: from.saved, orig: from.orig}, libState{saved: to.saved, orig: to.orig}):
		if to.pinned {
			return to_ + " made a favorite"
		}
		return to_ + " no longer a favorite"
	case to.saved == nil && from.saved != nil:
		return to_ + "'s original restored"
	case from_ != to_:
		return from_ + " renamed " + to_
	}
	return to_ + " changed"
}

// showDone says a kept show's change from one entry to another.
func showDone(name string, from, to showEntry) string {
	switch {
	case to.show == nil && from.show != nil && from.orig == "":
		return name + " deleted"
	case to.show == nil:
		return name + "'s original restored"
	}
	return name + " saved"
}

// timedPart says a timed look's (or the location's) change from one value
// to another.
func (u *ui) timedPart(key string, from, to any) (saidPart, bool) {
	if key == "location" {
		return saidPart{label: "Location changed", full: "Location changed"}, true
	}
	f, _ := from.(*schedule.Entry)
	t, _ := to.(*schedule.Entry)
	e := t
	if e == nil {
		e = f
	}
	if e == nil {
		return saidPart{}, false
	}
	look := u.app.LookName(stack.Layer{Preset: e.Look})
	var verb string
	switch {
	case f == nil:
		verb = "added"
	case t == nil:
		verb = "removed"
	case f.On != t.On:
		verb = onOff(t.On)
	default:
		verb = "changed"
	}
	return saidPart{label: fmt.Sprintf("Timed %s %s", look, verb), full: fmt.Sprintf("Timed %s on %s %s", look, u.app.PlaceWord(e.Place), verb)}, true
}

// keptMoved is the subject an order's inverse keeps: the command's, only
// when the order the undo replaced is the one the command left, so the
// inverse moves that same thing back; else none, and its label reads the
// two orders (E-words review 1, M1).
func keptMoved(v *valueItem, was any) string {
	if sameValue(was, v.after) {
		return v.moved
	}
	return ""
}
