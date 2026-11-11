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

// commandRecord is what a command that took effect is remembered by.
type commandRecord struct {
	reply  []byte // its reply, given again to its id
	digest string // what it asked, so a reuse of the id is told apart
	seq    uint64 // its seq, for the low-water mark
}

// recallState is what an id is to the memory.
type recallState int

const (
	unknown  recallState = iota // never seen: run it
	recalled                    // took effect: answer with its record
	expired                     // older than what is recorded: refuse it
)

// commandMemory keeps command records per session (and for commands with
// no session). It is the one place they are kept, so a later decision can
// put them elsewhere without touching the transaction.
type commandMemory interface {
	recall(s *session, id string, seq uint64) (commandRecord, recallState)
	keep(s *session, id string, rec commandRecord)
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
	if seq > 0 && seq <= s.lowWater {
		return commandRecord{}, expired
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
		old := s.records[s.ids[0]]
		s.lowWater = max(s.lowWater, old.seq)
		delete(s.records, s.ids[0])
		s.ids = s.ids[1:]
	}
}
