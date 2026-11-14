// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"slices"
	"strings"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// Undo asks if anyone else has touched it since (decision F5a.12; the
// build's decisions, 18). Each retained undo item has a footprint, the
// things its inverse depends on or could overwrite, and a sticky mark. At
// the one point every change to the stack or the dimmers passes, with the
// lock held (stack.Stack.Watch, app.App.WatchDimmers), every change by any
// source marks each item of another screen whose footprint it overlaps,
// with who and what. A mark is never cleared while its item lives, and
// nothing is kept outside the steps.
//
// Things are named: "look:<id>" (the look's existence), "look:<id>/<key>"
// (one of its values, keys as in value), "look:<id>/*" (all of them), and
// "dimmer:<zone>"; and the places overlay's, named in values.go.

// markMu guards every mark: their footprints, whether they are set, and
// what set them. It is taken inside the stack's or the dimmers' lock (the
// watch), never the other way.
var markMu sync.Mutex

// itemMark is an undo item's footprint and mark. Copies of a step
// (cloneSteps) share it.
type itemMark struct {
	owner  journal.By // the screen whose item it is; its own changes never mark it
	sess   *session   // and its session, whose eviction lets the mark go
	things []string
	set    bool
	by     []touch // what set it, in order (the first few)
}

// touch is a change that marked an item: who, and what to say of it.
type touch struct {
	by    journal.By
	what  string // "put on", "put back on", "took off", "ended", "changed", "set", "reordered"
	look  stack.Layer
	zone  string
	level float64
	words string // for "places": what changed, "renamed Porch"
}

// marks is every retained item's mark, for the watch to find.
type marks struct {
	all map[*itemMark]bool
	// listed is told of every write the watches see, with its source and
	// the things it touched, before any mark (the hub's touch: decision
	// 34). Nil in a test that makes marks alone.
	listed func(by journal.By, things []string)
}

// list tells listed of a write.
func (m *marks) list(by journal.By, things []string) {
	if m.listed != nil {
		m.listed(by, things)
	}
}

// footprint is what an item's inverse depends on or could overwrite: a
// value's covers that value and the look's existence; a put-on's or a
// take-off's, the look and everything in it; a dimmer's, its zone.
func footprint(it undoItem) []string {
	if it.value != nil {
		return it.value.things // a places value's (values.go)
	}
	if it.timed != nil {
		return it.timed.things() // a timed look's, or the location's (schedule.go)
	}
	if it.dimmer != nil {
		return []string{"dimmer:" + it.dimmer.zone}
	}
	if it.show != nil {
		return []string{"show:" + it.show.id}
	}
	if it.lib != nil {
		return []string{"library:" + it.lib.id}
	}
	look := "look:" + it.look
	if it.off != nil && !it.putOn {
		// Put back by its key: a reorder while it is off moves the looks
		// its key is among (decision 18, addendum).
		return []string{look, look + "/*", "order"}
	}
	if it.putOn {
		return []string{look, look + "/*"}
	}
	out := []string{look}
	for k := range it.fields {
		out = append(out, look+"/"+k)
	}
	return out
}

// covers reports whether a change of thing c touches thing f of a
// footprint: the same thing, or anything of a look (or a group, WP12) and
// all of it. A look's existence ("look:<id>") is touched only by a put-on
// or take-off, which changes all of it too; a group's, by its making or
// deleting.
func covers(c, f string) bool {
	if c == f {
		return true
	}
	cl, ck, _ := strings.Cut(c, "/")
	fl, fk, _ := strings.Cut(f, "/")
	return cl == fl && (strings.HasPrefix(cl, "look:") || strings.HasPrefix(cl, "group:") || strings.HasPrefix(cl, "travel:")) &&
		(ck == "*" && fk != "" || fk == "*" && ck != "")
}

// mark gives a command's new item its mark. It is registered with the
// command's other marks at its commit (commit), with the house's locks
// held, so no change falls between the item and its mark, and a command
// that is not committed registers nothing (S10).
func (m *marks) mark(owner journal.By, s *session, it *undoItem) {
	it.mark = &itemMark{owner: owner, sess: s, things: footprint(*it)}
}

// extend is the mark of an item a group's later command joins: the old
// mark as it is, set or not, with what the command's footprint has that
// it hasn't added. It is a new mark, so the stored step keeps the old one
// until the command's commit puts the new one in its place. A footprint
// is a set: a drag's thousandth change of a value adds nothing to it.
func (m *marks) extend(old *itemMark, things []string) *itemMark {
	markMu.Lock()
	defer markMu.Unlock()
	grown := slices.Clone(old.things)
	for _, th := range things {
		if !slices.Contains(grown, th) {
			grown = append(grown, th)
		}
	}
	return &itemMark{owner: old.owner, sess: old.sess, things: grown, set: old.set, by: slices.Clone(old.by)}
}

