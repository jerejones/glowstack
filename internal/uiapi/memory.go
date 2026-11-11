// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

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
)

// commandMemory keeps command records per session (and for commands with
// no session). It is the one place they are kept, so a later decision can
// put them elsewhere without touching the transaction.
type commandMemory interface {
	recall(s *session, id string, seq uint64) (commandRecord, recallState)
	keep(s *session, id string, rec commandRecord)
	// replace changes a kept record (its reply, once published).
	replace(s *session, id string, rec commandRecord)
}

// sessionMemory keeps each session's last rememberIDs records on the
// session itself.
type sessionMemory struct{ t *sessions }

func (m sessionMemory) recall(s *session, id string, seq uint64) (commandRecord, recallState) {
	m.t.mu.Lock()
	defer m.t.mu.Unlock()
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
