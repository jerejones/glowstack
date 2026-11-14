// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/calibrate"
)

// Calibration (slice E6): the cal.* commands drive the one calibration
// session (calibrate.For), which the old API (/api/v1/calibration, so
// glowctl cal) shares. They run through the command transaction like every
// command, admitted, checked against their deadline just before the
// session changes anything, and remembered by id; but they change the
// session, not the house transaction, since the session writes
// anchors.yaml and reloads the config itself. Their steps are the
// session's, shared by every screen: cal.undo takes back the session's
// last step whoever made it, and the screen's own undo leaves them alone
// (decision E6.6).

// topicCalibration is the calibration topic, sent only to screens that
// watch it.
const topicCalibration = "calibration"

func (u *ui) calibration() CalibrationTopic {
	return CalibrationTopic{Practice: u.practice, Session: u.cal.State()}
}

// calCommand makes a cal.* command from what it does to the session.
func calCommand(args func() any, fn func(op calibrate.Op, x *run, a any) (calibrate.State, error)) command {
	return command{args: args, direct: func(x *run, a any) (CommandReply, *ErrorDetail) {
		x.noUndo = true
		var expect *calibrate.Expect
		if e, ok := a.(interface{ expected() *calibrate.Expect }); ok {
			expect = e.expected()
		}
		var seq uint64 // a session's command's, for its writes' listing (Touch.Seq)
		if x.s != nil {
			seq = x.seq
		}
		op := x.u.cal.As(calibrate.Call{By: x.by, Seq: seq, Since: x.since, Check: x.guard, Practice: x.u.practice, Expect: expect})
		before := x.u.cal.DoneSeq()
		st, err := fn(op, x, a)
		if err != nil {
			return CommandReply{}, calRefusal(err)
		}
		x.calChanged = st.Changed
		text := st.Message
		if st.Done != nil && st.Done.Seq > before {
			text = st.Done.Text
		}
		return CommandReply{Text: upperFirst(text), IDs: []string{}}, nil
	}}
}

