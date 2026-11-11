// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// The commands: POST /api/ui/v1/do/{command} (plan 3.2, "Commands"; the
// rule in decision F3b.10). Each request is the command's own fields and
// CommandRequest's, in one object. The steps, in order:
//
//  1. The gate. A command with a session passes sessions.begin: its id
//     answers with the first reply if it already took effect; it is
//     refused if its socket is gone or its stamp is late; and it holds
//     its id while it runs. A command with none passes beginAnon. Either
//     way it gets a deadline on the hub's clock.
//  2. It runs, and every change it makes to the stack or the dimmers is
//     guarded: the deadline is checked again with that lock held, at the
//     moment the change is made, after any wait for the lock. If it has
//     passed nothing changes and the reply says so. Nothing is queued.
//  3. If it took effect, the hub publishes (hub.update) before the reply,
//     so the reply's v is one the screen will receive; the reply is
//     remembered under its id, and what undoes it is added to the
//     session's undo (undo.go). A refusal is never remembered, so "Try
//     again", with the same id and a new stamp, can still do it.
//
// Nothing here retries, and nothing here writes to a controller.

// command is one command: its fields, and what it does.
type command struct {
	// args returns a new value of the command's own fields to decode into.
	args func() any
	// run does it. It returns the reply (without V and Undo, which the
	// handler fills in) or a refusal.
	run func(x *run, args any) (CommandReply, *ErrorDetail)
	// screen is set for commands that need a session: undo, and the ones
	// about this screen's own try-on.
	screen bool
}

// commandTable is every command by name; set in init, since the commands
// refer to the table's own handler.
var commandTable map[string]command

func init() {
	commandTable = map[string]command{
		"look.change":     {args: func() any { return &LookChange{} }, run: lookChange},
		"look.take_off":   {args: func() any { return &LookTakeOff{} }, run: lookTakeOff},
		"quick_light":     {args: func() any { return &QuickLight{} }, run: quickLight},
		"dimmer.set":      {args: func() any { return &DimmerSet{} }, run: dimmerSet},
		"dimmer.raise":    {args: func() any { return &DimmerRaise{} }, run: dimmerRaise},
		"undo":            {args: func() any { return &struct{}{} }, run: undoRun, screen: true},
		"conflict.settle": {args: func() any { return &ConflictSettle{} }, run: conflictSettle, screen: true},
	}
}

// run is one command running: who it is for, its deadline, and the undo
// it builds up.
type run struct {
	u        *ui
	s        *session // nil without a session
	by       journal.By
	seq      uint64
	group    string
	confirm  bool
	deadline int64 // on the hub's clock (serverClock.ms)
	// undo is what takes back each change it made, in the order made.
	undo []undoItem
	// noUndo is set by a command whose changes are not to be undone (undo
	// itself).
	noUndo bool
}

// errTooLate is a guard's refusal: the deadline passed before the change.
var errTooLate = errors.New("the command's deadline passed")

// errLateAtChange is the refusal a person reads for it.
var errLateAtChange = ErrorDetail{Code: "stale", Text: "That got here too late to be done, so nothing changed.",
	Fix: "Check what the lights show now, and try again."}

// guard is the check every change makes at the moment it is made.
func (x *run) guard() error {
	if x.u.clock.ms() > x.deadline {
		return errTooLate
	}
	return nil
}

// stack is the house stack's changes, guarded by the deadline.
func (x *run) stack() stack.Guarded { return x.u.app.Stack.Guarded(x.guard) }

// inOrder reports whether a value-setting command should set object's
// value: not when a later command of the same session already did (Seq).
// Without a session there is no order to keep.
func (x *run) inOrder(object string) bool {
	if x.s == nil || x.seq == 0 {
		return true
	}
	return x.u.sessions.inOrder(x.s, object, x.seq)
}

// refusal turns an error from a change into what the person reads: a late
// change as stale, anything else as the command's own refusal, code.
func refusal(err error, code, text string) *ErrorDetail {
	if errors.Is(err, errTooLate) {
		return &errLateAtChange
	}
	return &ErrorDetail{Code: code, Text: text}
}

// commonFields are CommandRequest's fields, kept out of a command's own.
var commonFields = []string{"session", "epoch", "fresh", "seq", "id", "group", "confirm"}

// doHandler is POST /do/{command}.
func (u *ui) doHandler(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("command")
	cmd, ok := commandTable[name]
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

	x := &run{u: u, seq: req.Seq, confirm: req.Confirm}
	var held *session
	var reply []byte
	var refused *ErrorDetail
	now := u.clock.ms()
	if req.Session != "" {
		s := u.sessions.get(req.Session)
		if s == nil {
			writeError(w, http.StatusNotFound, errNoSession)
			return
		}
		var f Freshness
		if req.Fresh != nil {
			f = *req.Fresh
		}
		reply, x.deadline, refused = u.sessions.begin(s, req.Epoch, req.ID, f, now)
		x.s, x.by, x.group, held = s, s.by(), req.Group, s
		if req.Group != "" {
			x.by.Step = req.Group
		}
	} else {
		if cmd.screen {
			writeError(w, http.StatusBadRequest, ErrorDetail{Code: "needs_session", Text: name + " is about one screen's own changes, so it needs that screen's session."})
			return
		}
		reply, x.deadline, refused = u.sessions.beginAnon(req.ID, now)
		x.by, held = sourceOf(r), u.sessions.anon
	}
	switch {
	case refused != nil:
		writeRefusal(w, *refused)
		return
	case reply != nil:
		writeRaw(w, reply)
		return
	}
	// The id is let go before the reply is written, so the person's "Try
	// again" after a reply is never refused as busy; and if run panics.
	finished := false
	finish := func(reply []byte) {
		if !finished {
			finished = true
			u.sessions.finish(held, req.ID, reply)
		}
	}
	defer finish(nil)

	if hold := admitted.Load(); hold != nil {
		(*hold)(name)
	}
	out, refused := cmd.run(x, args)
	if refused != nil {
		finish(nil)
		writeRefusal(w, *refused)
		return
	}
	// It took effect: publish first, so the reply's v is one the hub has
	// sent (or is sending) to every screen, this one included.
	u.hub.update()
	out.V = u.hub.version()
	if out.IDs == nil {
		out.IDs = []string{}
	}
	if x.s != nil {
		if !x.noUndo {
			u.sessions.addStep(x.s, req.Group, x.undo)
		}
		out.Undo = u.undoText(x.s)
	}
	kept, _ := json.Marshal(out)
	finish(kept)
	writeRaw(w, kept)
}

// admitted, when set (tests), is told of each command after the gate let
// it through and before it runs: a test holds a command there, as a slow
// server would.
var admitted atomic.Pointer[func(command string)]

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
