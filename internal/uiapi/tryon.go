// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Private try-ons (plan 3.2, "Private try-ons"; decision F5b.1 in
// docs/architecture.md). Each session has an ordered list of looks
// waiting to be put on: new looks, and changes to looks that are on.
// They live on a stack of the session's own, which the house never sees:
// its frames (tryfeed.go) draw the house's looks with the try-on applied,
// without the dimmers (decision O2), and only for that screen. Nothing
// here changes the house; tryon.put_on copies the try-on to the house
// stack, as one command, and only then clears it.

// tryOn is one screen's try-on.
type tryOn struct {
	// clock is the clock its frames are drawn with. It follows the house;
	// the rehearsal clock (slice E9a) moves it. Its stack is told so
	// (SetDrawnClock), so a change of speed keeps its pattern where it is
	// as drawn.
	clock *clock.Preview
	// stack holds its looks: a new look as "t<n>", a copy of a look on the
	// house being changed as "e<id>". Their lifetimes are kept in the
	// items, not here, so a look that would end while it is tried on is
	// still drawn.
	stack *stack.Stack

	mu    sync.Mutex
	items []*tryItem // in order: the first goes on first
	next  int
	// version goes up with every change, for the frames' cache.
	version atomic.Uint64
}

// tryItem is one look of a try-on.
type tryItem struct {
	key string // its id on the try-on's stack
	// edit is the look on the house it changes; "" for a new look.
	edit string
	// set are the values (undo.go's value keys) the try-on sets on that
	// look; the rest follow the house.
	set map[string]bool
	// base is the house look's revision its copy was last brought up to
	// date with.
	base uint64
	// life is when it takes itself off once on: nil for a new look is
	// never, for an edit its own.
	life *LifetimeSet
	gone bool
}

// tryBy is who a try-on's own stack records its changes as: nothing reads
// them, so it is the screen, by its tag alone (which never changes, so
// it is read without the sessions' lock).
func tryBy(s *session) journal.By { return journal.Screen(s.tag, "") }

// tryOnOf is the session's try-on, made the first time it is asked for.
// The command lock is held.
func (u *ui) tryOnOf(s *session) *tryOn {
	if t := s.try.Load(); t != nil {
		return t
	}
	cfg := u.app.Current().Config.Settings
	t := &tryOn{clock: clock.NewPreview(u.app.Clock),
		stack: stack.New(u.app.Clock, stack.Fades{In: time.Duration(*cfg.Fade.In), Out: time.Duration(*cfg.Fade.Out)})}
	t.stack.Validate = func(l *stack.Layer) error { return u.app.Current().Engine.Check(l) }
	t.stack.Reanchor = func(was stack.Layer, l *stack.Layer, now time.Time) { u.app.Current().Engine.Reanchor(was, l, now) }
	// Before any change: a speed changed in a try-on is anchored at the
	// time it is drawn at, not the house's (E2b's report).
	t.stack.SetDrawnClock(t.clock)
	s.try.Store(t)
	return t
}

