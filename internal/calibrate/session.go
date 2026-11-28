// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Error is a calibration error with an HTTP status.
type Error struct {
	Status  int
	Message string
	Details []string // config errors, file:line
	// Code names the refusal for the UI API ("no_target", "pass_pending",
	// "needs_confirm", …); "" for the old API's plain errors.
	Code string
}

func (e *Error) Error() string { return e.Message }

// Statuses used by Error.
const (
	StatusInvalid  = 400
	StatusNotFound = 404
	StatusConflict = 409
	StatusConfig   = 422
)

func invalidf(format string, args ...any) error {
	return &Error{Status: StatusInvalid, Message: fmt.Sprintf(format, args...)}
}

func notFound(format string, args ...any) error {
	return &Error{Status: StatusNotFound, Message: fmt.Sprintf(format, args...)}
}

func conflictf(format string, args ...any) error {
	return &Error{Status: StatusConflict, Message: fmt.Sprintf(format, args...)}
}

// refused is a conflict with a code the UI API passes on.
func refused(code, format string, args ...any) error {
	return &Error{Status: StatusConflict, Code: code, Message: fmt.Sprintf(format, args...)}
}

// Sender is implemented by an output sink that knows which controllers it
// sends to (wire.Outputs: the --output selection).
type Sender interface {
	Sends(controller string) bool
}

// Lease is how long a session keeps lighting after its last touch on any
// screen (decision E6.2). Then it goes back to idle by itself.
const Lease = 10 * time.Minute

// flashFor is how long the lights flash after a point is saved (O8).
const flashFor = 400 * time.Millisecond

// Manager runs the calibration session for an App. There is one session
// per Glowstack, shared by every client (a phone outside and a laptop
// inside see the same one). Its methods are safe for concurrent use.
//
// A session is idle or lighting (decision E6.2). Idle, it may hold a
// target (it is "aimed") and lights nothing. Start lights it; Stop, End
// and the lease (ten minutes after the last touch) take it back to idle.
type Manager struct {
	app *app.App
	now func() time.Time
	// timers are the clock's (the app's; a test's after SetClock): the
	// flash's end and the keep ticker run on them.
	timers clock.Timers

	// calls is held by a call for its whole run (Op.run), so calls come
	// one at a time; mu is held for memory work only. A call that writes
	// anchors.yaml lets go of mu for the disk (change), so the tick (Keep),
	// a screen's read (State) and the frame loop never wait on a disk
	// (decision 25; K1's review, N1). writing is set meanwhile.
	calls   sync.Mutex
	mu      sync.Mutex
	writing bool
	// litGen goes up each time the light is ended (every Stop, lit or
	// not; End; the lease), with mu alone: ending the light never waits
	// on a disk or on a call (review 1, M3). A call whose save was on the disk when it went up
	// keeps its measurement but neither relights nor undoes the stop
	// (revoked, with the session as the stop left it in afterStop).
	litGen uint64
	// pressed is when each screen last pressed in this session, by its
	// public id (the part of By.Session before "@"), with its name then,
	// for display only: who else is on it, for the desk's chip (WP17, N2;
	// review 5, S2). Not the session's state: no call is judged by it.
	// Keep lets go of those older than ten minutes and publishes it.
	pressed map[string]pressedBy
	// rev is the session's revision as the screens see it (State.Rev):
	// raised by every call that changes what they show (but Keep going),
	// by the light ending and by every Stop (lit or not), and by a reload. A press that changes a
	// measurement names the rev its screen showed (Expect.Rev; review 1,
	// M4), so a second screen's press on the same view is refused.
	rev     uint64
	revoked bool
	// walkEnded is set by a call whose step ended the walk (advance): run
	// ends the light after it, as every ending does (FX5b, WR8).
	walkEnded bool
	// callLit is the lighting the running call was accepted in (litSteps.id;
	// 0 when it was not lit), for the step it makes (FX5b review 1, S2).
	callLit   uint64
	afterStop session
	lighting  bool
	target    *Target
	plan      *plan
	side      int
	layers    []string // ids of our layers on the stack, top first
	seq       int
	view      app.View // config generation the plan was resolved against
	message   string   // what the last action did
	// previous is the target the last Confirm recorded, so a point that was
	// just confirmed in the wrong place can be reopened and corrected.
	previous *Target
	checks   []string // density warnings the last change brought in

	touched time.Time // the last touch, on any screen
	// wide is set while the old API drives the session: a run end may go
	// anywhere on its controller, as glowctl always allowed, to extend a
	// run the config made too short. The UI API's ends stop at the
	// config's last light.
	wide bool
	// origin is where the current target was opened from ("walk", "corner"
	// or "progress"), and back the corner an end was opened from: after
	// the end, the session returns there (E6, "where an end returns to").
	origin string
	back   *Target
	pass   *pass
	photo  *photoScope
	flash  *flashSpec
	walk   walkState
	steps  []*step
	stepN  uint64 // the newest step's id; ids only go up
	done   *Done
	doneN  uint64
	// lit is the steps of the light's last lighting, and stopped how it
	// ended (FX3b, WS10): the idle screen says it stopped and what was
	// kept, worked out from the steps the session holds (FX5b, WR5).
	lit     litSteps
	stopped *Stopped
	cache   cache

	// checked, wrote and keep are the call in progress's: its deadline
	// was checked, it wrote anchors.yaml, it asked to keep going (Op.run).
	checked, wrote, keep bool

	lmu       sync.Mutex // guards listeners; never held with mu wanted
	listeners []func()
	// wrote is told of each change a screen sees, with mu held: who made
	// it and what it touched (OnWrite).
	writes   atomic.Pointer[func(Write)]
	reloaded atomic.Bool
	running  atomic.Bool
}

var (
	managersMu sync.Mutex
	managers   = map[*app.App]*Manager{}
)

// For returns the App's calibration manager, making it on first use: the
// old API (Mount) and the UI API share it, so both see one session.
// The entry is removed when a.Close() runs.
func For(a *app.App) *Manager {
	managersMu.Lock()
	defer managersMu.Unlock()
	if m, ok := managers[a]; ok {
		return m
	}
	m := New(a)
	managers[a] = m
	a.OnClose(func() {
		managersMu.Lock()
		delete(managers, a)
		managersMu.Unlock()
	})
	return m
}

// New returns a calibration manager for a. The calibration effect must
// be registered in the App's effects (see Register). Use For to share one.
func New(a *app.App) *Manager {
	m := &Manager{app: a, now: a.Clock.Now, timers: clock.TimersOf(a.Clock), litGen: 1} // litGen never 0, Since's "not asked"
	// The revision is this boot's (WP17 review 3, N3): it starts at 1 or
	// more, never 0, which a press uses for "not asked". Starting from
	// the clock is a convenience, not a fence: a frozen or rolled-back
	// clock can give a revision a screen saw before a restart. The fence
	// is the boot: a screen's command made for an earlier start of
	// Glowstack is refused "restarted" before its revision is read.
	m.rev = uint64(max(1, a.Clock.Now().UnixMilli()))
	m.view = a.Current()
	a.OnReload(func() { m.reloaded.Store(true); m.changed() })
	return m
}

// SetClock replaces the session's clock and its timers (tests), for what
// is timed from then on. A timer already armed (a flash's end) stays on
// the clock it was armed on, and so does the ticker of a Run already
// started: set it before the session's timed work starts.
func (m *Manager) SetClock(c clock.Source) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.now, m.timers = c.Now, clock.TimersOf(c)
}

// OnChange calls fn after anything the session reports may have changed.
// fn must not call back into the Manager synchronously.
func (m *Manager) OnChange(fn func()) {
	m.lmu.Lock()
	defer m.lmu.Unlock()
	m.listeners = append(m.listeners, fn)
}

// Ended is the light's generation: it moves each time the light is ended
// (every Stop, End, the lease), never 0. A call reads it when it arrives
// (Call.Since).
func (m *Manager) Ended() uint64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.litGen
}

// Write is a change of the session a screen sees, as its marking point
// saw it (decision 34): who made it, the seq of the screen's command that
// made it (0 for none), and the things it touched.
type Write struct {
	By     journal.By
	Seq    uint64
	Things []string
}

// The things a change of the session touches, as the UI API lists them
// (Touch.Things; WP17 review 3, N1): the light, ended (a Stop, End, the
// lease running out); the session, changed by a call; its anchors, read
// again (a save's reload, or a hand edit's).
const (
	ThingLight   = "cal:light"
	ThingSession = "cal:session"
	ThingAnchors = "cal:anchors"
)

// OnWrite sets fn to be told of each change a screen sees, at its
// marking point: with the session's memory lock held, before any reader
// can see it, so a listing is never later than the value it describes.
// fn must not call back into the Manager.
func (m *Manager) OnWrite(fn func(Write)) { m.writes.Store(&fn) }

// bump raises the revision for a change by by and lists it (mu held).
func (m *Manager) bump(by journal.By, seq uint64, things ...string) {
	m.rev++
	if fn := m.writes.Load(); fn != nil {
		(*fn)(Write{By: by, Seq: seq, Things: things})
	}
}

func (m *Manager) changed() {
	m.lmu.Lock()
	fns := slices.Clone(m.listeners)
	m.lmu.Unlock()
	for _, fn := range fns {
		fn()
	}
}

