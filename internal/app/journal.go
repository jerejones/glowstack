// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/journal"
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
	a.Stack.OnEvent(a.recordStack)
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
	}
	ls := on
	if len(on) == 0 {
		ls = off
	}
	e.Text = a.stackText(ev.By, ev.What, ls)
	a.Journal.Record(e)
}

func (a *App) recordBrightness(ev BrightnessEvent) {
	e := journal.Entry{At: ev.At, By: ev.By, What: journal.Dimmer}
	place := "the whole house"
	if ev.Zone != "" {
		e.IDs = []string{ev.Zone}
		place = names.Humanize(ev.Zone)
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
// yard and porch less yard and porch), unless that leaves none.
func PlaceName(l stack.Layer) string {
	on := slices.DeleteFunc(l.Areas(), func(a string) bool { return slices.Contains(l.Except, a) })
	off := slices.DeleteFunc(slices.Clone(l.Except), func(a string) bool { return slices.Contains(l.Targets, a) })
	if len(on) == 0 {
		on, off = l.Areas(), nil
	}
	text := sayList(on)
	if len(off) > 0 {
		text += ", except " + sayList(off)
	}
	return text
}

// sayList is ids as names: "A", "A and B", "A, B and C".
func sayList(ids []string) string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = names.Humanize(id)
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
		looks[i] = a.LookName(l) + " on " + PlaceName(l)
	}
	list := strings.Join(looks, ", ")
	one := func(verb, prep string) string {
		if len(ls) == 1 {
			return fmt.Sprintf("%s %s %s %s %s", who, verb, a.LookName(ls[0]), prep, PlaceName(ls[0]))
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
