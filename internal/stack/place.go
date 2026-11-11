// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"errors"
	"fmt"
	"slices"
)

// ErrEmptyPlace is what Validate returns (wrapped) for a place whose
// excepted areas leave none of its pixels. Edit takes such a layer off.
var ErrEmptyPlace = errors.New("nothing is left of its place")

// ErrTakenOff is returned by Edit when the edit left the layer's place
// empty, so it took the layer off instead (as Remove does).
var ErrTakenOff = errors.New("its place became empty, so it was taken off")

// Areas returns the areas a layer is on, in order: Targets, or Target
// alone. It's nil for a layer with no place.
func (l *Layer) Areas() []string {
	if len(l.Targets) > 0 {
		return slices.Clone(l.Targets)
	}
	if l.Target != "" {
		return []string{l.Target}
	}
	return nil
}

// IsSet reports whether the place is more than one area with nothing
// taken off (whether it carries Targets and Except).
func (l *Layer) IsSet() bool { return len(l.Targets) > 0 }

// SetPlace sets the place to targets less except, in the stored form: a
// lone area with nothing excepted is Target alone; anything else is
// Targets and Except with Target the first of Targets. Repeated ids are
// dropped. With no targets, the place is empty (Edit then takes the layer
// off).
//
// Targets that are also taken off go behind the others (each group keeps
// its order), so Target, which old readers and the default travel go by,
// names a place the look is still on whenever there is one. The stack
// can't see overlaps: a target covered only by another area in except
// keeps its place in the order.
func (l *Layer) SetPlace(targets, except []string) {
	targets, except = unique(targets), unique(except)
	off := func(a string) bool { return slices.Contains(except, a) }
	targets = append(slices.DeleteFunc(slices.Clone(targets), off),
		slices.DeleteFunc(slices.Clone(targets), func(a string) bool { return !off(a) })...)
	if len(targets) == 0 {
		targets = nil
	}
	l.Targets, l.Except = nil, nil
	switch {
	case len(targets) == 0:
		l.Target = ""
	case len(targets) == 1 && len(except) == 0:
		l.Target = targets[0]
	default:
		l.Target, l.Targets, l.Except = targets[0], targets, except
	}
}

// SetTarget makes the place one area, replacing the whole set.
func (l *Layer) SetTarget(area string) { l.SetPlace([]string{area}, nil) }

// TakeOffArea takes areas off the place by adding them to Except, so
// what is underneath shows there. The areas stay in Targets (behind the
// places the look is still on): taking a look off one of its places means
// "not here", which also covers where that place overlaps the others. If
// nothing is left, Edit takes the layer off. An area the look isn't on is
// stored all the same; a caller that cares checks Engine.Showing first.
func (l *Layer) TakeOffArea(areas ...string) {
	l.SetPlace(l.Areas(), append(slices.Clone(l.Except), areas...))
}

// AddArea puts the layer on area as well. An area that was taken off
// comes back (it leaves Except); any other area joins Targets.
//
// Except always wins: an area inside one still taken off stays dark
// (everything less the shed, plus the shed's north face, is still
// everything less the shed). AddArea can't see that, so a caller that
// adds an area checks Engine.Showing afterwards, and takes the covering
// area out of Except or says why it can't.
func (l *Layer) AddArea(area string) {
	targets, except := l.Areas(), slices.Clone(l.Except)
	if i := slices.Index(except, area); i >= 0 {
		except = slices.Delete(except, i, i+1)
	} else if !slices.Contains(targets, area) {
		targets = append(targets, area)
	}
	l.SetPlace(targets, except)
}

// SamePlace reports whether two layers are on the same place, as stored.
func SamePlace(a, b Layer) bool { return samePlace(a, b) }

// samePlace reports whether two layers are on the same place, as stored.
func samePlace(a, b Layer) bool {
	return a.Target == b.Target && slices.Equal(a.Targets, b.Targets) && slices.Equal(a.Except, b.Except)
}

// checkPlace makes sure l's place is in the stored form, fixing what can
// be fixed without guessing: a lone Target with Except gains Targets, a
// set with no Target gets its first, a set of one area with nothing
// excepted becomes Target alone. A Target that isn't the first of
// Targets is an error: the caller changed one and not the other.
func checkPlace(l *Layer) error {
	if len(l.Targets) == 0 {
		if len(l.Except) > 0 && l.Target != "" {
			l.SetPlace([]string{l.Target}, l.Except)
		}
	} else {
		if l.Target != "" && l.Target != l.Targets[0] {
			return fmt.Errorf("target %q isn't the first of targets %q (use SetTarget to replace the place)", l.Target, l.Targets)
		}
		l.SetPlace(l.Targets, l.Except)
	}
	if l.Target == "" {
		return errors.New("layer needs a target area")
	}
	if slices.Contains(l.Except, "") || slices.Contains(l.Targets, "") {
		return errors.New("an area id in the place is empty")
	}
	return nil
}

// unique returns ids without repeats, in their first order, or nil.
func unique(ids []string) []string {
	var out []string
	for _, id := range ids {
		if !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	return out
}