// Call is who asks and when it must be done by. Check, when set, is
// called once, just before the session changes anything; an error from
// it refuses the call with nothing changed (the UI API's deadline). With
// Practice, nothing is written: a confirm says what it would save.
type Call struct {
	By       journal.By
	Check    func() error
	Practice bool
	// Seq is the seq of the screen's command that makes the call (0 for
	// none): its writes are listed with it (Write.Seq).
	Seq uint64
	// Since is the light's generation (Ended) read when the call reached
	// the server, before it could wait for anything; 0: not asked. A Start
	// carries it (review 4, M1): the light ended after it arrived refuses
	// it "changed", whether or not it names a revision.
	Since uint64
	// Expect is what the screen showed at the press (decision 19): when it
	// no longer holds, the call is refused "changed" and does nothing.
	Expect *Expect
	// legacy marks the old API: a confirm stays on its target unless it
	// asks for the next.
	legacy bool
}

// Expect is what a screen showed when the person pressed (the build's
// decision 19): a call that names it is refused "changed", with nothing
// done, when the session has moved on since. So two screens pressing at
// once are ordered by the server, each sees the other's step, and nothing
// is confirmed twice or moved for the wrong point. Every field is
// optional; the old API names none.
type Expect struct {
	// Target is the point shown; the session must still be on it.
	Target *Target `json:"target,omitempty"`
	// Light is the light the mark was shown on (from 1); 0: not asked.
	Light int `json:"light,omitempty"`
	// Step is the step Undo was shown to take back (State.UndoStep).
	Step uint64 `json:"step,omitempty"`
	// Idle: the screen showed the session idle (the warm Start).
	Idle bool `json:"idle,omitempty"`
	// Lighting: the screen showed the session lighting (a move of the
	// ruler from the list).
	Lighting bool `json:"lighting,omitempty"`
	// Point is the point shown as a screen keys it (PointOf), when it
	// names one that way in place of Target.
	Point string `json:"point,omitempty"`
	// Rev is the session's revision the screen showed (State.Rev); 0:
	// not asked.
	Rev uint64 `json:"rev,omitempty"`
	// Photo is wall photo mode's scope shown, "strip:shed-eave",
	// "zone:porch" or "everything:" (a change of its brightness).
	Photo string `json:"photo,omitempty"`
}

// PointOf reads a point as a screen keys it (its subject's id, WP17):
// "kind|run|node|end|from|to|opened from". ok is false for anything else,
// and for "none".
func PointOf(key string) (t Target, from string, ok bool) {
	p := strings.Split(key, "|")
	if len(p) != 7 || p[0] == "" || p[0] == "none" {
		return Target{}, "", false
	}
	t = Target{Kind: p[0], Run: p[1], Node: p[2], End: p[3], From: p[4], To: p[5]}
	return t, p[6], true
}

// expected refuses a call whose screen showed something the session no
// longer is.
func (m *Manager) expected(e *Expect) error {
	if e == nil {
		return nil
	}
	moved := func(now string) error {
		return refused("changed", "Calibrate moved on before this press arrived (%s); nothing was done", now)
	}
	if e.Rev != 0 && e.Rev != m.rev {
		return moved("another screen or hand changed it since this screen showed it")
	}
	if e.Idle && m.lighting {
		return moved("it is lighting now")
	}
	if e.Lighting && !m.lighting {
		return moved("it is idle now")
	}
	want := e.Target
	if e.Point != "" {
		t, _, ok := PointOf(e.Point)
		if !ok {
			return invalidf("expect.point: %q is not a point", e.Point)
		}
		want = &t
	}
	if want != nil {
		if m.target == nil || !sameTarget(*want, *m.target) {
			return moved("it is on " + m.targetLabel() + " now")
		}
	}
	if e.Light > 0 {
		if m.plan == nil || m.side >= len(m.plan.cursors) || m.plan.cursors[m.side].Light != e.Light {
			now := "the mark is elsewhere now"
			if m.plan != nil && m.side < len(m.plan.cursors) {
				now = "the mark is on light " + lightText(m.plan.cursors[m.side].Light) + " now"
			}
			return moved(now)
		}
	}
	if e.Photo != "" && (m.photo == nil || m.photo.scope+":"+m.photo.id != e.Photo) {
		return moved("wall photo mode shows something else now")
	}
	if e.Step != 0 {
		if s := m.lastStep(); s == nil || s.id != e.Step {
			return moved("its last step is another now")
		}
	}
	return nil
}

// Op is the session as one caller uses it.
type Op struct {
	m *Manager
	c Call
}

// As returns the session for caller c.
func (m *Manager) As(c Call) Op { return Op{m, c} }

// api is how the old API's methods on Manager are recorded.
var api = Call{By: journal.API, legacy: true}

// do runs fn with the session locked, then keeps the lights in step and
// tells the listeners. A call that succeeds is a touch.
func (o Op) do(fn func() error) (State, error) { return o.run(true, fn) }

// doFree is do for a call that may leave a target a screen can't have:
// it replaces the target (Aim, Start, Pass, Undo) or turns it off (Stop),
// so it is not refused for the target it finds, only for the one it
// leaves.
func (o Op) doFree(fn func() error) (State, error) { return o.run(false, fn) }

// run is every call (decisions E6.9, E6.12, E6.13):
//
//  1. A screen's call on a target a screen can't have (the old API's
//     whole-controller targets) is refused before anything, unless it
//     replaces or stops it.
//  2. fn checks the deadline just before its first change (o.check), and
//     the write checks it again just before it writes.
//  3. If fn wrote nothing, the deadline is checked once more at the end,
//     so a call that returned early is refused when late, like any other.
//  4. A refusal at any point puts the whole session back as it was.
//  5. The session's state is compared before and after (fingerprint): a
//     call that changed none of it, whatever it was, puts the session
//     back too (its sentence included) and is not a touch. Only "keep
//     going" (Touch) renews without a change; that is what it is for.
//  6. Only then is the lease renewed, in this one place, and the lights
//     and the screens told.
func (o Op) run(guarded bool, fn func() error) (st State, err error) {
	m := o.m
	m.calls.Lock()
	defer m.calls.Unlock()
	m.mu.Lock()
	// What happened before this call, by another writer (a reload
	// re-resolving the target), is not the call's: the session first
	// catches up with it, and both the state the call is judged against
	// and the state a refusal or a no-op goes back to are read after that
	// (review 5, R8), so neither undoes the reload.
	m.refresh()
	was, print := m.save(), m.fingerprint()
	m.checked, m.wrote, m.keep, m.revoked, m.walkEnded = false, false, false, false, false
	// The lighting this call was accepted in: its step is that lighting's whenever its write finishes (S2).
	m.callLit = 0
	if m.lighting || m.photo != nil {
		m.callLit = m.lit.id
	}
	defer func() {
		if p := recover(); p != nil {
			m.restore(was)
			m.mu.Unlock()
			panic(p)
		}
	}()
	m.wide = o.c.legacy
	err = m.expected(o.c.Expect)
	if err == nil && o.c.Since != 0 && o.c.Since != m.litGen {
		// The light was ended (a Stop, End, the lease) after this call
		// reached the server (WP17 review 4, M1): a Start that names no
		// revision is fenced all the same.
		err = refused("changed", "Calibrate was stopped after this press arrived; nothing was done")
	}
	if err == nil && guarded && !o.c.legacy && forbidden(m.target) {
		err = o.screenAllows(*m.target)
	}
	if err == nil {
		m.rebound()
		err = fn()
	}
	if err == nil && !m.wrote {
		err = o.check()
	}
	if err == nil && !o.c.legacy && forbidden(m.target) {
		err = o.screenAllows(*m.target)
	}
	// What the call wrote: anchors.yaml, keep going, or the session's own
	// fields. The comparison reads no clock, so a flash ending or the
	// lease running out while the call runs is never taken for it.
	changed := m.wrote || m.keep || m.fingerprint() != print
	if err != nil || !changed {
		// A refused or late call changes nothing (decision E6.9), and a
		// call that changed nothing leaves nothing changed: the session
		// goes back to what it was, so the lights and the lease stay as
		// they were.
		if m.revoked {
			// The light was ended while this call's save was on the disk:
			// the session goes back to what the stop left, never to a lit one.
			m.restore(m.afterStop)
		} else {
			m.restore(was)
		}
		m.refresh()
		if err == nil {
			st = m.state()
		}
		m.mu.Unlock()
		return st, err
	}
	if m.revoked {
		m.idle() // saved, and still stopped: no ruler, no flash
	}
	ended := m.walkEnded && !m.revoked // a light ended already (revoked) is not ended twice
	if ended {
		m.lightEnds(o.c.By, endWalk) // the walk's end (FX5b, WR8)
	}
	m.walkEnded = false
	if m.wrote || ended || m.fingerprint() != print {
		things := []string{ThingSession}
		if m.revoked || ended {
			things = append(things, ThingLight)
		}
		m.bump(o.c.By, o.c.Seq, things...) // Keep going alone changes nothing a screen shows
	}
	m.touched = m.now()
	m.seen(o.c.By) // a press that changed something: a refused or idle one leaves the session as it was
	serr := m.sync()
	st = m.state()
	st.Changed = true
	m.mu.Unlock()
	m.changed()
	return st, serr
}

