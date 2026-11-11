// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"sync"

	"github.com/jerejones/glowstack/internal/config"
)

// groupLife gives each group made in the app a presence revision, as the
// stack gives a look's presence one (F5a, review 6, R11): a number that
// changes each time a group id goes from absent to present or back. A
// group deleted and made again is a different group, even with the same
// id, name and places, so an undo of its making removes only the making
// it made, and asks first otherwise (WP12 review 4, M2).
//
// A command's changes are committed with it (commit, before the reload
// listeners run); a reload that finds a group come or gone in the file
// gives it a new revision (sync). Both run with the data lock held, so
// a command can tell, while it stages, the revision its change will give.
type groupLife struct {
	mu      sync.Mutex
	seq     uint64
	rev     map[string]uint64
	present map[string]bool
}

func newGroupLife(p config.Places) *groupLife {
	l := &groupLife{rev: map[string]uint64{}, present: map[string]bool{}}
	l.sync(p)
	return l
}

// now is a group id's presence revision (0 for one never seen).
func (l *groupLife) now(id string) uint64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.rev[id]
}

// next is the revision the n-th presence change from now will have.
func (l *groupLife) next(n int) uint64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.seq + uint64(n)
}

// commit records a command's presence changes, in the order it made
// them.
func (l *groupLife) commit(flips []string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, id := range flips {
		l.seq++
		l.rev[id] = l.seq
		l.present[id] = !l.present[id]
	}
}

// sync gives a new revision to each group that came or went in p since
// the last sync or commit (a file edited by hand, then reloaded).
func (l *groupLife) sync(p config.Places) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := map[string]bool{}
	for _, g := range p.Groups {
		now[g.ID] = true
	}
	var ids []string
	for id := range now {
		ids = append(ids, id)
	}
	for id := range l.present {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for _, id := range slices.Compact(ids) {
		if now[id] != l.present[id] {
			l.seq++
			l.rev[id] = l.seq
			l.present[id] = now[id]
		}
	}
}

// groupValue is a group's value for undo: its places (nil for none) and
// its presence revision, so that a group made again is never taken for
// the one a step made or deleted.
type groupValue struct {
	Places []string
	Rev    uint64
}