// calRefusal is a session's error as a refusal.
func calRefusal(err error) *ErrorDetail {
	if errors.Is(err, errTooLate) {
		return &errLateAtChange
	}
	if errors.Is(err, errSessionEnded) {
		return &errNoSession // evicted by the point of change (run.fence)
	}
	var e *calibrate.Error
	if !errors.As(err, &e) {
		return &ErrorDetail{Code: "refused", Text: upperFirst(err.Error()) + "."}
	}
	code := e.Code
	if code == "" {
		switch e.Status {
		case calibrate.StatusInvalid:
			code = "bad_request"
		case calibrate.StatusNotFound:
			code = "not_found"
		case calibrate.StatusConfig:
			code = "does_not_fit"
		default:
			code = "refused"
		}
	}
	text := upperFirst(e.Message) + "."
	if len(e.Details) > 0 {
		text += " " + strings.Join(e.Details, "; ")
	}
	return &ErrorDetail{Code: code, Text: text}
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func at() any { return &CalAt{} }

// point is a point as a screen keys it (calibrate.PointOf).
func point(key string) (calibrate.Target, bool) {
	t, _, ok := calibrate.PointOf(key)
	return t, ok
}

func badPoint(key string) error {
	return &calibrate.Error{Status: calibrate.StatusInvalid, Message: fmt.Sprintf("point: %q is not a point", key)}
}

// expected is what a cal.* command's screen showed, for the session to
// check (calibrate.Expect).
func (c *CalAim) expected() *calibrate.Expect     { return c.Expect }
func (c *CalStart) expected() *calibrate.Expect   { return c.Expect }
func (c *CalNudge) expected() *calibrate.Expect   { return c.Expect }
func (c *CalSet) expected() *calibrate.Expect     { return c.Expect }
func (c *CalSide) expected() *calibrate.Expect    { return c.Expect }
func (c *CalConfirm) expected() *calibrate.Expect { return c.Expect }
func (c *CalOut) expected() *calibrate.Expect     { return c.Expect }
func (c *CalRestore) expected() *calibrate.Expect { return c.Expect }
func (c *CalPass) expected() *calibrate.Expect    { return c.Expect }
func (c *CalPhoto) expected() *calibrate.Expect   { return c.Expect }
func (c *CalAt) expected() *calibrate.Expect      { return c.Expect }

// ending marks a command as one that ends the light (command.ends).
func ending(c command) command {
	c.ends = true
	return c
}

// calCommands are the cal.* commands, added to the table.
func calCommands() map[string]command {
	return map[string]command{
		"cal.aim": calCommand(func() any { return &CalAim{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			c := a.(*CalAim)
			t := c.Target
			if c.Point != "" {
				p, ok := point(c.Point)
				if !ok {
					return calibrate.State{}, badPoint(c.Point)
				}
				t = p
				if c.End != "" {
					t = calibrate.Target{Kind: calibrate.KindEnd, Run: p.Run, End: c.End}
				}
			}
			return op.Aim(t, calibrate.AimOptions{From: c.From, IfIdle: c.IfIdle})
		}),
		"cal.start": calCommand(func() any { return &CalStart{} }, func(op calibrate.Op, x *run, a any) (calibrate.State, error) {
			c := a.(*CalStart)
			if x.s != nil && (c.Expect == nil || c.Expect.Rev == 0) {
				// A screen's Start names the revision its screen showed,
				// so one pressed on a view a Stop has passed is refused
				// (review 3, S1). 0 is the old API's "not asked", and
				// glowctl's, which have no screen.
				return calibrate.State{}, &calibrate.Error{Status: calibrate.StatusInvalid,
					Message: "a screen's Start must name the session's revision its screen showed (expect.rev)"}
			}
			t := c.Target
			if c.Point != "" {
				p, ok := point(c.Point)
				if !ok {
					return calibrate.State{}, badPoint(c.Point)
				}
				t = &p
			}
			return op.StartFrom(t, c.From)
		}),
		"cal.stop": ending(calCommand(at, func(op calibrate.Op, _ *run, _ any) (calibrate.State, error) { return op.Stop() })),
		"cal.keep": calCommand(at, func(op calibrate.Op, _ *run, _ any) (calibrate.State, error) { return op.Touch() }),
		"cal.nudge": calCommand(func() any { return &CalNudge{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			c := a.(*CalNudge)
			side := -1
			if c.Side != nil {
				side = *c.Side
			}
			return op.Nudge(side, c.By)
		}),
		"cal.set": calCommand(func() any { return &CalSet{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			return op.SetLight(a.(*CalSet).Light)
		}),
		"cal.side": calCommand(func() any { return &CalSide{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			return op.SetSide(a.(*CalSide).Side)
		}),
		"cal.confirm": calCommand(func() any { return &CalConfirm{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			c := a.(*CalConfirm)
			return op.Confirm(calibrate.ConfirmOptions{Length: c.Length, Between: c.Between})
		}),
		"cal.skip": calCommand(at, func(op calibrate.Op, _ *run, _ any) (calibrate.State, error) { return op.Skip() }),
		"cal.out": calCommand(func() any { return &CalOut{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			return op.Out(a.(*CalOut).Works)
		}),
		"cal.dark": calCommand(at, func(op calibrate.Op, _ *run, _ any) (calibrate.State, error) { return op.Dark() }),
		"cal.restore": calCommand(func() any { return &CalRestore{} }, func(op calibrate.Op, x *run, a any) (calibrate.State, error) {
			c := a.(*CalRestore)
			t := c.Target
			if c.Out != "" && x.s != nil && (c.Expect == nil || c.Expect.Rev == 0) {
				// A screen's "That light works after all" names the revision
				// its screen showed (review 5, S1): the light's record found at
				// its controller and index is the one it saw, never one made
				// again since. The point and target forms, and the old API,
				// are as they were.
				return calibrate.State{}, &calibrate.Error{Status: calibrate.StatusInvalid,
					Message: "a screen's That light works after all must name the session's revision its screen showed (expect.rev)"}
			}
			if c.Out != "" {
				ctl, idx, ok := strings.Cut(c.Out, ":")
				i, err := strconv.Atoi(idx)
				if !ok || err != nil || ctl == "" {
					return calibrate.State{}, badPoint(c.Out)
				}
				t = &calibrate.Target{Kind: calibrate.KindDead, Controller: ctl, Indices: []int{i}}
			}
			if c.Point != "" {
				p, ok := point(c.Point)
				if !ok {
					return calibrate.State{}, badPoint(c.Point)
				}
				t = &p
			}
			return op.Forget(t)
		}),
		"cal.pass": calCommand(func() any { return &CalPass{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			c := a.(*CalPass)
			run := c.Run
			if c.Point != "" {
				p, ok := point(c.Point)
				if !ok {
					return calibrate.State{}, badPoint(c.Point)
				}
				run = p.Run
			}
			return op.Pass(run)
		}),
		"cal.back": calCommand(at, func(op calibrate.Op, _ *run, _ any) (calibrate.State, error) { return op.Back() }),
		"cal.undo": calCommand(at, func(op calibrate.Op, x *run, _ any) (calibrate.State, error) {
			return op.Undo(calibrate.UndoOptions{Confirm: x.confirm})
		}),
		"cal.photo": calCommand(func() any { return &CalPhoto{} }, func(op calibrate.Op, _ *run, a any) (calibrate.State, error) {
			c := a.(*CalPhoto)
			return op.Photo(calibrate.PhotoOptions{Scope: c.Scope, Run: c.Run, Zone: c.Zone, Bright: c.Bright, Off: c.Off})
		}),
	}
}
