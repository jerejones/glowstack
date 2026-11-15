// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// The commands: POST /api/ui/v1/do/{command} (plan 3.2, "Commands"). A
// command is one transaction (decision F5a.11 in docs/architecture.md):
// ui.do holds its session's lock, and for every command but a private one
// the command lock too, from the first step to the last (E-private).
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
	// private is set for the commands that change only this session's own
	// state (its try-on, its show drafts, its rehearsal), never the house
	// (package E-private): they run outside the house transaction and
	// outside the command lock, under their session's own lock, on one
	// reading of the house taken at their start (run.house). Each is
	// screen too.
	private bool
	// ends is set for cal.stop, the one command that ends Calibrate's
	// light (WP17 review 2, M2): it takes neither the session's command
	// lock nor the shared one, which a calibration save holds through its
	// disk write, so the light ends at once whatever is being saved. It is
	// admitted, remembered by id and answered as every command is (doEnd).
	ends bool
	// kept is set for commands that write a file the app keeps (the
	// library, shows, places, descriptions): they run outside the house
	// transaction, with the data gate held (app.LockData) from their first
	// read to their last mark, and do no house work (the build's decision
	// 25). The undo of a step of theirs runs the same way.
	kept bool
	// places is set for the commands whose undo items are values of the
	// places overlay (place.*, controller.mark_off): their steps are
	// places steps, which never share a group with any other kind.
	places bool
	// sched is set for the schedule's commands (schedule.go), which write
	// schedule.json: kept commands whose steps are schedule steps.
	sched bool
	// direct, set instead of run, is a command on the calibration session
	// (calibration.go): it writes anchors.yaml and reloads itself, taking
	// the data gate there, so it runs outside the house transaction as a
	// library command does, and checks the deadline itself (x.guard) just
	// before it changes anything and at its write.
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
		"undo":                {args: func() any { return &Undo{} }, run: undoRun, screen: true},
		"redo":                {args: func() any { return &Redo{} }, run: undoRun, screen: true},
		"conflict.settle":     {args: func() any { return &ConflictSettle{} }, run: conflictSettle, screen: true},
		"looks.describe":      {args: func() any { return &LooksDescribe{} }, run: lookDescribe, kept: true},
		"tryon.start":         {args: func() any { return &TryOnLookSet{} }, run: tryOnStart, screen: true, private: true},
		"tryon.add":           {args: func() any { return &TryOnLookSet{} }, run: tryOnAdd, screen: true, private: true},
		"tryon.change":        {args: func() any { return &TryOnChange{} }, run: tryOnChange, screen: true, private: true},
		"tryon.drop":          {args: func() any { return &TryOnItem{} }, run: tryOnDrop, screen: true, private: true},
		"tryon.clear":         {args: func() any { return &struct{}{} }, run: tryOnClear, screen: true, private: true},
		"tryon.put_on":        {args: func() any { return &TryOnPutOn{} }, run: tryOnPutOn, screen: true},
		"tryon.bar":           {args: func() any { return &TryOnBar{} }, run: tryOnBar, screen: true, private: true},
		"looks.save":          {args: func() any { return &LooksSave{} }, run: looksSave, kept: true},
		"looks.rename":        {args: func() any { return &LooksRename{} }, run: looksRename, kept: true},
		"looks.duplicate":     {args: func() any { return &LooksDuplicate{} }, run: looksDuplicate, kept: true},
		"looks.delete":        {args: func() any { return &LookID{} }, run: looksDelete, kept: true},
		"looks.favorite":      {args: func() any { return &LooksFavorite{} }, run: looksFavorite, kept: true},
		"looks.restore":       {args: func() any { return &LookID{} }, run: looksRestore, kept: true},
		"place.rename":        {args: func() any { return &PlaceRename{} }, run: placeRename, kept: true, places: true},
		"place.also":          {args: func() any { return &PlaceAlso{} }, run: placeAlso, kept: true, places: true},
		"place.move":          {args: func() any { return &PlaceMove{} }, run: placeMove, kept: true, places: true},
		"place.group":         {args: func() any { return &PlaceGroupSet{} }, run: placeGroup, kept: true, places: true},
		"place.ungroup":       {args: func() any { return &PlaceUngroup{} }, run: placeUngroup, kept: true, places: true},
		"controller.mark_off": {args: func() any { return &ControllerMarkOff{} }, run: controllerMarkOff, kept: true, places: true},
		"travel.save":         {args: func() any { return &TravelSave{} }, run: travelSave, kept: true, places: true},
		"travel.rename":       {args: func() any { return &TravelRename{} }, run: travelRename, kept: true, places: true},
		"travel.delete":       {args: func() any { return &TravelID{} }, run: travelDelete, kept: true, places: true},
		"travel.restore":      {args: func() any { return &TravelID{} }, run: travelRestore, kept: true, places: true},
		"travel.duplicate":    {args: func() any { return &TravelDuplicate{} }, run: travelDuplicate, kept: true, places: true},
		"travel.move":         {args: func() any { return &TravelMove{} }, run: travelMove, kept: true, places: true},
		"travel.draft":        {args: func() any { return &TravelDraft{} }, run: travelDraft, screen: true, private: true},
		"travel.discard":      {args: func() any { return &TravelDiscard{} }, run: travelDiscard, screen: true, private: true},
		"show.set":            {args: func() any { return &ShowSet{} }, run: showSet, screen: true, private: true},
		"show.cue.add":        {args: func() any { return &ShowCueAdd{} }, run: showCueAdd, screen: true, private: true},
		"show.cue.change":     {args: func() any { return &ShowCueChange{} }, run: showCueChange, screen: true, private: true},
		"show.cue.move":       {args: func() any { return &ShowCueMove{} }, run: showCueMove, screen: true, private: true},
		"show.cue.remove":     {args: func() any { return &ShowPart{} }, run: showPartRemove, screen: true, private: true},
		"show.act.add":        {args: func() any { return &ShowActAdd{} }, run: showActAdd, screen: true, private: true},
		"show.act.change":     {args: func() any { return &ShowActChange{} }, run: showActChange, screen: true, private: true},
		"show.act.remove":     {args: func() any { return &ShowPart{} }, run: showPartRemove, screen: true, private: true},
		"show.undo":           {args: func() any { return &ShowUndo{} }, run: showUndo, screen: true, private: true},
		"show.redo":           {args: func() any { return &ShowRedo{} }, run: showRedo, screen: true, private: true},
		"show.discard":        {args: func() any { return &ShowDiscard{} }, run: showDiscard, screen: true, private: true},
		"show.save":           {args: func() any { return &ShowSave{} }, run: showSave, screen: true, kept: true},
		"show.restore":        {args: func() any { return &ShowID{} }, run: showRestore, kept: true},
		"show.delete":         {args: func() any { return &ShowID{} }, run: showDelete, kept: true},
		"show.put_on":         {args: func() any { return &ShowPutOn{} }, run: showPutOn},
		"rehearse":            {args: func() any { return &Rehearse{} }, run: rehearse, screen: true, private: true},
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
	// since is a Start's light generation, read as it entered (do).
	since uint64
	// fence, when set, is checked with the deadline at the point of
	// change: an ending command's session still the one it was admitted
	// in (doEnd).
	fence func() error
	// mine is the screen as this command found it, for telling its own
	// changes from another's.
	mine journal.By
	// h is the house transaction the command reads and changes; nil for a
	// command outside it.
	h *app.House
	// held is the data gate, for a command that writes a kept file.
	held app.Held
	// set are the values it set, recorded with its seq after the commit.
	set []string
	// undo is what takes back each change it made, in the order made.
	undo []undoItem
	// after, if set, changes the session's undo steps, for undo and
	// conflict.settle; it is run on a copy, before the commit.
	after func([]*undoStep) []*undoStep
	// noUndo is set by a command whose changes are not to be undone.
	noUndo bool
	// places, when set, is the places overlay this command leaves (E7,
	// and E5's marks, which it holds), with its sentence and the ids it
	// names: written once the command has run (keepPlaces), as one file,
	// or not at all.
	places     *config.Places
	placesText string
	placesIDs  []string
	// placesThings and placesSaid are what staging the overlay changed,
	// for the watch (touches).
	placesThings []string
	placesSaid   []string
	// savedNote is what could not be done once a kept file the command
	// wrote was replaced (keeping the previous file, syncing the folder):
	// the change stands, and the reply says so.
	savedNote string
	// kept are the changes beyond the house (a try-on) that a command
	// outside the house transaction makes with its write, at its marking
	// point, or not at all (stage).
	kept []func()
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
	// did is what a command that registers inside its write did, without
	// who: the words its step keeps (undoStep.did), set before its write,
	// since its reply is made only after (E-redo review 1, S1). A
	// command registered after it returns needs none: its reply's text is
	// used.
	did string
	// register, for a command outside the house, registers its undo items
	// and their marks: once, at its write's marking point (the Commit of
	// app.ShowChange, app.LibraryChange or app.PlacesWrite), with the data
	// gate held, or just after it ran when it wrote nothing.
	register func()
	// calChanged is a calibration command's own report that it changed
	// the session (calibrate.State.Changed).
	calChanged bool
	// priv is set for a private command (E-private): x.h is nil, what it
	// stages is in alsos, and snap is the reading of the house it runs on.
	priv  bool
	alsos []func()
	snap  []stack.Layer
	// libRead, when set, is the library (the published config) a private
	// command's staged state was checked on: it is committed only while
	// that is still the config there is, with no config published
	// between the check and the commit (App.WhileConfig), and otherwise
	// refused, recording nothing (WP E-show review 1, M1). at is the view
	// the commit holds, for what it stages to read (view).
	libRead *config.Config
	at      *app.View
	// redoing is set for redo (decision 33): the step it applies is the
	// newest of the session's redo list (run.target). redoAfter changes
	// that list, as after the undo list; pushUndo and pushRedo, when set,
	// are the step an undo or a redo made of what it replaced (inverse),
	// put on the undo list or the redo list at the commit.
	redoing            bool
	redoAfter          func([]*undoStep) []*undoStep
	pushUndo, pushRedo *undoStep
	// renamed is a cue a show command renames (its show, old and new
	// names), for the anchors of the session's rehearsal (show.go).
	renamed *[3]string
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
	if x.fence != nil {
		return x.fence()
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

// errLibraryMoved refuses a private command at its commit: the library
// it was checked on was published again since (run.libRead).
var errLibraryMoved = errors.New("the library changed while the command went on")

// view is the house's view a staged change reads at the commit: the one
// the commit holds (run.at), else the current one.
func (x *run) view() app.View {
	if x.at != nil {
		return *x.at
	}
	return x.u.app.Current()
}

// mark records this command's seq as a mark on object, committed with
// the command as inOrder's values are: a try-on discarded, put on or
// replaced (object "tryon"), or one of its items dropped ("tryon/<item>").
// A mark only rises; it refuses nothing. Every change in the edit form
// (tryon.change {edit}) reads it (below), whether it would make the edit
// or change one there, so a change pressed before the mark's command and
// arriving after it makes nothing and applies nothing (decision 28); the
// item form, the phone's, reads none.
func (x *run) mark(object string) {
	if x.s == nil || x.seq == 0 {
		return
	}
	if last, ok := x.s.applied[object]; ok && x.seq <= last {
		return
	}
	x.set = append(x.set, object)
}

// below reports whether this command was pressed before object's mark.
func (x *run) below(object string) bool {
	if x.s == nil || x.seq == 0 {
		return false
	}
	last, ok := x.s.applied[object]
	return ok && x.seq < last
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
	reply, refused := u.do(r.Context(), name, cmd, req, args, hex.EncodeToString(sum[:]), sourceOf(r), arrived)
	if refused != nil {
		writeRefusal(w, *refused)
		return
	}
	writeRaw(w, reply)
}

// do is the command transaction (decision F5a.11).
func (u *ui) do(ctx context.Context, name string, cmd command, req CommandRequest, args any, digest string, anon journal.By, arrived int64) ([]byte, *ErrorDetail) {
	if cmd.ends {
		return u.doEnd(ctx, cmd, req, args, digest, anon, arrived)
	}
	// A Start reads the light's generation as it enters, before it can wait
	// for a lock or anything else (WP17 review 4, M1): a Stop answered
	// before it lights refuses it, whether or not it names a revision.
	var since uint64
	if name == "cal.start" {
		since = u.cal.Ended()
	}
	// Every command of a session takes that session's lock first
	// (session.cmd); a private command takes it alone, every other then
	// takes the command lock (E-private). So two commands of one session
	// never run at once; a private command never waits on another
	// session's commands or makes them wait; and a command waiting for its
	// session's private command holds nothing anyone else needs.
	priv := cmd.private && req.Session != ""
	if req.Session != "" {
		if s := u.sessions.get(req.Session); s != nil {
			u.lockSession(s)
			defer s.cmd.Unlock()
			if req.Seq > 0 {
				s.doing.Store(req.Seq) // the marking point lists its writes with it (Touch.Seq)
				defer s.doing.Store(0)
			}
		} else if priv {
			return nil, &errNoSession
		}
	}
	if !priv {
		u.lockCommands()
		defer u.commands.Unlock()
	}

	// 1. Admit: the boot first, then the id, then the gate.
	if req.Boot != "" && req.Boot != u.boot {
		return nil, &errRestarted
	}
	x := &run{u: u, seq: req.Seq, confirm: req.Confirm, priv: priv, since: since}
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
	if req.Session != "" && req.Seq > 0 {
		// Before anything can refuse it: a seq brought is taken, so the
		// session's next socket is told a floor at or above it (attach).
		u.sessions.took(s, req.Seq)
	}
	if req.ID != "" {
		rec, state, release := u.takeID(ctx, s, req.ID, req.Seq, digest)
		defer release() // once its record is kept and published, or it is refused
		switch state {
		case pending:
			return nil, &errPending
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
			x.s.steps, x.s.redos = nil, nil
		}
		life = l
	}

	// A command that writes a kept file, or the undo of a step of one,
	// runs outside the house transaction, with the data gate held (the
	// build's decision 25): it reads what was last published, decides,
	// writes, publishes and registers its marks, all under the gate, and
	// takes no house lock. A calibration command writes its own file
	// outside the house too, taking the gate there.
	run, gated, kind := cmd.run, cmd.kept || cmd.sched, stepOfHouse
	switch {
	case cmd.places:
		kind = stepOfPlaces
	case cmd.sched:
		kind = stepOfSchedule
	case cmd.kept:
		kind = stepOfLibrary
	}
	outside := gated
	if cmd.direct != nil {
		run, outside = cmd.direct, true // a calibration command
	}
	if name == "redo" {
		x.redoing = true
	}
	if name == "undo" || name == "redo" {
		if step := x.target(); step != nil && step.kind != stepOfHouse {
			run, gated, outside, kind = libraryUndo, true, true, step.kind
			switch step.kind {
			case stepOfPlaces:
				run = placesUndo
			case stepOfSchedule:
				run = scheduleUndo
			}
		}
	}
	if outside && kind != stepOfPlaces {
		x.group = ""
		if name == "looks.save" && x.s == nil && args.(*LooksSave).Item != "" {
			return nil, &ErrorDetail{Code: "needs_session", Text: "A try-on is one screen's own, so saving one of its looks needs that screen's session."}
		}
	}
	// The gate is let go of once the command's change and its marks are
	// made, before the history and the screens are told.
	unlockData := func() {}
	if gated {
		held, unlock := u.app.LockData()
		x.held = held
		done := false
		unlockData = func() {
			if !done {
				done = true
				unlock()
			}
		}
		defer unlockData()
	}

	// 2 and 3. Change the house as one, committed at the deadline or not
	// at all. What is recorded afterwards is prepared inside, before the
	// commit: a failure there changes nothing.
	var out CommandReply
	var said *ErrorDetail
	var steps, redos []*undoStep
	// The marks the new undo list lets go of and adds, registered at the
	// commit with the house's locks held, never for a command that is
	// not committed (S10).
	var marksOff, marksOn []*itemMark
	// prepare is what is recorded afterwards, made before the commit:
	// the session's undo list, changed on a copy, its marks, and the reply.
	prepare := func() {
		if x.s != nil {
			steps, redos = cloneSteps(x.s.steps), cloneSteps(x.s.redos)
			if x.after != nil {
				steps = x.after(steps)
			}
			if x.redoAfter != nil {
				redos = x.redoAfter(redos)
			}
			if !x.noUndo && len(x.undo) > 0 {
				did := x.did
				if did == "" {
					did = didText(x.mine, out.Text)
				}
				steps = u.addStep(x.mine, x.s, steps, x.group, x.undo, did)
				redos = nil // a change of its own: nothing left to redo (decision 33)
				if x.group != "" {
					x.keepStepLit(steps[len(steps)-1]) // decision 36, item 7
				}
			}
			if x.pushUndo != nil {
				steps = u.pushStep(x.mine, x.s, steps, x.pushUndo)
			}
			if x.pushRedo != nil {
				redos = u.pushStep(x.mine, x.s, redos, x.pushRedo)
			}
			out.Undo, out.UndoStep = u.stepsText(steps)
			out.Redo, out.RedoStep = u.redoText(redos)
			out.UndoLabel, out.UndoFull = u.labelsOf(steps, sideDone)
			out.RedoLabel, out.RedoFull = u.labelsOf(redos, sideToRedo)
			marksOff, marksOn = changedMarks(append(slices.Clone(x.s.steps), x.s.redos...), append(slices.Clone(steps), redos...))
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
	if outside {
		// Its write is its commit (under the data gate, at the deadline);
		// nothing it records can fail after it. It registers its undo
		// items at its write's marking point, with the gate still held
		// (x.register, passed as the write's Commit), so no other change
		// can fall between its write and its marks (WP19 review 1, R3).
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
					u.log.Error("a command failed; nothing changed", "command", name, "panic", p)
					err = errFailed
				}
			}()
			out, said = run(x, args)
			if said == nil && kind == stepOfPlaces {
				if said = x.groupClash(kind); said == nil && (x.places != nil || x.travels != nil) {
					if hold := u.hooks.committing.Load(); hold != nil {
						(*hold)(name)
					}
					said = u.keepPlaces(x)
				}
			}
		}()
		if said == nil && err == nil {
			if !registered {
				for _, fn := range x.kept {
					fn()
				}
				x.register() // it wrote nothing: just after it ran
			}
			out.Undo, out.UndoStep = u.stepsText(steps)
			out.Redo, out.RedoStep = u.redoText(redos)
			out.UndoLabel, out.UndoFull = u.labelsOf(steps, sideDone)
			out.RedoLabel, out.RedoFull = u.labelsOf(redos, sideToRedo)
			if out.IDs == nil {
				out.IDs = []string{}
			}
			// The write is made: a session evicted since it began keeps
			// no step of it (its undo starts again when it comes back),
			// and the command is still done.
			if lost {
				steps, redos = nil, nil
				out.Undo, out.UndoStep, out.Redo, out.RedoStep = nil, nil, nil, nil
				out.UndoLabel, out.UndoFull, out.RedoLabel, out.RedoFull = nil, nil, nil, nil
			}
			if x.told != nil {
				notify = x.told
			}
		}
	} else if priv {
		// A private command (E-private): no house transaction and no house
		// lock. It runs on one reading of the house (run.house), stages
		// its changes (run.also), and is committed here: the deadline and
		// the session's life checked, then what it staged put in place,
		// all under its session's lock. Nothing it computes holds anything
		// the frame loop or another session's command needs.
		x.house()
		func() {
			defer func() {
				if p := recover(); p != nil {
					u.log.Error("a command failed before its change was made; nothing changed", "command", name, "panic", p)
					err = errFailed
				}
			}()
			out, said = run(x, args)
			if said != nil {
				return
			}
			if hold := u.hooks.committing.Load(); hold != nil {
				(*hold)(name)
			}
			prepare()
			if len(x.alsos) > 0 {
				if err = x.guard(); err != nil {
					return
				}
			}
			commit := func() {
				if err = u.marks.commit(x.s, life, marksOff, marksOn); err != nil {
					return
				}
				for _, fn := range x.alsos {
					fn()
				}
			}
			if x.libRead == nil {
				commit()
			} else if !u.app.WhileConfig(x.libRead, func(v app.View) { x.at = &v; commit() }) {
				err = errLibraryMoved
			}
		}()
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
			if said == nil {
				said = x.groupClash(kind)
			}
			if said != nil {
				return errRefused
			}
			if hold := u.hooks.committing.Load(); hold != nil {
				(*hold)(name)
			}
			prepare()
			return nil
		})
		switch {
		case err != nil && committed: // the stack refused after the guard: never so far
			_ = u.marks.commit(x.s, life, marksOn, marksOff)
		case err == nil && !committed: // nothing in the house changed: no guard
			if u.marks.commit(x.s, life, marksOff, marksOn) != nil {
				return nil, &errNoSession
			}
		}
	}
	unlockData()
	switch {
	case said != nil:
		return nil, said
	case errors.Is(err, errTooLate):
		return nil, &errLateAtChange
	case errors.As(err, new(*timedRefusal)):
		var tr *timedRefusal
		errors.As(err, &tr)
		return nil, &ErrorDetail{Code: tr.code, Text: tr.text}
	case errors.Is(err, errLibraryMoved):
		return nil, &ErrorDetail{Code: "changed", Text: "The library changed meanwhile, so that wasn't done.",
			Fix: "Look at it again, and press again if you still want it."}
	case errors.Is(err, errScheduleMoved):
		return nil, &ErrorDetail{Code: "moved", Text: "The schedule changed while that went on, so it wasn't done."}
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
		x.s.steps, x.s.redos = steps, redos
	}
	if x.savedNote != "" {
		// Committed all the same: the reply says what is not yet safe.
		out.Text += ". It was saved, but " + x.savedNote + ", so it may not survive a power cut"
	}
	out.V = v0
	kept, _ := json.Marshal(out)
	// A library command changed the library; a try-on command, only what is
	// this screen's own (its mine topic, published with the rest).
	changed := outside && x.told != nil // a command outside the house that wrote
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

