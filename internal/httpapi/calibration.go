// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/httpserver"
)

// Calibration drives the one calibration session (calibrate.For).
//
//	GET  /api/v1/calibration           the session
//	POST /api/v1/calibration/{action}  one step; the reply is the session
//
// Actions and their bodies (every field optional unless said):
//
//	start    {target | point, from}       start, at target or the first unmeasured anchor
//	stop     {}                           end the session; the house look comes back
//	aim      {target | point, end, from, if_idle}  calibrate something else
//	keep     {}                           keep the session's lease
//	next     {back}                       the next (previous) unmeasured anchor
//	nudge    {by, side}                   move a cursor along its strip
//	set      {light} | {index, side}      put a cursor at a light on the strip, or a controller index
//	side     {side}                       which cursor nudges move
//	confirm  {length, between, next}      record it in anchors.yaml and re-solve
//	skip, back, dark {}                   the walk's answers
//	out      {works}                      the light is out (or works after all)
//	pass     {strip | point}              walk a strip's corners in one pass
//	photo    {scope, strip, zone, bright, off}  light blocks to photograph
//	forget   {target | point | out}       drop a measurement (default: the current one)
//
// Every body may carry "expect" (calibrate.Expect): what the screen showed,
// so a step on a stale view is refused. A call is a screen's guided walk
// unless its body says "wide": true, the command line's (glowctl) mode
// (calibrate.Manager.Wide): it may aim at dead lights and the band view,
// and a confirm stays put unless "next" is given.
//
// Errors: 400 bad input, 404 unknown strip, corner or controller, 409
// nothing to do, 422 a measurement that doesn't fit the layout.

// calBody is every action's body; each action reads the fields it needs.
type calBody struct {
	Target *calibrate.Target `json:"target"`
	Point  string            `json:"point"`
	End    string            `json:"end"`
	From   string            `json:"from"`
	IfIdle bool              `json:"if_idle"`
	Back   bool              `json:"back"`
	By     *int              `json:"by"`
	Side   *int              `json:"side"`
	Light  *int              `json:"light"`
	Index  *int              `json:"index"`
	Works  bool              `json:"works"`
	Strip  string            `json:"strip"`
	Out    string            `json:"out"`
	Expect *calibrate.Expect `json:"expect"`

	calibrate.ConfirmOptions
	Scope  string   `json:"scope"`
	Zone   string   `json:"zone"`
	Bright *float64 `json:"bright"`
	Off    bool     `json:"off"`
	Wide   bool     `json:"wide"`
}

func (api *API) calibration(w http.ResponseWriter, r *http.Request) error {
	return httpserver.WritePrettyJSON(w, http.StatusOK, api.cal.State())
}

func (api *API) calibrate(w http.ResponseWriter, r *http.Request) error {
	// The light's generation as the call arrives, before it can wait: a
	// Stop answered meanwhile refuses a Start.
	since := api.cal.Ended()
	var b calBody
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil && !errors.Is(err, io.EOF) {
		return errorf(http.StatusBadRequest, "request body: %v", err)
	}
	call := calibrate.Call{By: httpserver.Source(r), Since: since, Expect: b.Expect, Practice: api.opts.Practice}
	op := api.cal.As(call)
	if b.Wide {
		op = api.cal.Wide(call)
	}
	st, err := calStep(op, r.PathValue("action"), &b)
	if err != nil {
		return calError(err)
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, st)
}

func calStep(op calibrate.Op, action string, b *calBody) (calibrate.State, error) {
	side := -1
	if b.Side != nil {
		side = *b.Side
	}
	target := func() (*calibrate.Target, error) {
		if b.Point == "" {
			return b.Target, nil
		}
		t, _, ok := calibrate.PointOf(b.Point)
		if !ok {
			return nil, errorf(http.StatusBadRequest, "point: %q is not a point", b.Point)
		}
		if b.End != "" {
			t = calibrate.Target{Kind: calibrate.KindEnd, Run: t.Run, End: b.End}
		}
		return &t, nil
	}
	switch action {
	case "start":
		t, err := target()
		if err != nil {
			return calibrate.State{}, err
		}
		return op.StartFrom(t, b.From)
	case "stop":
		return op.End(), nil
	case "aim":
		t, err := target()
		if err != nil {
			return calibrate.State{}, err
		}
		if t == nil || t.Kind == "" {
			return calibrate.State{}, errorf(http.StatusBadRequest, "aim: give a target (with its kind) or a point")
		}
		return op.Aim(*t, calibrate.AimOptions{From: b.From, IfIdle: b.IfIdle})
	case "keep":
		return op.Touch()
	case "next":
		if b.Back {
			return op.Next(-1)
		}
		return op.Next(1)
	case "nudge":
		if b.By == nil {
			return calibrate.State{}, errorf(http.StatusBadRequest, `nudge: give "by", e.g. 1, -1, 10 or -10`)
		}
		return op.Nudge(side, *b.By)
	case "set":
		switch {
		case b.Light != nil:
			return op.SetLight(*b.Light)
		case b.Index != nil:
			return op.Set(side, *b.Index)
		}
		return calibrate.State{}, errorf(http.StatusBadRequest, `set: give "light" (a light on the strip) or "index" (a controller index)`)
	case "side":
		if b.Side == nil {
			return calibrate.State{}, errorf(http.StatusBadRequest, `side: give "side", 0 or 1`)
		}
		return op.SetSide(*b.Side)
	case "confirm":
		return op.Confirm(b.ConfirmOptions)
	case "skip":
		return op.Skip()
	case "back":
		return op.Back()
	case "dark":
		return op.Dark()
	case "out":
		return op.Out(b.Works)
	case "pass":
		t, err := target()
		if err != nil {
			return calibrate.State{}, err
		}
		run := b.Strip
		if t != nil && b.Point != "" {
			run = t.Run
		}
		return op.Pass(run)
	case "photo":
		return op.Photo(calibrate.PhotoOptions{Scope: b.Scope, Run: b.Strip, Zone: b.Zone, Bright: b.Bright, Off: b.Off})
	case "forget":
		t, err := target()
		if err != nil {
			return calibrate.State{}, err
		}
		if b.Out != "" {
			ctl, idx, ok := strings.Cut(b.Out, ":")
			i, err := strconv.Atoi(idx)
			if !ok || err != nil || ctl == "" {
				return calibrate.State{}, errorf(http.StatusBadRequest, `out: want "controller:index", not %q`, b.Out)
			}
			t = &calibrate.Target{Kind: calibrate.KindDead, Controller: ctl, Indices: []int{i}}
		}
		return op.Forget(t)
	}
	return calibrate.State{}, errorf(http.StatusNotFound, "no calibration action %q (actions: start, stop, aim, keep, next, nudge, set, side, confirm, skip, back, dark, out, pass, photo, forget)", action)
}

// calError is a session's error as the API reports it, with its code
// ("no_target", "needs_confirm", …) when it has one.
func calError(err error) error {
	var e *calibrate.Error
	if !errors.As(err, &e) {
		return invalid(err)
	}
	status := e.Status
	if status == 0 {
		status = http.StatusBadRequest
	}
	return &APIError{Status: status, Message: e.Message, Details: e.Details, Code: e.Code}
}
