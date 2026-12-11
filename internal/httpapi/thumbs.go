// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"fmt"
	"net/http"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/strip"
)

// Thumbnails and descriptions of effects and presets.
//
//	GET /api/v1/presets/{id}/thumb.png  the preset's effect with its settings
//	GET /api/v1/effects/{id}/thumb.png  the effect at its defaults
//
// A thumbnail is a sprite sheet: strip.Frames frames of one strip, top to
// bottom (X-Strip-Frames says how many).

// Description is a look described in plain words (internal/describe).
type Description struct {
	Line  string   `json:"line"`
	Tags  []string `json:"tags"`
	Main  []string `json:"main"`
	Moves bool     `json:"moves"`
}

// describePreset describes p; nil when its effect is unknown.
func (api *API) describePreset(p *config.Preset) *Description {
	def, ok := api.app.Effects.Get(p.Effect)
	if !ok {
		return nil
	}
	env := render.Env{Palettes: api.app.Current().Palettes}
	own, common := map[string]any{}, map[string]any{}
	for k, v := range p.Params {
		if render.IsCommon(k) {
			common[k] = v
		} else {
			own[k] = v
		}
	}
	look := describe.Look{Name: p.Name, Def: def}
	look.Values, _ = render.Resolve(def.Params, own, env)
	c, err := render.ResolveCommon(common, env)
	if err != nil {
		c = render.Common{Blend: render.BlendOver, Opacity: 1}
	}
	look.Common = c
	look.Travel = c.Mapping
	d := describe.Derive(look)
	return &Description{Line: d.Line, Tags: d.Tags, Main: nonNil(d.Main), Moves: d.Moves}
}

// thumb serves a cached sprite for def with raw parameters.
func (api *API) thumb(w http.ResponseWriter, r *http.Request, def *render.Def, raw map[string]any) error {
	b, key, err := api.strips.Sprite(def, raw, render.Env{Palettes: api.app.Current().Palettes})
	if err != nil {
		return errorf(http.StatusNotFound, "%v", err)
	}
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", `"`+key+`"`)
	if r.Header.Get("If-None-Match") == `"`+key+`"` {
		w.WriteHeader(http.StatusNotModified)
		return nil
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("X-Strip-Frames", fmt.Sprint(strip.Frames))
	_, err = w.Write(b)
	return err
}

func (api *API) effectThumb(w http.ResponseWriter, r *http.Request) error {
	d, ok := api.app.Effects.Get(r.PathValue("id"))
	if !ok {
		return errorf(http.StatusNotFound, "no effect %q (effects: %s)", r.PathValue("id"), quoteList(api.effectIDs()))
	}
	return api.thumb(w, r, d, nil)
}

func (api *API) presetThumb(w http.ResponseWriter, r *http.Request) error {
	p, ok := api.app.Current().Config.Preset(r.PathValue("id"))
	if !ok {
		return errorf(http.StatusNotFound, "no preset %q", r.PathValue("id"))
	}
	d, ok := api.app.Effects.Get(p.Effect)
	if !ok {
		return errorf(http.StatusNotFound, "preset %q: unknown effect %q", p.ID, p.Effect)
	}
	return api.thumb(w, r, d, p.Params)
}
