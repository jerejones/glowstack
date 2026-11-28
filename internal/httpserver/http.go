// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpserver

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/jerejones/glowstack/internal/journal"
)

// Source identifies who sent an unauthenticated HTTP request: the command
// line when User-Agent carries journal.CLIUserAgent (glowctl), the API
// otherwise.
func Source(r *http.Request) journal.By {
	if strings.HasPrefix(r.UserAgent(), journal.CLIUserAgent) {
		return journal.CLI
	}
	return journal.API
}

// WriteJSON writes v as compact JSON with Cache-Control: no-store.
func WriteJSON(w http.ResponseWriter, status int, v any) error {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	return json.NewEncoder(w).Encode(v)
}

// WritePrettyJSON writes v as two-space-indented JSON without altering
// Cache-Control, matching the /api/v1/ compatibility contract.
func WritePrettyJSON(w http.ResponseWriter, status int, v any) error {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}
