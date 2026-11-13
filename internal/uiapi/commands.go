// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
)

// The commands: POST /api/ui/v1/do/{command} (plan 3.2, "Commands"). A
// command is one transaction (decision F5a.11 in docs/architecture.md):
// ui.do holds the command lock from the first step to the last.
//
//  1. Admit. A command from another start of the server is refused
//     (restarted) before anything else, so an id that ran before a restart
//     never runs after it (the build's decisions, section 11). An id
//     already recorded answers with its first reply, if it asks the same
//     thing (id_reused otherwise); an id older than the session's records
//     is refused as expired, never run as new. Then the gate: a gone socket
//     or a late stamp is stale (F3b.10); with no session, the deadline is
//     from its arrival.
//  2. Change. The command reads and changes the house inside one
//     App.Change: the dimmers and the stack, staged, read as they are at
//     the write, its seq checked against what this session last applied.
//  3. Commit, or nothing: the deadline is checked once more with both
//     locks held, then every change is made at once.
//  4. Record: the hub publishes; the session records the reply under the
//     id, the seq of each value set, and the inverses in its undo, from
//     the same result.
//  5. Answer, with exactly what was recorded.
//
// Nothing here retries, queues or writes to a controller.

// command is one command: its fields, and what it does.
type command struct {
	// args returns a new value of the command's own fields to decode into.
	args func() any
	// run does it, inside the house transaction x.h. It returns the reply
	// (without V and Undo, which do fills in) or a refusal; on a refusal
	// nothing it staged is made.
	run func(x *run, args any) (CommandReply, *ErrorDetail)
	// screen is set for commands that need a session: undo, and the ones
	// about this screen's own try-on.
	screen bool
	// data is set for commands that may write the places overlay
	// (place.*, controller.mark_off, and undo, which may take one back).
	data bool
	// library is set for the library's commands, which write a file and
	// reload, so they run outside the house transaction (library.go).
	library bool
	// sched is set for the schedule's commands (schedule.go), which write
	// schedule.json, outside the house transaction as the library's do.
	sched bool
	// direct, set instead of run, is a command on the calibration session
	// (calibration.go): it writes anchors.yaml and reloads itself, so it
	// runs outside the house transaction as a library command does, and
	// checks the deadline itself (x.guard) just before it changes anything
	// and at its write.
	direct func(x *run, args any) (CommandReply, *ErrorDetail)
}

// commandTable is every command by name; set in init, since the commands
// refer to the table's own handler.
var commandTable map[string]command

