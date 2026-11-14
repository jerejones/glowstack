// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strconv"
	"strings"
)

// One continuous adjustment of one control by one screen is one undo step
// (E-words, rule 2). A command with no group of its own whose one item
// changes one control (a dimmer's level, or one setting of one look on
// the house) joins the screen's newest step, as a drag's group does, when
// that step is the screen's open run on the same control and nothing has
// marked it. No clock: a run ends at the screen's next step of anything
// else, at an undo or a redo, and when another source changes that
// control (decision 18's mark; a marked step is never joined, so its mark
// stays where it was set). The joined step is a group's: its before is
// the run's first, its footprint the union (undoItem.merge, marks.extend,
// unchanged).

// adjusts are the commands that move a control by steps, whose changes
// join a run: a dimmer's level and a look's settings. Another command
// that changes a dimmer (dimmer.raise) is a step of its own, and ends a
// run.
var adjusts = map[string]bool{"dimmer.set": true, "look.change": true}

// controlOf is the control an item changes, "" when it is not one control:
// a dimmer, or a look on the house with exactly one of its settings set.
func controlOf(it undoItem) string {
	switch {
	case it.dimmer != nil:
		return "dimmer/" + it.dimmer.zone
	case it.look == "" || it.putOn || it.off != nil || it.after == nil || len(it.fields) != 1:
		return ""
	}
	for k := range it.fields {
		if strings.HasPrefix(k, "settings/") {
			return "look/" + it.look + "/" + k
		}
	}
	return ""
}

// runGroup is the group a command's items join under, and the control
// they change, for a command that sends no group: the open run's when the
// command changes the same control and the run's step is the list's
// newest, unmarked; a new run's otherwise; none ("", "") when the command
// is not one control's change.
func (u *ui) runGroup(steps []*undoStep, run string, items []undoItem) (group, control string) {
	if len(items) != 1 {
		return "", ""
	}
	control = controlOf(items[0])
	if control == "" {
		return "", ""
	}
	if n := len(steps); n > 0 && run != "" {
		st := steps[n-1]
		if st.id == run && len(st.items) == 1 && controlOf(st.items[0]) == control && !marked(st) {
			return st.group, control
		}
	}
	return "\x00run/" + strconv.FormatUint(u.stepIDs.Add(1), 10), control // never a group a screen sends
}

// marked reports whether anything has marked a step's items.
func marked(st *undoStep) bool {
	markMu.Lock()
	defer markMu.Unlock()
	for _, it := range st.items {
		if it.mark != nil && it.mark.set {
			return true
		}
	}
	return false
}

// keepRunLit is what a run that takes a dimmer to 0 leaves for the light
// path's raise: the level before the run (what the person turned it down
// from), not the one a key before 0 (App.LastLit). Staged in the house's
// change, committed with it.
func (x *run) keepRunLit(st *undoStep) {
	if x.h == nil || len(st.items) != 1 {
		return
	}
	if d := st.items[0].dimmer; d != nil && d.after == 0 && d.before > 0 {
		x.h.KeepLastLit(d.zone, d.before)
	}
}
