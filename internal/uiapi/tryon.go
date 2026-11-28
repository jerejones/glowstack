// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Private try-ons (plan 3.2, "Private try-ons"; decision F5b.1 in
// docs/architecture.md). Each session has an ordered list of looks
// waiting to be put on: new looks, and changes to looks that are on. The
// house never sees them: the screen's own frames (tryfeed.go) draw the
// house's looks with the try-on applied, without the dimmers (decision
// O2). tryon.put_on copies the try-on to the house and clears it, as one
// change.
//
// A try-on is an immutable value (tryState), replaced whole. A command
// builds the next value, checking every look in it, and stages it
// (run.also): it is put in place at the commit, after the deadline is
// checked, or not at all (decision F5a.11). Every try-on command but
// tryon.put_on is private (E-private): it runs under its session's lock on
// one reading of the house, and holds none of the house's locks; a put on
// runs in the house transaction and syncs the try-on with the house there. So a refused or late command leaves the
// try-on exactly as it was, and a reader (the hub, the frames) always
// reads a whole, unchanging value without a lock.

// tryOn is one screen's try-on.
type tryOn struct {
	// clock is the clock its frames are drawn with. It follows the house;
	// the rehearsal clock (slice E9a) moves it. A change of speed is
	// anchored at this clock's time, so its pattern keeps its place as
	// drawn (the drawn clock, as stack.SetDrawnClock gives a stack).
	clock *clock.Preview
	state atomic.Pointer[tryState]
	// revs numbers its looks' changes, for the engines' caches.
	revs atomic.Uint64
	// versions numbers the try-on's versions (tryState.version).
	versions atomic.Uint64
}

// tryState is a try-on as it stands. It is never changed once made.
type tryState struct {
	items []tryItem // in order: the first goes on first
	next  int       // the last new look's number
	// version changes with every change to the try-on a screen could see:
	// each command that changes it, and a look it changes leaving the
	// house. A command that puts it on names the version the screen showed
	// (decision 19), and is refused if it is not this one.
	version uint64
	// cfg is the config every look in it was checked on (validOn); nil for
	// one a command has just built, whose looks may have been checked on
	// more than one. Whoever puts a try-on in place (a command, a reload's
	// prune, a reader) first brings it to the config there is now, so no
	// look the config can no longer draw is ever put back (E-private review
	// 1, M1).
	cfg *config.Config
}

// tryItem is one look of a try-on.
type tryItem struct {
	key string // "t<n>" for a new look, "e<id>" for a change to look id
	// edit is the look on the house it changes; "" for a new look.
	edit string
	// layer is the look as it is drawn and put on. For an edit, the
	// values the try-on doesn't set follow the house (synced).
	layer stack.Layer
	// set are the values (undo.go's value keys) the try-on sets on the
	// look it changes.
	set map[string]bool
	// base is the house look's revision layer was last brought up to date
	// with.
	base uint64
	// life is when it takes itself off once on: nil for a new look is
	// never, for an edit its own. Kept here, not on the layer, so a look
	// that would end while it is tried on is still drawn.
	life *LifetimeSet
	// gone is set on an edit whose look is no longer on the house.
	gone bool
	// bar marks the command bar's item, the one with key barKey (decision 30); seq is the press that wrote it.
	bar bool
	seq uint64
}

// tryBy is who a try-on's changes are recorded as, where anything asks:
// the screen, by its tag alone (which never changes, so it is read
// without the sessions' lock).
func tryBy(s *session) journal.By { return journal.Screen(s.tag, "") }

// tryOnOf is the session's try-on, made the first time it is asked for.
// The session's lock (session.cmd) is held: only its commands call it.
func (u *ui) tryOnOf(s *session) *tryOn {
	if t := s.try.Load(); t != nil {
		return t
	}
	t := &tryOn{clock: clock.NewPreview(u.app.Clock)}
	t.state.Store(&tryState{})
	s.try.Store(t)
	return t
}

// load is the try-on as it stands; an empty one for none.
func (t *tryOn) load() *tryState {
	if t == nil {
		return &tryState{}
	}
	return t.state.Load()
}

// has reports whether the try-on has any look.
func (t *tryOn) has() bool { return len(t.load().items) > 0 }