// A session's state, for its marks (S10): live (in the sessions'
// table), dropped (evicted; it may come back through its socket) or gone
// (forgotten without ever having one). It is decided once, under markMu,
// by the eviction (retire) and by a session coming back (back), and read
// there by a command, at its start (begin) and at its commit (commit), so
// an evicted session never ends with marks registered, whichever comes
// first.
type sessState int

const (
	sessLive sessState = iota
	sessDropped
	sessGone
)

// errSessionEnded refuses a command whose session was evicted after its
// admission: nothing changes, and it answers no_session (decision 11).
var errSessionEnded = errors.New("the session ended")

// retire lets go of every mark of an evicted session.
func (m *marks) retire(s *session, gone bool) {
	markMu.Lock()
	defer markMu.Unlock()
	s.state = sessDropped
	if gone {
		s.state = sessGone
	}
	s.life++
	for mk := range m.all {
		if mk.sess == s {
			delete(m.all, mk)
		}
	}
}

// back makes a session that was evicted live again (its socket came back
// for it); its next command starts its undo again.
func (m *marks) back(s *session) {
	markMu.Lock()
	defer markMu.Unlock()
	if s.state != sessLive {
		s.state, s.stale = sessLive, true
	}
}

// begin is a command's reading of its session: its life (how many times
// it has been evicted), whether its steps must go (it came back since its
// last command), and whether it is live at all.
func (m *marks) begin(s *session) (life uint64, fresh, live bool) {
	markMu.Lock()
	defer markMu.Unlock()
	if s.state != sessLive {
		return 0, false, false
	}
	fresh, s.stale = s.stale, false
	return s.life, fresh, true
}

// life is the session's life now, for a command that registers no marks
// (an ending command, doEnd): its stale flag is left for the next command
// that holds the session's lock (begin).
func (m *marks) life(s *session) (life uint64, live bool) {
	markMu.Lock()
	defer markMu.Unlock()
	return s.life, s.state == sessLive
}

// alive reports errSessionEnded when the session was evicted since life
// was read: at the point of change of a command that registers nothing.
func (m *marks) alive(s *session, life uint64) error {
	markMu.Lock()
	defer markMu.Unlock()
	if s.state != sessLive || s.life != life {
		return errSessionEnded
	}
	return nil
}

// commit lets go of the marks of items a command's steps no longer hold
// and registers those of its new ones, at the commit, with the house's
// locks held (or, when the command changed nothing in the house, once it
// is done). If the command's session (nil for none) was evicted since the
// command began, nothing is registered and the command is refused.
func (m *marks) commit(s *session, life uint64, off, on []*itemMark) error {
	markMu.Lock()
	defer markMu.Unlock()
	if s != nil && (s.state != sessLive || s.life != life) {
		return errSessionEnded
	}
	if m.all == nil {
		m.all = map[*itemMark]bool{}
	}
	for _, mk := range off {
		delete(m.all, mk)
	}
	for _, mk := range on {
		m.all[mk] = true
	}
	return nil
}

// changedMarks is what replacing one undo list with another does to the
// registered marks: those only the old holds go, those only the new holds
// come.
func changedMarks(old, now []*undoStep) (off, on []*itemMark) {
	held := func(steps []*undoStep) map[*itemMark]bool {
		out := map[*itemMark]bool{}
		for _, st := range steps {
			for _, it := range st.items {
				if it.mark != nil {
					out[it.mark] = true
				}
			}
		}
		return out
	}
	was, is := held(old), held(now)
	for mk := range was {
		if !is[mk] {
			off = append(off, mk)
		}
	}
	for mk := range is {
		if !was[mk] {
			on = append(on, mk)
		}
	}
	return off, on
}

// touched marks every item of another owner whose footprint the change of
// things overlaps. Called by the watches, with the stack's or the dimmers'
// lock held.
func (m *marks) touched(t touch, things []string) {
	m.list(t.by, things)
	markMu.Lock()
	defer markMu.Unlock()
	for mk := range m.all {
		if mk.owner.Is(t.by) {
			continue
		}
		if !anyOverlap(things, mk.things) {
			continue
		}
		mk.set = true
		if len(mk.by) < 4 {
			mk.by = append(mk.by, t)
		}
	}
}

// reloaded marks every item of every screen, its own source's included,
// whose footprint is a place's, a group's, an order's or a controller
// mark's (all kept in places.yaml or read from the config): a reload
// marks them whatever it changed (WP12 review 8).
func (m *marks) reloaded(t touch) {
	m.list(t.by, []string{"reload:places"})
	markMu.Lock()
	defer markMu.Unlock()
	for mk := range m.all {
		if !slices.ContainsFunc(mk.things, isPlacesThing) {
			continue
		}
		mk.set = true
		if len(mk.by) < 4 {
			mk.by = append(mk.by, t)
		}
	}
}

