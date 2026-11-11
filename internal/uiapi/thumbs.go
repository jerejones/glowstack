// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/render"
)

// Thumbnails are the control API's strip sprites (api.Strips): the real
// renderer drawing the look on a virtual strip of api.StripPixels lights,
// one frame per row, api.StripFrames rows at api.StripFPS. The headers
// X-Strip-Frames, X-Strip-FPS and X-Strip-Rest (the row to show still)
// say so. A show plays the site's own places, so it has no strip and
// answers 404 no_thumbnail.

// lookThumb is GET /api/ui/v1/looks/{id}/thumb.png: a saved or
// configured look, or else a show by its id.
func (u *ui) lookThumb(w http.ResponseWriter, r *http.Request) {
	d := u.forGen(w, r)
	if d == nil {
		return
	}
	id := r.PathValue("id")
	// The library as it is now: it changes without a reload.
	p, ok := u.app.Current().Config.Preset(id)
	if !ok {
		if def, ok := u.app.Effects.Get(id); ok && def.Extra != nil {
			u.thumb(w, r, d, def, nil) // a show: says it has no strip
			return
		}
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no look " + strconv.Quote(id) + "."})
		return
	}
	def, ok := u.app.Effects.Get(p.Effect)
	if !ok {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "no_thumbnail", Text: "The look " + strconv.Quote(id) + " uses a pattern that isn't loaded."})
		return
	}
	u.thumb(w, r, d, def, p.Params)
}

// patternThumb is GET /api/ui/v1/patterns/{id}/thumb.png: a raw pattern
// at its defaults.
func (u *ui) patternThumb(w http.ResponseWriter, r *http.Request) {
	d := u.forGen(w, r)
	if d == nil {
		return
	}
	def, ok := u.app.Effects.Get(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no pattern " + strconv.Quote(r.PathValue("id")) + "."})
		return
	}
	u.thumb(w, r, d, def, nil)
}

func (u *ui) thumb(w http.ResponseWriter, r *http.Request, d *genData, def *render.Def, raw map[string]any) {
	b, _, err := d.strips.Sprite(def, raw, render.Env{Palettes: d.view.Palettes})
	if errors.Is(err, api.ErrNoStrip) {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "no_thumbnail", Text: "A show plays across the house's own places, so it has no strip thumbnail."})
		return
	}
	if err != nil {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "no_thumbnail", Text: "This can't be drawn: " + err.Error() + "."})
		return
	}
	h := w.Header()
	h.Set("X-Strip-Frames", strconv.Itoa(api.StripFrames))
	h.Set("X-Strip-FPS", strconv.Itoa(api.StripFPS))
	h.Set("X-Strip-Rest", strconv.Itoa(api.StripRest))
	writeVersioned(w, r, "image/png", newBlob(b))
}