// find is the index of the look key, or -1.
func (st *tryState) find(key string) int {
	return slices.IndexFunc(st.items, func(it tryItem) bool { return it.key == key })
}

// with is a copy of st with items in place of its own.
func (st *tryState) with(items []tryItem) *tryState {
	return &tryState{items: items, next: st.next, version: st.version, cfg: st.cfg}
}

// validOn is st with every look cfg can't draw (checked by eng, an engine
// on cfg) left out, stamped with cfg; st itself when it was checked on cfg
// already. Leaving a look out is a change a screen sees.
func (u *ui) validOn(t *tryOn, st *tryState, eng *engine.Engine, cfg *config.Config) *tryState {
	if st.cfg == cfg {
		return st
	}
	kept := slices.DeleteFunc(slices.Clone(st.items), func(it tryItem) bool {
		l := it.layer
		return eng.Check(&l) != nil
	})
	next := st.with(kept)
	next.cfg = cfg
	if len(kept) != len(st.items) {
		next.version = t.versions.Add(1)
	}
	return next
}

// putTry puts next in place of t's try-on, brought to the config there is
// now (on reads the engine and config to check on), by compare-and-swap,
// again from the start if anyone put another in place meanwhile: a reload's
// prune, or a reader. So a store and a prune each see the other: a prune
// that put its value first makes this one check again on the new config,
// and a store that lands first is what the prune then checks (pruneTryOns).
func (u *ui) putTry(t *tryOn, next *tryState, on func() (*engine.Engine, *config.Config)) {
	for {
		cur := t.state.Load()
		eng, cfg := on()
		if t.state.CompareAndSwap(cur, u.validOn(t, next, eng, cfg)) {
			return
		}
	}
}

// layerFor gets a look ready to be tried: its own params, places and a
// new revision, checked by the engine. Its lifetime is the item's.
func (u *ui) layerFor(eng *engine.Engine, t *tryOn, l stack.Layer) (stack.Layer, error) {
	l.Params = maps.Clone(l.Params)
	if l.Params == nil {
		l.Params = map[string]any{}
	}
	l.Targets, l.Except = slices.Clone(l.Targets), slices.Clone(l.Except)
	l.Lifetime = stack.Lifetime{}
	l.Revision = t.revs.Add(1)
	l.Updated = u.app.Clock.Now()
	if len(l.Areas()) == 0 {
		return l, stack.ErrEmptyPlace
	}
	// A try-on owns the look it is given, as a layer on the house does
	// (decision 17): it shows that, whatever the library does meanwhile.
	switch {
	case l.Preset == "":
		l.Base = nil
	case l.Base == nil || l.Base.Preset != l.Preset:
		if err := u.app.FillBase(&l); err != nil {
			return l, err
		}
	}
	if err := eng.Check(&l); err != nil {
		return l, err
	}
	return l, nil
}

// changed is l changed by fn, as a try-on's look: checked, and with its
// patterns kept where they are at the try-on's clock.
func (u *ui) changed(eng *engine.Engine, t *tryOn, was stack.Layer, fn func(*stack.Layer)) (stack.Layer, error) {
	l := was
	l.Params = maps.Clone(l.Params)
	if l.Params == nil {
		l.Params = map[string]any{}
	}
	l.Targets, l.Except = slices.Clone(l.Targets), slices.Clone(l.Except)
	fn(&l)
	l, err := u.layerFor(eng, t, l)
	if err != nil {
		return l, err
	}
	l.Phase = was.Phase
	eng.Reanchor(was, &l, t.clock.Now())
	return l, nil
}

