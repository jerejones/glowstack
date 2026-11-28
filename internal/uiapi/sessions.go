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
	"sync/atomic"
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
	// cmd is held by every command of this session from before its
	// admission to its answer (E-private): it is taken first, before the
	// command lock, which every command but a private one then takes. It
	// guards what the command lock guarded for this session: its applied
	// seqs, its steps, the making of its try-on, and the changes of its
	// try-on, its editing and its rehearsal. (Its records are the sessions'
	// lock's, memory.go.)
	cmd sync.Mutex
	// doing is the seq of the command of this session running now (its
	// cmd held), or 0: the marking point lists a write with it (Touch.Seq,
	// decision 34).
	doing atomic.Uint64

	// The commands' records (memory.go): what each id answered, the ids
	// oldest first, and the seq below which an id no longer recorded is
	// too old to run; and the last seq applied per value. applied and
	// steps are the session's command lock's (cmd).
	records  map[string]commandRecord
	ids      []string
	lowWater uint64
	gone     map[string]bool // session-less only: ids evicted this boot
	// running is each id being done now, from its recall to its record
	// kept and published (memory.take): a second sending of it waits for
	// that one doing, a different command with it is refused.
	running map[string]*running
	applied map[string]uint64
	// taken is the highest seq any command of this session has brought
	// this boot, kept under the sessions' lock (took). A socket's first
	// message gives it (StateMessage.Seq), so a screen resuming the
	// session with a lower counter (a copied tab) stamps above it: a
	// press is never below a mark or the low water it did not make.
	taken uint64

	// tag names the session in the history and state.json: its public
	// name and the server's instance, never its id (journal.By.Session).
	tag string
	// steps is this screen's undo, oldest first (undo.go); redos its redo
	// (decision 33), the newest undo's last: what its undos took back,
	// each a step whose inverses put it back, until its next change.
	steps []*undoStep
	redos []*undoStep
	// undo is a copy of what its undo shows, for its mine topic (mine.go).
	undo atomic.Pointer[undoView]
	// try is its try-on, once it has tried something on (tryon.go).
	try atomic.Pointer[tryOn]
	// edit is its show editing: its drafts and the editor's undo list
	// (show.go); rehearsal its one rehearsal, once it has rehearsed
	// (rehearse.go). Both are changed only by this session's commands,
	// under its lock (cmd), staged at a command's commit, and read by
	// anyone without a lock.
	edit      atomic.Pointer[editing]
	rehearsal atomic.Pointer[rehearsal]
	// paths are its moved paths on the Travel paths page (travel_draft.go),
	// changed the same way.
	paths atomic.Pointer[pathDrafts]
	views atomic.Pointer[editView] // the mine topic's editing, as last built
	// state, life and stale are markMu's (marks.go): live, dropped or
	// gone; how many times it was evicted; and whether it came back since
	// its last command, whose undo then starts again.
	state sessState
	life  uint64
	stale bool
}

// by is who the session is, for journal entries. Its label can change (a
// rename on resume), so read it with t.mu held, or through byOf.
func (s *session) by() journal.By { return journal.Screen(s.tag, s.label) }

// byOf is who the session is now, read under the lock.
func (t *sessions) byOf(s *session) journal.By {
	t.mu.Lock()
	defer t.mu.Unlock()
	return s.by()
}

// sessions is every session, by id.
type sessions struct {
	mu      sync.Mutex
	now     func() time.Time
	byID    map[string]*session
	screens map[string]*session // by public name
	// onDrop is told of each session evicted (gone: it never had a
	// socket), and onBack of each that comes back, with the lock held:
	// the UI's undo marks follow (marks.go).
	onDrop func(s *session, gone bool)
	onBack func(s *session)
	next   int // the last screen number given
	open   int // sockets open
	// instance tells this server's screen names from an earlier run's,
	// which restart from s1, in what the history and state.json keep.
	instance string
	// anon keeps the records of commands sent with no session (the
	// session-less form): only its records are used.
	anon *session
}

func newSessions(now func() time.Time) *sessions {
	return &sessions{now: now, byID: map[string]*session{}, screens: map[string]*session{}, instance: newBoot(),
		anon: &session{records: map[string]commandRecord{}, applied: map[string]uint64{}}}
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
		records:  map[string]commandRecord{},
		applied:  map[string]uint64{},
	}
	s.tag = s.screen + "@" + t.instance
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
// or a new one when there is none. An empty name leaves the name as it is,
// unless rename says the screen's person cleared it: then the screen is
// called by its kind and a number again.
func (t *sessions) resume(id, device, name string, rename bool) (s *session, resumed bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if s := t.byID[id]; s != nil && id != "" {
		if name = clip(name, maxName); (name != "" || rename) && name != s.name {
			s.name, s.label = name, name
			if name == "" {
				s.number = 0 // not its own: the lowest number free among the others
				s.number = t.freeNumberLocked(s.device)
				s.label = deviceLabel(s.device) + " " + strconv.Itoa(s.number)
			}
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
	if t.onDrop != nil {
		t.onDrop(s, s.conn == nil && s.epoch == 0)
	}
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
		if t.onBack != nil {
			t.onBack(s)
		}
	}
	s.conn = c
	s.epoch++
	// Read with the epoch's rise, under one lock: a command that brought
	// a higher seq either did so before this (and is in the floor) or is
	// admitted after it, under the old epoch, and refused stale.
	c.floor = s.taken
	return s.epoch, true
}

// took records seq as brought by a command of s (only rises).
func (t *sessions) took(s *session, seq uint64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	s.taken = max(s.taken, seq)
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

// all lists every session kept.
func (t *sessions) all() []*session {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]*session, 0, len(t.byID))
	for _, s := range t.byID {
		out = append(out, s)
	}
	return out
}

