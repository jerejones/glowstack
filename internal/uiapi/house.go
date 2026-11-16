// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"fmt"
	"github.com/jerejones/glowstack/internal/schedule"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// The house's commands (plan 3.2, "Commands", the house family). Each one
// says in its undo items how to take it back; undo.go applies them.

// dimmerSet is dimmer.set.
func dimmerSet(x *run, a any) (CommandReply, *ErrorDetail) {
	d := a.(*DimmerSet)
	if math.IsNaN(d.Level) || d.Level < 0 || d.Level > 1 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A dimmer's level is 0 to 1, not %v.", d.Level)}
	}
	if d.Zone != "" && !x.u.hasZone(d.Zone) {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no zone " + d.Zone + "."}
	}
	ids := []string{d.Zone}
	if !x.inOrder("dimmer/" + d.Zone) {
		return CommandReply{Skipped: true, IDs: ids, Text: "A later change to " + x.u.dimmerName(d.Zone) + " was already made."}, nil
	}
	from, err := x.h.SetDimmer(x.by, d.Zone, d.Level)
	if err != nil {
		return CommandReply{}, refusal(err, "bad_request", err.Error())
	}
	if from != d.Level {
		x.undo = append(x.undo, undoItem{dimmer: &dimmerItem{zone: d.Zone, before: from, after: d.Level}})
	}
	return CommandReply{IDs: ids, Text: fmt.Sprintf("%s set %s to %s", x.by.Name(), x.u.dimmerName(d.Zone), percentText(d.Level))}, nil
}

// hasZone reports whether the config has the zone id.
func (u *ui) hasZone(id string) bool {
	for _, z := range u.app.Current().Config.Zones {
		if z.ID == id {
			return true
		}
	}
	return false
}

// errGone refuses a command about a look that is no longer on.
var errGone = ErrorDetail{Code: "not_found", Text: "That look isn't on any more.", Fix: "Check what the lights show now."}

// lookChange is look.change.
func lookChange(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LookChange)
	if c.Place != nil { // a group is its places (E7.4)
		c.Place = &PlaceSet{Targets: x.u.expand(c.Place.Targets), Except: x.u.expand(c.Place.Except)}
	}
	adds := x.u.expand([]string{c.Add})
	cur, ok := x.h.Stack.Get(c.Look)
	if !ok {
		return CommandReply{}, &errGone
	}
	if c.Place != nil && c.Add != "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Give a whole place or one to add, not both."}
	}
	asked := len(c.Settings) > 0 || c.Place != nil || c.Add != "" || c.Lifetime != nil
	if !asked {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Nothing to change was given."}
	}
	// Each value keeps its own order: a stale brightness doesn't hold back
	// a newer color.
	obj := "look/" + c.Look + "/"
	settings := map[string]any{}
	for k, v := range c.Settings {
		if x.inOrder(obj + "settings/" + k) {
			settings[k] = v
		}
	}
	place := (c.Place != nil || c.Add != "") && x.inOrder(obj+"place")
	life := c.Lifetime != nil && x.inOrder(obj+"lifetime")
	ids := []string{c.Look}
	if len(settings) == 0 && !place && !life {
		return CommandReply{Skipped: true, IDs: ids, Text: "A later change to " + x.u.app.LookName(cur) + " was already made."}, nil
	}
	var until time.Time
	if life {
		var bad *ErrorDetail
		if until, bad = x.until(c.Lifetime); bad != nil {
			return CommandReply{}, bad
		}
	}
	eng := x.u.app.Current().Engine
	if place {
		next := cur
		if c.Place != nil {
			next.SetPlace(c.Place.Targets, c.Place.Except)
		} else {
			for _, id := range adds {
				next.AddArea(id)
			}
		}
		if bad := x.u.checkPlace(eng, cur, next, c.Place, adds); bad != nil {
			return CommandReply{}, bad
		}
	}
	edit := func(l *stack.Layer) {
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
		if life {
			l.Lifetime = stack.Lifetime{Until: until}
		}
	}
	return x.edit(cur, place, edit)
}

