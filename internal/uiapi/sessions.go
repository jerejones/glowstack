// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"crypto/rand"
	"encoding/base64"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/jerejones/glowstack/internal/journal"
)

// Session limits.
const (
	// keepSession is how long a session with no socket is kept.
	keepSession = 24 * time.Hour
	// maxSessions is the most sessions kept; the one whose socket closed
	// longest ago goes first.
	maxSessions = 64
	// maxScreens is the most sockets open at once. A screen over it is
	// told so, and its session is kept (see docs/architecture.md, F3b.5).
	maxScreens = 16
	// takeoverWait is how long an old socket has to answer a ping before
	// a newcomer with its session takes it over.
	takeoverWait = time.Second
	// rememberIDs is how many command ids a session remembers.
	rememberIDs = 1024
	maxName     = 40
	maxDevice   = 16
)

// session is one screen: what is private to it. Its fields are guarded by
// sessions.mu, except bind, which orders the sockets that claim it.
type session struct {
	id     string // secret: whoever holds it acts as this screen
	screen string // public: how other screens name it
	device string
	name   string
	label  string // Source.Label for its changes
	number int    // the number in its label, for a screen with no name

	conn     *conn     // its socket, nil when it has none
	epoch    uint64    // the current socket's epoch
	lastSeen time.Time // when its socket closed (or when it was made)

	// bind is held while a socket claims the session, so two newcomers
	// with the same id take turns.
	bind sync.Mutex

	// The command gate: replies remembered by id (oldest first in ids),
	// and the last seq applied per object.
	replies map[string][]byte
	ids     []string
	applied map[string]uint64
}

// By is who the session is, for journal entries.
func (s *session) by() journal.By { return journal.Screen(s.id, s.label) }

// sessions is every session, by id.
type sessions struct {
	mu      sync.Mutex
	now     func() time.Time
	byID    map[string]*session
	screens map[string]*session // by public name
	next    int                 // the last screen number given
	open    int                 // sockets open
}

func newSessions(now func() time.Time) *sessions {
	return &sessions{now: now, byID: map[string]*session{}, screens: map[string]*session{}}
}

// create makes a new session for a screen of this kind and name.
func (t *sessions) create(device, name string) *session {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.createLocked(device, name)
}

func (t *sessions) createLocked(device, name string) *session {
	t.evictLocked()
	t.next++
	s := &session{
		id:       newSessionID(),
		screen:   "s" + strconv.Itoa(t.next),
		device:   clip(device, maxDevice),
		name:     clip(name, maxName),
		lastSeen: t.now(),
		replies:  map[string][]byte{},
		applied:  map[string]uint64{},
	}
	s.label = s.name
	if s.label == "" {
		s.number = t.freeNumberLocked(s.device)
		s.label = deviceLabel(s.device) + " " + strconv.Itoa(s.number)
	}
	t.byID[s.id] = s
	t.screens[s.screen] = s
	return s
}

// freeNumberLocked is the lowest number no known unnamed screen of this
// kind has, so names stay short however long the server runs: "Phone 2"
// is free again once the session that had it is forgotten.
func (t *sessions) freeNumberLocked(device string) int {
	used := map[int]bool{}
	for _, s := range t.byID {
		if s.name == "" && deviceLabel(s.device) == deviceLabel(device) {
			used[s.number] = true
		}
	}
	n := 1
	for used[n] {
		n++
	}
	return n
}

// resume returns the session id names, with its name brought up to date,
// or a new one when there is none.
func (t *sessions) resume(id, device, name string) (s *session, resumed bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if s := t.byID[id]; s != nil && id != "" {
		if name = clip(name, maxName); name != "" && name != s.name {
			s.name, s.label = name, name
		}
		if device != "" {
			s.device = clip(device, maxDevice)
		}
		if s.conn == nil {
			s.lastSeen = t.now()
		}
		return s, true
	}
	return t.createLocked(device, name), false
}

