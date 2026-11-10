// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strconv"
	"sync"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/app"
)

// genData is what the API serves for one config generation: built once,
// the first time a request asks after a reload.
type genData struct {
	view     app.View
	site     *Site
	siteJSON []byte
	geometry []byte
	// strips are the thumbnails drawn with this generation's palettes.
	strips api.Strips
}

// genCache holds the current generation's data.
type genCache struct {
	mu  sync.Mutex
	cur *genData
}

// get returns the data for a's current generation, building it if the
// config was reloaded since.
func (c *genCache) get(a *app.App) *genData {
	v := a.Current()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.cur != nil && c.cur.view.Gen == v.Gen {
		return c.cur
	}
	d := &genData{view: v, site: buildSite(v, a.Effects)}
	d.siteJSON, _ = json.Marshal(d.site) // plain structs; it cannot fail
	d.geometry = encodeGeometry(v, d.site)
	c.cur = d
	return d
}

// forGen returns the current generation's data, or answers the request
// and returns nil when it asks for another generation (?gen=N): the
// config was reloaded since the client read the generation, so what it
// asks for no longer exists.
func (u *ui) forGen(w http.ResponseWriter, r *http.Request) *genData {
	d := u.gens.get(u.app)
	q := r.URL.Query().Get("gen")
	if q == "" {
		return d
	}
	n, err := strconv.ParseUint(q, 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "gen must be a generation number, not " + strconv.Quote(q) + "."})
		return nil
	}
	if n != d.view.Gen {
		writeError(w, http.StatusConflict, ErrorDetail{Code: "gen_changed",
			Text: "The site was reloaded (generation " + strconv.FormatUint(d.view.Gen, 10) + ", not " + q + ").",
			Fix:  "Read the site again."})
		return nil
	}
	return d
}

// writeVersioned writes body with an ETag from its content, answering 304
// when the client already has it. Clients revalidate every time: a
// generation number starts again at 0 when the server restarts.
func writeVersioned(w http.ResponseWriter, r *http.Request, contentType string, body []byte) {
	sum := sha256.Sum256(body)
	tag := `"` + hex.EncodeToString(sum[:12]) + `"`
	w.Header().Set("ETag", tag)
	w.Header().Set("Cache-Control", "no-cache")
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func (u *ui) siteDoc(w http.ResponseWriter, r *http.Request) {
	if d := u.forGen(w, r); d != nil {
		writeVersioned(w, r, "application/json", d.siteJSON)
	}
}
