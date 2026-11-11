// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"math"
	"strconv"
	"strings"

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
// own, or, when the session's newest step has the same group, to that step
// (keeping how each thing was before the group, and how it is now).
func (t *sessions) addStep(s *session, group string, items []undoItem) {
	if len(items) == 0 {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if n := len(s.steps); n > 0 && group != "" && s.steps[n-1].group == group {
		last := s.steps[n-1]
		for _, it := range items {
			merged := false
			for j := range last.items {
				if last.items[j].key() == it.key() {
					if it.dimmer != nil {
						last.items[j].dimmer.after = it.dimmer.after
					} else {
						last.items[j].after = it.after
					}
					merged = true
					break
				}
			}
			if !merged {
				last.items = append(last.items, it)
			}
		}
		return
	}
	s.steps = append(s.steps, &undoStep{group: group, items: items})
	if len(s.steps) > maxSteps {
		s.steps = s.steps[len(s.steps)-maxSteps:]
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