func init() {
	commandTable = map[string]command{
		"look.change":         {args: func() any { return &LookChange{} }, run: lookChange},
		"look.take_off":       {args: func() any { return &LookTakeOff{} }, run: lookTakeOff},
		"quick_light":         {args: func() any { return &QuickLight{} }, run: quickLight},
		"dimmer.set":          {args: func() any { return &DimmerSet{} }, run: dimmerSet},
		"dimmer.raise":        {args: func() any { return &DimmerRaise{} }, run: dimmerRaise},
		"undo":                {args: func() any { return &Undo{} }, run: undoRun, screen: true, data: true},
		"conflict.settle":     {args: func() any { return &ConflictSettle{} }, run: conflictSettle, screen: true},
		"looks.describe":      {args: func() any { return &LooksDescribe{} }, run: lookDescribe},
		"tryon.start":         {args: func() any { return &TryOnLookSet{} }, run: tryOnStart, screen: true},
		"tryon.add":           {args: func() any { return &TryOnLookSet{} }, run: tryOnAdd, screen: true},
		"tryon.change":        {args: func() any { return &TryOnChange{} }, run: tryOnChange, screen: true},
		"tryon.drop":          {args: func() any { return &TryOnItem{} }, run: tryOnDrop, screen: true},
		"tryon.clear":         {args: func() any { return &struct{}{} }, run: tryOnClear, screen: true},
		"tryon.put_on":        {args: func() any { return &TryOnPutOn{} }, run: tryOnPutOn, screen: true},
		"looks.save":          {args: func() any { return &LooksSave{} }, run: looksSave, library: true},
		"looks.rename":        {args: func() any { return &LooksRename{} }, run: looksRename, library: true},
		"looks.duplicate":     {args: func() any { return &LooksDuplicate{} }, run: looksDuplicate, library: true},
		"looks.delete":        {args: func() any { return &LookID{} }, run: looksDelete, library: true},
		"looks.favorite":      {args: func() any { return &LooksFavorite{} }, run: looksFavorite, library: true},
		"looks.restore":       {args: func() any { return &LookID{} }, run: looksRestore, library: true},
		"place.rename":        {args: func() any { return &PlaceRename{} }, run: placeRename, data: true},
		"place.move":          {args: func() any { return &PlaceMove{} }, run: placeMove, data: true},
		"place.group":         {args: func() any { return &PlaceGroupSet{} }, run: placeGroup, data: true},
		"place.ungroup":       {args: func() any { return &PlaceUngroup{} }, run: placeUngroup, data: true},
		"controller.mark_off": {args: func() any { return &ControllerMarkOff{} }, run: controllerMarkOff, data: true},
		"travel.save":         {args: func() any { return &TravelSave{} }, run: travelSave, data: true},
		"travel.rename":       {args: func() any { return &TravelRename{} }, run: travelRename, data: true},
		"travel.delete":       {args: func() any { return &TravelID{} }, run: travelDelete, data: true},
		"travel.restore":      {args: func() any { return &TravelID{} }, run: travelRestore, data: true},
		"travel.duplicate":    {args: func() any { return &TravelDuplicate{} }, run: travelDuplicate, data: true},
		"travel.move":         {args: func() any { return &TravelMove{} }, run: travelMove, data: true},
		"show.open":           {args: func() any { return &ShowOpen{} }, run: showOpen, screen: true},
		"show.close":          {args: func() any { return &ShowClose{} }, run: showClose, screen: true},
		"show.set":            {args: func() any { return &ShowSet{} }, run: showSet, screen: true},
		"show.cue.add":        {args: func() any { return &ShowCueAdd{} }, run: showCueAdd, screen: true},
		"show.cue.change":     {args: func() any { return &ShowCueChange{} }, run: showCueChange, screen: true},
		"show.cue.move":       {args: func() any { return &ShowCueMove{} }, run: showCueMove, screen: true},
		"show.cue.remove":     {args: func() any { return &ShowPart{} }, run: showPartRemove, screen: true},
		"show.act.add":        {args: func() any { return &ShowActAdd{} }, run: showActAdd, screen: true},
		"show.act.change":     {args: func() any { return &ShowActChange{} }, run: showActChange, screen: true},
		"show.act.remove":     {args: func() any { return &ShowPart{} }, run: showPartRemove, screen: true},
		"show.undo":           {args: func() any { return &ShowExpect{} }, run: showUndo, screen: true},
		"show.save":           {args: func() any { return &ShowSave{} }, run: showSave, screen: true, library: true},
		"show.restore":        {args: func() any { return &ShowID{} }, run: showRestore, library: true},
		"show.delete":         {args: func() any { return &ShowID{} }, run: showDelete, library: true},
		"show.put_on":         {args: func() any { return &ShowPutOn{} }, run: showPutOn},
		"rehearse":            {args: func() any { return &Rehearse{} }, run: rehearse, screen: true},
	}
	for name, cmd := range calCommands() {
		commandTable[name] = cmd
	}
	for name, cmd := range schedCommands() {
		commandTable[name] = cmd
	}
}

