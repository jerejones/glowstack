// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/stack"
)

// openJournal loads history.json and starts recording the house stack's
// changes and the library into it. It runs before state.json is restored,
// so looks the restore drops are recorded. A history that doesn't read is
// a warning (in Restored) and starts empty: it's a record, and must never
// stop the lights. recordDimmers starts on the dimmers once they're loaded.
func (a *App) openJournal() {
	a.Journal = journal.New(a.Store, a.Clock.Now, SaveInterval,
		func(err error) { a.Log.Error("saving the history", "err", err) })
	if err := a.Journal.Load(); err != nil {
		a.Restored = append(a.Restored, fmt.Sprintf("%v; the history starts again", err))
		a.Journal = journal.New(a.Store, a.Clock.Now, SaveInterval,
			func(err error) { a.Log.Error("saving the history", "err", err) })
	}
	a.Journal.ListenerPanicked = a.listenerPanicked
	a.Stack.OnEvent(a.recordStack)
}

// listenerPanicked logs a listener that panicked. What it was told of was
// done all the same, and the other listeners were told.
func (a *App) listenerPanicked(p any) {
	a.Log.Error("a listener failed; the change it was told of stands", "panic", p)
}

func (a *App) recordDimmers() { a.OnBrightness(a.recordBrightness) }

// recordStack records a change to the house stack. Changes to
// calibration's ephemeral layers are left out (the pattern moves with
// every nudge); restoring state.json at start is not a change, though what
// it drops is.
func (a *App) recordStack(ev stack.Event) {
	if ev.What == journal.Restore {
		return
	}
	saved := func(in []stack.Layer) []stack.Layer {
		var out []stack.Layer
		for _, l := range in {
			if !l.Ephemeral {
				out = append(out, l)
			}
		}
		return out
	}
	on, off := saved(ev.Layers), saved(ev.Off)
	if len(on) == 0 && len(off) == 0 {
		return
	}
	e := journal.Entry{At: ev.At, By: ev.By, What: ev.What}
	for _, l := range append(on, off...) {
		e.IDs = append(e.IDs, l.ID)
		e.Looks = append(e.Looks, a.LookName(l))
	}
	ls := on
	if len(on) == 0 {
		ls = off
	}
	e.Text = a.stackText(ev.By, ev.What, ls)
	if ev.What == journal.PutOn && ev.By.Kind == journal.KindSchedule && len(on) == 1 && on[0].Timed != nil {
		e.Run = &journal.Run{Start: on[0].Timed.Starts, End: on[0].Timed.Ends}
	}
	if ev.What == journal.Change && len(ev.Was) == 1 && len(on) == 1 {
		if text, ok := a.placeChangeText(ev.By, ev.Was[0], on[0]); ok {
			e.Text = text
		}
	}
	a.Journal.Record(e)
}

func (a *App) recordBrightness(ev BrightnessEvent) {
	to := ev.To
	e := journal.Entry{At: ev.At, By: ev.By, What: journal.Dimmer, Level: &to}
	place := "the whole house"
	if ev.Zone != "" {
		e.IDs = []string{ev.Zone}
		place = names.Humanize(ev.Zone)
		cfg := a.Current().Config
		for _, z := range cfg.Zones {
			if n := cfg.Places.Names[z.Area]; z.ID == ev.Zone && n != "" {
				place = n // a zone renamed in the app
			}
		}
	}
	e.Text = fmt.Sprintf("%s set %s to %d%%", ev.By.Name(), place, int(math.Round(ev.To*100)))
	a.Journal.Record(e)
}

