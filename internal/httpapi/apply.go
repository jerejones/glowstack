// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"net/http"

	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/stack"
)

// ApplyReply names one layer per item in request order, bottom first.
type ApplyReply struct {
	IDs []string `json:"ids"`
}

// POST /layers/apply takes {only: bool, items: [...]}, bottom first.
// Each item is a push body, or a PATCH body with edit naming a live layer.
// Edits keep their positions. New layers go above the saved layers.
func (ls layerRoutes) apply(w http.ResponseWriter, r *http.Request) error {
	body, err := readJSON(r)
	if err != nil {
		return err
	}
	var only *bool
	var raw []map[string]json.RawMessage
	if len(body) != 2 || json.Unmarshal(body["only"], &only) != nil || only == nil ||
		json.Unmarshal(body["items"], &raw) != nil || len(raw) == 0 {
		return errorf(http.StatusBadRequest, "give only (true or false) and a nonempty list of items")
	}
	items := make([]stack.ApplyItem, len(raw))
	for i, b := range raw {
		var id string
		if edit, ok := b["edit"]; ok {
			if json.Unmarshal(edit, &id) != nil || id == "" {
				return errorf(http.StatusBadRequest, "edit needs a layer id")
			}
			delete(b, "edit")
		}
		req, err := parseRequest(b, id != "")
		if err != nil {
			return err
		}
		for _, field := range []string{"id", "owner", "drag_id", "add_area", "remove_area"} {
			if _, ok := b[field]; ok {
				return errorf(http.StatusBadRequest, "apply items cannot set %s", field)
			}
		}
		items[i] = stack.ApplyItem{Edit: id, Build: func(l *stack.Layer) error {
			if id != "" {
				return ls.api.editLayer(l, req)
			}
			next, err := ls.api.buildPushLayer(req)
			*l = next
			return err
		}}
	}
	var reply ApplyReply
	err = ls.api.app.Undoable("", "put on layers", func() error {
		// The data gate also covers preset and show writes, which can publish
		// a new configuration without taking the stack lock.
		_, unlock := ls.api.app.LockData()
		defer unlock()
		var err error
		reply.IDs, err = ls.stack().Apply(httpserver.Source(r), items, *only)
		return err
	})
	if err != nil {
		return invalid(err)
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, reply)
}
