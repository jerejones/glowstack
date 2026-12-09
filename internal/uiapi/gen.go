// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/strip"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// genData is what the API serves for one config generation: built once,
// the first time a request asks after a reload.
type genData struct {
	view     app.View
	site     *Site
	siteJSON blob
	// siteErr is why the site document could not be encoded, if it
	// couldn't; the site endpoint then answers 500 with it.
	siteErr  error
	geometry blob
	// files are the scene model and plan drawings by config file name,
	// read once for this generation.
	files map[string]sceneData
	// strips are the thumbnails drawn with this generation's palettes.
	strips strip.Strips
	// cueLights caches show cues' resting-row colors for this generation.
	cueLights struct {
		sync.Mutex
		m map[string][]string
	}
	// lights is what coverage and the light path read per light.
	lights *lightIndex
}

// blob is a reply body and its ETag.
type blob struct {
	body []byte
	tag  string
}

func newBlob(b []byte) blob { return blob{body: b, tag: `"` + version(b) + `"`} }

// version names content: it changes when the content does.
func version(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:12])
}

// sceneData is one drawing, or why it can't be read.
type sceneData struct {
	blob
	err error
}

// genCache holds the current generation's data.
type genCache struct {
	mu  sync.Mutex
	cur *genData
}

// get returns the data for a's current generation, building it if the
// config was reloaded since.
func (c *genCache) get(a *app.App) *genData {
	c.mu.Lock()
	defer c.mu.Unlock()
	v := a.Current()
	if c.cur != nil && c.cur.view.Gen == v.Gen {
		return c.cur
	}
	c.cur = newGenData(v, site.Build(v, a.Effects, buildTravels), cmp.Or(a.Log, slog.Default()))
	return c.cur
}

// newGenData encodes site for v: the geometry, the drawings and the site
// document, with the geometry's and the drawings' versions in it.
func newGenData(v app.View, st *Site, log *slog.Logger) *genData {
	d := &genData{view: v, site: st, files: map[string]sceneData{}, lights: newLightIndex(v, st)}
	geom := site.EncodeGeometry(v, st)
	d.geometry = newBlob(geom)
	// The geometry's version leaves out its generation field, so a client
	// can tell the lights did not move across a reload.
	unpinned := append([]byte(nil), geom...)
	clear(unpinned[4:8])
	st.GeometryVersion = version(unpinned)
	read := func(name string) string {
		if _, ok := d.files[name]; !ok {
			if !filepath.IsLocal(name) {
				d.files[name] = sceneData{err: os.ErrPermission}
			} else {
				b, err := os.ReadFile(filepath.Join(v.Config.Dir, name))
				d.files[name] = sceneData{blob: newBlob(b), err: err}
			}
		}
		if f := d.files[name]; f.err == nil {
			return strings.Trim(f.tag, `"`)
		}
		return ""
	}
	if i := site.SceneIndex(v.Layout); i >= 0 {
		st.Scene.Version = read(v.Layout.Plans[i].GLB)
	}
	for i := range st.Scene.Plans {
		st.Scene.Plans[i].Version = read(v.Layout.Plans[i].SVG)
		if i == 0 && st.Scene.Kind == "plan" {
			st.Scene.Version = st.Scene.Plans[0].Version
		}
	}
	b, err := json.Marshal(st)
	if err != nil {
		log.Error("UI API: the site document can't be encoded", "gen", v.Gen, "err", err)
		d.siteErr = err
	}
	d.siteJSON = newBlob(b)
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

// writeVersioned writes b with its ETag, answering 304 when the client
// already has it. Clients revalidate every time: a generation number
// starts again at 0 when the server restarts.
func writeVersioned(w http.ResponseWriter, r *http.Request, contentType string, b blob) {
	w.Header().Set("ETag", b.tag)
	w.Header().Set("Cache-Control", "no-cache")
	if noneMatch(r.Header.Get("If-None-Match"), b.tag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(b.body)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(b.body)
	}
}

// noneMatch reports whether an If-None-Match header names tag: "*", or a
// list of tags compared weakly (W/"x" matches "x"), as RFC 9110 has it
// for GET.
func noneMatch(header, tag string) bool {
	for _, t := range strings.Split(header, ",") {
		t = strings.TrimPrefix(strings.TrimSpace(t), "W/")
		if t == "*" || t == tag {
			return true
		}
	}
	return false
}

func (u *ui) siteDoc(w http.ResponseWriter, r *http.Request) {
	d := u.forGen(w, r)
	if d == nil {
		return
	}
	if d.siteErr != nil {
		writeError(w, http.StatusInternalServerError, ErrorDetail{Code: "site_unencodable",
			Text: "The site document can't be encoded: " + d.siteErr.Error() + ".",
			Fix:  "Check the config for a value that is not a number, then reload."})
		return
	}
	writeVersioned(w, r, "application/json", d.siteJSON)
}

func (u *ui) geometry(w http.ResponseWriter, r *http.Request) {
	if d := u.forGen(w, r); d != nil {
		writeVersioned(w, r, "application/octet-stream", d.geometry)
	}
}