// fingerprint is the session's state, everything a call can change but
// its sentence and the lease: lighting, the target and its cursors, the
// side, where it was opened from, a pass and what it holds, wall photo
// mode, the flash as it was set, the walk's skips, and the steps. It reads
// no clock: what time alone changes (a flash ending, the lease) is the
// tick's (Keep), never a call's.
// (Measurements are the file's; a call that writes is a change by
// itself.)
func (m *Manager) fingerprint() string {
	left, done := slices.Sorted(maps.Keys(m.walk.left)), slices.Sorted(maps.Keys(m.walk.done))
	return fmt.Sprint(m.lighting, deref(m.target), planText(m.plan), m.side, deref(m.previous), m.origin, deref(m.back),
		passText(m.passState()), photoText(m.photo), flashText(m.flash), m.walk.skips, left, done, m.steps)
}

// flashText is a flash as it was set: where and until when, never whether
// it is still showing now.
func flashText(f *flashSpec) string {
	if f == nil {
		return "-"
	}
	b, _ := json.Marshal(f.spec.params)
	return f.spec.target + string(b) + f.until.String()
}

func deref(t *Target) any {
	if t == nil {
		return nil
	}
	return *t
}

func planText(p *plan) string {
	if p == nil {
		return "-"
	}
	b, _ := json.Marshal(p.cursors)
	return string(b) + fmt.Sprint(p.length)
}

func passText(p *PassState) string {
	b, _ := json.Marshal(p)
	return string(b)
}

func photoText(p *photoScope) string {
	if p == nil {
		return "-"
	}
	return fmt.Sprintf("%+v", *p)
}

// forbidden reports whether t lights a whole controller: the old API's
// own targets, which a screen never holds.
func forbidden(t *Target) bool {
	return t != nil && (t.Kind == KindDead || t.Kind == KindBands)
}

// session is what a call can change, to put back when it is refused.
type session struct {
	stepN                  uint64
	lighting, wide         bool
	target, previous, back *Target
	plan                   *plan
	side                   int
	message, origin        string
	checks                 []string
	touched                time.Time
	pass                   *pass
	photo                  *photoScope
	flash                  *flashSpec
	walk                   walkState
	steps                  []*step
	done                   *Done
	doneN                  uint64
	lit                    litSteps
	stopped                *Stopped
	view                   app.View
}

func (m *Manager) save() session {
	s := session{stepN: m.stepN, lighting: m.lighting, wide: m.wide, target: m.target, previous: m.previous, back: m.back,
		side: m.side, message: m.message, origin: m.origin, checks: slices.Clone(m.checks), touched: m.touched,
		photo: m.photo, flash: m.flash, walk: m.walk.clone(), steps: slices.Clone(m.steps), done: m.done, doneN: m.doneN,
		lit: m.lit.clone(), stopped: m.stopped, view: m.view}
	if m.plan != nil {
		p := *m.plan
		p.cursors = slices.Clone(p.cursors)
		s.plan = &p
	}
	if m.pass != nil {
		s.pass = m.pass.clone()
	}
	if m.photo != nil {
		ph := *m.photo
		s.photo = &ph
	}
	return s
}

func (m *Manager) restore(s session) {
	m.stepN, m.lighting, m.wide, m.target, m.previous, m.back = s.stepN, s.lighting, s.wide, s.target, s.previous, s.back
	m.plan, m.side, m.message, m.origin, m.checks, m.touched = s.plan, s.side, s.message, s.origin, s.checks, s.touched
	m.pass, m.photo, m.flash, m.walk, m.steps, m.done, m.doneN = s.pass, s.photo, s.flash, s.walk, s.steps, s.done, s.doneN
	m.lit, m.stopped = s.lit, s.stopped
	// The generation goes back with the plan resolved against it; a
	// reload since (during the call) is still marked, so the next refresh
	// resolves the target on it.
	if m.view.Gen != s.view.Gen {
		m.reloaded.Store(true)
	}
	m.view = s.view
}

// rebound sets the cursors' limits for the caller: the old API's run end
// reaches its whole controller; for a screen every bound holds, whatever
// the old API did before (decision E6.4).
func (m *Manager) rebound() {
	if m.target == nil || m.plan == nil {
		return
	}
	if m.wide {
		if m.target.Kind == KindEnd && len(m.plan.cursors) > 0 {
			c := &m.plan.cursors[0]
			if ctl, err := findController(m.view.Layout, c.Controller); err == nil {
				c.Min, c.Max, c.Lo, c.Hi = 0, ctl.Pixels-1, nil, nil
			}
		}
		return
	}
	m.bound(*m.target, m.plan)
}

// screenAllows refuses a screen the old API's whole-controller targets:
// a dead range and the band view light a controller's every light, so
// only the old API has them. A screen records a light out with Out and
// lights blocks with Photo, each on its own strip.
func (o Op) screenAllows(t Target) error {
	if !o.c.legacy && (t.Kind == KindDead || t.Kind == KindBands) {
		return refused("not_here", "%s lights a whole controller; use \"that light is out\" or wall photo mode", t.Kind)
	}
	return nil
}

// origin is where a target the caller picks counts as opened from: the
// old API's targets have none, so a confirm stays on them.
func (o Op) origin(from string) string {
	if o.c.legacy {
		return ""
	}
	return from
}

// check is the caller's deadline, asked just before the first change.
func (o Op) check() error {
	if o.c.Check != nil {
		if err := o.c.Check(); err != nil {
			return err
		}
	}
	o.m.checked = true
	return nil
}

// State is a session as the API reports it.
type State struct {
	// Active is true while the session is lighting (kept for glowctl;
	// Lighting says the same).
	Active   bool `json:"active"`
	Lighting bool `json:"lighting"`
	// StopsAt is when the session goes back to idle by itself if nothing
	// touches it, and StopsIn the seconds left when this was read.
	StopsAt *time.Time `json:"stops_at,omitempty"`
	StopsIn float64    `json:"stops_in,omitempty"`
	Target  *Target    `json:"target,omitempty"`
	Label   string     `json:"label,omitempty"`
	Cursors []Cursor   `json:"cursors,omitempty"`
	Side    int        `json:"side"`
	// Length is a gap's current length in meters.
	Length *float64 `json:"length,omitempty"`
	// Layers are the calibration layers on the stack, top first.
	Layers []string `json:"layers,omitempty"`
	// Controllers are the ones the target lights, and whether each is
	// receiving output (nil if the sink can't say).
	Controllers []ControllerState `json:"controllers,omitempty"`
	Warning     string            `json:"warning,omitempty"`
	Message     string            `json:"message,omitempty"`
	// Checks are warnings the last confirm brought in, e.g. an anchor
	// that makes a stretch twice as dense as the rest of its run.
	Checks []string `json:"checks,omitempty"`
	// Previous is the target the last confirm in this session recorded (an
	// anchor, a run end or a link). Selecting it again reopens it at its
	// measured value; confirming it again replaces that value.
	Previous *Target `json:"previous,omitempty"`
	// Progress lists every anchor, link and gap, with counts.
	Progress []Item `json:"progress"`
	Measured int    `json:"measured"` // anchors measured
	Anchors  int    `json:"anchors"`  // anchors in all
	// File is anchors.yaml in the data folder ("" without one).
	File string `json:"file,omitempty"`

	// Added by E6, for the screens.

	// Strip is the strip under the ruler, numbered for the screens.
	Strip *StripInfo `json:"strip,omitempty"`
	// Gap is the gap being measured: its two points as the config names
	// them, and what to measure between.
	Gap *GapInfo `json:"gap,omitempty"`
	// Origin is where the target was opened from: "walk", "corner" or
	// "progress"; Return the corner an end goes back to.
	Origin string  `json:"origin,omitempty"`
	Return *Target `json:"return,omitempty"`
	// Walk is what is left to measure, in walking order, first the next;
	// Left what was skipped twice or left for now.
	Walk []WalkStep `json:"walk"`
	Left []WalkStep `json:"left"`
	// Strips is progress by strip; Gaps every gap with where its length
	// comes from.
	Strips []StripProgress `json:"strips"`
	Gaps   []GapProgress   `json:"gaps"`
	// Pass is a "measure all again" in progress.
	Pass *PassState `json:"pass,omitempty"`
	// Photo is wall photo mode, while it is on.
	Photo *PhotoState `json:"photo,omitempty"`
	// Done is what the session last did, and Undo what its Undo would
	// take back now ("" for nothing).
	Done *Done  `json:"done,omitempty"`
	Undo string `json:"undo,omitempty"`
	// Stopped is how the light last ended, while it is idle: by whom, when,
	// and what of what it saved while lit is still held (FX3b, WS10; FX5b,
	// WR5). Nil on a session
	// never lit since Glowstack started, and while it lights.
	Stopped *Stopped `json:"stopped,omitempty"`
	// UndoStep names the step Undo would take back now (0 for none), for a
	// screen's cal.undo to name what it showed (Expect.Step).
	UndoStep uint64 `json:"undo_step,omitempty"`
	// Rev is the session's revision (Expect.Rev): it changes with anything
	// a screen shows but the time left.
	Rev uint64 `json:"rev"`
	// Screens are the screens whose press changed this session in the last
	// ten minutes, oldest first: who else is on it (review 5, S2).
	Screens []ScreenOn `json:"screens,omitempty"`
	// Writing is set while a call is saving to anchors.yaml: the session
	// shown is as it was before that call, until the save is done.
	Writing bool `json:"writing,omitempty"`

	// Changed is the call's own report, in the state it answers with,
	// that it changed the calibration's state (decision E6.12). It is not
	// on the wire.
	Changed bool `json:"-"`
}

// ControllerState says whether a controller the target lights gets frames.
type ControllerState struct {
	ID      string `json:"id"`
	Sending *bool  `json:"sending,omitempty"`
}