// doEnd is the transaction of a command that ends Calibrate's light
// (cal.stop; WP17 review 2, M2). It is admitted as every command is (the
// boot, the session, the id and its memory, the epoch and freshness, the
// deadline) and answered as one (its record kept, its reply naming the
// version that published it), but it takes no command lock: the session's
// and the shared one are held by a calibration save through its disk write,
// and ending the light never waits on a disk (decision 25; the session's
// own Stop takes only its memory lock). What it changes is the calibration
// session's alone: no undo step, no mark, nothing of the house's
// transaction. Two of a session's ends may run at once; the session
// orders them, and the second finds nothing to stop.
func (u *ui) doEnd(ctx context.Context, cmd command, req CommandRequest, args any, digest string, anon journal.By, arrived int64) ([]byte, *ErrorDetail) {
	if req.Boot != "" && req.Boot != u.boot {
		return nil, &errRestarted
	}
	x := &run{u: u, seq: req.Seq, confirm: req.Confirm}
	s := u.sessions.anon
	if req.Session != "" {
		if s = u.sessions.get(req.Session); s == nil {
			return nil, &errNoSession
		}
		if req.Boot == "" {
			return nil, &ErrorDetail{Code: "bad_request", Text: "A screen's command must say which start of Glowstack it was made for (boot)."}
		}
		if req.ID != "" && (req.Seq == 0 || idSeq(req.ID) != req.Seq) {
			return nil, &ErrorDetail{Code: "bad_request", Text: "A screen's command id must begin with its seq (\"<seq>-…\")."}
		}
		if req.Seq > 0 {
			u.sessions.took(s, req.Seq)
		}
	}
	if req.ID != "" {
		rec, state, release := u.takeID(ctx, s, req.ID, req.Seq, digest)
		defer release() // once its record is kept and published, or it is refused
		switch state {
		case pending:
			return nil, &errPending
		case recalled:
			if rec.digest != digest {
				return nil, &ErrorDetail{Code: "id_reused", Text: "That id was already used for a different command, so this one wasn't done.",
					Fix: "Send it with a new id."}
			}
			if !rec.final {
				final, ok := u.finalize(rec)
				if !ok {
					return nil, &errUnconfirmed
				}
				u.memory.replace(s, req.ID, final)
				return final.reply, nil
			}
			return rec.reply, nil
		case expired, full:
			return nil, &ErrorDetail{Code: "expired", Text: "That command is too old to tell whether it was done, so it wasn't done again.",
				Fix: "Check what the lights show now, and press again to do it."}
		}
	}
	if req.Session != "" {
		var f Freshness
		if req.Fresh != nil {
			f = *req.Fresh
		}
		// Admitted bound to the session's life as it is admitted (review
		// 4, M2): compared at the point of change (run.fence), so neither
		// a drop nor a drop and revival after this lets it stop anything.
		deadline, life, refused := u.sessions.admitLife(s, req.Epoch, f, arrived)
		if refused != nil {
			return nil, refused
		}
		x.s, x.by, x.deadline = s, u.sessions.byOf(s), deadline
		x.fence = func() error { return u.marks.alive(s, life) }
	} else {
		x.by, x.deadline = anon, arrived+commandMaxAge.Milliseconds()
	}
	if hold := u.hooks.admitted.Load(); hold != nil {
		(*hold)("cal.stop")
	}
	if hold := u.hooks.committing.Load(); hold != nil {
		(*hold)("cal.stop")
	}
	v0 := u.hub.version()
	out, said := cmd.direct(x, args)
	if said != nil {
		return nil, said
	}
	if out.IDs == nil {
		out.IDs = []string{}
	}
	out.V = v0
	kept, _ := json.Marshal(out)
	rec := commandRecord{reply: kept, digest: digest, seq: req.Seq, out: out, before: v0, changed: x.calChanged}
	if req.ID != "" {
		u.memory.keep(s, req.ID, rec)
	}
	if final, ok := u.finalize(rec); ok {
		if req.ID != "" {
			u.memory.replace(s, req.ID, final)
		}
		return final.reply, nil
	}
	return nil, &errUnconfirmed
}

