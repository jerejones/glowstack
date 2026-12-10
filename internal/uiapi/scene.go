// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"net/http"
)

// scene is GET /api/ui/v1/scene?gen=N: the scene model (.glb) when the
// site has one. Only the file the config names is served, as it was when
// the generation was built.
func (u *ui) scene(w http.ResponseWriter, r *http.Request) {
	d := u.forGen(w, r)
	if d == nil {
		return
	}
	l := d.view.Layout
	if l.Scene == nil {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "no_scene",
			Text: "This site has no scene model, so its lights have no positions to draw.",
			Fix:  "Add a scene model to layout.yaml."})
		return
	}
	f := d.scene // read when the generation was built
	if f.err != nil || f.body == nil {
		why := "it was not read"
		if f.err != nil {
			why = f.err.Error()
		}
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "no_scene", Text: "The scene model the config names can't be read: " + why + ".",
			Fix: "Check the file is in the config folder, then reload."})
		return
	}
	writeVersioned(w, r, "model/gltf-binary", f.blob)
}