// Stopped is how the light last ended.
type Stopped struct {
	At time.Time `json:"at"`
	By string    `json:"by"`
	// Saved is how many measurements made while it was lit are still held:
	// worked out from the steps the session holds, now (an Undo made after
	// the stop takes one away), never counted at the presses (FX5b, WR5).
	Saved int `json:"saved"`
	// Made is how many steps saved something while it was lit, and Undone
	// how many of them were undone since, so the screen can say "nothing
	// was kept: the one step made was undone".
	Made   int `json:"made"`
	Undone int `json:"undone"`
	// Lease is set when it went off by itself, ten minutes after the last
	// touch.
	Lease bool `json:"lease,omitempty"`
	// Walk is set when it went off because the walk ended: nothing was left
	// on it to light (the design's "How the walk ends"; FX5b, WR8). By is
	// then the screen whose step ended it.
	Walk bool `json:"walk,omitempty"`
}

// Done is the line a screen shows after a step: what was done, by whom,
// and when.
type Done struct {
	// Seq goes up by one for every new line, so a screen (and a command's
	// reply) can tell a new line from the last one.
	Seq  uint64    `json:"seq"`
	Text string    `json:"text"`
	By   string    `json:"by"`
	At   time.Time `json:"at"`
	// Saved is set when the step wrote a measurement; a pending
	// confirmation inside a pass is not saved, and gets no flash.
	Saved bool `json:"saved"`
	// Strip is the strip of the point the step was on (its run; "" for a
	// gap, whose line names it, and for a line about the light), so a
	// screen can name it where the strip is not the one it shows (FX5b,
	// WR3).
	Strip string `json:"strip,omitempty"`
	// Lit is set when the step was made during the lighting that is on
	// now: only such a step is drawn as just done; one from before this
	// lighting stays the quiet "Earlier, at …" row (FX5b, WR3).
	Lit bool `json:"lit,omitempty"`
}

// DoneSeq is the Seq of the session's line now (0 for none).
func (m *Manager) DoneSeq() uint64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.doneN
}

// State returns the session's state.
func (m *Manager) State() State {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.refresh()
	return m.state()
}

func (m *Manager) state() State {
	m.refresh()
	v := m.view
	now := m.now()
	st := State{Active: m.lighting, Lighting: m.lighting, Side: m.side, Layers: slices.Clone(m.layers), Message: m.message,
		Checks: slices.Clone(m.checks), Origin: m.origin}
	if m.lighting {
		at := m.touched.Add(Lease)
		st.StopsAt = &at
		st.StopsIn = max(0, at.Sub(now).Seconds())
	}
	if m.back != nil {
		b := *m.back
		st.Return = &b
	}
	if m.target != nil && m.plan != nil {
		t := *m.target
		st.Target, st.Label = &t, t.String()
		st.Cursors = slices.Clone(m.plan.cursors)
		if t.Kind == KindGap {
			length := m.plan.length
			st.Length = &length
			st.Gap = m.gapInfo(t)
		}
		st.Strip = m.stripInfo()
		if m.lighting {
			sender, _ := m.app.Sink().(Sender)
			var off []string
			for _, id := range controllersOf(v.Layout, m.specs()) {
				cs := ControllerState{ID: id}
				if sender != nil {
					on := sender.Sends(id)
					cs.Sending = &on
					if !on {
						off = append(off, id)
					}
				}
				st.Controllers = append(st.Controllers, cs)
			}
			if len(off) > 0 {
				st.Warning = fmt.Sprintf("not sending to %v (--output), so the lights there won't show calibration; the map still does", off)
			}
		}
	}
	if m.previous != nil {
		p := *m.previous
		st.Previous = &p
	}
	st.Progress = progress(v.Layout, v.Config)
	for _, it := range st.Progress {
		if it.Target.Kind == KindAnchor {
			st.Anchors++
			if it.Done {
				st.Measured++
			}
		}
	}
	if v.Config.DataDir != "" {
		st.File = filepath.Join(v.Config.DataDir, config.AnchorsFileName)
	}
	st.Walk, st.Left = m.walkSteps()
	st.Strips = m.stripProgress()
	st.Gaps = m.gapProgress()
	st.Pass = m.passState()
	st.Photo = m.photoState()
	if m.done != nil {
		d := *m.done
		d.Lit = m.lighting && d.Seq > m.lit.doneFrom
		st.Done = &d
	}
	if !m.lighting && m.stopped != nil {
		x := *m.stopped
		x.Saved, x.Made, x.Undone = m.kept(), m.lit.made, m.lit.undone
		st.Stopped = &x
	}
	if s := m.lastStep(); s != nil {
		st.Undo, st.UndoStep = s.undoText, s.id
	}
	st.Writing = m.writing
	st.Rev = m.rev
	st.Screens = m.screensNow(now)
	return st
}

// Start lights the session: at target t, or with t nil at the target it
// is aimed at, or else at the first step of the walk. It is the one call
// that turns anything on.
func (o Op) Start(t *Target) (State, error) { return o.StartFrom(t, "walk") }

// StartFrom is Start, the target counted as opened from from ("walk",
// "corner" or "progress", AimOptions.From): a screen's start screen, aimed
// at a corner in progress by strip, returns there afterwards (WP17).
func (o Op) StartFrom(t *Target, from string) (State, error) {
	if from == "" {
		from = "walk"
	}
	m := o.m
	return o.doFree(func() error {
		if t == nil && m.target == nil {
			if next, ok := m.firstWalk(); ok {
				t = &next
			}
		}
		if t != nil && (m.target == nil || !sameTarget(*t, *m.target)) {
			if err := o.screenAllows(*t); err != nil {
				return err
			}
			if err := m.passAllows(*t); err != nil {
				return err
			}
			p, err := m.resolveTarget(*t)
			if err != nil {
				return err
			}
			if err := o.check(); err != nil {
				return err
			}
			m.setTarget(*t, p, o.origin(from))
		} else if err := o.check(); err != nil {
			return err
		}
		m.lightUp()
		m.checks = nil
		if m.target == nil {
			m.message = "started; pick something to calibrate"
		} else {
			m.message = "calibrating " + m.target.String()
		}
		return nil
	})
}

// AimOptions are optional for Aim.
type AimOptions struct {
	// From is where the screen opened it: "walk", "corner" (an end opened
	// from the corner the session is on) or "progress".
	From string `json:"from,omitempty"`
	// IfIdle aims only an idle session: a screen that joins a session
	// that is lighting never picks a new target.
	IfIdle bool `json:"if_idle,omitempty"`
}

// Aim makes t the session's target without lighting anything. While the
// session is lighting, the ruler moves to it.
func (o Op) Aim(t Target, opts AimOptions) (State, error) {
	m := o.m
	return o.doFree(func() error {
		if opts.IfIdle && m.lighting {
			return nil // a screen joining a session that is lighting
		}
		if err := o.screenAllows(t); err != nil {
			return err
		}
		if err := m.passAllows(t); err != nil {
			return err
		}
		p, err := m.resolveTarget(t)
		if err != nil {
			return err
		}
		if err := o.check(); err != nil {
			return err
		}
		var back *Target
		if t.Kind == KindEnd && opts.From == "corner" && m.target != nil && m.target.Kind == KindAnchor {
			b := *m.target
			back = &b
		}
		from := opts.From
		if from == "" {
			from = "walk"
		}
		if m.pass != nil {
			from = "pass"
		}
		m.setTarget(t, p, from)
		m.back = back
		m.checks = nil
		m.message = "aimed at " + t.String()
		return nil
	})
}

// setTarget makes t, resolved as p, the target.
func (m *Manager) setTarget(t Target, p *plan, origin string) {
	m.target, m.plan, m.view = &t, p, m.app.Current()
	m.origin, m.back = origin, nil
	m.side = 0
	for i, c := range p.cursors {
		if !c.Fixed {
			m.side = i
			break
		}
	}
}

// Stop takes the session back to idle at once (the X): the calibration
// layers come off and the strips show what their looks and the dimmers
// give. The target is kept, aimed; a pass in progress is dropped, keeping
// every old measurement.
func (o Op) Stop() (State, error) {
	// With the session's memory lock alone, never the call lock: a call
	// may be saving on a slow disk, and the light ends at once all the same
	// (review 1, M3). Otherwise as every call (Op.run): what the screen
	// showed and the deadline are checked before anything changes, and a
	// stop of a session that lights nothing changes nothing.
	m := o.m
	m.mu.Lock()
	m.refresh()
	print, message := m.fingerprint(), m.message
	err := m.expected(o.c.Expect)
	if err == nil && o.c.Check != nil {
		err = o.c.Check()
	}
	if err != nil {
		m.mu.Unlock()
		return State{}, err
	}
	m.lightEnds(o.c.By, endStop)
	m.endPass()
	if !o.c.legacy && forbidden(m.target) {
		// The old API's whole-controller target is ended, never kept
		// for a screen to resume.
		m.target, m.plan, m.origin, m.back = nil, nil, "", nil
	}
	// Every Stop is a barrier for what was pressed before it (review 3,
	// M1): the generation and the revision move whether or not anything
	// was lit, so a Start admitted before it and arriving after (it names
	// the revision its screen showed) is refused "changed", and a call
	// on the disk does not relight. A Start pressed after it, on the
	// revision it publishes, starts. (lightEnds moved the generation.)
	m.bump(o.c.By, o.c.Seq, ThingLight)
	if m.fingerprint() == print {
		m.message = message
		st := m.state()
		st.Changed = true // its revision, for the screens to press on
		m.mu.Unlock()
		m.changed()
		return st, nil
	}
	m.message = "stopped; nothing is lit"
	m.seen(o.c.By) // who else is on it: a Stop that ended a light
	m.touched = m.now()
	serr := m.sync()
	st := m.state()
	st.Changed = true
	m.mu.Unlock()
	m.changed()
	return st, serr
}