// recordLibrary records a change to the saved looks.
func (a *App) recordLibrary(by journal.By, what journal.What, id, name string) {
	look := cmpName(name, id)
	var text string
	switch what {
	case journal.SaveLook:
		text = fmt.Sprintf("%s saved %s", by.Name(), look)
	case journal.DeleteLook:
		text = fmt.Sprintf("%s deleted %s", by.Name(), look)
	case journal.PinLook:
		text = fmt.Sprintf("%s pinned %s", by.Name(), look)
	case journal.UnpinLook:
		text = fmt.Sprintf("%s unpinned %s", by.Name(), look)
	default:
		text = fmt.Sprintf("%s changed %s", by.Name(), look)
	}
	a.Journal.Record(journal.Entry{By: by, What: what, IDs: []string{id}, Text: text})
}

func cmpName(name, id string) string {
	if name != "" {
		return name
	}
	return names.Humanize(id)
}

// PlaceName is where a layer is, in words: "Porch", "Porch and Yard",
// "Shed, Porch and Yard", "Shed, except Shed north". A place taken off
// that is one of its places is left out of both lists ("Shed" for shed,
// yard and porch less yard and porch), unless that leaves none. Each place
// is named by PlaceWord.
func (a *App) PlaceName(l stack.Layer) string {
	on, off := placeLists(l)
	if len(on) == 0 {
		on, off = l.Areas(), nil
	}
	text := a.sayList(on)
	if g := groupFor(a.Current().Config.Places, on); g != nil && len(off) == 0 {
		text = a.PlaceWord(g.ID) // a group is a place in every sentence
	}
	if len(off) > 0 {
		text += ", except " + a.sayList(off)
	}
	return text
}

// PlaceWord is one place id as a person reads it, the way the site
// document (internal/uiapi) names its places and strips: the whole house
// is "Everything" (the "all" target, or an area with every light), a
// zone's own area is the zone's name, a strip's own id ("run:<strip>") or
// a controller's is its name, and any other area is its id in words. A
// person never reads an id.
func (a *App) PlaceWord(id string) string {
	v := a.Current()
	if n := v.Config.Places.Names[id]; n != "" {
		return n // named in the app (slice E7)
	}
	if id == layout.AreaAll {
		return "Everything"
	}
	for _, prefix := range []string{layout.AreaRunPrefix, layout.AreaControllerPrefix} {
		if rest, ok := strings.CutPrefix(id, prefix); ok {
			return names.Run(rest)
		}
	}
	all, _ := v.Layout.Area(layout.AreaAll)
	if ar, ok := v.Layout.Area(id); ok && len(ar.Pixels) > 0 && slices.Equal(ar.Pixels, all.Pixels) {
		return "Everything"
	}
	for _, z := range v.Config.Zones {
		if z.Area == id {
			return names.Zone(z.ID, z.Device.Name)
		}
	}
	return names.Humanize(id)
}

// ChangeText says an edit of a layer from was to now as the history says
// it: what it did to the place when only the place changed ("took Solid
// off Porch"), "changed Solid on Porch" otherwise.
func (a *App) ChangeText(by journal.By, was, now stack.Layer) string {
	if text, ok := a.placeChangeText(by, was, now); ok {
		return text
	}
	return a.stackText(by, journal.Change, []stack.Layer{now})
}

// StackText says a change to the stack as the history says it: "API put
// Solid on Porch".
func (a *App) StackText(by journal.By, what journal.What, ls ...stack.Layer) string {
	return a.stackText(by, what, ls)
}