// synced is st brought up to date with house (its live looks, top
// first): each change to a look on the house takes what the house now
// has of the values the try-on doesn't set, and one whose look left the
// house is gone. It returns st itself when nothing changed.
func (u *ui) synced(eng *engine.Engine, t *tryOn, st *tryState, house []stack.Layer) *tryState {
	var items []tryItem
	gone := false
	for i, it := range st.items {
		if it.edit == "" {
			continue
		}
		j := slices.IndexFunc(house, func(l stack.Layer) bool { return l.ID == it.edit })
		next := it
		switch {
		case j < 0 && !it.gone:
			next.gone = true
			gone = true
		case j >= 0 && house[j].Revision != it.base:
			on := house[j]
			l, err := u.changed(eng, t, it.layer, func(l *stack.Layer) {
				for _, k := range fieldKeys(*l, on) {
					if !it.set[k] && k != "owner" && k != "lifetime" {
						setValue(l, k, value(on, k))
					}
				}
			})
			next.base = on.Revision
			if err == nil {
				next.layer = l
			}
		default:
			continue
		}
		if items == nil {
			items = slices.Clone(st.items)
		}
		items[i] = next
	}
	if items == nil {
		return st
	}
	out := st.with(items)
	if gone {
		// A look it changes left the house: a change a screen sees.
		out.version = t.versions.Add(1)
	}
	return out
}

// view is the try-on brought up to date with house, for a reader (the
// hub, the frames). The newer value is kept if no command replaced the
// try-on meanwhile; a command always brings its own up to date.
func (u *ui) view(t *tryOn, house []stack.Layer) *tryState {
	st := t.load()
	v := u.privCurrent()
	next := u.validOn(t, u.synced(v.Engine, t, st, house), v.Engine, v.Config)
	if next != st {
		t.state.CompareAndSwap(st, next)
	}
	return next
}

// stage puts next in place of the try-on at the command's commit, or not
// at all: the house transaction's (House.Also), or, for a command outside
// it, its write's (run.kept).
func (x *run) stage(t *tryOn, next *tryState) {
	next.version = t.versions.Add(1)
	next.cfg = nil // checked as it is put in place (putTry)
	u, h := x.u, x.h
	on := func() (*engine.Engine, *config.Config) {
		if h != nil { // in the house transaction: the house's engine
			v := u.app.Current()
			return v.Engine, v.Config
		}
		v := u.privCurrent()
		return v.Engine, v.Config
	}
	put := func() { u.putTry(t, next, on) }
	if !x.priv && x.h == nil {
		x.kept = append(x.kept, put)
		return
	}
	x.also(put)
}

// also stages fn, a change beyond the house, to be made at the command's
// commit or not at all: the house transaction's (House.Also), or a
// private command's own (E-private).
func (x *run) also(fn func()) {
	if x.priv {
		x.alsos = append(x.alsos, fn)
		return
	}
	x.h.Also(fn)
}

// house is the looks on the house as the command finds them: in its
// house transaction; for a private command, the one reading of the house
// it runs on, taken at its start (E-private); for another command outside
// it, as they are now.
func (x *run) house() []stack.Layer {
	switch {
	case x.priv:
		if x.snap == nil {
			x.snap = x.u.app.Stack.List()
			if x.snap == nil {
				x.snap = []stack.Layer{}
			}
		}
		return x.snap
	case x.h == nil:
		return x.u.app.Stack.List()
	}
	return x.h.Stack.List()
}

// houseLook is look id on the house as the command finds it (house).
func (x *run) houseLook(id string) (stack.Layer, bool) {
	if x.h != nil {
		return x.h.Stack.Get(id)
	}
	for _, l := range x.house() {
		if l.ID == id {
			return l, true
		}
	}
	return stack.Layer{}, false
}

// errTryOnChanged refuses a command that named a version of the try-on
// other than the one there is (decision 19).
var errTryOnChanged = ErrorDetail{Code: "changed", Text: "The try-on changed since this screen showed it, so nothing was put on.",
	Fix: "Look at it again, and press again if you still want it."}

// tryVersion is the version of the try-on st that a screen is shown and
// names (decision 19; WP1 reviews 6 and 7): everything Put on and a
// try-on Raise read, as one opaque string. The try-on's own counter, the
// house stack's version, the dimmers' version and the config generation:
// a change to any of them, by anyone, makes a press naming the older
// value a "changed" refusal. That refuses more often than strictly needed
// (a fade ending, a dimmer Put on doesn't read), which decision 19
// accepts; it can't miss, since a Put on or a Raise reads nothing else.
func tryVersion(st *tryState, house, dimmers, gen uint64) string {
	return fmt.Sprintf("t%d.h%d.d%d.g%d", st.version, house, dimmers, gen)
}