// has reports whether the try-on has any look.
func (t *tryOn) has() bool {
	if t == nil {
		return false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return len(t.items) > 0
}

// item is the try-on's look key, or nil. t.mu is held.
func (t *tryOn) item(key string) *tryItem {
	for _, it := range t.items {
		if it.key == key {
			return it
		}
	}
	return nil
}

// tryLook is one look of a try-on as it is drawn and put on: its layer on
// the try-on's stack, brought up to date with the house.
type tryLook struct {
	*tryItem
	layer stack.Layer
}

// looks brings the try-on's changes of looks on the house up to date with
// house (its live looks, top first) and returns its looks in order. A
// change to a look that is no longer on is gone: it is not drawn and
// cannot be put on.
func (t *tryOn) looks(house []stack.Layer, by journal.By) []tryLook {
	t.mu.Lock()
	defer t.mu.Unlock()
	var out []tryLook
	for _, it := range t.items {
		if it.edit != "" {
			i := slices.IndexFunc(house, func(l stack.Layer) bool { return l.ID == it.edit })
			if i < 0 {
				if !it.gone {
					it.gone = true
					t.version.Add(1)
				}
				continue
			}
			if on := house[i]; on.Revision != it.base {
				// Everything the try-on doesn't set follows the house; the
				// stack keeps the pattern where it is as drawn.
				_, err := t.stack.Edit(by, it.key, func(l *stack.Layer) {
					for _, k := range fieldKeys(*l, on) {
						if !it.set[k] && k != "owner" && k != "lifetime" {
							setValue(l, k, value(on, k))
						}
					}
				})
				if err == nil {
					it.base = on.Revision
					t.version.Add(1)
				}
			}
		}
		if l, ok := t.stack.Get(it.key); ok {
			out = append(out, tryLook{tryItem: it, layer: l})
		}
	}
	return out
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
	t := u.tryOnOf(x.s)
	asked := 0
	for _, s := range []string{c.Look, c.Pattern, c.Edit} {
		if s != "" {
			asked++
		}
	}
	if asked != 1 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Try on one thing: a saved look, a pattern, or a look on the house to change."}
	}
	var l stack.Layer
	it := &tryItem{set: map[string]bool{}}
	if c.Edit != "" {
		cur, ok := x.h.Stack.Get(c.Edit)
		if !ok {
			return CommandReply{}, &errGone
		}
		t.mu.Lock()
		dup := slices.ContainsFunc(t.items, func(i *tryItem) bool { return i.edit == c.Edit })
		t.mu.Unlock()
		if dup && !start {
			return CommandReply{}, &ErrorDetail{Code: "already", Text: u.app.LookName(cur) + " is already being tried on here."}
		}
		l = cur
		l.Lifetime = stack.Lifetime{}
		it.edit, it.base, it.key = cur.ID, cur.Revision, "e"+cur.ID
	} else {
		l = stack.Layer{Owner: stack.OwnerScreen, Preset: c.Look, Effect: c.Pattern, Target: u.gens.get(u.app).site.Everything}
		if c.Look != "" {
			if _, ok := u.app.Current().Config.Preset(c.Look); !ok {
				return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no look " + c.Look + "."}
			}
		} else if _, ok := u.app.Effects.Get(c.Pattern); !ok {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no pattern " + c.Pattern + "."}
		}
	}
	if c.Place != nil {
		if bad := x.checkTryPlace(l, c.Place, ""); bad != nil {
			return CommandReply{}, bad
		}
		l.SetPlace(c.Place.Targets, c.Place.Except)
		it.set["place"] = true
	}
	if len(c.Settings) > 0 {
		l.Params = maps.Clone(l.Params)
		if l.Params == nil {
			l.Params = map[string]any{}
		}
		for k, v := range c.Settings {
			if v == nil {
				delete(l.Params, k)
			} else {
				l.Params[k] = v
			}
			it.set["settings/"+k] = true
		}
	}
	if c.Lifetime != nil {
		if _, bad := x.until(c.Lifetime); bad != nil {
			return CommandReply{}, bad
		}
		life := *c.Lifetime
		it.life = &life
	}
	if c.Edit != "" {
		litFirst(u.app.Current().Engine, &l)
	}
	if err := x.guard(); err != nil {
		return CommandReply{}, &errLateAtChange
	}
	// A try-on's stack is its own: nothing on it reaches the house.
	t.mu.Lock()
	defer t.mu.Unlock()
	if start {
		t.dropLocked(tryBy(x.s), t.items...)
	} else if len(t.items) >= maxTryLooks {
		return CommandReply{}, &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("A try-on holds at most %d looks.", maxTryLooks),
			Fix: "Put these on, or drop one first."}
	}
	var err error
	if it.edit != "" {
		l.ID = it.key
		_, err = t.stack.PutBack(tryBy(x.s), l, stack.Place{Index: 1 << 30})
	} else {
		t.next++
		it.key = "t" + strconv.Itoa(t.next)
		l.ID = it.key
		_, err = t.stack.Push(tryBy(x.s), l)
	}
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	t.items = append(t.items, it)
	t.version.Add(1)
	x.after = func() { u.tries.assign() }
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

// maxTryLooks is the most looks one try-on holds.
const maxTryLooks = 12

// checkTryPlace refuses a place that names no place, or a target that
// would light nothing, as look.change does.
func (x *run) checkTryPlace(cur stack.Layer, set *PlaceSet, add string) *ErrorDetail {
	next := cur
	if set != nil {
		if len(set.Targets) == 0 {
			return &ErrorDetail{Code: "bad_request", Text: "A try-on needs a place to be on."}
		}
		next.SetPlace(set.Targets, set.Except)
	} else {
		next.AddArea(add)
	}
	return x.u.checkPlace(x.u.app.Current().Engine, cur, next, set, add)
}

