// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"fmt"
	"net/http"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/strip"
)

// strip serves a cached sprite for def with raw parameters.
func (api *API) strip(w http.ResponseWriter, r *http.Request, def *render.Def, raw map[string]any) error {
	b, key, err := api.strips.Sprite(def, raw, render.Env{Palettes: api.app.Current().Palettes})
	if err != nil {
		return errorf(http.StatusNotFound, "%v", err)
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Header().Set("ETag", `"`+key+`"`)
	if r.Header.Get("If-None-Match") == `"`+key+`"` {
		w.WriteHeader(http.StatusNotModified)
		return nil
	}
	w.Header().Set("X-Strip-Frames", fmt.Sprint(strip.Frames))
	_, err = w.Write(b)
	return err
}

// effectStrip is GET /api/v1/effects/{id}/strip.png: the effect at its
// defaults.
func (api *API) effectStrip(w http.ResponseWriter, r *http.Request) error {
	d, ok := api.app.Effects.Get(r.PathValue("id"))
	if !ok {
		return errorf(http.StatusNotFound, "no effect %q (effects: %s)", r.PathValue("id"), quoteList(api.effectIDs()))
	}
	return api.strip(w, r, d, nil)
}

// presetStrip is GET /api/v1/presets/{id}/strip.png: the preset's effect
// with its settings.
func (api *API) presetStrip(w http.ResponseWriter, r *http.Request) error {
	cfg := api.app.Current().Config
	p, ok := cfg.Preset(r.PathValue("id"))
	if !ok {
		return errorf(http.StatusNotFound, "no preset %q", r.PathValue("id"))
	}
	d := presetDef(api, p)
	if d == nil {
		return errorf(http.StatusNotFound, "preset %q: unknown effect %q", p.ID, p.Effect)
	}
	return api.strip(w, r, d, p.Params)
}

func presetDef(api *API, p *config.Preset) *render.Def {
	d, _ := api.app.Effects.Get(p.Effect)
	return d
}