// expected checks the version of the try-on a screen named against the
// one there is, inside the command's transaction. A screen must name one.
func (x *run) expected(st *tryState, expect string) *ErrorDetail {
	if expect == "" {
		return &ErrorDetail{Code: "bad_request", Text: "Say which version of the try-on this is for (expect), as the screen showed it."}
	}
	// Read in the transaction, with the stack's and the dimmers' locks
	// held: the house and the dimmers as this command finds them.
	if expect != tryVersion(st, x.h.Stack.Version(), x.h.LevelsVersion(), x.u.app.Current().Gen) {
		return &errTryOnChanged
	}
	return nil
}

// editItem is the try-on's edit of cur, a look on the house, as it starts:
// what tryon.add {edit} and a creating tryon.change {edit} both make (its
// layer is made by the caller, from cur, through layerFor).
func editItem(cur stack.Layer) tryItem {
	return tryItem{edit: cur.ID, base: cur.Revision, key: "e" + cur.ID, set: map[string]bool{}}
}

// tryOnStart is tryon.start: the try-on becomes this one look.
func tryOnStart(x *run, a any) (CommandReply, *ErrorDetail) {
	return x.tryOnAdd(a.(*TryOnLookSet), true)
}

// tryOnAdd is tryon.add: one more look, after the others.
func tryOnAdd(x *run, a any) (CommandReply, *ErrorDetail) {
	return x.tryOnAdd(a.(*TryOnLookSet), false)
}

func (x *run) tryOnAdd(c *TryOnLookSet, start bool) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	u := x.u
	if c.Place != nil { // a group is its places (E7.4)
		c.Place = &PlaceSet{Targets: u.expand(c.Place.Targets), Except: u.expand(c.Place.Except)}
	}
	asked := 0
	for _, s := range []string{c.Look, c.Pattern, c.Edit} {
		if s != "" {
			asked++
		}
	}
	if asked != 1 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Try on one thing: a saved look, a pattern, or a look on the house to change."}
	}
	t := u.tryOnOf(x.s)
	st := u.synced(x.eng(), t, t.load(), x.house())
	var l stack.Layer
	it := tryItem{set: map[string]bool{}}
	if c.Edit != "" {
		cur, ok := x.houseLook(c.Edit)
		if !ok {
			return CommandReply{}, &errGone
		}
		if !start && slices.ContainsFunc(st.items, func(i tryItem) bool { return i.edit == c.Edit }) {
			return CommandReply{}, &ErrorDetail{Code: "already", Text: u.app.LookName(cur) + " is already being tried on here."}
		}
		l = cur
		it = editItem(cur)
	} else {
		var bad *ErrorDetail
		if l, bad = x.newLayer(c.Look, c.Pattern); bad != nil {
			return CommandReply{}, bad
		}
	}
	if bad := x.shape(&l, &it, c.Place, c.Settings, c.Lifetime); bad != nil {
		return CommandReply{}, bad
	}
	if c.Edit != "" {
		litFirst(x.eng(), &l)
	}
	items := slices.Clone(st.items)
	next := st.next
	if start {
		items = nil
		x.mark("tryon") // what it replaces is ended: a change pressed before makes nothing (decision 28)
	} else if len(items) >= maxTryLooks {
		return CommandReply{}, &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("A try-on holds at most %d looks.", maxTryLooks),
			Fix: "Put these on, or drop one first."}
	}
	if it.edit == "" {
		next++
		it.key = "t" + strconv.Itoa(next)
	}
	l.ID = it.key
	l, err := u.layerFor(x.eng(), t, l)
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	it.layer = l
	x.stage(t, &tryState{items: append(items, it), next: next})
	x.then = func() { u.tries.assign() }
	verb := "is trying on"
	if !start {
		verb = "is also trying on"
	}
	name := u.app.LookName(l)
	if it.edit != "" {
		name = "a change to " + name
	}
	return CommandReply{IDs: []string{it.key}, Item: it.key, Text: fmt.Sprintf("%s %s %s on %s, on this screen only", x.by.Name(), verb, name, u.app.PlaceName(l))}, nil
}