// lookTakeOff is look.take_off.
func lookTakeOff(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LookTakeOff)
	cur, ok := x.h.Stack.Get(c.Look)
	if !ok {
		return CommandReply{}, &errGone
	}
	if c.Place == "" {
		was, err := x.h.Stack.Remove(x.by, c.Look)
		if err != nil {
			return CommandReply{}, x.refused(err)
		}
		x.undo = append(x.undo, x.tookOff(was))
		return CommandReply{IDs: []string{c.Look}, Text: x.u.app.StackText(x.by, journal.TakeOff, was.Layer)}, nil
	}
	// "Take it off, just here": the place joins except, so what is
	// underneath shows there. Taking a look off a place it isn't on would
	// be stored all the same, so it is refused (decision E0.9).
	eng := x.u.app.Current().Engine
	// A group is taken off the places of it the look is on (E0.9 refuses
	// the others).
	var places []string
	for _, id := range x.u.expand([]string{c.Place}) {
		n, _, err := eng.Showing(&cur, id)
		if err != nil {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no place " + c.Place + "."}
		}
		if n > 0 {
			places = append(places, id)
		}
	}
	if len(places) == 0 {
		return CommandReply{}, &ErrorDetail{Code: "not_here", Text: fmt.Sprintf("%s isn't on %s.", x.u.app.LookName(cur), x.u.app.PlaceWord(c.Place))}
	}
	reply, bad := x.edit(cur, true, func(l *stack.Layer) {
		for _, id := range places {
			l.TakeOffArea(id)
		}
		litFirst(eng, l)
	})
	if bad == nil {
		reply.Dropped, bad = x.trimEdit(cur.ID, c.Place)
	}
	return reply, bad
}

// trimEdit keeps this screen's edit of a look it took off one place, less
// that place (D3a, the design's "Take off here on a row with an edit
// waiting acts on the house at once and keeps the edit, less that
// place"). An edit that sets no place follows the house's already
// (synced); one that sets its own (a bar's end dragged, a place chosen)
// has the place taken out of it too, in the same transaction, so a Put on
// afterwards does not put the look back where it was just taken off.
// Another screen's try-on is never touched.
//
// An edit whose own place was all on the place taken off is left on
// nothing. That edit alone is let go of (and the reply says so, Dropped), as tryon.drop lets it go, and the
// screen's other looks waiting are kept (WP9 review 1, M2): an edit on no
// place shows nothing to try, and putting it on would take the look off
// everywhere, which nobody chose. It never takes the house's place
// instead: what it changed was chosen for the place it was on, and on
// the house's place it would show that change everywhere else.
//
// The place algebra failing on the edit (a place the house cannot say) is
// its own case: the take-off is refused and nothing changes, the house
// included, rather than leave the edit where the look was just taken off.
func (x *run) trimEdit(look, place string) (dropped bool, bad *ErrorDetail) {
	if x.s == nil {
		return false, nil
	}
	t := x.s.try.Load()
	if !t.has() {
		return false, nil
	}
	// The house's engine: take-off is a house command, in the house's transaction, and holds this session's lock, so
	// no private command of the screen runs meanwhile; what is staged goes through putTry (E-private), checked on the
	// config there is when it is put in place.
	eng := x.eng()
	st := x.u.synced(eng, t, t.load(), x.house())
	i := slices.IndexFunc(st.items, func(it tryItem) bool { return it.edit == look && !it.gone })
	if i < 0 || !st.items[i].set["place"] {
		return false, nil
	}
	it := st.items[i]
	var on []string
	for _, id := range x.u.expand([]string{place}) {
		if n, _, err := eng.Showing(&it.layer, id); err == nil && n > 0 {
			on = append(on, id)
		}
	}
	if len(on) == 0 {
		return false, nil
	}
	l, err := x.u.changed(eng, t, it.layer, func(l *stack.Layer) {
		l.TakeOffArea(on...)
		litFirst(eng, l)
	})
	n := 0 // what of the house the edit is left on; an empty place says nothing is
	switch {
	case errors.Is(err, stack.ErrEmptyPlace):
		err = nil
	case err == nil:
		n, _, err = eng.Showing(&l, x.u.gens.get(x.u.app).site.Everything)
	}
	if err != nil {
		return false, &ErrorDetail{Code: "failed", Text: fmt.Sprintf("The change to %s waiting here couldn't be taken off %s, so nothing was taken off.", x.u.app.LookName(it.layer), x.u.app.PlaceWord(place))}
	}
	if n == 0 {
		x.mark("tryon/" + it.key) // a change of it pressed before makes nothing (decision 28)
		x.stage(t, st.with(slices.Delete(slices.Clone(st.items), i, i+1)))
		x.then = func() { x.u.tries.assign() }
		return true, nil
	}
	it.layer = l
	items := slices.Clone(st.items)
	items[i] = it
	x.stage(t, st.with(items))
	return false, nil
}

// quickLayer is a quick light's look, White or Dark, solid: what quick_light puts on and what the command
// bar tries on for it (tryon.bar), one look either way. Dark is a black look, never a power command.
func quickLayer(color string) (stack.Layer, *ErrorDetail) {
	colors := map[string]struct{ name, hex string }{"white": {"White", "#ffffff"}, "dark": {"Dark", "#000000"}}
	col, ok := colors[color]
	if !ok {
		return stack.Layer{}, &ErrorDetail{Code: "bad_request", Text: "A quick light is white or dark, not " + color + "."}
	}
	return stack.Layer{Name: col.name, Effect: "solid", Params: map[string]any{"color": col.hex}}, nil
}