// placeChangeText says an edit that changed only a look's place as what it
// did: "API took Solid off Porch", "API put Solid on Porch as well", or
// both. ok is false when anything else changed too, or nothing a person
// would see (the order of the areas).
func (a *App) placeChangeText(by journal.By, was, now stack.Layer) (string, bool) {
	if was.Name != now.Name || was.Effect != now.Effect || was.Preset != now.Preset || was.Owner != now.Owner ||
		was.Lifetime.For != now.Lifetime.For || !was.Lifetime.Until.Equal(now.Lifetime.Until) ||
		(len(was.Params) > 0 || len(now.Params) > 0) && !reflect.DeepEqual(was.Params, now.Params) {
		return "", false
	}
	wasOn, wasOff := placeLists(was)
	nowOn, nowOff := placeLists(now)
	minus := func(a, b []string) []string {
		return slices.DeleteFunc(slices.Clone(a), func(x string) bool { return slices.Contains(b, x) })
	}
	added := minus(nowOn, wasOn)
	// A part no longer taken off is back only if the look is still on
	// what it was part of.
	if wasAll, nowAll := was.Areas(), now.Areas(); len(minus(wasAll, nowAll)) == 0 && len(minus(nowAll, wasAll)) == 0 {
		added = append(added, minus(wasOff, nowOff)...)
	}
	removed := append(minus(wasOn, nowOn), minus(nowOff, wasOff)...)
	look := a.LookName(now)
	switch {
	case len(added) > 0 && len(removed) > 0:
		return fmt.Sprintf("%s put %s on %s and took it off %s", by.Name(), look, a.sayList(added), a.sayList(removed)), true
	case len(added) > 0:
		return fmt.Sprintf("%s put %s on %s as well", by.Name(), look, a.sayList(added)), true
	case len(removed) > 0:
		return fmt.Sprintf("%s took %s off %s", by.Name(), look, a.sayList(removed)), true
	}
	return "", false
}

// placeLists is a place as PlaceName says it: the areas it is on, and the
// parts taken off them.
func placeLists(l stack.Layer) (on, off []string) {
	on = slices.DeleteFunc(l.Areas(), func(a string) bool { return slices.Contains(l.Except, a) })
	off = slices.DeleteFunc(slices.Clone(l.Except), func(a string) bool { return slices.Contains(l.Targets, a) })
	return on, off
}

// sayList is ids as names: "A", "A and B", "A, B and C".
func (a *App) sayList(ids []string) string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = a.PlaceWord(id)
	}
	if len(out) < 2 {
		return strings.Join(out, "")
	}
	return strings.Join(out[:len(out)-1], ", ") + " and " + out[len(out)-1]
}

// stackText is a change to the stack as a sentence.
func (a *App) stackText(by journal.By, what journal.What, ls []stack.Layer) string {
	who := by.Name()
	looks := make([]string, len(ls))
	for i, l := range ls {
		looks[i] = a.LookName(l) + " on " + a.PlaceName(l)
	}
	list := strings.Join(looks, ", ")
	one := func(verb, prep string) string {
		if len(ls) == 1 {
			return fmt.Sprintf("%s %s %s %s %s", who, verb, a.LookName(ls[0]), prep, a.PlaceName(ls[0]))
		}
		return fmt.Sprintf("%s %s %s", who, verb, list)
	}
	switch what {
	case journal.PutOn:
		return one("put", "on")
	case journal.Change:
		return one("changed", "on")
	case journal.TakeOff:
		return one("took", "off")
	case journal.TakeOffAll:
		return fmt.Sprintf("%s took everything off", who)
	case journal.PutBack:
		return one("put back", "on")
	case journal.Reinstate:
		return fmt.Sprintf("%s put the looks back as they were", who)
	case journal.Expire:
		return fmt.Sprintf("Time ran out for %s", list)
	case journal.Drop:
		return fmt.Sprintf("%s dropped %s, which it can no longer show", who, list)
	}
	return fmt.Sprintf("%s changed %s", who, list)
}

// LookName is what a person calls the look a layer shows: its own name,
// its preset's name, or its effect's name.
func (a *App) LookName(l stack.Layer) string {
	if l.Name != "" {
		return l.Name
	}
	if l.Preset != "" {
		if p, ok := a.Current().Config.Preset(l.Preset); ok && p.Name != "" {
			return p.Name
		}
		return names.Humanize(l.Preset)
	}
	if def, ok := a.Effects.Get(l.Effect); ok && def.Name != "" {
		return def.Name
	}
	return names.Humanize(l.Effect)
}