// newLayer is a new look to try, as tryon.add and tryon.bar make it: a saved look or a raw pattern, the
// screen's, on Everything until shaped, with a seed of its own.
func (x *run) newLayer(look, pattern string) (stack.Layer, *ErrorDetail) {
	u := x.u
	l := stack.Layer{Owner: stack.OwnerScreen, Preset: look, Effect: pattern, Target: u.gens.get(u.app).site.Everything,
		Seed: rand.Uint64() | 1, Created: u.app.Clock.Now()}
	if look != "" {
		if _, ok := u.app.Current().Config.Preset(look); !ok {
			return l, &ErrorDetail{Code: "not_found", Text: "There is no look " + look + "."}
		}
	} else if _, ok := u.app.Effects.Get(pattern); !ok {
		return l, &ErrorDetail{Code: "not_found", Text: "There is no pattern " + pattern + "."}
	}
	return l, nil
}

// shape gives a look being tried its place, settings and lifetime, as tryon.add and tryon.bar both do, and
// records on it what the try-on sets.
func (x *run) shape(l *stack.Layer, it *tryItem, place *PlaceSet, settings map[string]any, lifetime *LifetimeSet) *ErrorDetail {
	if place != nil {
		if bad := x.checkTryPlace(*l, place, nil); bad != nil {
			return bad
		}
		l.SetPlace(place.Targets, place.Except)
		it.set["place"] = true
	}
	l.Params = maps.Clone(l.Params)
	if l.Params == nil {
		l.Params = map[string]any{}
	}
	for k, v := range settings {
		if v == nil {
			delete(l.Params, k)
		} else {
			l.Params[k] = v
		}
		it.set["settings/"+k] = true
	}
	if lifetime != nil {
		// As it is kept: a time of day worked out now, on the server's clock (settled).
		life, bad := x.settled(*lifetime)
		if bad != nil {
			return bad
		}
		it.life = &life
	}
	return nil
}

// maxTryLooks is the most looks one try-on holds.
const maxTryLooks = 12

// checkTryPlace refuses a place that names no place, or a target that
// would light nothing, as look.change does.
func (x *run) checkTryPlace(cur stack.Layer, set *PlaceSet, adds []string) *ErrorDetail {
	next := cur
	if set != nil {
		if len(set.Targets) == 0 {
			return &ErrorDetail{Code: "bad_request", Text: "A try-on needs a place to be on."}
		}
		next.SetPlace(set.Targets, set.Except)
	} else {
		for _, id := range adds {
			next.AddArea(id)
		}
	}
	return x.u.checkPlace(x.eng(), cur, next, set, adds)
}

// errNoTryOn refuses a command about a try-on the screen doesn't have.
var errNoTryOn = ErrorDetail{Code: "no_tryon", Text: "This screen isn't trying anything on."}

// errNoItem refuses a command about a look not in the try-on.
var errNoItem = ErrorDetail{Code: "not_found", Text: "That look isn't in this screen's try-on any more."}