// ScreenOn is a screen that pressed in the session: its public id (the
// one a screen knows itself by, SessionReply.Screen), and its name when it
// pressed, for display.
type ScreenOn struct {
	Screen string `json:"screen"`
	Label  string `json:"label"`
}

// pressedBy is when a screen last pressed, and its name then.
type pressedBy struct {
	label string
	at    time.Time
}

// screenID is a screen's public id: the part of its session's key before
// "@" ("s2@<instance>"), or "" for a source that is not a screen.
func screenID(by journal.By) string {
	if by.Kind != journal.KindScreen {
		return ""
	}
	id, _, _ := strings.Cut(by.Session, "@")
	return id
}

// lightUp lights the session; from idle, the count of what it saves starts
// again and the last stop is let go (mu held).
func (m *Manager) lightUp() {
	if !m.lighting {
		m.lit, m.stopped = litSteps{id: m.lit.id + 1, doneFrom: m.doneN}, nil
	}
	m.lighting = true
}

// The ways the light ends (the decision on the light's lifetime): a Stop
// (the X, "Stop calibrating", End), the lease, and the walk's end when
// nothing is left on it to light (FX5b, WR8). A server restart ends it
// with the process.
const (
	endStop  = "stop"
	endLease = "lease"
	endWalk  = "walk"
)

// lightEnds is the one path by which the light ends (FX5b, WR8): how it
// ended is noted when it was lit, the session goes idle, and the light's
// generation moves, so a Start admitted before it is refused and a call
// on the disk does not relight. The caller lists the change (bump) with
// ThingLight (mu held).
func (m *Manager) lightEnds(by journal.By, how string) {
	m.ended(m.lighting || m.photo != nil, by, how)
	m.idle()
	m.litGen++
}

// ended notes how the light ended, when it was lit (mu held): what was
// held of it is worked out from the steps whenever it is read (kept).
func (m *Manager) ended(was bool, by journal.By, how string) {
	if was {
		m.stopped = &Stopped{At: m.now(), By: by.Name(), Lease: how == endLease, Walk: how == endWalk}
	}
}

// litSteps is what a lighting did, by its steps (FX5b, WR5): the steps
// after from, up to to once it ended (0 while it lights); how many saved
// something, and how many of those were undone; and the measurements of
// its steps that fell off the end of Undo (maxSteps), which are held for
// good. A step belongs to the lighting its call was accepted in, whenever
// its write finishes: a save held at the disk across a Stop or the lease
// is that lighting's, first step or not (FX5b review 1, S2). The lighting
// is named by its id, never by a step count that zero could mean twice.
type litSteps struct {
	id           uint64 // the lighting's own number: one more at every lighting from idle; 0 never lit
	doneFrom     uint64 // the line's Seq when it was lit: a newer line is this lighting's
	made, undone int
	dropped      map[string]bool
}

func (l litSteps) clone() litSteps {
	l.dropped = maps.Clone(l.dropped)
	return l
}

// of reports whether step s belongs to this lighting: its call was
// accepted while it lit.
func (l litSteps) of(s *step) bool {
	return l.id != 0 && s.lit == l.id
}

// kept is how many measurements the light's last lighting made that are
// still held: the distinct measurements its saving steps changed, of the
// steps still in Undo and of those that fell off its end (mu held).
func (m *Manager) kept() int {
	keys := maps.Clone(m.lit.dropped)
	if keys == nil {
		keys = map[string]bool{}
	}
	for _, s := range m.steps {
		if s.saved && m.lit.of(s) {
			for _, k := range s.held {
				keys[k] = true
			}
		}
	}
	return len(keys)
}

// seen notes that a screen pressed now (mu held).
func (m *Manager) seen(by journal.By) {
	id := screenID(by)
	if id == "" {
		return
	}
	if m.pressed == nil {
		m.pressed = map[string]pressedBy{}
	}
	m.pressed[id] = pressedBy{label: by.Label, at: m.now()}
}

// screensNow lists the screens that pressed in the last ten minutes,
// oldest first (mu held).
func (m *Manager) screensNow(now time.Time) []ScreenOn {
	var ids []string
	for id, p := range m.pressed {
		if now.Sub(p.at) <= Lease {
			ids = append(ids, id)
		}
	}
	// Oldest first; screens that pressed at the same instant by id, so
	// the order never depends on the map's (review 5, M1).
	slices.SortFunc(ids, func(a, b string) int { return cmp.Or(m.pressed[a].at.Compare(m.pressed[b].at), strings.Compare(a, b)) })
	var out []ScreenOn
	for _, id := range ids {
		out = append(out, ScreenOn{Screen: id, Label: m.pressed[id].label})
	}
	return out
}

// pruneScreens lets go of the screens that pressed more than ten minutes
// ago, and reports whether one went: the chip's change, published on the
// server's clock (Keep; review 5, S2). mu held.
func (m *Manager) pruneScreens(now time.Time) bool {
	gone := false
	for id, p := range m.pressed {
		if now.Sub(p.at) > Lease {
			delete(m.pressed, id)
			gone = true
		}
	}
	return gone
}

// Touch is "Keep going": it starts the lease again.
func (o Op) Touch() (State, error) {
	return o.do(func() error {
		if err := o.check(); err != nil {
			return err
		}
		o.m.keep = true // keeping going is what renews, with no other change
		return nil
	})
}

// idle stops lighting. The layers come off at the next sync.
func (m *Manager) idle() {
	m.lighting = false
	m.photo = nil
	m.flash = nil
}

// targetLabel is the target as a sentence, or "nothing".
func (m *Manager) targetLabel() string {
	if m.target == nil {
		return "nothing"
	}
	return m.target.String()
}

// Select calibrates target t (starting a session if needed).
func (o Op) Select(t Target) (State, error) {
	m := o.m
	return o.doFree(func() error {
		if err := m.passAllows(t); err != nil {
			return err
		}
		p, err := m.resolveTarget(t)
		if err != nil {
			return err
		}
		if err := o.check(); err != nil {
			return err
		}
		m.setTarget(t, p, o.origin("walk"))
		m.lightUp()
		m.checks = nil
		m.message = "calibrating " + t.String()
		return nil
	})
}

// resolveTarget checks t against the layout as it is now.
func (m *Manager) resolveTarget(t Target) (*plan, error) {
	v := m.app.Current()
	p, err := resolve(v.Layout, v.Config, t)
	if err != nil {
		return nil, err
	}
	m.view = v
	m.bound(t, p)
	return p, nil
}

// Next moves to the next unmeasured anchor in run order (dir -1: the
// previous one), wrapping around.
func (o Op) Next(dir int) (State, error) {
	m := o.m
	return o.doFree(func() error {
		t, ok := m.nextAnchor(dir)
		if !ok {
			return conflictf("every anchor is measured")
		}
		if err := m.passAllows(t); err != nil {
			return err
		}
		p, err := m.resolveTarget(t)
		if err != nil {
			return err
		}
		if err := o.check(); err != nil {
			return err
		}
		m.setTarget(t, p, o.origin("walk"))
		m.lightUp()
		m.checks = nil
		m.message = "calibrating " + t.String()
		return nil
	})
}

// nextAnchor finds the next unmeasured anchor after the current target.
func (m *Manager) nextAnchor(dir int) (Target, bool) {
	v := m.app.Current()
	var anchors []Item
	for _, it := range progress(v.Layout, v.Config) {
		if it.Target.Kind == KindAnchor {
			anchors = append(anchors, it)
		}
	}
	n := len(anchors)
	if n == 0 {
		return Target{}, false
	}
	cur := -1
	if m.target != nil && m.target.Kind == KindAnchor {
		cur = slices.IndexFunc(anchors, func(it Item) bool {
			return it.Target.Run == m.target.Run && it.Target.Node == m.target.Node
		})
	}
	if dir < 0 {
		dir = -1
	} else {
		dir = 1
	}
	if cur < 0 && dir < 0 {
		cur = 0
	}
	for k := 1; k <= n; k++ {
		i := ((cur+dir*k)%n + n) % n
		if !anchors[i].Done {
			return anchors[i].Target, true
		}
	}
	return Target{}, false
}

// Nudge moves cursor side (-1: the active one) by delta pixels along the
// run (positive: towards the run's end). It goes as far as it can.
func (o Op) Nudge(side, delta int) (State, error) {
	return o.move(side, func(m *Manager, c *Cursor) int { return c.Index + delta*m.step(c) })
}

// Set puts cursor side (-1: the active one) at controller index index.
func (o Op) Set(side, index int) (State, error) {
	return o.move(side, func(*Manager, *Cursor) int { return index })
}

// SetLight puts the active cursor on light n of its strip, counted from 1
// where its data comes in.
func (o Op) SetLight(n int) (State, error) {
	return o.move(-1, func(m *Manager, c *Cursor) int { return c.Index - c.Light + n })
}