// quickLight is quick_light.
func quickLight(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*QuickLight)
	l, bad := quickLayer(c.Color)
	if bad != nil {
		return CommandReply{}, bad
	}
	places := x.u.expand([]string{c.Place})
	for _, id := range places {
		if _, ok := x.u.app.Current().Layout.Area(id); !ok || id == "" {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no place " + c.Place + "."}
		}
	}
	l.Owner = ownerOf(x.by)
	l.SetPlace(places, nil)
	if c.For != "" {
		d, err := units.ParseDuration(c.For)
		if err != nil || d <= 0 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "How long is " + c.For + "? Say, for example, 10 min."}
		}
		l.Lifetime.For = d
	}
	put, err := x.h.Stack.Push(x.by, l)
	if err != nil {
		return CommandReply{}, x.refused(err)
	}
	x.undo = append(x.undo, putOn(put))
	return CommandReply{IDs: []string{put.ID}, Text: x.u.app.StackText(x.by, journal.PutOn, put)}, nil
}

// edit changes the look cur with fn, as one change of the stack, and
// records how to take it back. A change of place hands a WLED device's
// look to whoever changed it (plan 3.2, "Who owns a look"); a change of its
// settings or brightness keeps its owner. An edit that leaves the place
// empty takes the look off (stack.ErrTakenOff), and undo puts it back.
func (x *run) edit(cur stack.Layer, place bool, fn func(*stack.Layer)) (CommandReply, *ErrorDetail) {
	var (
		l   stack.Layer
		was stack.Was
		err error
	)
	if place && strings.HasPrefix(cur.Owner, stack.OwnerWLEDPrefix) {
		l, was, err = x.h.Stack.EditOwner(x.by, cur.ID, ownerOf(x.by), fn)
	} else {
		l, was, err = x.h.Stack.Edit(x.by, cur.ID, fn)
	}
	ids := []string{cur.ID}
	switch {
	case errors.Is(err, stack.ErrTakenOff):
		x.undo = append(x.undo, x.tookOff(was))
		return CommandReply{IDs: ids, Text: x.u.app.StackText(x.by, journal.TakeOff, was.Layer)}, nil
	case err != nil:
		return CommandReply{}, x.refused(err)
	}
	// A change that changed nothing is no step of the undo.
	if it := edited(was.Layer, l); len(it.fields) > 0 {
		x.undo = append(x.undo, it)
	}
	return CommandReply{IDs: ids, Text: x.u.app.ChangeText(x.by, was.Layer, l)}, nil
}

// refused is a change's error as the person reads it.
func (x *run) refused(err error) *ErrorDetail {
	if errors.Is(err, stack.ErrNotFound) {
		return &errGone
	}
	return refusal(err, "bad_request", "That can't be done: "+err.Error()+".")
}

// until is when a look with lifetime lt takes itself off: zero for never.
func (x *run) until(lt *LifetimeSet) (time.Time, *ErrorDetail) {
	given := 0
	for _, set := range []bool{lt.For != "", lt.Until != nil, lt.At != ""} {
		if set {
			given++
		}
	}
	switch {
	case given > 1:
		return time.Time{}, &ErrorDetail{Code: "bad_request", Text: "Give how long or until when, not both."}
	case lt.At != "":
		return x.u.nextAt(lt.At, x.u.app.Clock.Now())
	case lt.Until != nil:
		return *lt.Until, nil
	case lt.For != "":
		d, err := units.ParseDuration(lt.For)
		if err != nil || d <= 0 {
			return time.Time{}, &ErrorDetail{Code: "bad_request", Text: "How long is " + lt.For + "? Say, for example, 10 min."}
		}
		// In a change, how long counts from now, not from when it went on.
		return x.u.app.Clock.Now().Add(time.Duration(d)), nil
	}
	return time.Time{}, nil
}

// settled is lifetime lt as it is kept: a time of day (At) worked out now,
// on the server's clock, as the moment it means (Until), so what the screen
// is shown is the moment the server chose.
func (x *run) settled(lt LifetimeSet) (LifetimeSet, *ErrorDetail) {
	if lt.At == "" {
		if _, bad := x.until(&lt); bad != nil {
			return lt, bad
		}
		return lt, nil
	}
	at, bad := x.until(&lt)
	if bad != nil {
		return lt, bad
	}
	return LifetimeSet{Until: &at, Asked: lt.At}, nil
}

// siteZone is the site's zone (the schedule's), and its name ("" for the server's own).
func (u *ui) siteZone() (*time.Location, string) {
	zone := u.published().site.Zone
	if zone == nil || zone == time.Local {
		return time.Local, ""
	}
	return zone, zone.String()
}