// tryOnChange is tryon.change.
func tryOnChange(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TryOnChange)
	u := x.u
	if c.Place != nil { // a group is its places (E7.4)
		c.Place = &PlaceSet{Targets: u.expand(c.Place.Targets), Except: u.expand(c.Place.Except)}
	}
	adds := u.expand([]string{c.Add})
	if (c.Item == "") == (c.Edit == "") {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Name the look in the try-on, or the look on the house to change, not both or neither."}
	}
	var t *tryOn
	if c.Edit != "" {
		t = u.tryOnOf(x.s) // a change of a look on the house makes its edit if there is none
	} else if t = x.s.try.Load(); !t.has() {
		return CommandReply{}, &errNoTryOn
	}
	st := u.synced(x.eng(), t, t.load(), x.house())
	if c.Edit != "" {
		c.Item = "e" + c.Edit
	}
	i := st.find(c.Item)
	if c.Edit != "" && (x.below("tryon") || x.below("tryon/"+c.Item)) {
		// Pressed before this screen's try-on was discarded, put on or replaced, or this edit dropped: any edit of
		// the look there is now was made after, so this change is neither made nor applied (decision 28; the item
		// form, the phone's, reads no mark).
		name := c.Edit
		if on, ok := x.houseLook(c.Edit); ok {
			name = u.app.LookName(on)
		}
		return CommandReply{Skipped: true, IDs: []string{c.Item}, Item: c.Item,
			Text: "That change to " + name + " was made before this screen's try-on was discarded, put on or dropped, so it wasn't kept."}, nil
	}
	made := false
	if i < 0 && c.Edit != "" {
		// Decision 28: this session's edit of the look, made by this change, appended, replacing nothing; staged with
		// the change as one state. Every refusal below stages nothing and records no ordering state.
		on, ok := x.houseLook(c.Edit)
		if !ok {
			return CommandReply{}, &errGone
		}
		if c.Look != "" || c.Pattern != "" {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "This is a change to " + u.app.LookName(on) + " on the house, so it can't become another look.",
				Fix: "Try the other look with it instead."}
		}
		if len(st.items) >= maxTryLooks {
			return CommandReply{}, &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("A try-on holds at most %d looks.", maxTryLooks),
				Fix: "Put these on, or drop one first."}
		}
		it := editItem(on)
		l := on
		litFirst(x.eng(), &l)
		l.ID = it.key
		l, err := u.layerFor(x.eng(), t, l)
		if err != nil {
			return CommandReply{}, x.refused(err)
		}
		it.layer = l
		st = st.with(append(slices.Clone(st.items), it))
		i, made = len(st.items)-1, true
	}
	if i < 0 {
		return CommandReply{}, &errNoItem
	}
	it := st.items[i]
	cur := it.layer
	if c.Place != nil && c.Add != "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Give a whole place or one to add, not both."}
	}
	swap := c.Look != "" || c.Pattern != ""
	if swap && it.edit != "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "This is a change to " + u.app.LookName(cur) + " on the house, so it can't become another look.",
			Fix: "Try the other look with it instead."}
	}
	if c.Look != "" && c.Pattern != "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Swap to a saved look or a pattern, not both."}
	}
	if !swap && len(c.Settings) == 0 && c.Place == nil && c.Add == "" && c.Lifetime == nil {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Nothing to change was given."}
	}
	obj := "tryon/" + c.Item + "/"
	swap = swap && x.inOrder(obj+"look")
	settings := map[string]any{}
	for k, v := range c.Settings {
		if x.inOrder(obj + "settings/" + k) {
			settings[k] = v
		}
	}
	place := (c.Place != nil || c.Add != "") && x.inOrder(obj+"place")
	life := c.Lifetime != nil && x.inOrder(obj+"lifetime")
	ids := []string{c.Item}
	if !swap && len(settings) == 0 && !place && !life {
		return CommandReply{Skipped: true, IDs: ids, Item: c.Item, Text: "A later change to " + u.app.LookName(cur) + " was already made."}, nil
	}
	if swap {
		if c.Look != "" {
			if _, ok := u.app.Current().Config.Preset(c.Look); !ok {
				return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no look " + c.Look + "."}
			}
		} else if _, ok := u.app.Effects.Get(c.Pattern); !ok {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no pattern " + c.Pattern + "."}
		}
	}
	if place {
		if bad := x.checkTryPlace(cur, c.Place, adds); bad != nil {
			return CommandReply{}, bad
		}
	}
	if life {
		lt, bad := x.settled(*c.Lifetime)
		if bad != nil {
			return CommandReply{}, bad
		}
		c.Lifetime = &lt // kept as the moment the server chose
	}
	eng := x.eng()
	l, err := u.changed(eng, t, cur, func(l *stack.Layer) {
		if swap {
			l.Preset, l.Effect, l.Params, l.Name = c.Look, c.Pattern, map[string]any{}, ""
		}
		for k, v := range settings {
			if v == nil {
				delete(l.Params, k)
			} else {
				l.Params[k] = v
			}
		}
		if place {
			if c.Place != nil {
				l.SetPlace(c.Place.Targets, c.Place.Except)
			} else {
				for _, id := range adds {
					l.AddArea(id)
				}
			}
			litFirst(eng, l)
		}
	})
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	next := it
	next.layer = l
	next.set = maps.Clone(it.set)
	if swap {
		maps.DeleteFunc(next.set, func(k string, _ bool) bool { return strings.HasPrefix(k, "settings/") })
	}
	for k := range settings {
		next.set["settings/"+k] = true
	}
	if place {
		next.set["place"] = true
	}
	if life {
		lt := *c.Lifetime
		next.life = &lt
	}
	items := slices.Clone(st.items)
	items[i] = next
	x.stage(t, st.with(items))
	if made {
		x.then = func() { u.tries.assign() }
		return CommandReply{IDs: ids, Item: c.Item, Text: fmt.Sprintf("%s is trying on a change to %s on %s, on this screen only", x.by.Name(), u.app.LookName(l), u.app.PlaceName(l))}, nil
	}
	return CommandReply{IDs: ids, Item: c.Item, Text: fmt.Sprintf("%s changed %s in this screen's try-on", x.by.Name(), u.app.LookName(l))}, nil
}