// step is +1 if the cursor's run counts up (or it isn't on a run).
func (m *Manager) step(c *Cursor) int {
	if c.Run == "" {
		return 1
	}
	if r, err := findRun(m.view.Layout, c.Run); err == nil {
		return r.Step
	}
	return 1
}

func (o Op) move(side int, to func(*Manager, *Cursor) int) (State, error) {
	m := o.m
	return o.do(func() error {
		c, err := m.cursor(side)
		if err != nil {
			return err
		}
		if c.Fixed {
			return conflictf("%s can't be moved here: it's a run end or has no pixel; calibrate the run's end instead", c.Label)
		}
		if err := o.check(); err != nil {
			return err
		}
		from, idx := c.Index, max(c.Min, min(c.Max, to(m, c)))
		c.Index, c.Moved = idx, idx != c.Estimate
		c.Light = lightOf(m.view.Layout, c.Run, idx)
		c.Dead = deadAt(m.view.Layout, c.Controller, idx)
		if m.target.Kind == KindDead && m.plan.cursors[0].Index > m.plan.cursors[1].Index {
			// Keep from ≤ to; the cursor being moved stays active.
			m.plan.cursors[0], m.plan.cursors[1] = m.plan.cursors[1], m.plan.cursors[0]
			m.plan.cursors[0].Label, m.plan.cursors[1].Label = "from", "to"
			m.side = 1 - m.side
		}
		m.message = fmt.Sprintf("%s at %s:%d (%+d from the layout's %d)", c.Label, c.Controller, idx, (idx-c.Estimate)*m.step(c), c.Estimate)
		if idx != from {
			m.flash = nil // the mark moved: the ruler shows at once
		}
		return nil
	})
}

// cursor returns cursor side (-1: the active one), making it active.
func (m *Manager) cursor(side int) (*Cursor, error) {
	if m.target == nil {
		return nil, refused("no_target", "no calibration target; start a session and pick one")
	}
	if len(m.plan.cursors) == 0 {
		return nil, conflictf("%s has nothing to move", m.target)
	}
	if side < 0 {
		side = m.side
	}
	if side >= len(m.plan.cursors) {
		return nil, invalidf("side %d: %s has %d", side, m.target, len(m.plan.cursors))
	}
	m.side = side
	return &m.plan.cursors[side], nil
}

// SetSide makes cursor side the active one.
func (o Op) SetSide(side int) (State, error) {
	m := o.m
	return o.do(func() error {
		if _, err := m.cursor(side); err != nil {
			return err
		}
		return o.check()
	})
}

// ConfirmOptions are optional for Confirm.
type ConfirmOptions struct {
	// Length is a gap's measured length ("1.25 m", "4 ft"; a bare number
	// is meters).
	Length string `json:"length,omitempty"`
	// Between says what a gap's length was measured between: "points"
	// (the default: what the session says to measure, see GapInfo) or
	// "lights" (the centers of the two lit lights), which is converted.
	Between string `json:"between,omitempty"`
	// Next moves on to the next unmeasured anchor afterwards.
	Next bool `json:"next,omitempty"`
}

// Confirm records the current target as measured: it's written to
// anchors.yaml in the data folder, the config is reloaded (so the layout
// is re-solved and the remaining estimates on the run move with it), and
// the session moves on (the walk's next step, or where it was opened
// from). Inside a pass, a corner is held until the pass's last one, and
// then all are saved as one step.
func (o Op) Confirm(opts ConfirmOptions) (State, error) {
	m := o.m
	return o.do(func() error {
		if m.target == nil {
			return refused("no_target", "no calibration target to confirm")
		}
		if m.pass != nil && m.target.Kind == KindAnchor && m.target.Run == m.pass.run {
			return m.passConfirm(o)
		}
		return m.confirm(o, opts)
	})
}

func (m *Manager) confirm(o Op, opts ConfirmOptions) error {
	t, cs := *m.target, m.plan.cursors
	// A corner still estimated, confirmed from progress by strip, goes on along its strip (FX3b, WS5); one measured
	// again is measured alone, and the list is back.
	along := t.Kind == KindAnchor && m.origin == "progress" && !m.anchorMeasured(t)
	var what, done string
	write := func(ms *measurements) error {
		switch t.Kind {
		case KindAnchor:
			ms.setAnchor(cs[0].Run, cs[0].Node, cs[0].Index)
			what = fmt.Sprintf("%s on %s measured at %s:%d", cs[0].Node, cs[0].Run, cs[0].Controller, cs[0].Index)
			done = fmt.Sprintf("%s measured at light %s", m.cornerName(cs[0].Run, cs[0].Node), lightText(cs[0].Light))
		case KindEnd:
			ms.setEnd(cs[0].Run, t.End, cs[0].Index)
			what = fmt.Sprintf("%s end of %s measured at %s:%d", t.End, cs[0].Run, cs[0].Controller, cs[0].Index)
			done = fmt.Sprintf("%s ends at light %s", m.stripName(cs[0].Run), lightText(cs[0].Light))
		case KindLink:
			n := 0
			for _, c := range cs {
				if !c.Fixed && c.Run != "" {
					ms.setAnchor(c.Run, c.Node, c.Index)
					n++
				}
			}
			if n == 0 {
				return conflictf("both ends of %s are run ends; nothing to measure here", t)
			}
			what = fmt.Sprintf("%s confirmed", t)
			done = what
		case KindGap:
			if opts.Length == "" {
				return invalidf("confirm a gap with its measured length, e.g. {\"length\": \"1.2 m\"}")
			}
			l, err := parseLength(opts.Length)
			if err != nil {
				return err
			}
			switch opts.Between {
			case "", "points":
			case "lights":
				g := m.gapInfo(t)
				if !g.Lights {
					return refused("measure_points", "those two lights don't lie in line with the gap, so a length between them can't be converted; %s",
						names.LowerFirst(g.Instruction))
				}
				l -= g.From.Correction + g.To.Correction
				if l <= 0 {
					return invalidf("length: %s between the lights is shorter than the lights' own distance from the gap", opts.Length)
				}
			default:
				return invalidf("between: want \"points\" or \"lights\", not %q", opts.Between)
			}
			ms.setGap(t.From, t.To, l)
			what = fmt.Sprintf("%s measured at %s", t, formatMeters(l))
			done = fmt.Sprintf("%s saved as %s", m.gapName(t), lengthWords(l))
		case KindDead:
			ms.addDead(t.Controller, cs[0].Index, cs[1].Index)
			what = fmt.Sprintf("%s:%d–%d marked dead", t.Controller, cs[0].Index, cs[1].Index)
			done = what
		default:
			return conflictf("%s has nothing to confirm", t)
		}
		return nil
	}
	if o.c.Practice {
		ms := loaded(m.view.Config)
		if err := write(ms); err != nil {
			return err
		}
		if err := o.check(); err != nil {
			return err
		}
		m.message = what + " (practice: nothing was saved)"
		m.setDone(o, done+" (practice, not saved)", false)
		m.walk.practiced(t)
		m.advance(t, along)
		return nil
	}
	// A dry run first says what it will do (and refuses bad input before
	// anything is checked or written).
	if err := write(loaded(m.view.Config)); err != nil {
		return err
	}
	if err := m.saveStep(o, done, write); err != nil {
		return err
	}
	m.message = what
	if t.Kind == KindAnchor || t.Kind == KindEnd || t.Kind == KindLink {
		m.previous = &t
	}
	m.startFlash(t, cs)
	if opts.Next {
		m.reselect()
		if next, ok := m.nextAnchor(1); ok {
			if p, err := m.resolveTarget(next); err == nil {
				m.setTarget(next, p, "walk")
				m.message = what + "; next: " + next.String()
			}
		} else {
			m.message = what + "; every anchor is measured"
		}
		return nil
	}
	m.advance(t, along)
	return nil
}

// advance moves the session on after target t is done: an end returns to
// the corner it was opened from, or to progress; a target from progress
// stays put (the screen returns to its list); one from the walk goes on to
// the walk's next step. The old API (no origin) stays on the target. along
// (a corner still estimated, confirmed from progress by strip), or a target
// already going along its strip (origin "strip"), goes on to the strip's
// next corner not measured after it, and after the strip's last the list is
// back (FX3b, WS5).
func (m *Manager) advance(t Target, along bool) {
	if t.Kind == KindAnchor && (along || m.origin == "strip") {
		m.refresh()
		if next, ok := m.nextInStrip(t); ok {
			if p, err := m.resolveTarget(next); err == nil {
				m.setTarget(next, p, "strip")
				return
			}
		}
		m.origin = "progress" // the strip's last: the list is back, on it
		m.reselect()
		return
	}
	switch m.origin {
	case "corner":
		if m.back != nil {
			b := *m.back
			if p, err := m.resolveTarget(b); err == nil {
				m.setTarget(b, p, "walk")
				return
			}
		}
		m.reselect()
	case "walk":
		// The walk as the save left it: the point just measured is no
		// longer in it.
		m.refresh()
		if next, ok := m.firstWalk(); ok {
			if p, err := m.resolveTarget(next); err == nil {
				m.setTarget(next, p, "walk")
				return
			}
		}
		// The walk is done: nothing is left to light, and the light ends
		// as every ending does, by the call that ended the walk (run;
		// FX5b, WR8).
		m.target, m.plan = nil, nil
		m.walkEnded = true
		// The line says what is so (FX5b review 1, S1): everything measured
		// only when it is; a walk ended by its second skips says what is
		// left, as the start screen does.
		left := m.leftWords()
		m.message = "every point left is measured; nothing is lit"
		if left != "" {
			m.message = "the walk is done; " + left + "; nothing is lit"
		}
		if m.done != nil {
			d := *m.done
			if left == "" {
				d.Text += ". Everything left to do is measured"
			} else {
				d.Text += ". The walk is done: " + left
			}
			m.done = &d
		}
	default:
		m.reselect()
	}
}