// tryOnChange is tryon.change.
func tryOnChange(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TryOnChange)
	u := x.u
	t := x.s.try.Load()
	if t == nil {
		return CommandReply{}, &errNoTryOn
	}
	t.mu.Lock()
	it := t.item(c.Item)
	t.mu.Unlock()
	if it == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "That look isn't in this screen's try-on any more."}
	}
	cur, ok := t.stack.Get(it.key)
	if !ok {
		return CommandReply{}, &errGone
	}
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
		if bad := x.checkTryPlace(cur, c.Place, c.Add); bad != nil {
			return CommandReply{}, bad
		}
	}
	if life {
		if _, bad := x.until(c.Lifetime); bad != nil {
			return CommandReply{}, bad
		}
	}
	if err := x.guard(); err != nil {
		return CommandReply{}, &errLateAtChange
	}
	eng := u.app.Current().Engine
	t.mu.Lock()
	defer t.mu.Unlock()
	l, err := t.stack.Edit(tryBy(x.s), it.key, func(l *stack.Layer) {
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
				l.AddArea(c.Add)
			}
			litFirst(eng, l)
		}
	})
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	if swap {
		maps.DeleteFunc(it.set, func(k string, _ bool) bool { return strings.HasPrefix(k, "settings/") })
	}
	for k := range settings {
		it.set["settings/"+k] = true
	}
	if place {
		it.set["place"] = true
	}
	if life {
		lt := *c.Lifetime
		it.life = &lt
	}
	t.version.Add(1)
	return CommandReply{IDs: ids, Item: c.Item, Text: fmt.Sprintf("%s changed %s in this screen's try-on", x.by.Name(), u.app.LookName(l))}, nil
}

// errNoTryOn refuses a command about a try-on the screen doesn't have.
var errNoTryOn = ErrorDetail{Code: "no_tryon", Text: "This screen isn't trying anything on."}

// tryOnDrop is tryon.drop.
func tryOnDrop(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TryOnItem)
	t := x.s.try.Load()
	if t == nil {
		return CommandReply{}, &errNoTryOn
	}
	if err := x.guard(); err != nil {
		return CommandReply{}, &errLateAtChange
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	it := t.item(c.Item)
	if it == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "That look isn't in this screen's try-on any more."}
	}
	name := c.Item
	if l, ok := t.stack.Get(it.key); ok {
		name = x.u.app.LookName(l)
	}
	t.dropLocked(tryBy(x.s), it)
	x.after = func() { x.u.tries.assign() }
	return CommandReply{IDs: []string{c.Item}, Text: fmt.Sprintf("%s stopped trying on %s", x.by.Name(), name)}, nil
}

// tryOnClear is tryon.clear.
func tryOnClear(x *run, _ any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	t := x.s.try.Load()
	if !t.has() {
		return CommandReply{}, &errNoTryOn
	}
	if err := x.guard(); err != nil {
		return CommandReply{}, &errLateAtChange
	}
	t.mu.Lock()
	ids := t.keysLocked()
	t.dropLocked(tryBy(x.s), t.items...)
	t.mu.Unlock()
	x.after = func() { x.u.tries.assign() }
	return CommandReply{IDs: ids, Text: x.by.Name() + " stopped trying looks on"}, nil
}

func (t *tryOn) keysLocked() []string {
	var ids []string
	for _, it := range t.items {
		ids = append(ids, it.key)
	}
	return ids
}

// dropLocked takes items out of the try-on, at once: a try-on's looks
// never fade, since nothing draws them going. t.mu is held.
func (t *tryOn) dropLocked(by journal.By, items ...*tryItem) {
	if len(items) == 0 {
		return
	}
	keys := map[string]bool{}
	for _, it := range items {
		keys[it.key] = true
	}
	t.stack.Prune(by, func(l *stack.Layer) error {
		if keys[l.ID] {
			return errDropped
		}
		return nil
	})
	t.items = slices.DeleteFunc(t.items, func(x *tryItem) bool { return keys[x.key] })
	t.version.Add(1)
}

var errDropped = errors.New("dropped from the try-on")

