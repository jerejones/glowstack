// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "time"

// This file holds every struct the UI API sends or receives, and nothing
// else. tsgen turns them into ui/src/api/types.gen.ts; after changing one,
// run `go run ./internal/uiapi/tsgen` (TestTypesGenerated fails until you
// do). Field names on the wire are the json tags.

// Wire lists the types tsgen writes, in order. Types they refer to are
// written too, so list only the top-level ones.
var Wire = []any{
	ServerInfo{},
	ErrorReply{},
}

// ServerInfo is the server topic: what the client needs to know about the
// program it is talking to. GET /api/ui/v1/server.
type ServerInfo struct {
	// Version is the build: a module version, a VCS revision (with
	// "-dirty" for a modified tree) or "dev".
	Version string `json:"version"`
	// Boot changes every time the server starts. A client that sees it
	// change knows its session and try-on are gone.
	Boot string `json:"boot"`
	// Gen is the config generation; it goes up on every reload.
	Gen uint64 `json:"gen"`
	// Practice is true when nothing is sent to any controller.
	Practice bool `json:"practice"`
	// Started is when the server started.
	Started time.Time `json:"started"`
}

// ErrorReply is the body of every refused UI API request.
type ErrorReply struct {
	Error ErrorDetail `json:"error"`
}

// ErrorDetail says what went wrong in words for the screen, and what to do.
type ErrorDetail struct {
	// Code is stable and for programs: "not_found", "stale" and so on.
	Code string `json:"code"`
	// Text is the sentence shown at the control that caused it.
	Text string `json:"text"`
	// Fix, when there is one, is what to do about it.
	Fix string `json:"fix,omitempty"`
}