// tryOnDrop is tryon.drop.
func tryOnDrop(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TryOnItem)
	t := x.s.try.Load()
	if !t.has() {
		return CommandReply{}, &errNoTryOn
	}
	st := t.load()
	i := st.find(c.Item)
	if i < 0 {
		return CommandReply{}, &errNoItem
	}
	name := x.u.app.LookName(st.items[i].layer)
	x.mark("tryon/" + c.Item) // a change of it pressed before makes nothing (decision 28)
	x.stage(t, st.with(slices.Delete(slices.Clone(st.items), i, i+1)))
	x.then = func() { x.u.tries.assign() }
	return CommandReply{IDs: []string{c.Item}, Text: fmt.Sprintf("%s stopped trying on %s", x.by.Name(), name)}, nil
}

// tryOnClear is tryon.clear.
func tryOnClear(x *run, _ any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	// Recorded even with nothing tried on, so a Discard pressed while a first change is on its way ends it too
	// (decision 28): that change, arriving after, makes nothing.
	x.mark("tryon")
	t := x.s.try.Load()
	if !t.has() {
		return CommandReply{Text: x.by.Name() + " has nothing tried on"}, nil
	}
	st := t.load()
	var ids []string
	for _, it := range st.items {
		ids = append(ids, it.key)
	}
	x.stage(t, st.with(nil))
	x.then = func() { x.u.tries.assign() }
	return CommandReply{IDs: ids, Text: x.by.Name() + " stopped trying looks on"}, nil
}

// tryOnPutOn is tryon.put_on: the try-on's looks go on the house in order,
// as one change and one step for Undo, and the try-on is cleared in the
// same commit. Its changes to looks on the house are made in place, with
// the owner rule of look.change; its new looks go on top, the screen's,
// with the seed they were tried with, so sparkles fall where they were
// seen.
func tryOnPutOn(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TryOnPutOn)
	u := x.u
	t := x.s.try.Load()
	if t == nil {
		return CommandReply{}, &errNoTryOn // never had one: no version to name
	}
	// The version the screen showed first: a try-on cleared since is
	// changed, not one it never had.
	st := u.synced(x.eng(), t, t.load(), x.h.Stack.List())
	if bad := x.expected(st, c.Expect); bad != nil {
		return CommandReply{}, bad
	}
	if len(st.items) == 0 {
		return CommandReply{}, &errNoTryOn
	}
	for _, it := range st.items {
		if it.gone {
			return CommandReply{}, &ErrorDetail{Code: "gone", Text: "A look this try-on changes isn't on the house any more, so nothing was put on.",
				Fix: "Drop it from the try-on, then put the rest on."}
		}
	}
	edits := map[string]bool{}
	for _, it := range st.items {
		if it.edit != "" {
			edits[it.edit] = true
		}
	}
	var ids, said []string
	if c.Only {
		for _, l := range x.h.Stack.List() {
			if edits[l.ID] {
				continue
			}
			was, err := x.h.Stack.Remove(x.by, l.ID)
			if err != nil {
				return CommandReply{}, x.refused(err)
			}
			x.undo = append(x.undo, x.tookOff(was))
			ids = append(ids, l.ID)
		}
	}
	eng := u.app.Current().Engine
	for _, it := range st.items {
		if it.edit != "" {
			cur, ok := x.h.Stack.Get(it.edit)
			if !ok {
				return CommandReply{}, &errGone
			}
			var until time.Time
			if it.life != nil {
				var bad *ErrorDetail
				if until, bad = x.until(it.life); bad != nil {
					return CommandReply{}, bad
				}
			}
			from := it.layer
			out, bad := x.edit(cur, it.set["place"], func(on *stack.Layer) {
				for k := range it.set {
					setValue(on, k, value(from, k))
				}
				if it.set["place"] {
					litFirst(eng, on)
				}
				if it.life != nil {
					on.Lifetime = stack.Lifetime{Until: until}
				}
			})
			if bad != nil {
				return CommandReply{}, bad
			}
			ids = append(ids, out.IDs...)
			said = append(said, "changed "+u.app.LookName(cur)+" on "+u.app.PlaceName(cur))
			continue
		}
		l := it.layer
		on := stack.Layer{Name: l.Name, Owner: ownerOf(x.by), Effect: l.Effect, Preset: l.Preset, Params: l.Params, Seed: l.Seed,
			Base: l.Base} // what was tried is what goes on
		on.SetPlace(l.Areas(), l.Except)
		if lt := it.life; lt != nil {
			switch {
			case lt.For != "":
				d, err := units.ParseDuration(lt.For)
				if err != nil || d <= 0 {
					return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "How long is " + lt.For + "? Say, for example, 10 min."}
				}
				on.Lifetime.For = d
			case lt.Until != nil:
				on.Lifetime.Until = *lt.Until
			}
		}
		put, err := x.h.Stack.Push(x.by, on)
		if err != nil {
			return CommandReply{}, x.refused(err)
		}
		x.undo = append(x.undo, putOn(put))
		ids = append(ids, put.ID)
		said = append(said, u.app.LookName(put)+" on "+u.app.PlaceName(put))
	}
	// Cleared in the same commit as the house gets it; a change pressed before makes nothing after (decision 28).
	x.mark("tryon")
	x.stage(t, st.with(nil))
	x.then = func() { u.tries.assign() }
	text := x.by.Name() + " put " + joinAnd(said)
	if c.Only {
		text += ", and took everything else off"
	}
	return CommandReply{IDs: ids, Text: text}, nil
}

