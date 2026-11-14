// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"sync"
	"sync/atomic"
)

// What a command id is remembered as (decision F5a.11; the build's
// decisions, section 11). It is in memory only: a restart forgets it, and
// a command from before the restart is refused by its boot before its id
// is looked at, so it can never run twice. Within a boot an id is answered
// with its first reply while it is recorded, and refused as expired once
// its record is gone: the session's seq is the low-water mark.

// keepGone is how many evicted ids of commands with no session are kept,
// as expired; once that many are kept, a new id is refused.
const keepGone = 1 << 16

// commandRecord is what a command that took effect is remembered by.
type commandRecord struct {
	reply  []byte // its reply, given again to its id
	digest string // what it asked, so a reuse of the id is told apart
	seq    uint64 // its seq, for the low-water mark
	// final is set once the change is published and the reply names the
	// version that holds it. Until then (publication failed) out and
	// before are kept to finalize it when the id is sent again.
	final   bool
	out     CommandReply
	before  uint64
	changed bool // it changed the house, so its version must be past before
}

// recallState is what an id is to the memory.
type recallState int

const (
	unknown  recallState = iota // never seen: run it
	recalled                    // took effect: answer with its record
	expired                     // older than what is recorded: refuse it
	full                        // no room to remember a new one: refuse it
	pending                     // still being done by another sending, which this one stopped waiting for
)

// commandMemory keeps command records per session (and for commands with
// no session). It is the one place they are kept, so a later decision can
// put them elsewhere without touching the transaction.
type commandMemory interface {
	recall(s *session, id string, seq uint64) (commandRecord, recallState)
	// take is recall for a command about to be done (WP17 review 3, M2):
	// an id unknown is taken until release is called, once its record is
	// kept and published or it was refused; and so is an id recorded but
	// not yet published, until its finalizer publishes it or fails to
	// (review 4, M2b). A second sending of an id being done or finalized
	// waits for that one and is answered as it was (or, when that one was
	// refused or its publication failed, does it or finalizes it itself); a different command with it
	// is recalled as one that was, and is refused as a reuse. The wait
	// ends with ctx (its own client gone, or its bound: review 4, S1),
	// pending: the waiter gives up alone, and the sending it waited for
	// keeps its reservation. take holds no lock while it waits; the
	// caller's own may be held (an ordinary command holds its session's
	// and the shared command lock, which keep its duplicates from reaching
	// take at once), and the one it waits for is a command of the same
	// name (a digest names it), so an ending command never waits on
	// another kind.
	take(ctx context.Context, s *session, id string, seq uint64, digest string) (rec commandRecord, state recallState, release func())
	keep(s *session, id string, rec commandRecord)
	// replace changes a kept record (its reply, once published).
	replace(s *session, id string, rec commandRecord)
}

// running is an id being done: what it asks, and closed once it is
// recorded, or refused with nothing recorded.
type running struct {
	digest string
	done   chan struct{}
}

// sessionMemory keeps each session's last rememberIDs records on the
// session itself.
type sessionMemory struct {
	t *sessions
	// waits, when set (a test's hook), is told when a sending of an id
	// waits for the one being done.
	waits *atomic.Pointer[func()]
}

func (m sessionMemory) recall(s *session, id string, seq uint64) (commandRecord, recallState) {
	m.t.mu.Lock()
	defer m.t.mu.Unlock()
	return m.recallLocked(s, id, seq)
}

func (m sessionMemory) take(ctx context.Context, s *session, id string, seq uint64, digest string) (commandRecord, recallState, func()) {
	for {
		m.t.mu.Lock()
		if r := s.running[id]; r != nil {
			m.t.mu.Unlock()
			if r.digest != digest {
				return commandRecord{digest: r.digest}, recalled, func() {}
			}
			if m.waits != nil {
				if hold := m.waits.Load(); hold != nil {
					(*hold)()
				}
			}
			select {
			case <-r.done:
			case <-ctx.Done():
				return commandRecord{}, pending, func() {}
			}
			continue
		}
		rec, state := m.recallLocked(s, id, seq)
		// An id unknown is taken to be done; one recorded but not yet
		// published (not final), to be finalized (WP17 review 4, M2b): a
		// second sending meanwhile waits for the one finalizer and is
		// answered with what it published, never publishing again and
		// replacing it. A publication that failed is let go of, and the
		// next sending finalizes it.
		if state != unknown && (state != recalled || rec.final || rec.digest != digest) {
			m.t.mu.Unlock()
			return rec, state, func() {}
		}
		r := &running{digest: digest, done: make(chan struct{})}
		if s.running == nil {
			s.running = map[string]*running{}
		}
		s.running[id] = r
		m.t.mu.Unlock()
		var once sync.Once
		return rec, state, func() {
			once.Do(func() {
				m.t.mu.Lock()
				delete(s.running, id)
				m.t.mu.Unlock()
				close(r.done)
			})
		}
	}
}

// recallLocked is recall, with the sessions' lock held.
func (m sessionMemory) recallLocked(s *session, id string, seq uint64) (commandRecord, recallState) {
	if rec, ok := s.records[id]; ok {
		return rec, recalled
	}
	if seq > 0 && seq <= s.lowWater || s.gone[id] {
		return commandRecord{}, expired
	}
	if s == m.t.anon && len(s.gone) >= keepGone {
		// Fail closed: a forgotten id must never become new again, so
		// once no more can be kept, no new id is taken.
		return commandRecord{}, full
	}
	return commandRecord{}, unknown
}

func (m sessionMemory) keep(s *session, id string, rec commandRecord) {
	if id == "" {
		return
	}
	m.t.mu.Lock()
	defer m.t.mu.Unlock()
	if _, ok := s.records[id]; ok {
		return
	}
	s.records[id] = rec
	s.ids = append(s.ids, id)
	if len(s.ids) > rememberIDs {
		gone := s.ids[0]
		s.lowWater = max(s.lowWater, s.records[gone].seq)
		delete(s.records, gone)
		s.ids = s.ids[1:]
		// A command with no session has no seq to tell its age by: its id
		// is kept, without its reply, for the rest of the boot. They are
		// never let go; past keepGone, new ids are refused (recall: full).
		if s == m.t.anon {
			if s.gone == nil {
				s.gone = map[string]bool{}
			}
			s.gone[gone] = true
		}
	}
}

func (m sessionMemory) replace(s *session, id string, rec commandRecord) {
	m.t.mu.Lock()
	defer m.t.mu.Unlock()
	if _, ok := s.records[id]; ok {
		s.records[id] = rec
	}
}
