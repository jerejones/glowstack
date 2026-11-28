// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"net/http"

	"github.com/jerejones/glowstack/internal/httpserver"
)

// checkHandler is POST /do/check: the command gate (sessions.admit) and
// nothing else. It changes nothing and remembers nothing. It is the one
// command there is until slice F5a, so a page's real stamp can be put to
// the real gate (the browser tests do), and every F5a command runs the
// same gate before it does anything (decision F3b.10).
func (u *ui) checkHandler(w http.ResponseWriter, r *http.Request) {
	var req CheckRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "The command isn't JSON: " + err.Error()})
		return
	}
	s := u.sessions.get(req.Session)
	if s == nil {
		writeError(w, http.StatusNotFound, errNoSession)
		return
	}
	_, deadline, refused := u.sessions.admit(s, req.Epoch, "", req.Fresh, u.clock.ms())
	if refused != nil {
		status := http.StatusConflict
		if refused.Code == errNoSession.Code {
			status = http.StatusNotFound
		}
		writeError(w, status, *refused)
		return
	}
	_ = httpserver.WriteJSON(w, http.StatusOK, CheckReply{OK: true, Deadline: deadline})
}