// wallEnd is the moment end as the site's clock reads it, against now:
// the reading, its words, the day it falls on, and, when it came from a
// time of day the clock never reads that night (asked), that it moved.
func (u *ui) wallEnd(end, now time.Time, asked string) *WallEnd {
	zone, name := u.siteZone()
	w := end.In(zone)
	out := &WallEnd{Clock: w.Format("15:04"), Words: schedule.Words(w), Zone: name, Day: "later", Date: w.Format(time.DateOnly), DateWords: w.Format("Jan 2")}
	switch schedule.DateOf(w) {
	case schedule.DateOf(now.In(zone)):
		out.Day = "today"
	case schedule.DateOf(now.In(zone)).AddDays(1):
		out.Day = "tomorrow"
	}
	if asked != "" && asked != out.Clock {
		out.Moved = asked
	}
	return out
}

// nextAt is the next moment after now when the site's clock reads at
// ("23:30"): later today, or tomorrow once that time has come, in the
// schedule's zone (the site's), by the schedule's own rule for a clock
// change (schedule.Wall: a repeated time is its first reading, a skipped
// one the moment the clock jumps over it).
func (u *ui) nextAt(at string, now time.Time) (time.Time, *ErrorDetail) {
	c, err := schedule.ParseClock(at)
	if err != nil {
		return time.Time{}, &ErrorDetail{Code: "bad_request", Text: "Until when? " + err.Error() + "."}
	}
	zone, _ := u.siteZone()
	day := schedule.DateOf(now.In(zone))
	t := schedule.Wall(day, c, zone)
	if !t.After(now) {
		t = schedule.Wall(day.AddDays(1), c, zone)
	}
	return t, nil
}

// unknownPlace is the place of next that the site has no area for, which an
// error from Showing about id is: id itself, or one of next's other targets or
// its exceptions (FX7b: a set's unknown exception is named, never the target
// asked about). id when each is known.
func unknownPlace(eng *engine.Engine, next stack.Layer, id string) string {
	for _, x := range append(append([]string{id}, next.Targets...), next.Except...) {
		if _, _, err := eng.Showing(&stack.Layer{Target: x}, x); err != nil {
			return x
		}
	}
	return id
}

// checkPlace refuses a new place for a look that would light nothing where
// the person asked for it (decision E0.9): a target that shows none of its
// lights, because it is inside a place the look was taken off ("except
// always wins"). next is cur with the new place; set or add is what was
// asked.
func (u *ui) checkPlace(eng *engine.Engine, cur, next stack.Layer, set *PlaceSet, adds []string) *ErrorDetail {
	asked := adds // a group added is each of its places (review 1, M6)
	if set != nil {
		asked = set.Targets
	}
	look := u.app.LookName(cur)
	for _, id := range asked {
		on, _, err := eng.Showing(&next, id)
		if err != nil {
			return &ErrorDetail{Code: "not_found", Text: "There is no place " + unknownPlace(eng, next, id) + "."}
		}
		if on > 0 {
			continue
		}
		var under []string
		for _, ex := range next.Except {
			if ex != id && u.overlaps(ex, id) {
				under = append(under, u.app.PlaceWord(ex))
			}
		}
		text := fmt.Sprintf("%s would show nothing on %s.", look, u.app.PlaceWord(id))
		fix := ""
		if len(under) > 0 {
			text = fmt.Sprintf("%s is part of %s, which %s was taken off, so it would show nothing there.", u.app.PlaceWord(id), strings.Join(under, " and "), look)
			fix = "Put it back on " + strings.Join(under, " and ") + " instead."
		}
		return &ErrorDetail{Code: "lights_nothing", Text: text, Fix: fix}
	}
	return nil
}

// overlaps reports whether two areas share a light.
func (u *ui) overlaps(a, b string) bool {
	lay := u.app.Current().Layout
	x, ok1 := lay.Area(a)
	y, ok2 := lay.Area(b)
	if !ok1 || !ok2 {
		return false
	}
	in := make(map[int32]bool, len(x.Pixels))
	for _, p := range x.Pixels {
		in[p] = true
	}
	for _, p := range y.Pixels {
		if in[p] {
			return true
		}
	}
	return false
}

// litFirst puts the targets a look still lights first (decision E0.9), so
// its target, its default travel and every old reader name a place it is
// on.
func litFirst(eng *engine.Engine, l *stack.Layer) {
	if order, err := eng.LitFirst(l); err == nil {
		l.SetPlace(order, l.Except)
	}
}

// ownerOf is who a look a source puts on, or takes from a WLED device,
// belongs to.
func ownerOf(by journal.By) string {
	switch by.Kind {
	case journal.KindScreen:
		return stack.OwnerScreen
	case journal.KindCLI:
		return stack.OwnerCLI
	case journal.KindSchedule:
		return stack.OwnerSchedule
	}
	return stack.OwnerAPI
}