// run is one command running: who it is for, its deadline, the house as
// it changes it, and what it records.
type run struct {
	u        *ui
	s        *session // nil without a session
	by       journal.By
	seq      uint64
	group    string
	confirm  bool
	deadline int64 // on the hub's clock (serverClock.ms)
	// mine is the screen as this command found it, for telling its own
	// changes from another's.
	mine journal.By
	// h is the house transaction the command reads and changes.
	h *app.House
	// set are the values it set, recorded with its seq after the commit.
	set []string
	// undo is what takes back each change it made, in the order made.
	undo []undoItem
	// after, if set, changes the session's undo steps, for undo and
	// conflict.settle; it is run on a copy, before the commit.
	after func([]*undoStep) []*undoStep
	// noUndo is set by a command whose changes are not to be undone.
	noUndo bool
	// write, when set, saves what the command changes outside the house
	// (a file in the data folder). It runs inside the transaction, last,
	// so nothing after the commit can fail (F5a); it returns what puts the
	// file back, which runs if the commit is then refused, so a command
	// refused late saves nothing.
	write func() (undo func(), err error)
	// places, when set, is the places overlay this command leaves (E7,
	// and E5's marks, which it holds), with its sentence and the ids it
	// names: written at the commit, as one file, or not at all.
	places     *config.Places
	placesText string
	placesIDs  []string
	// placesThings and placesSaid are what staging the overlay changed,
	// for the watch (touches).
	placesThings []string
	placesSaid   []string
	// travels, when set, is the travels file this command leaves (E4),
	// with its sentence and the ids it names: written at the commit, as
	// one file, or not at all. Its things and words for the watch are
	// placesThings and placesSaid, the data folder's one watch.
	travels     *config.Travels
	travelsText string
	travelsIDs  []string
	// then, if set, is run once the command is done, before the hub
	// publishes: what follows from it that is not state (the try-ons'
	// drawers started or stopped). It must not fail the command.
	then func()
	// told, if set, is a library change's telling of the listeners, which
	// is run after the command is recorded, as the house's is.
	told func()
	// register, for a library command, registers its undo items and
	// their marks: once, at its write's marking point (app.ShowChange's
	// Commit) for a show command, or just after its write otherwise. Its
	// undo items are in x.undo and x.after before the write is asked for.
	register func()
	// calChanged is a calibration command's own report that it changed
	// the session (calibrate.State.Changed).
	calChanged bool
	// check, if set, is checked at the commit with the deadline, the
	// house's locks held: a run of a timed look refuses there if the
	// schedule changed under it (schedule.go).
	check func() error
}

// errTooLate is a guard's refusal: the deadline passed before the change.
var errTooLate = errors.New("the command's deadline passed")

// errLateAtChange is the refusal a person reads for it.
var errLateAtChange = ErrorDetail{Code: "stale", Text: "That got here too late to be done, so nothing changed.",
	Fix: "Check what the lights show now, and try again."}

// errRestarted refuses a command made for an earlier start of the server.
var errRestarted = ErrorDetail{Code: "restarted", Text: "Glowstack restarted since that was sent, so it wasn't done.",
	Fix: "This is what's on now; press again to do it."}

// guard is the check a change makes at the moment it is made.
func (x *run) guard() error {
	if x.u.clock.ms() > x.deadline {
		return errTooLate
	}
	return nil
}

// inOrder reports whether a value-setting command should set object's
// value: not when a later command of the same session already did (Seq).
// The value's seq is recorded only once the command is committed.
func (x *run) inOrder(object string) bool {
	if x.s == nil || x.seq == 0 {
		return true
	}
	if last, ok := x.s.applied[object]; ok && x.seq < last {
		return false
	}
	x.set = append(x.set, object)
	return true
}

// refusal turns an error from a change into what the person reads.
func refusal(err error, code, text string) *ErrorDetail {
	if errors.Is(err, errTooLate) {
		return &errLateAtChange
	}
	return &ErrorDetail{Code: code, Text: text}
}

// commonFields are CommandRequest's fields, kept out of a command's own.
var commonFields = []string{"boot", "session", "epoch", "fresh", "seq", "id", "group", "confirm"}

// doHandler is POST /do/{command}.
func (u *ui) doHandler(w http.ResponseWriter, r *http.Request) {
	// Arrival is read first, before anything that can wait (reading the
	// body, the sessions' lock, the command lock, the house's locks), and
	// that one value is what a command with no session is judged from, to
	// the final guard at the write (F5a.3).
	arrived := u.clock.ms()
	if hold := u.hooks.arrivedAt.Load(); hold != nil {
		(*hold)(arrived)
	}
	name := r.PathValue("command")
	cmd, ok := u.commandTable[name]
	if !ok {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no command " + name + "."})
		return
	}
	// One object holds both; each part is decoded on its own, and a field
	// that is in neither is refused.
	var fields map[string]json.RawMessage
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&fields); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "The command isn't a JSON object: " + err.Error()})
		return
	}
	common := map[string]json.RawMessage{}
	for _, f := range commonFields {
		if v, ok := fields[f]; ok {
			common[f] = v
			delete(fields, f)
		}
	}
	var req CommandRequest
	args := cmd.args()
	if err := decodeStrict(common, &req); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "The command's " + err.Error()})
		return
	}
	if err := decodeStrict(fields, args); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: name + ": " + err.Error()})
		return
	}
	// What the command asks, to tell a repeat of an id from a reuse.
	canonical, _ := json.Marshal(args)
	sum := sha256.Sum256(append([]byte(name+"\x00"), canonical...))
	reply, refused := u.do(name, cmd, req, args, hex.EncodeToString(sum[:]), sourceOf(r), arrived)
	if refused != nil {
		writeRefusal(w, *refused)
		return
	}
	writeRaw(w, reply)
}

