// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"net/http"

	"github.com/jerejones/glowstack/internal/journal"
)

// source says who made the change a request asks for: the API.
func source(r *http.Request) journal.By {
	return journal.API
}