// leftWords is what is left to measure on what can light, "2 corners and
// 1 gap left to measure", or "" when nothing is (mu held): the start
// screen's words (cal.ts, leftLine).
func (m *Manager) leftWords() string {
	corners, gaps := 0, 0
	for _, p := range m.stripProgress() {
		if p.Lights {
			corners += p.Total - p.Measured
		}
	}
	for _, g := range m.gapProgress() {
		if g.Lights && g.Source != config.SourceMeasured {
			gaps++
		}
	}
	var parts []string
	if corners > 0 {
		parts = append(parts, plural(corners, "corner", "corners"))
	}
	if gaps > 0 {
		parts = append(parts, plural(gaps, "gap", "gaps"))
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, " and ") + " left to measure"
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

// anchorMeasured reports whether corner t is measured now (mu held).
func (m *Manager) anchorMeasured(t Target) bool {
	r, err := findRun(m.view.Layout, t.Run)
	if err != nil {
		return false
	}
	for _, c := range corners(m.view.Layout, r) {
		if c.node == t.Node {
			return c.measured
		}
	}
	return false
}

// nextInStrip is corner t's strip's next corner after it that is not
// measured (mu held).
func (m *Manager) nextInStrip(t Target) (Target, bool) {
	r, err := findRun(m.view.Layout, t.Run)
	if err != nil {
		return Target{}, false
	}
	past := false
	for _, c := range corners(m.view.Layout, r) {
		if past && !c.measured {
			return Target{Kind: KindAnchor, Run: t.Run, Node: c.node}, true
		}
		if c.node == t.Node {
			past = true
		}
	}
	return Target{}, false
}

// Forget drops the measurement for target t (nil: the current target)
// from anchors.yaml, so layout.yaml and the drawing's estimates apply
// again: "use the config's again". It is a step, which Undo takes back.
func (o Op) Forget(t *Target) (State, error) {
	m := o.m
	return o.do(func() error {
		if t == nil {
			if m.target == nil {
				return refused("no_target", "no target to forget")
			}
			cur := *m.target
			if cur.Kind == KindDead {
				cur.Indices = []int{m.plan.cursors[0].Index, m.plan.cursors[1].Index}
			}
			t = &cur
		}
		tt := *t
		v := m.app.Current()
		if _, err := resolve(v.Layout, v.Config, tt); err != nil {
			return err
		}
		if m.pass != nil && (tt.Kind == KindEnd && tt.Run == m.pass.run || tt.Kind == KindAnchor && tt.Run == m.pass.run) {
			return refused("pass_pending", "%s is being measured again; finish or stop the pass first", m.stripName(m.pass.run))
		}
		done := "Used the config's figure for " + m.targetName(tt) + " again"
		if tt.Kind == KindDead && len(tt.Indices) == 1 {
			// "That light works after all", from outside the walk (the Strips detail).
			if r, ok := runAt(v.Layout, tt.Controller, tt.Indices[0]); ok {
				done = fmt.Sprintf("Light %s on %s works after all", lightText(tt.Indices[0]-dataStart(r)+1), m.stripName(r.ID))
			}
		}
		err := m.saveStep(o, done, func(ms *measurements) error {
			found := false
			switch tt.Kind {
			case KindAnchor:
				found = ms.forgetAnchor(tt.Run, tt.Node)
			case KindEnd:
				found = ms.forgetEnd(tt.Run, tt.End)
			case KindLink:
				v := m.app.Current()
				for _, n := range []string{tt.From, tt.To} {
					if c := nodeCursor(v.Layout, n, false); c.Run != "" && !c.Fixed {
						found = ms.forgetAnchor(c.Run, n) || found
					}
				}
			case KindGap:
				found = ms.forgetGap(tt.From, tt.To)
			case KindDead:
				if len(tt.Indices) == 0 {
					return invalidf("dead: give the indices to un-mark")
				}
				lo, hi := tt.Indices[0], tt.Indices[len(tt.Indices)-1]
				found = ms.forgetDead(tt.Controller, min(lo, hi), max(lo, hi))
			default:
				return invalidf("%s isn't something calibration measures", tt)
			}
			if !found {
				return notFound("anchors.yaml has no measurement for %s", tt)
			}
			return nil
		})
		if err != nil {
			return err
		}
		m.checks = nil
		if m.previous != nil && sameTarget(*m.previous, tt) {
			m.previous = nil
		}
		m.message = "forgot " + tt.String()
		m.reselect()
		return nil
	})
}

// End ends the session: the calibration layers are removed, the stack
// below shows again, and the target is let go.
func (o Op) End() State {
	m := o.m
	m.mu.Lock() // not the call lock: ending never waits on a save (Stop)
	m.lightEnds(o.c.By, endStop)
	m.bump(o.c.By, o.c.Seq, ThingLight)
	m.removeLayers()
	m.target, m.plan, m.side = nil, nil, 0
	m.previous, m.pass, m.origin, m.back = nil, nil, "", nil
	m.message = "calibration ended"
	st := m.state()
	m.mu.Unlock()
	m.changed()
	return st
}

// Keep re-applies the session's layers if they were removed or something
// was pushed above them, follows reloads, ends a flash, and goes idle when
// the lease runs out. Mount runs it every half second.
func (m *Manager) Keep() error {
	m.mu.Lock()
	m.refresh()
	tell := false
	// The lease ends on time even while a call is saving: ending the
	// light never waits on a disk (review 1, M3).
	if m.lighting && !m.now().Before(m.touched.Add(Lease)) {
		m.lightEnds(journal.Calibration, endLease)
		m.bump(journal.Calibration, 0, ThingLight)
		m.message = "stopped by itself after " + Lease.String() + " untouched; nothing is lit"
		m.doneN++
		m.done = &Done{Seq: m.doneN, Text: "Calibrate stopped by itself; nothing measured was lost", By: journal.Calibration.Name(), At: m.now()}
		tell = true
	}
	if m.flash != nil && !m.now().Before(m.flash.until) {
		m.flash = nil
	}
	if m.pruneScreens(m.now()) {
		tell = true // the desk's chip loses a screen: published now, not at the next change
	}
	if !m.lighting && len(m.layers) == 0 {
		m.mu.Unlock()
		if tell {
			m.changed()
		}
		return nil
	}
	err := m.sync()
	m.mu.Unlock()
	if tell {
		m.changed()
	}
	return err
}

// refresh re-resolves the target after a config reload, keeping cursors
// that were nudged where they are (if the target still exists).
func (m *Manager) refresh() {
	v := m.app.Current()
	if !m.reloaded.Swap(false) && m.view.Gen == v.Gen {
		return
	}
	m.bump(journal.Reload, 0, ThingAnchors) // a reload (a hand edit, or a save) changes what the screens show
	m.cache = cache{}
	if m.target == nil {
		m.view = v
		return
	}
	old := m.plan
	m.reselect()
	if m.plan == nil || old == nil || len(old.cursors) != len(m.plan.cursors) {
		return
	}
	for i := range m.plan.cursors {
		o, c := old.cursors[i], &m.plan.cursors[i]
		if o.Moved && !c.Fixed && o.Index >= c.Min && o.Index <= c.Max {
			c.Index, c.Moved = o.Index, o.Index != c.Estimate
			c.Light = lightOf(v.Layout, c.Run, c.Index)
			c.Dead = deadAt(v.Layout, c.Controller, c.Index)
		}
	}
}

// reselect resolves the current target again, from the layout as it is
// now. A target that no longer exists is dropped.
func (m *Manager) reselect() {
	if m.target == nil {
		return
	}
	t, side, origin, back := *m.target, m.side, m.origin, m.back
	if t.Kind == KindDead && m.plan != nil {
		t.Indices = []int{m.plan.cursors[0].Index, m.plan.cursors[1].Index}
	}
	p, err := m.resolveTarget(t)
	if err != nil {
		m.message = fmt.Sprintf("%s: %v; pick another target", t, err)
		m.target, m.plan = nil, nil
		m.view = m.app.Current()
		return
	}
	m.setTarget(t, p, origin)
	m.back = back
	if side < len(m.plan.cursors) && !m.plan.cursors[side].Fixed {
		m.side = side
	}
}

// sync makes the stack's calibration layers match the session: the
// session's layers must be the top of the stack, else they're pushed again.
func (m *Manager) sync() error {
	m.refresh()
	specs := m.specs()
	st := m.app.Stack
	top := st.List()
	onTop := len(m.layers) == len(specs) && len(top) >= len(specs)
	for i := range m.layers {
		if !onTop {
			break
		}
		onTop = top[i].ID == m.layers[i]
	}
	if !onTop {
		m.removeLayers()
		// Push bottom first, so the active side ends up on top.
		for i := len(specs) - 1; i >= 0; i-- {
			l := m.layer(specs[i])
			l.ID = m.newID()
			l, err := st.Push(journal.Calibration, l)
			if err != nil {
				m.removeLayers()
				return fmt.Errorf("pushing the calibration layer: %w", err)
			}
			m.layers = append([]string{l.ID}, m.layers...)
		}
		return nil
	}
	for i, s := range specs {
		cur := top[i]
		want := m.layer(s)
		if cur.Effect == want.Effect && cur.Preset == want.Preset && cur.Target == want.Target && sameParams(cur.Params, want.Params) {
			continue
		}
		if _, err := st.Edit(journal.Calibration, m.layers[i], func(l *stack.Layer) {
			l.Effect, l.Preset = want.Effect, want.Preset
			l.SetTarget(want.Target)
			l.Params = want.Params
		}); err != nil {
			return fmt.Errorf("updating the calibration layer: %w", err)
		}
	}
	return nil
}

// specs is what the session lights now: nothing while idle; the photo
// blocks; a flash after a save; else the target's pattern.
func (m *Manager) specs() []spec {
	if !m.lighting {
		return nil
	}
	l := m.view.Layout
	if m.photo != nil {
		return m.photoSpecs()
	}
	var out []spec
	if m.flash != nil && m.now().Before(m.flash.until) {
		out = append(out, m.flash.spec)
	}
	if m.target != nil && m.plan != nil {
		specs := layers(l, *m.target, m.plan.cursors, m.side)
		if m.wide && m.target.Kind == KindEnd {
			for _, s := range specs {
				s.params["beyond"] = 1 // the old API may extend a run
			}
		}
		if m.pass != nil && m.target.Kind == KindAnchor && m.target.Run == m.pass.run && len(specs) == 1 {
			specs[0].params["held"] = m.pass.heldList()
		}
		for _, s := range specs {
			if !slices.ContainsFunc(out, func(o spec) bool { return o.target == s.target }) {
				out = append(out, s)
			}
		}
	}
	return out
}

// layer makes the stack layer for s, without an id.
func (m *Manager) layer(s spec) stack.Layer {
	params := maps.Clone(s.params)
	params["fade_in"], params["fade_out"] = "0s", "0s"
	return stack.Layer{Owner: stack.OwnerCalibration, Target: s.target, Effect: EffectID, Params: params, Ephemeral: true}
}

// newID picks an unused layer id: cal1, cal2, …
func (m *Manager) newID() string {
	for {
		m.seq++
		id := "cal" + strconv.Itoa(m.seq)
		if _, taken := m.app.Stack.Get(id); !taken {
			return id
		}
	}
}

// sameParams compares params as JSON, so ints and float64s (params that
// went through JSON, or a clone) are the same values.
func sameParams(a, b map[string]any) bool {
	ja, err1 := json.Marshal(normalize(a))
	jb, err2 := json.Marshal(normalize(b))
	return err1 == nil && err2 == nil && string(ja) == string(jb)
}

// normalize makes ints and float64s compare equal.
func normalize(p map[string]any) map[string]any {
	out := make(map[string]any, len(p))
	for k, v := range p {
		if i, ok := v.(int); ok {
			v = float64(i)
		}
		out[k] = v
	}
	return out
}

func (m *Manager) removeLayers() {
	for _, id := range m.layers {
		_ = m.app.Stack.Remove(journal.Calibration, id) // already gone is fine
	}
	m.layers = nil
	// Layers someone else pushed as calibration's (say, a session before
	// a crash can't leave any, but a client might) go too.
	for _, l := range m.app.Stack.ByOwner(stack.OwnerCalibration) {
		_ = m.app.Stack.Remove(journal.Calibration, l.ID)
	}
}

// change applies fn to anchors.yaml's measurements and writes the file
// as a kept file (decisions 16 and 25): with the data gate held, the
// config is loaded and solved with the new file in its place, so a file
// that wouldn't load is never written (its errors are returned); guard
// (the command's deadline) is asked just before the rename; the file is
// replaced only if it is still what the published config was read from,
// so a hand edit a reload has read is in the measurements fn starts from,
// and one no reload has read is never written over (the call is refused
// and the file left alone); the new config is then published.
//
// The disk work is done with the session's lock (mu) let go, under the
// call's own (calls): the tick, a screen's read and the frame loop never
// wait on it (K1's review, N1). Nothing of the session has been changed
// by the call yet when it gets here, so a reader meanwhile sees the
// session as it was before the call (with State.Writing set).
func (m *Manager) change(fn func(*measurements) error, guard func() error) error {
	v := m.app.Current()
	if v.Config.DataDir == "" {
		return conflictf("calibration needs a data folder (--data) to write %s", config.AnchorsFileName)
	}
	ms := loaded(v.Config)
	if err := fn(ms); err != nil {
		return err
	}
	data := ms.format(v.Layout)
	m.writing = true
	gen := m.litGen
	m.mu.Unlock()
	lay, err := func() (*layout.Layout, error) {
		defer func() {
			m.mu.Lock()
			m.writing = false
		}()
		return m.write(v, data, guard)
	}()
	if m.litGen != gen {
		m.revoked, m.afterStop = true, m.save()
	}
	if err != nil {
		return err
	}
	m.checks = newDensity(v.Layout, lay)
	m.wrote = true
	// The next refresh resolves the target again on the new layout,
	// keeping a cursor that was moved where it is.
	m.reloaded.Store(true)
	return nil
}

// write is change's disk work, with the data gate held and the session's
// lock not held: it returns the layout the write published.
func (m *Manager) write(v app.View, data []byte, guard func() error) (*layout.Layout, error) {
	h, unlock := m.app.LockData()
	defer unlock()
	if hook := writeHook.Load(); hook != nil {
		(*hook)()
	}
	if now := m.app.Current(); now.Gen != v.Gen {
		// Another reload was published after the call read the config:
		// the measurements were worked out from the one before it.
		return nil, refused("changed", "the config was reloaded while this was being saved; nothing was written. Press again")
	}
	_, after, err := h.KeepAnchors(journal.Reload, v.Config.AnchorsRead, data, guard)
	switch {
	case errors.Is(err, app.ErrKeptChanged):
		return nil, refused("file_changed", "%s was changed by hand since Glowstack last read it, so nothing was written over it. Reload the config to read it, then press again", config.AnchorsFileName)
	case err != nil:
		return nil, configErr(err)
	}
	if after != nil {
		h.Later(func() {
			m.app.Log.Warn("calibration saved "+config.AnchorsFileName+", but it may not survive a power cut", "err", after)
		})
	}
	return m.app.Current().Layout, nil
}

// writeHook, when set, is called by write with the data gate held and the
// session's lock let go (tests: hold a save at the disk).
var writeHook atomic.Pointer[func()]

// HoldWrites sets (nil clears) the hook a save calls at the disk, with the
// data gate held: for another package's tests to hold a save there.
func HoldWrites(fn *func()) { writeHook.Store(fn) }

// newDensity lists the density warnings in after that weren't in before.
func newDensity(before, after *layout.Layout) []string {
	var out []string
	for _, d := range after.Density {
		if !slices.ContainsFunc(before.Density, func(o layout.DensityIssue) bool {
			return o.Run == d.Run && o.From == d.From && o.To == d.To
		}) {
			out = append(out, d.String())
		}
	}
	return out
}

// configErr reports config errors as a 422 that names what's wrong. The
// positions point into the scratch copy's anchors.yaml, which has the same
// name and lines as the file that would have been written.
func configErr(err error) error {
	var errs config.Errors
	if !errors.As(err, &errs) {
		return err
	}
	e := &Error{Status: StatusConfig, Code: "does_not_fit", Message: "that measurement doesn't fit the layout; nothing was written"}
	for _, x := range errs {
		e.Details = append(e.Details, x.Error())
	}
	return e
}

// parseLength reads "1.2 m", "4 ft" or a bare number of meters.
func parseLength(s string) (float64, error) {
	if f, err := strconv.ParseFloat(s, 64); err == nil {
		s = strconv.FormatFloat(f, 'g', -1, 64) + " m"
	}
	l, err := units.ParseLength(s)
	if err != nil {
		return 0, invalidf("length: %v", err)
	}
	if l.PX || l.Value <= 0 {
		return 0, invalidf("length: want a positive length in meters, feet, …")
	}
	return l.Value, nil
}

// sameTarget reports whether a and b name the same thing.
func sameTarget(a, b Target) bool {
	ja, _ := json.Marshal(a)
	jb, _ := json.Marshal(b)
	return string(ja) == string(jb)
}

// The old API's methods: the same session, recorded as the API.

// Start lights the session (see Op.Start).
func (m *Manager) Start(t *Target) (State, error) { return m.As(api).Start(t) }

// Select calibrates target t, lighting the session.
func (m *Manager) Select(t Target) (State, error) { return m.As(api).Select(t) }

// Next moves to the next unmeasured anchor (dir -1: the previous one).
func (m *Manager) Next(dir int) (State, error) { return m.As(api).Next(dir) }

// Nudge moves cursor side by delta lights along the run.
func (m *Manager) Nudge(side, delta int) (State, error) { return m.As(api).Nudge(side, delta) }

// Set puts cursor side at a controller index.
func (m *Manager) Set(side, index int) (State, error) { return m.As(api).Set(side, index) }

// SetSide makes cursor side the active one.
func (m *Manager) SetSide(side int) (State, error) { return m.As(api).SetSide(side) }

// Confirm records the current target (see Op.Confirm).
func (m *Manager) Confirm(opts ConfirmOptions) (State, error) { return m.As(api).Confirm(opts) }

// Forget drops a measurement (see Op.Forget).
func (m *Manager) Forget(t *Target) (State, error) { return m.As(api).Forget(t) }

// End ends the session (see Op.End).
func (m *Manager) End() State { return m.As(api).End() }
