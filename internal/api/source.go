// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"net/http"
	"strings"

	"github.com/jerejones/glowstack/internal/journal"
)

// source says who made the change a request asks for: the command line if
// the client says it's glowctl (journal.CLIUserAgent), the API otherwise.
func source(r *http.Request) journal.By {
	if strings.HasPrefix(r.UserAgent(), journal.CLIUserAgent) {
		return journal.CLI
	}
	return journal.API
}
