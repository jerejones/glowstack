// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"net/http"
	"strconv"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// scene is GET /api/ui/v1/scene?gen=N[&plan=I]: the scene model (.glb)
// when the site has one, else its first plan drawing (SVG), or plan I.
// Site.Scene says which. Only the files the config names are served, as
// they were when the generation was built.
func (u *ui) scene(w http.ResponseWriter, r *http.Request) {
	d := u.forGen(w, r)
	if d == nil {
		return
	}
	name, ctype, status, e := sceneFile(d.view, r.URL.Query().Get("plan"))
	if status != http.StatusOK {
		writeError(w, status, e)
		return
	}
	f := d.files[name] // read when the generation was built
	if f.err != nil || f.body == nil {
		why := "it was not read"
		if f.err != nil {
			why = f.err.Error()
		}
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "no_scene", Text: "The drawing the config names can't be read: " + why + ".",
			Fix: "Check the file is in the config folder, then reload."})
		return
	}
	// An SVG may carry script; a page shows it as an image, but say so to
	// anything that opens it directly.
	w.Header().Set("Content-Security-Policy", "script-src 'none'")
	writeVersioned(w, r, ctype, f.blob)
}

// sceneFile is the config file GET /scene serves for v and the plan
// query, and its content type; or the status and error to answer with.
func sceneFile(v app.View, plan string) (name, ctype string, status int, e ErrorDetail) {
	l := v.Layout
	if plan == "" {
		if i := site.SceneIndex(l); i >= 0 {
			return l.Plans[i].GLB, "model/gltf-binary", http.StatusOK, e
		}
		plan = "0"
	}
	i, err := strconv.Atoi(plan)
	if err != nil || i < 0 {
		return "", "", http.StatusBadRequest, ErrorDetail{Code: "bad_request", Text: "plan must be a drawing's number, not " + strconv.Quote(plan) + "."}
	}
	if i < len(l.Plans) && !l.Plans[i].IsScene() {
		return l.Plans[i].SVG, "image/svg+xml", http.StatusOK, e
	}
	if len(l.Plans) == 0 {
		return "", "", http.StatusNotFound, ErrorDetail{Code: "no_scene",
			Text: "This site has no scene model or plan drawing, so its lights have no positions to draw.",
			Fix:  "Add a plan or a scene model to layout.yaml."}
	}
	return "", "", http.StatusNotFound, ErrorDetail{Code: "no_scene", Text: "There is no plan drawing " + plan + "; Site.Scene lists the drawings."}
}