// withSockets lists the sessions with a socket open.
func (t *sessions) withSockets() []*session {
	t.mu.Lock()
	defer t.mu.Unlock()
	var out []*session
	for _, s := range t.byID {
		if s.conn != nil {
			out = append(out, s)
		}
	}
	return out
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

// source is the wire form of who made a change. A screen is named by its
// public name, if it is a screen of this server's run that is still known;
// its session id is never recorded or sent.
func (t *sessions) source(b journal.By) Source {
	out := Source{Kind: string(b.Kind), Label: b.Name(), Timed: b.Timed}
	if screen, instance, ok := strings.Cut(b.Session, "@"); b.Kind == journal.KindScreen && ok && instance == t.instance {
		t.mu.Lock()
		if s := t.screens[screen]; s != nil {
			out.Screen = s.screen
		}
		t.mu.Unlock()
	}
	return out
}

// doingSeq is the seq of the command running now for b's session, or 0.
func (t *sessions) doingSeq(b journal.By) uint64 {
	screen, instance, ok := strings.Cut(b.Session, "@")
	if b.Kind != journal.KindScreen || !ok || instance != t.instance {
		return 0
	}
	t.mu.Lock()
	s := t.screens[screen]
	t.mu.Unlock()
	if s == nil {
		return 0
	}
	return s.doing.Load()
}

// Refusals of the command gate.
var (
	errStale = ErrorDetail{Code: "stale", Text: "That was sent before the connection to Glowstack dropped, so it wasn't done.",
		Fix: "Check what the lights show now, and try again."}
	errNoSession = ErrorDetail{Code: "no_session", Text: "This screen's session has ended.", Fix: "Reload the page."}
	errLate      = ErrorDetail{Code: "stale", Text: "That was pressed while the connection to Glowstack was failing, and got here too late, so it wasn't done.",
		Fix: "Check what the lights show now, and try again."}
)

// How fresh a command must be (Freshness, decision F3b.10), on monotonic
// clocks. commandMaxAge is how long after the pong it names a command may
// still change anything, on the hub's clock alone: a press comes after its
// pong arrived, so no client clock can stretch it. clientGate is the
// screen's own limit (GATE_MS in socket.ts): a stamp whose ping was sent
// that long before the press is one the screen should not have sent.
const (
	commandMaxAge = 4 * time.Second
	clientGate    = 3 * time.Second
)

// admit is the command gate (plan 3.2, "Commands"), for the command id
// sent under epoch by session s with stamp f, arriving at now on the hub's
// clock (serverClock.ms). It is checked in this order:
//
//  1. An id already remembered gets its first reply again, whatever the
//     epoch or the time: "Try again" can never do a thing twice.
//  2. A session with no socket, or a command from an older socket, is
//     refused as stale.
//  3. A stamp that does not name a pong this socket sent, whose Ago is
//     negative or clientGate or more, or for which commandMaxAge has
//     passed since its pong, is refused as stale: a change is never applied
//     late, even when the socket and its epoch outlived the outage that
//     delayed it.
//
// A refusal is never remembered, so trying again with the same id (under
// the new epoch, with a new stamp) can still succeed. The command runs only
// when admit returns neither a reply nor an error, and must be done by
// deadline (the hub's clock): F5a checks it again at the moment it makes
// the change. remember keeps its reply if it took effect.
func (t *sessions) admit(s *session, epoch uint64, id string, f Freshness, now int64) (reply []byte, deadline int64, refused *ErrorDetail) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.admitLocked(s, epoch, id, f, now)
}

// admitLife is admit for a command that registers no marks (doEnd), with
// the session's life read in the same hold of the sessions' lock (WP17
// review 4, M2): a drop and a revival (attach, which takes this lock) fall
// wholly before it, and refuse it by the epoch, or wholly after, and move
// the life it is bound to. The life is compared at its point of change.
func (t *sessions) admitLife(m *marks, s *session, epoch uint64, f Freshness, now int64) (deadline int64, life uint64, refused *ErrorDetail) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if _, deadline, refused = t.admitLocked(s, epoch, "", f, now); refused != nil {
		return 0, 0, refused
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if s.state != sessLive {
		return 0, 0, &errNoSession
	}
	return deadline, s.life, nil
}

func (t *sessions) admitLocked(s *session, epoch uint64, id string, f Freshness, now int64) (reply []byte, deadline int64, refused *ErrorDetail) {
	if r, ok := s.records[id]; ok && id != "" {
		return r.reply, 0, nil
	}
	if t.byID[s.id] != s {
		return nil, 0, &errNoSession
	}
	c := s.conn
	if c == nil || epoch != s.epoch {
		return nil, 0, &errStale
	}
	if late(f, now) || !c.sentPong(f.N, f.At) {
		return nil, 0, &errLate
	}
	return nil, f.At + commandMaxAge.Milliseconds(), nil
}

// late reports whether a command stamped f is outside the gate's limits at
// now, on the hub's clock. A stamp that makes no sense fails closed.
func late(f Freshness, now int64) bool {
	switch {
	case f.N == 0, f.At <= 0, f.At > now, f.Ago < 0, f.Ago >= clientGate.Milliseconds():
		return true
	case now-f.At > commandMaxAge.Milliseconds():
		return true
	}
	return false
}

// remember keeps the reply to a command that took effect, under its id
// (commandMemory.keep, with no seq).
func (t *sessions) remember(s *session, id string, reply []byte) {
	sessionMemory{t: t}.keep(s, id, commandRecord{reply: reply})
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
