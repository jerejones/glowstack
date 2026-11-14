// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"slices"

	"github.com/jerejones/glowstack/internal/stack"
)

// The command bar's try-on (decision 30). One look per screen, with a
// fixed item, barKey, set whole by tryon.bar at each reading the bar
// shows: a saved look or a quick light on a place, or none. There is no
// start and no id per opening, so there can never be two bar looks, and
// whatever a lost answer leaves is the same look the next reading
// overwrites.
//
// Ordered as a whole by seq: a press below the bar's last accepted press
// ("tryon/b", also marked by tryon.drop of the bar's look) or below the
// try-on's mark (a Discard, a Put on, a replacing start: "tryon",
// decision 28) is skipped and changes nothing. None records its seq even
// when there is no bar look, so a set still on its way when the bar
// closed makes nothing. A reading that cannot be tried on (a look that is
// gone, a place that lights nothing, the try-on full) is answered done
// with Why, takes the bar's look away and records its seq, so an older
// picture never stays under a newer sentence; malformed arguments and the
// admission refusals change nothing.

// barKey is the command bar's item in a try-on.
const barKey = "b"

// tryOnBar is tryon.bar.
func tryOnBar(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TryOnBar)
	u := x.u
	asked := 0
	for _, s := range []string{c.Look, c.Quick} {
		if s != "" {
			asked++
		}
	}
	if c.None && (asked > 0 || c.Place != nil || c.Settings != nil || c.Lifetime != nil) || !c.None && asked != 1 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "The bar tries on one thing, a saved look or a quick light, or none."}
	}
	var quick *ErrorDetail
	if c.Quick != "" {
		if _, quick = quickLayer(c.Quick); quick != nil {
			return CommandReply{}, quick
		}
	}
	if c.Place != nil { // a group is its places (E7.4)
		c.Place = &PlaceSet{Targets: u.expand(c.Place.Targets), Except: u.expand(c.Place.Except)}
		if len(c.Place.Targets) == 0 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A try-on needs a place to be on."}
		}
	}
	if c.Lifetime != nil {
		if _, bad := x.until(c.Lifetime); bad != nil {
			return CommandReply{}, bad
		}
	}
	// Ordered as a whole: pressed before this screen's try-on was discarded, put on or replaced, or before the
	// bar's last press, it makes nothing.
	if x.below("tryon") || !x.inOrder("tryon/"+barKey) {
		return CommandReply{Skipped: true, IDs: []string{barKey}, Text: "A later reading of the command bar was already shown, so that one wasn't."}, nil
	}
	t := u.tryOnOf(x.s)
	st := u.synced(x.eng(), t, t.load(), x.house())
	i := st.find(barKey)
	without := func() []tryItem {
		if i < 0 {
			return st.items
		}
		return slices.Delete(slices.Clone(st.items), i, i+1)
	}
	if c.None {
		if i >= 0 {
			x.stage(t, st.with(without()))
			x.then = func() { u.tries.assign() }
		}
		return CommandReply{IDs: []string{barKey}, Text: x.by.Name() + " closed the command bar"}, nil
	}
	// What cannot be tried on takes the bar's look away, with why, and keeps the order (decision 30).
	cannot := func(why *ErrorDetail) (CommandReply, *ErrorDetail) {
		if i >= 0 {
			x.stage(t, st.with(without()))
			x.then = func() { u.tries.assign() }
		}
		return CommandReply{IDs: []string{barKey}, Why: why, Text: why.Text}, nil
	}
	it := tryItem{key: barKey, bar: true, seq: x.seq, set: map[string]bool{}}
	l, bad := x.newBarLayer(c)
	if bad != nil {
		return cannot(bad)
	}
	if bad := x.shape(&l, &it, c.Place, c.Settings, c.Lifetime); bad != nil {
		if bad.Code == "bad_request" {
			return CommandReply{}, bad
		}
		return cannot(bad)
	}
	items := slices.Clone(st.items)
	if i >= 0 {
		// The same look keeps its seed and its start, so a sparkle does not jump at each key.
		if was := items[i].layer; was.Preset == l.Preset && was.Effect == l.Effect && was.Name == l.Name {
			l.Seed, l.Created = was.Seed, was.Created
		}
	} else if len(items) >= maxTryLooks {
		return cannot(&ErrorDetail{Code: "too_many", Text: fmt.Sprintf("A try-on holds at most %d looks.", maxTryLooks), Fix: "Put these on, or drop one first."})
	}
	l.ID = barKey
	l, err := u.layerFor(x.eng(), t, l)
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	it.layer = l
	if i >= 0 {
		items[i] = it
	} else {
		items = append(items, it)
	}
	x.stage(t, st.with(items))
	x.then = func() { u.tries.assign() }
	return CommandReply{IDs: []string{barKey}, Item: barKey,
		Text: fmt.Sprintf("%s is trying on %s on %s from the command bar, on this screen only", x.by.Name(), u.app.LookName(l), u.app.PlaceName(l))}, nil
}

// newBarLayer is the bar's look before its place, settings and lifetime: a saved look as tryon.add makes
// one, or a quick light's as quick_light puts it on.
func (x *run) newBarLayer(c *TryOnBar) (stack.Layer, *ErrorDetail) {
	if c.Quick == "" {
		return x.newLayer(c.Look, "")
	}
	q, _ := quickLayer(c.Quick)
	n, _ := x.newLayer("", q.Effect)
	n.Name, n.Params = q.Name, q.Params
	return n, nil
}