// reloadedThings marks every item of every screen whose footprint has a
// thing starting with prefix ("show:", "library:"): a reload marks them
// whatever it changed (WP19 review 1, R2).
func (m *marks) reloadedThings(t touch, prefix string) {
	m.list(t.by, []string{"reload:" + strings.TrimSuffix(prefix, ":")})
	markMu.Lock()
	defer markMu.Unlock()
	for mk := range m.all {
		if !slices.ContainsFunc(mk.things, func(f string) bool { return strings.HasPrefix(f, prefix) }) {
			continue
		}
		mk.set = true
		if len(mk.by) < 4 {
			mk.by = append(mk.by, t)
		}
	}
}

// isPlacesThing reports whether a thing is a place's, a group's, an
// order's, a mark's or a travel's (values.go): one kept in the data
// folder, which a reload reads again.
func isPlacesThing(f string) bool {
	for _, p := range []string{"name:", "also:", "group:", "order:", "mark:", "travel:"} {
		if strings.HasPrefix(f, p) {
			return true
		}
	}
	return false
}

func anyOverlap(changed, footprint []string) bool {
	for _, c := range changed {
		for _, f := range footprint {
			if covers(c, f) {
				return true
			}
		}
	}
	return false
}

// setBy is what marked the step's items, in order; nil when none is.
func setBy(step *undoStep) []touch {
	markMu.Lock()
	defer markMu.Unlock()
	var out []touch
	for _, it := range step.items {
		if it.mark != nil && it.mark.set {
			out = append(out, it.mark.by...)
		}
	}
	return out
}

// watchStack is stack.Stack.Watch: every change to the house stack marks
// the items it overlaps.
func (u *ui) watchStack(ev stack.Event) {
	if ev.Reordered {
		u.marks.touched(touch{by: ev.By, what: "reordered"}, []string{"order"})
	}
	for i, l := range ev.Layers {
		if i < len(ev.Was) && ev.Was[i].ID != "" { // changed while on (an edit, a reinstate)
			var things []string
			for _, k := range fieldKeys(ev.Was[i], l) {
				things = append(things, "look:"+l.ID+"/"+k)
			}
			if len(things) > 0 {
				u.marks.touched(touch{by: ev.By, what: "changed", look: l}, things)
			} else if writer(ev.By) {
				// An equal value written is still a write (decision 34): which key the writer set is not in the
				// event, so it is listed as touching the whole look. Nothing is marked: nothing changed.
				u.marks.list(ev.By, []string{"look:" + l.ID + "/*"})
			}
			continue
		}
		what := "put on"
		if ev.What != journal.PutOn {
			what = "put back on" // put back, reinstated, restored
		}
		u.marks.touched(touch{by: ev.By, what: what, look: l}, []string{"look:" + l.ID, "look:" + l.ID + "/*"})
	}
	for _, l := range ev.Off {
		what := "took off"
		if ev.What == journal.Expire {
			what = "ended"
		}
		u.marks.touched(touch{by: ev.By, what: what, look: l}, []string{"look:" + l.ID, "look:" + l.ID + "/*"})
	}
}

// writer reports whether a source writes values on a person's behalf (a
// screen, an automation, the command line, the API): one whose equal
// write is still listed (watchStack). The system's own passes that change
// nothing (a reload, the schedule's recomputing) are not writes.
func writer(b journal.By) bool {
	switch b.Kind {
	case journal.KindScreen, journal.KindAutomation, journal.KindCLI, journal.KindAPI:
		return true
	}
	return false
}

// watchDimmer is app.App.WatchDimmers: every change of a dimmer marks the
// items on it.
func (u *ui) watchDimmer(ev app.BrightnessEvent) {
	u.marks.touched(touch{by: ev.By, what: "set", zone: ev.Zone, level: ev.To}, []string{"dimmer:" + ev.Zone})
}

// sayTouch is a change that marked an item, as a sentence.
func (u *ui) sayTouch(t touch) string {
	who := whoName(t.by)
	switch t.what {
	case "set":
		return who + " set " + u.dimmerName(t.zone) + " to " + percentText(t.level)
	case "put on":
		return who + " put " + u.app.LookName(t.look) + " on"
	case "put back on":
		return who + " put " + u.app.LookName(t.look) + " back on"
	case "places", "schedule":
		return who + " " + t.words
	case "reloaded":
		return "the config was reloaded"
	case "show", "library":
		return who + " changed " + t.words
	case "reordered":
		return who + " changed the order of the looks"
	case "ended":
		return u.app.LookName(t.look) + " ended"
	case "took off":
		return who + " took " + u.app.LookName(t.look) + " off"
	}
	return who + " changed " + u.app.LookName(t.look)
}