// get returns the session id names.
func (t *sessions) get(id string) *session {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.byID[id]
}

// evictLocked drops sessions whose socket closed more than keepSession
// ago, then the longest closed until there is room for one more.
func (t *sessions) evictLocked() {
	now := t.now()
	var idle []*session
	for _, s := range t.byID {
		if s.conn != nil {
			continue
		}
		if now.Sub(s.lastSeen) > keepSession {
			t.dropLocked(s)
			continue
		}
		idle = append(idle, s)
	}
	slices.SortFunc(idle, func(a, b *session) int { return a.lastSeen.Compare(b.lastSeen) })
	for len(t.byID) >= maxSessions && len(idle) > 0 {
		t.dropLocked(idle[0])
		idle = idle[1:]
	}
}

func (t *sessions) dropLocked(s *session) {
	delete(t.byID, s.id)
	delete(t.screens, s.screen)
}

// attach binds c to s as its socket, with a new epoch. It refuses when
// maxScreens sockets are already open.
func (t *sessions) attach(s *session, c *conn) (epoch uint64, ok bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if s.conn == nil && t.open >= maxScreens {
		return 0, false
	}
	if s.conn == nil {
		t.open++
	}
	if t.byID[s.id] == nil { // evicted while it waited for its turn
		t.byID[s.id] = s
		t.screens[s.screen] = s
	}
	s.conn = c
	s.epoch++
	return s.epoch, true
}

// full reports whether maxScreens sockets are open.
func (t *sessions) full() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.open >= maxScreens
}

// forget drops a session that never had a socket.
func (t *sessions) forget(s *session) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if s.conn == nil {
		t.dropLocked(s)
	}
}

// detach unbinds c from its session, if it is still the session's socket.
func (t *sessions) detach(s *session, c *conn) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if s.conn == c {
		s.conn = nil
		s.lastSeen = t.now()
		t.open--
	}
}

// current returns the session's socket, if any.
func (t *sessions) current(s *session) *conn {
	t.mu.Lock()
	defer t.mu.Unlock()
	return s.conn
}

// connected lists the screens with a socket open, by screen number.
func (t *sessions) connected() []ScreenInfo {
	t.mu.Lock()
	defer t.mu.Unlock()
	var out []*session
	for _, s := range t.byID {
		if s.conn != nil {
			out = append(out, s)
		}
	}
	slices.SortFunc(out, func(a, b *session) int { return screenNumber(a.screen) - screenNumber(b.screen) })
	list := make([]ScreenInfo, 0, len(out))
	for _, s := range out {
		list = append(list, ScreenInfo{Screen: s.screen, Label: s.label, Device: s.device})
	}
	return list
}

// source is the wire form of who made a change. A screen's session id is
// never sent: it is the screen's public name, if the session is known.
func (t *sessions) source(b journal.By) Source {
	out := Source{Kind: string(b.Kind), Label: b.Name()}
	if b.Kind == journal.KindScreen && b.Session != "" {
		t.mu.Lock()
		if s := t.byID[b.Session]; s != nil {
			out.Screen = s.screen
		}
		t.mu.Unlock()
	}
	return out
}

// Refusals of the command gate.
var (
	errStale = ErrorDetail{Code: "stale", Text: "That was sent before the connection to Glowstack dropped, so it wasn't done.",
		Fix: "Check what the lights show now, and try again."}
	errNoSession = ErrorDetail{Code: "no_session", Text: "This screen's session has ended.", Fix: "Reload the page."}
	errLate      = ErrorDetail{Code: "stale", Text: "That was pressed while the connection to Glowstack was failing, and got here too late, so it wasn't done.",
		Fix: "Check what the lights show now, and try again."}
)