// takeID is memory.take with the waiter's bound: its own client gone, or
// idWait passed (WP17 review 4, S1).
func (u *ui) takeID(ctx context.Context, s *session, id string, seq uint64, digest string) (commandRecord, recallState, func()) {
	ctx, cancel := context.WithTimeout(ctx, u.idWait)
	defer cancel()
	rec, state, release := u.memory.take(ctx, s, id, seq, digest)
	if hold := u.hooks.idGaveUp.Load(); state == pending && hold != nil {
		(*hold)()
	}
	return rec, state, release
}

// errPending answers a sending of an id that stopped waiting for another
// sending of it still being done: it can't say whether it was done, so
// the screen takes it as unconfirmed (a 5xx), and the id sent again
// learns the answer.
var errPending = ErrorDetail{Code: "pending", Text: "That is still being done, so Glowstack can't say yet whether it was done.",
	Fix: "Check what the lights show now."}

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
		// A places write's generation, once published: a site document of it or later holds the write.
		if w := rec.out.Wrote; w != nil && w.places {
			w.Gen = u.app.Current().Gen
		}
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

// lockSession takes session s's command lock (session.cmd), telling
// hooks.commandsContended first when it must wait, as lockCommands does.
func (u *ui) lockSession(s *session) {
	if s.cmd.TryLock() {
		return
	}
	if f := u.hooks.commandsContended.Load(); f != nil {
		(*f)()
	}
	s.cmd.Lock()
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
	// let it through, and inside its transaction just before the commit
	// (for a places command, just before its write): a test holds a
	// command there, as a slow server would.
	admitted, committing atomic.Pointer[func(command string)]
	// idWaits is told when a sending of an id waits for the one being
	// done (memory.take); it only takes note.
	idWaits atomic.Pointer[func()]
	// idGaveUp is told when such a sending stops waiting (takeID).
	idGaveUp atomic.Pointer[func()]
	// schedWriting is told when a schedule command is about to write,
	// before it reads what it compares the file with: a test lands a
	// reload there.
	schedWriting atomic.Pointer[func()]
	// schedReading is told when schedule.json is about to be read (at a
	// reload): a test holds the read there.
	schedReading atomic.Pointer[func()]
	// detached is told of each session whose socket has ended, once the
	// session is let go of it.
	detached atomic.Pointer[func(session string)]
	// commandsContended is told each time a command finds the command
	// lock, or its session's (session.cmd), held and waits for it.
	commandsContended atomic.Pointer[func()]
	// afterShowWrite and beforeShowUndoWrite are called the moment after
	// a show command's write returns, and the moment before an undo of a
	// show change asks for its write: a test makes a reload there, as
	// another source would (WP19 review 1, R3).
	afterShowWrite, beforeShowUndoWrite atomic.Pointer[func()]
	// pathSolved is called once GET /travels/path has solved its travel,
	// before it draws the path: a test makes a reload there (review 4, S2).
	pathSolved atomic.Pointer[func()]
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
	// reviewSnapshot is told, in a rehearsal's reader, between its load
	// of the slot's state and its reading of what it builds from (WP19b
	// review 2, M2).
	reviewSnapshot atomic.Pointer[func()]
	// privateBuilding is told when a private command takes the engine it
	// builds with (run.eng): a test holds its build there (E-private).
	privateBuilding atomic.Pointer[func()]
	// pruning is told by a reload's prune of try-ons between its reading of
	// a try-on and its putting the pruned one in place: a test holds it
	// there (E-private review 1, M1).
	pruning atomic.Pointer[func()]
	// drawerStarting is told as a drawer's goroutine starts, before it
	// draws; pacing, when a socket's writer has worked out how long its
	// next frame waits and is about to arm the timer for it. A test holds
	// either there (the frame barrier, K2b review 1, N1).
	drawerStarting atomic.Pointer[func()]
	pacing         atomic.Pointer[func()]
	// waiting is told when a socket's writer is about to wait for its next
	// wake (the select), and watchQueued when its reader has queued a watch
	// for it: a test holds the writer there while watches queue (T-corner).
	waiting     atomic.Pointer[func()]
	watchQueued atomic.Pointer[func()]
	// building is told when a reader of a rehearsal (a drawer, a topic)
	// is building its layer again, before it has its result.
	building atomic.Pointer[func()]
	// putBackByPosition brings back R14: each look put back by its
	// position at the take-off, not by its key.
	putBackByPosition atomic.Bool
}