// tryOnPutOn is tryon.put_on: the try-on's looks go on the house in order,
// as one change and one step for Undo, and then the try-on is cleared.
// Its changes to looks on the house are made in place, with the owner
// rule of look.change; its new looks go on top, the screen's, with the
// seed they were tried with, so sparkles fall where they were seen.
func tryOnPutOn(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*TryOnPutOn)
	u := x.u
	t := x.s.try.Load()
	if !t.has() {
		return CommandReply{}, &errNoTryOn
	}
	looks := t.looks(x.h.Stack.List(), tryBy(x.s))
	t.mu.Lock()
	var gone []string
	for _, it := range t.items {
		if it.gone {
			gone = append(gone, it.key)
		}
	}
	t.mu.Unlock()
	if len(gone) > 0 {
		return CommandReply{}, &ErrorDetail{Code: "gone", Text: "A look this try-on changes isn't on the house any more, so nothing was put on.",
			Fix: "Drop it from the try-on, then put the rest on."}
	}
	edits := map[string]bool{}
	for _, l := range looks {
		if l.edit != "" {
			edits[l.edit] = true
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
			x.undo = append(x.undo, tookOff(was))
			ids = append(ids, l.ID)
		}
	}
	eng := u.app.Current().Engine
	for _, l := range looks {
		if l.edit != "" {
			cur, ok := x.h.Stack.Get(l.edit)
			if !ok {
				return CommandReply{}, &errGone
			}
			var until time.Time
			if l.life != nil {
				var bad *ErrorDetail
				if until, bad = x.until(l.life); bad != nil {
					return CommandReply{}, bad
				}
			}
			from := l.layer
			out, bad := x.edit(cur, l.set["place"], func(on *stack.Layer) {
				for k := range l.set {
					setValue(on, k, value(from, k))
				}
				if l.set["place"] {
					litFirst(eng, on)
				}
				if l.life != nil {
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
		on := stack.Layer{Name: l.layer.Name, Owner: ownerOf(x.by), Effect: l.layer.Effect, Preset: l.layer.Preset,
			Params: l.layer.Params, Seed: l.layer.Seed}
		on.SetPlace(l.layer.Areas(), l.layer.Except)
		if lt := l.life; lt != nil {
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
	// The try-on is cleared only once the house has it.
	x.after = func() {
		t.mu.Lock()
		t.dropLocked(tryBy(x.s), t.items...)
		t.mu.Unlock()
		u.tries.assign()
	}
	text := x.by.Name() + " put " + joinAnd(said)
	if c.Only {
		text += ", and took everything else off"
	}
	return CommandReply{IDs: ids, Text: text}, nil
}

// tryOnLights is the lights of the session's try-on, the looks on the
// house it changes, and its name ("Aurora", "Aurora and 1 more"); false
// when it has none. house is the house's live looks, top first.
func (u *ui) tryOnLights(s *session, house []stack.Layer) (lights []int32, edits []string, name string, ok bool) {
	t := s.try.Load()
	if t == nil {
		return nil, nil, "", false
	}
	looks := t.looks(house, tryBy(s))
	if len(looks) == 0 {
		return nil, nil, "", false
	}
	eng := u.app.Current().Engine
	seen := map[int32]bool{}
	for _, l := range looks {
		if l.edit != "" {
			edits = append(edits, l.edit)
		}
		pix, err := eng.Pixels(&l.layer)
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
	slices.Sort(lights)
	name = u.app.LookName(looks[0].layer)
	if len(looks) > 1 {
		name += " and " + strconv.Itoa(len(looks)-1) + " more"
	}
	return lights, edits, name, true
}

// pruneTryOns drops, after a reload, the looks of each try-on that the
// new config can no longer draw (their place, look or pattern is gone),
// as the house's own stack drops them. It runs on the goroutine that
// reloaded, which may be a library command holding the command lock, so
// it takes only each try-on's own lock.
func (u *ui) pruneTryOns() {
	var changed []*session
	for _, s := range u.sessions.all() {
		t := s.try.Load()
		if t == nil {
			continue
		}
		t.mu.Lock()
		drops := t.stack.Prune(tryBy(s), func(l *stack.Layer) error { return u.app.Current().Engine.Check(l) })
		if len(drops) > 0 {
			t.items = slices.DeleteFunc(t.items, func(it *tryItem) bool {
				_, ok := t.stack.Get(it.key)
				return !ok
			})
			t.version.Add(1)
			changed = append(changed, s)
		}
		t.mu.Unlock()
	}
	if len(changed) > 0 {
		u.hub.markMine(changed...)
		u.tries.assign()
	}
}
