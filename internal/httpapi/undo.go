// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"errors"
	"net/http"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
)

// Undo and redo of the house: its layers and dimmers, as App.Undoable
// keeps them before every change made through this API (UndoDepth steps).
//
//	POST /api/v1/undo   put the house back as it was before the last change
//	POST /api/v1/redo   make again the last change undo took back
//
// Both answer {layers, dimmers, undo, warnings}, or 409 when there is no
// step to take.

// UndoReply is POST undo and redo's answer.
type UndoReply struct {
	Layers   []Layer       `json:"layers"`
	Dimmers  DimmersReply  `json:"dimmers"`
	Undo     app.UndoState `json:"undo"`
	Warnings []string      `json:"warnings"`
}

func (api *API) undo(w http.ResponseWriter, r *http.Request) error {
	return api.step(w, r, api.app.Undo)
}

func (api *API) redo(w http.ResponseWriter, r *http.Request) error {
	return api.step(w, r, api.app.Redo)
}

func (api *API) step(w http.ResponseWriter, r *http.Request, fn func(by journal.By) ([]string, error)) error {
	warnings, err := fn(httpserver.Source(r))
	if errors.Is(err, app.ErrNothingToUndo) || errors.Is(err, app.ErrNothingToRedo) {
		return errorf(http.StatusConflict, "%v", err)
	}
	if err != nil {
		return invalid(err)
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, UndoReply{
		Layers: api.layers(api.app.Stack), Dimmers: api.dimmersReply(),
		Undo: api.app.UndoState(), Warnings: nonNil(warnings),
	})
}