// How fresh a command must be (Freshness, decision F3b.10). All three are
// durations on monotonic clocks. commandMaxAge caps the age of the
// screen's view when the command arrives, on the server's clock alone, so
// no client clock can stretch it. commandLate bounds the press to the
// arrival, using the client's monotonic Ago. clientSilent is how long a
// screen may have heard nothing and still count as connected (SILENT_MS
// in socket.ts).
const (
	commandMaxAge = 4 * time.Second
	commandLate   = 3 * time.Second
	clientSilent  = 4 * beatEvery
)

// admit is the command gate (plan 3.2, "Commands"), for the command id
// sent under epoch by session s, pressed when the screen was as fresh as
// f, arriving at now on the server's clock (serverClock.ms). It is checked
// in this order:
//
//  1. An id already remembered gets its first reply again, whatever the
//     epoch or the time: "Try again" can never do a thing twice.
//  2. A session with no socket, or a command from an older socket, is
//     refused as stale.
//  3. A command whose view of the server is more than commandMaxAge old
//     on the server's clock, or that took more than commandLate from the
//     press, or was pressed after clientSilent of hearing nothing, is
//     refused as stale: a change is never applied late, even when the
//     socket and its epoch outlived the outage that delayed it.
//
// A refusal is never remembered, so trying again with the same id (under
// the new epoch, with a new stamp) can still succeed. The command runs only
// when admit returns neither a reply nor an error, and remember keeps its
// reply if it took effect.
func (t *sessions) admit(s *session, epoch uint64, id string, f Freshness, now int64) (reply []byte, refused *ErrorDetail) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if r, ok := s.replies[id]; ok && id != "" {
		return r, nil
	}
	if t.byID[s.id] != s {
		return nil, &errNoSession
	}
	if s.conn == nil || epoch != s.epoch {
		return nil, &errStale
	}
	if late(f, now) {
		return nil, &errLate
	}
	return nil, nil
}

// late reports whether a command stamped f is too old at now, both on the
// server's monotonic clock. now - Heard is how old the screen's view is,
// counting the message's own transit, the time to the press and the
// command's transit: it is measured by the server alone, so whatever the
// client's clocks did, nothing older than commandMaxAge is applied. Ago is
// the client's monotonic reading from the message to the press, so
// now - Heard - Ago is the press to the arrival, plus the message's
// transit: never an underestimate. A stamp that makes no sense fails
// closed.
func late(f Freshness, now int64) bool {
	switch {
	case f.Heard <= 0, f.Heard > now, f.Ago < 0, f.Ago > clientSilent.Milliseconds():
		return true
	case now-f.Heard > commandMaxAge.Milliseconds():
		return true
	case now-f.Heard-f.Ago > commandLate.Milliseconds():
		return true
	}
	return false
}

// remember keeps the reply to a command that took effect, under its id.
// A session remembers its last rememberIDs commands, many more than a
// screen has in flight; refusals are never remembered.
func (t *sessions) remember(s *session, id string, reply []byte) {
	if id == "" {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if _, ok := s.replies[id]; ok {
		return
	}
	s.replies[id] = reply
	s.ids = append(s.ids, id)
	if len(s.ids) > rememberIDs {
		delete(s.replies, s.ids[0])
		s.ids = s.ids[1:]
	}
}

// inOrder reports whether a command that sets object's value with seq
// should be applied: not when one with a higher seq already was. It
// records seq when it is.
func (t *sessions) inOrder(s *session, object string, seq uint64) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if last, ok := s.applied[object]; ok && seq < last {
		return false
	}
	s.applied[object] = seq
	return true
}

func newSessionID() string {
	b := make([]byte, 18)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func screenNumber(screen string) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(screen, "s"))
	return n
}

// deviceLabel names a screen with no name by its kind.
func deviceLabel(device string) string {
	switch device {
	case "phone":
		return "Phone"
	case "desktop":
		return "Desktop"
	case "tablet":
		return "Tablet"
	}
	return "Screen"
}

// clip trims s and cuts it to at most n characters.
func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}
