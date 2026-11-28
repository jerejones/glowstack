// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

// One adjustment, one step (decision 36). The screen says which adjustment
// a command belongs to, by its group, as a drag does; the server joins by
// group only (addStep, decision 18 unchanged: the earliest before, the
// footprints' union, every mark kept). A command with no group is a step
// of its own. A step a redo puts back carries no group (inverse makes it
// with none), so a stale group never rejoins it.

// marked reports whether anything has marked a step's items.
func (m *marks) marked(st *undoStep) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, it := range st.items {
		if it.mark != nil && it.mark.set {
			return true
		}
	}
	return false
}

// keepStepLit is what a grouped command that leaves a dimmer at 0 keeps for
// the light path's raise (decision 36, item 7): the before-level of the
// step it landed in, when that level is above 0 and nothing has marked the
// step; otherwise the level tracked before (the one before the write that
// reached 0, App.LastLit). Staged in the house's change, committed with
// it, and only if the dimmer is then at 0.
func (x *run) keepStepLit(st *undoStep) {
	if x.h == nil || x.u.marks.marked(st) {
		return
	}
	for _, mine := range x.undo {
		if mine.dimmer == nil || mine.dimmer.after != 0 {
			continue
		}
		for _, it := range st.items {
			if d := it.dimmer; d != nil && d.zone == mine.dimmer.zone && d.after == 0 && d.before > 0 {
				x.h.KeepLastLit(d.zone, d.before)
			}
		}
	}
}