// do is the command transaction (decision F5a.11).
func (u *ui) do(name string, cmd command, req CommandRequest, args any, digest string, anon journal.By, arrived int64) ([]byte, *ErrorDetail) {
	u.lockCommands()
	defer u.commands.Unlock()

	// 1. Admit: the boot first, then the id, then the gate.
	if req.Boot != "" && req.Boot != u.boot {
		return nil, &errRestarted
	}
	x := &run{u: u, seq: req.Seq, confirm: req.Confirm}
	now := arrived
	s := u.sessions.anon
	if req.Session != "" {
		if s = u.sessions.get(req.Session); s == nil {
			return nil, &errNoSession
		}
		if req.Boot == "" {
			return nil, &ErrorDetail{Code: "bad_request", Text: "A screen's command must say which start of Glowstack it was made for (boot)."}
		}
	} else if cmd.screen {
		return nil, &ErrorDetail{Code: "needs_session", Text: name + " is about one screen's own changes, so it needs that screen's session."}
	}
	// A screen's id carries its seq ("<seq>-…"), so an id's age can't
	// change when it is sent again: an id forgotten is always too old.
	if req.Session != "" && req.ID != "" && (req.Seq == 0 || idSeq(req.ID) != req.Seq) {
		return nil, &ErrorDetail{Code: "bad_request", Text: "A screen's command id must begin with its seq (\"<seq>-…\")."}
	}
	if req.ID != "" {
		switch rec, state := u.memory.recall(s, req.ID, req.Seq); state {
		case recalled:
			if rec.digest != digest {
				return nil, &ErrorDetail{Code: "id_reused", Text: "That id was already used for a different command, so this one wasn't done.",
					Fix: "Send it with a new id."}
			}
			if !rec.final {
				// Done, but not yet confirmed: finalize it now.
				final, ok := u.finalize(rec)
				if !ok {
					return nil, &errUnconfirmed
				}
				u.memory.replace(s, req.ID, final)
				return final.reply, nil
			}
			return rec.reply, nil
		case expired:
			return nil, &ErrorDetail{Code: "expired", Text: "That command is too old to tell whether it was done, so it wasn't done again.",
				Fix: "Check what the lights show now, and press again to do it."}
		case full:
			return nil, &ErrorDetail{Code: "expired", Text: "Glowstack has kept as many command ids as it can since it started, so it can't tell whether this one ran, and it wasn't done.",
				Fix: "Send it without an id, or after Glowstack restarts."}
		}
	}
	if req.Session != "" {
		var f Freshness
		if req.Fresh != nil {
			f = *req.Fresh
		}
		_, deadline, refused := u.sessions.admit(s, req.Epoch, "", f, now)
		if refused != nil {
			return nil, refused
		}
		// Who it is, read once: a rename while it runs can't change it.
		x.s, x.by, x.group, x.deadline = s, u.sessions.byOf(s), req.Group, deadline
		x.mine = x.by
		if req.Group != "" {
			x.by.Step = req.Group
		}
	} else {
		x.by, x.deadline = anon, now+commandMaxAge.Milliseconds()
	}
	if hold := u.hooks.admitted.Load(); hold != nil {
		(*hold)(name)
	}
	// The session's state, read once (marks.go): a session evicted since
	// its admission is refused as having ended, and one that was evicted
	// and has come back starts its undo again. The commit checks that it
	// was not evicted in between.
	var life uint64
	if x.s != nil {
		l, fresh, live := u.marks.begin(x.s)
		if !live {
			return nil, &errNoSession
		}
		if fresh {
			x.s.steps = nil
		}
		life = l
	}

	// A library command, or the undo of one, writes the library and
	// reloads: not inside the house transaction. Its own guard is checked
	// just before each write.
	run, library, sched := cmd.run, cmd.library || cmd.sched, cmd.sched
	if cmd.direct != nil {
		run, library = cmd.direct, true // a calibration command
	}
	if name == "undo" {
		if step := x.s.lastStep(); step != nil && step.library {
			run, library = libraryUndo, true
		} else if step != nil && step.schedule {
			run, library, sched = scheduleUndo, true, true
		}
	}
	if library {
		x.group = ""
		if name == "looks.save" && x.s == nil && args.(*LooksSave).Item != "" {
			return nil, &ErrorDetail{Code: "needs_session", Text: "A try-on is one screen's own, so saving one of its looks needs that screen's session."}
		}
	}

	// 2 and 3. Change the house as one, committed at the deadline or not
	// at all. What is recorded afterwards is prepared inside, before the
	// commit: a failure there changes nothing. A command that may write
	// the places overlay holds off reloads and other data writes; the
	// overlay it leaves is written at the commit, in one replace that is
	// the commit's last step (decision E7.2). An undo of a library step
	// writes the library itself, under the library's own lock: it holds
	// off nothing here.
	if cmd.data && !library {
		defer u.app.LockData()()
	}
	// A schedule command, and the undo of one, holds the data gate from
	// reading the published schedule, through its file work and its
	// publication, to the registration of its undo item's mark, and lets
	// it go before anyone is told (decision 25; schedState for the order
	// of the locks). A reload needs the gate too, so it comes wholly
	// before or wholly after.
	releaseData := func() {}
	if sched {
		unlock, once := u.app.LockData(), sync.Once{}
		releaseData = func() { once.Do(unlock) }
		defer releaseData()
	}
	var out CommandReply
	var said *ErrorDetail
	var steps []*undoStep
	var unwrite func()
	// The marks the new undo list lets go of and adds, registered at the
	// commit with the house's locks held, never for a command that is
	// not committed (S10).
	var marksOff, marksOn []*itemMark
	// prepare is what is recorded afterwards, made before the commit:
	// the session's undo list, changed on a copy, its marks, and the reply.
	prepare := func() {
		if x.s != nil {
			steps = cloneSteps(x.s.steps)
			if x.after != nil {
				steps = x.after(steps)
			}
			if !x.noUndo {
				steps = u.addStep(x.mine, x.s, steps, x.group, x.undo)
			}
			out.Undo, out.UndoStep = u.stepsText(steps)
			marksOff, marksOn = changedMarks(x.s.steps, steps)
		}
		if out.IDs == nil {
			out.IDs = []string{}
		}
	}
	// The version before the change: read before the command runs, since
	// a command's listeners can have the hub publish its change before the
	// command returns (a calibration command tells them itself), and a
	// version read after it would already hold the change.
	v0 := u.hub.version()
	var err error
	notify := func() {}
	if library {
		// Its write is its commit (under the library's lock, at the
		// deadline); nothing it records can fail after it. A show
		// command registers its undo items at its write's marking point,
		// with the shows' locks still held (x.register, passed as
		// app.ShowChange.Commit), so no other change can fall between
		// its write and its marks (WP19 review 1, R3).
		registered, lost := false, false
		x.register = func() {
			if registered {
				return
			}
			registered = true
			prepare()
			lost = u.marks.commit(x.s, life, marksOff, marksOn) != nil
		}
		func() {
			defer func() {
				if p := recover(); p != nil {
					u.log.Error("a library command failed; nothing changed", "command", name, "panic", p)
					err = errFailed
				}
			}()
			out, said = run(x, args)
		}()
		if hook := u.hooks.schedWritten.Load(); sched && hook != nil && said == nil && err == nil {
			(*hook)()
		}
		if said == nil && err == nil {
			if !registered {
				x.register() // a looks command: just after its write
			}
			out.Undo, out.UndoStep = u.stepsText(steps)
			if out.IDs == nil {
				out.IDs = []string{}
			}
			// The write is made: a session evicted since it began keeps
			// no step of it (its undo starts again when it comes back),
			// and the command is still done.
			if lost {
				steps = nil
				out.Undo, out.UndoStep = nil, nil
			}
			if x.told != nil {
				notify = x.told
			}
		}
		// A schedule command's write, publication and mark are made: the
		// data gate is let go before anyone is told (decision 25).
		releaseData()
	} else {
		committed := false
		guard := func() error {
			if err := x.guard(); err != nil {
				return err
			}
			if x.check != nil {
				if err := x.check(); err != nil {
					return err
				}
			}
			if err := u.marks.commit(x.s, life, marksOff, marksOn); err != nil {
				return err
			}
			committed = true
			return nil
		}
		notify, err = u.app.Change(guard, func(h *app.House) (err error) {
			defer func() {
				if p := recover(); p != nil {
					u.log.Error("a command failed before its change was made; nothing changed", "command", name, "panic", p)
					err = errFailed
				}
			}()
			x.h = h
			out, said = run(x, args)
			if said != nil {
				return errRefused
			}
			if x.places != nil {
				h.SetPlaces(*x.places, x.guard, x.by, x.placesText, x.placesIDs, x.placesThings, joinAnd(x.placesSaid))
			}
			if x.travels != nil {
				h.SetTravels(*x.travels, x.guard, x.by, cmpOr(x.travelsText, x.placesText), x.travelsIDs, x.placesThings, joinAnd(x.placesSaid))
			}
			if hold := u.hooks.committing.Load(); hold != nil {
				(*hold)(name)
			}
			prepare()
			if x.write != nil {
				// Last in the transaction: a file outside the house (a
				// description); put back if the commit is then refused.
				back, err := x.write()
				if err != nil {
					said = &ErrorDetail{Code: "not_saved", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed."}
					return errRefused
				}
				unwrite = back
			}
			return nil
		})
		if err != nil && unwrite != nil {
			unwrite() // refused at the commit: the file is put back
		}
		switch {
		case err != nil && committed: // the stack refused after the guard: never so far
			_ = u.marks.commit(x.s, life, marksOn, marksOff)
		case err == nil && !committed: // nothing in the house changed: no guard
			if u.marks.commit(x.s, life, marksOff, marksOn) != nil {
				return nil, &errNoSession
			}
		}
	}
	switch {
	case said != nil:
		return nil, said
	case errors.Is(err, errTooLate):
		return nil, &errLateAtChange
	case errors.As(err, new(*timedRefusal)):
		var tr *timedRefusal
		errors.As(err, &tr)
		return nil, &ErrorDetail{Code: tr.code, Text: tr.text}
	case errors.Is(err, errScheduleMoved):
		return nil, &ErrorDetail{Code: "moved", Text: "The schedule changed while that went on, so it wasn't done."}
	case isPlacesErr(err):
		return nil, notSaved(err)
	case errors.Is(err, errSessionEnded):
		return nil, &errNoSession
	case errors.Is(err, errFailed):
		return nil, &ErrorDetail{Code: "failed", Text: "Something went wrong in Glowstack, so that wasn't done and nothing changed."}
	case err != nil:
		return nil, &ErrorDetail{Code: "bad_request", Text: "That can't be done: " + err.Error() + "."}
	}

	// 4. Record, from the same result, before anything else runs. The
	// house has changed: the outcome is kept first, by assignments of what
	// was prepared, so nothing that runs after (the listeners, the
	// publication) can leave the id unknown and let it run again.
	if x.s != nil {
		for _, o := range x.set {
			x.s.applied[o] = x.seq
		}
		x.s.steps = steps
	}
	if x.h != nil && cmpOr(x.h.PlacesNote(), x.h.TravelsNote()) != "" { // x.h is nil for a library or calibration command
		// Committed all the same: the reply says what is not yet safe.
		out.Text += ". It was saved, but " + cmpOr(x.h.PlacesNote(), x.h.TravelsNote()) + ", so it may not survive a power cut"
	}
	out.V = v0
	kept, _ := json.Marshal(out)
	// A library command changed the library; a try-on command, only what is
	// this screen's own (its mine topic, published with the rest).
	changed := library && x.told != nil // a library command that wrote
	if cmd.direct != nil {
		changed = x.calChanged // a calibration command says itself
	}
	if x.h != nil {
		changed = x.h.Changed()
	}
	rec := commandRecord{reply: kept, digest: digest, seq: req.Seq, out: out, before: v0, changed: changed}
	if req.ID != "" {
		u.memory.keep(s, req.ID, rec)
	}

	// Then the listeners (the history, the hub, the WLED devices), each
	// contained, and the publication, which finalizes the reply.
	u.afterCommit("told", notify)
	// What is the screen's own (its undo, its try-on's drawing, in its mine
	// topic) is marked before the hub publishes, so the reply's version
	// holds every effect of the command.
	if x.s != nil {
		u.afterCommit("mine", func() {
			u.publishUndo(x.s)
			u.hub.markMine(x.s)
		})
	}
	if x.then != nil {
		u.afterCommit("then", x.then)
	}
	if final, ok := u.finalize(rec); ok {
		if req.ID != "" {
			u.memory.replace(s, req.ID, final)
		}
		// 5. Answer.
		return final.reply, nil
	}
	return nil, &errUnconfirmed
}

// errUnconfirmed answers a command that was done but whose publication
// failed: it is recorded as done (sent again, its id finalizes it), and
// the screen is told it couldn't confirm it, never that nothing changed.
var errUnconfirmed = ErrorDetail{Code: "unconfirmed", Text: "That was done, but Glowstack couldn't confirm it to this screen.",
	Fix: "Check what the lights show now."}

// finalize publishes a done command's change and gives its reply the
// version that holds it: one past the version before it was published,
// never a state from before the command. It reports false when that
// could not be done; the record then stays provisional.
func (u *ui) finalize(rec commandRecord) (commandRecord, bool) {
	ok := u.afterCommit("published", func() {
		u.hub.mark(allTopics...) // whatever the listeners managed to mark
		// The v of the update that published it: one a screen not
		// watching health might never be sent is never awaited (E5.1).
		v := u.hub.update()
		if rec.changed && v <= rec.before {
			panic("the change was not published")
		}
		rec.out.V = v
		rec.reply, _ = json.Marshal(rec.out)
		rec.final = true
	})
	return rec, ok && rec.final
}

// errFailed is a command that panicked before its change was made.
var errFailed = errors.New("the command failed")

// afterCommit runs one stage after a command's change was made, so that a
// failure in it is logged and does not stop the stages after it: the
// command is done, and its id must be recorded as done. hooks.failAfterCommit
// (tests) fails a stage on purpose.
func (u *ui) afterCommit(stage string, fn func()) (ok bool) {
	defer func() {
		if p := recover(); p != nil {
			u.log.Error("a command was done, then failed while it was told or published; it is recorded as done", "stage", stage, "panic", p)
			ok = false
		}
	}()
	if fail := u.hooks.failAfterCommit.Load(); fail != nil {
		(*fail)(stage)
	}
	fn()
	return true
}

// idSeq is the seq a screen's command id begins with, or 0.
func idSeq(id string) uint64 {
	head, _, ok := strings.Cut(id, "-")
	if !ok {
		return 0
	}
	n, err := strconv.ParseUint(head, 10, 64)
	if err != nil {
		return 0
	}
	return n
}

// errRefused stops a house transaction whose command refused.
var errRefused = errors.New("refused")

// lockCommands takes the command lock, telling hooks.commandsContended
// first when it must wait.
func (u *ui) lockCommands() {
	if u.commands.TryLock() {
		return
	}
	if f := u.hooks.commandsContended.Load(); f != nil {
		(*f)()
	}
	u.commands.Lock()
}

// hooks are a ui's test hooks: set only by tests, each on its own ui, so
// tests that set them can run side by side. admitted, committing and
// failAfterCommit run inside a command and may hold it there, as a slow
// server would; the others only take note, and must not block or call
// back into the ui (commandsContended runs before its caller waits for
// the command lock, and detached as a socket ends).
type hooks struct {
	// arrivedAt is told each command's arrival as soon as it is read.
	arrivedAt atomic.Pointer[func(ms int64)]
	// admitted and committing are told of each command after the gate
	// let it through, and inside its transaction just before the commit:
	// a test holds a command there, as a slow server would.
	admitted, committing atomic.Pointer[func(command string)]
	// schedWriting is told when a schedule command is about to write,
	// before it reads what it compares the file with: a test lands a
	// reload there.
	schedWriting atomic.Pointer[func()]
	// schedWritten is told when a schedule command has written, before
	// its undo item's mark is registered: a test lands a reload there.
	schedWritten atomic.Pointer[func()]
	// schedReading is told when schedule.json is about to be read (at a
	// reload): a test holds the read there.
	schedReading atomic.Pointer[func()]
	// detached is told of each session whose socket has ended, once the
	// session is let go of it.
	detached atomic.Pointer[func(session string)]
	// commandsContended is told each time a command finds the command
	// lock held and waits for it.
	commandsContended atomic.Pointer[func()]
	// afterShowWrite and beforeShowUndoWrite are called the moment after
	// a show command's write returns, and the moment before an undo of a
	// show change asks for its write: a test makes a reload there, as
	// another source would (WP19 review 1, R3).
	afterShowWrite, beforeShowUndoWrite atomic.Pointer[func()]
	// beforeShowWrite is called as a show command asks for its write,
	// before any lock: a test changes the show there (WP19 review 2, M2).
	beforeShowWrite atomic.Pointer[func()]
	// noKeepAlive, when set, leaves a socket opened after it with no
	// keep-alive: a test on a manual clock it moves in steps, which would
	// expire pings whose pongs are still on the network (rigOptions).
	noKeepAlive atomic.Bool
	// pinging is told when the keep-alive has armed a ping's deadline and
	// is about to send it; pinged, when the ping has its answer or none.
	pinging atomic.Pointer[func()]
	pinged  atomic.Pointer[func(err error)]
	// failAfterCommit is called at each stage after the commit, and may
	// panic there.
	failAfterCommit atomic.Pointer[func(stage string)]
	// drawn is told of each try-on frame after it is drawn and before it
	// is published; published, after, whether it was.
	drawn     atomic.Pointer[func()]
	published atomic.Pointer[func(ok bool)]
	// putBackByPosition brings back R14: each look put back by its
	// position at the take-off, not by its key.
	putBackByPosition atomic.Bool
}

// isPlacesErr reports whether a change was refused at the overlay's write.
func isPlacesErr(err error) bool {
	return errors.Is(err, app.ErrPlacesChanged) || errors.Is(err, app.ErrPlacesUnreadable) ||
		errors.Is(err, app.ErrPlacesShadow) || errors.Is(err, app.ErrPlacesWrite) ||
		errors.Is(err, app.ErrTravelsChanged) || errors.Is(err, app.ErrTravelsUnreadable) ||
		errors.Is(err, app.ErrTravelsWrite) || errors.Is(err, app.ErrTravelFit)
}

// notSaved is the refusal for an overlay write that was not made.
func notSaved(err error) *ErrorDetail {
	if errors.Is(err, errTooLate) {
		return &errLateAtChange
	}
	e := &ErrorDetail{Code: "not_saved", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed."}
	switch {
	case errors.Is(err, app.ErrPlacesChanged):
		e.Code, e.Fix = "places_changed", "Reload the config to read places.yaml again, then try again."
	case errors.Is(err, app.ErrPlacesUnreadable):
		e.Code, e.Fix = "places_unreadable", "Fix places.yaml in the data folder, then reload the config."
	case errors.Is(err, app.ErrPlacesShadow):
		e.Code = "id_taken"
	case errors.Is(err, app.ErrTravelsChanged):
		e.Code, e.Fix = "travels_changed", "Reload the config to read mappings.saved.yaml again, then try again."
	case errors.Is(err, app.ErrTravelsUnreadable):
		e.Code, e.Fix = "travels_unreadable", "Fix mappings.saved.yaml in the data folder, then reload the config."
	case errors.Is(err, app.ErrTravelFit):
		e.Code = "doesnt_fit"
	}
	return e
}

// decodeStrict decodes fields into v, refusing a field v has none for.
func decodeStrict(fields map[string]json.RawMessage, v any) error {
	b, _ := json.Marshal(fields)
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	return d.Decode(v)
}

// sourceOf is who sends a command with no session: the command line when
// it says it is glowctl, the API otherwise (as /api/v1 records it).
func sourceOf(r *http.Request) journal.By {
	if strings.HasPrefix(r.UserAgent(), journal.CLIUserAgent) {
		return journal.CLI
	}
	return journal.API
}

// writeRefusal answers a command that changed nothing. A refusal is
// routine, so it is not logged.
func writeRefusal(w http.ResponseWriter, e ErrorDetail) {
	status := http.StatusConflict
	switch e.Code {
	case "no_session", "not_found":
		status = http.StatusNotFound
	case "bad_request", "needs_session":
		status = http.StatusBadRequest
	case "unconfirmed":
		// Done, not confirmed: a 5xx, which the client takes as
		// "couldn't confirm".
		status = http.StatusServiceUnavailable
	}
	writeError(w, status, e)
}

func writeRaw(w http.ResponseWriter, b []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(b)
	_, _ = w.Write([]byte("\n"))
}