// tryOnLights is the lights of the try-on st, the looks on the house it
// changes, and its name ("Aurora", "Aurora and 1 more"); false when it has
// no look to draw.
func (u *ui) tryOnLights(eng *engine.Engine, st *tryState) (lights []int32, edits []string, name string, ok bool) {
	seen := map[int32]bool{}
	var first *stack.Layer
	n := 0
	for _, it := range st.items {
		if it.gone {
			continue
		}
		n++
		if first == nil {
			first = &it.layer
		}
		if it.edit != "" {
			edits = append(edits, it.edit)
		}
		pix, err := eng.Pixels(&it.layer)
		if err != nil {
			continue
		}
		for _, p := range pix {
			if !seen[p] {
				seen[p] = true
				lights = append(lights, p)
			}
		}
	}
	if first == nil {
		return nil, nil, "", false
	}
	slices.Sort(lights)
	name = u.app.LookName(*first)
	if n > 1 {
		name += " and " + strconv.Itoa(n-1) + " more"
	}
	return lights, edits, name, true
}

// pruneTryOns drops, after a reload, the looks of each try-on that the
// new config can no longer draw (their place, look or pattern is gone),
// as the house's own stack drops them. It runs on the goroutine that
// reloaded, which may be a library command holding the command lock, so
// it replaces each try-on only if no command replaced it meanwhile.
func (u *ui) pruneTryOns() {
	var changed []*session
	for _, s := range u.sessions.all() {
		t := s.try.Load()
		if t == nil {
			continue
		}
		// Brought to the new config by compare-and-swap, again from the
		// start if a command or a reader put another value in place
		// meanwhile (putTry), so a store that lands while it works is
		// checked too (E-private review 1, M1). Checked with the private
		// engine on the same published view (review 1, S1).
		for {
			st := t.load()
			v := u.privCurrent()
			next := u.validOn(t, st, v.Engine, v.Config)
			if next == st {
				break
			}
			if hook := u.hooks.pruning.Load(); hook != nil {
				(*hook)()
			}
			if t.state.CompareAndSwap(st, next) {
				if len(next.items) != len(st.items) {
					changed = append(changed, s)
				}
				break
			}
		}
	}
	if len(changed) > 0 {
		u.hub.MarkMine(changed...)
		u.tries.assign()
	}
}