// keepPlaces writes the file a places or travel command leaves
// (places.yaml or mappings.saved.yaml, never both: two renames can't be
// one change) and puts it in use, under the data gate the command holds,
// at its deadline or not at all. At the write's marking point, once it is
// published, what goes with it beyond the house is made (x.kept, a
// try-on's look that now names a travel) and its undo items registered.
func (u *ui) keepPlaces(x *run) *ErrorDetail {
	commit := func() {
		for _, fn := range x.kept {
			fn()
		}
		x.register()
	}
	var note string
	var told func()
	var err error
	switch {
	case x.places != nil && x.travels != nil:
		err = fmt.Errorf("%w: a change writes places.yaml or mappings.saved.yaml, not both", app.ErrTravelsWrite)
	case x.places != nil:
		note, told, err = x.held.SetPlaces(app.PlacesWrite{Places: *x.places, Last: x.guard, By: x.by, Text: x.placesText,
			IDs: x.placesIDs, Things: x.placesThings, Words: joinAnd(x.placesSaid), Commit: commit})
	default:
		note, told, err = x.held.SetTravels(app.TravelsWrite{Travels: *x.travels, Last: x.guard, By: x.by, Text: cmpOr(x.travelsText, x.placesText),
			IDs: x.travelsIDs, Things: x.placesThings, Words: joinAnd(x.placesSaid), Commit: commit})
	}
	if err != nil {
		return notSaved(err)
	}
	x.savedNote, x.told = note, told
	return nil
}

// groupClash refuses a command whose changes would join a step of another
// kind through its group: a step is all house changes, all library or
// show changes, or all places values, because each kind is undone by its
// own path (a places step under the data gate, outside the house
// transaction), so no undo does file work with the house's locks held.
// No screen sends such a group; this is said, never done quietly.
func (x *run) groupClash(kind stepKind) *ErrorDetail {
	if x.s == nil || x.group == "" || len(x.undo) == 0 {
		return nil
	}
	for _, st := range x.s.steps {
		if st.group == x.group && st.kind != kind {
			return &ErrorDetail{Code: "bad_request", Text: "Changes to places can't be undone in one step with changes to the lights, so this wasn't done.",
				Fix: "Send it with a group of its own."}
		}
	}
	return nil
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
	case "unconfirmed", "pending":
		// Done, not confirmed, or not known yet: a 5xx, which the client
		// takes as "couldn't confirm".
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
