// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package httpapi is Glowstack's HTTP API: JSON over HTTP under /api/v1/,
// plus one WebSocket for live updates and pixel frames. It is the only
// control surface: the web UI, glowctl and scripts all use it.
//
// Routes:
//
//	GET    /api/v1/                       index
//	GET    /api/v1/site                   strips, zones, corners, effects, palettes, travels
//	GET    /api/v1/geometry               light positions (GSG1, ETag)
//	GET    /api/v1/scene                  the scene model (.glb, ETag)
//	GET    /api/v1/layers                 the stack, top first, with occlusion
//	POST   /api/v1/layers                 push a layer on top
//	POST   /api/v1/layers/apply           put on additions and edits together
//	DELETE /api/v1/layers[?owner=o]       remove every layer (or one owner's)
//	GET    /api/v1/layers/{id}            one layer
//	PATCH  /api/v1/layers/{id}            edit in place (keeps position)
//	DELETE /api/v1/layers/{id}            remove (fades out)
//	POST   /api/v1/undo                   undo the last change to layers or dimmers
//	POST   /api/v1/redo                   redo it
//	GET    /api/v1/dimmers                master and zone dimmers, with power
//	PUT    /api/v1/dimmers                set any of them
//	GET    /api/v1/presets                presets
//	GET    /api/v1/presets/{id}           one preset
//	PUT    /api/v1/presets/{id}           save a preset
//	DELETE /api/v1/presets/{id}           delete a saved preset
//	PATCH  /api/v1/presets/{id}/pin       pin or unpin it
//	GET    /api/v1/presets/{id}/thumb.png the preset drawn on a strip
//	GET    /api/v1/effects/{id}/thumb.png the effect drawn on a strip
//	GET    /api/v1/{shows,travels,zones,schedule}        the library
//	PUT    /api/v1/{shows,travels,zones,schedule}/{id}   save an entry
//	DELETE /api/v1/{shows,travels,zones,schedule}/{id}   delete one
//	GET    /api/v1/schedule/night?date=   that day's night: sunset and runs
//	POST   /api/v1/schedule/check         a draft timed look checked, not saved
//	GET    /api/v1/controllers            controllers, each marked powered off or not
//	PUT    /api/v1/controllers/{id}       {"powered_off": true|false}
//	GET    /api/v1/overlays/{overlay}     wiring, travel, stretch, measured, places, power
//	GET    /api/v1/calibration            the calibration state
//	POST   /api/v1/calibration/{action}   start, aim, keep, set, skip, back, …
//	GET    /api/v1/why?layer=|zone=|strip=|light=   why it looks like that
//	GET    /api/v1/lights/{light}         one light: strip, zones, layers, dimmer
//	GET    /api/v1/status                 frame rate, health, power, undo, …
//	POST   /api/v1/reload                 re-read the config folder
//	GET    /api/v1/ws                     WebSocket: updates and pixel frames
//
// Errors are JSON: {"error": "...", "errors": ["file:line: ..."]}, with
// 400 for invalid input, 404 for unknown ids, 409 for a conflict (a taken
// layer id, a read-only preset, nothing to undo) and 422 for a config
// that doesn't load.
//
// There is no authentication: Glowstack is for a trusted LAN. The hook
// for adding it is httpserver.Server.Authorize.
package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/strip"
)

// Prefix is the API's URL prefix.
const Prefix = "/api/v1/"

// MaxBody is the largest request body accepted.
const MaxBody = 1 << 20

// HealthReporter supplies typed controller health from an output sink or stage.
type HealthReporter = output.HealthReporter

// API serves the control API for one App.
type API struct {
	app     *app.App
	started time.Time
	strips  strip.Strips // effect sprites, drawn once each
	occ     occlusion
	cal     *calibrate.Manager
	sites   siteCache
	hub     hub
	opts    Options
}

// Options configure MountWith.
type Options struct {
	// Practice reports that nothing is sent to any controller
	// (--output=none): calibration then saves nothing.
	Practice bool
	// Files, if set, replaces the embedded web UI build (tests). It holds
	// index.html and assets/ at its root.
	Files fs.FS
}

// RegisterEffects registers the built-in effects and calibration's, which
// Mount needs: app.Options.Effects for an app that serves the API.
func RegisterEffects(r *render.Registry) error {
	return errors.Join(effects.Register(r), calibrate.Register(r))
}

// Mount is MountWith with no options.
func Mount(a *app.App, s *httpserver.Server) error { return MountWith(Options{})(a, s) }

// MountWith is an httpserver.Mount that registers the API's routes and the
// web UI at /, and starts its background work: calibration's keep loop
// and the WebSocket hub.
func MountWith(opts Options) httpserver.Mount {
	return func(a *app.App, s *httpserver.Server) error {
		if _, ok := a.Effects.Get(calibrate.EffectID); !ok {
			return fmt.Errorf("httpapi: the %s effect isn't registered (httpapi.RegisterEffects)", calibrate.EffectID)
		}
		api := &API{app: a, started: time.Now(), cal: calibrate.For(a), opts: opts}
		api.occ.watch(a)
		api.hub.init(api)
		api.attachSchedule()
		s.Go(api.cal.Run)
		s.Go(api.hub.run)
		api.Register(s)
		files := opts.Files
		if files == nil {
			files = builtFiles()
		}
		s.HandleFunc("/", page(files))
		return nil
	}
}

// Register adds the routes to s.
func (api *API) Register(s *httpserver.Server) {
	h := func(pattern string, fn handlerFunc) { s.Handle(pattern, fn) }
	h("GET /api/v1/{$}", api.index)
	h("GET /api/v1/site", api.site)
	h("GET /api/v1/geometry", api.geometry)
	h("GET /api/v1/scene", api.scene)
	ls := layerRoutes{api: api}
	h("GET /api/v1/layers", ls.list)
	h("POST /api/v1/layers", ls.push)
	h("POST /api/v1/layers/apply", ls.apply)
	h("DELETE /api/v1/layers", ls.clear)
	h("GET /api/v1/layers/{id}", ls.get)
	h("PATCH /api/v1/layers/{id}", ls.edit)
	h("DELETE /api/v1/layers/{id}", ls.remove)
	h("POST /api/v1/undo", api.undo)
	h("POST /api/v1/redo", api.redo)
	h("GET /api/v1/dimmers", api.dimmers)
	h("PUT /api/v1/dimmers", api.setDimmers)
	h("GET /api/v1/presets", api.presets)
	h("GET /api/v1/presets/{id}", api.preset)
	h("PUT /api/v1/presets/{id}", api.savePreset)
	h("DELETE /api/v1/presets/{id}", api.deletePreset)
	h("PATCH /api/v1/presets/{id}/pin", api.pinPreset)
	h("GET /api/v1/presets/{id}/thumb.png", api.presetThumb)
	h("GET /api/v1/effects/{id}/thumb.png", api.effectThumb)
	h("GET /api/v1/schedule/night", api.night)
	h("POST /api/v1/schedule/check", api.checkTimed)
	for _, k := range libraries {
		h("GET /api/v1/"+k.name, api.libList(k))
		h("PUT /api/v1/"+k.name+"/{id}", api.libPut(k))
		h("DELETE /api/v1/"+k.name+"/{id}", api.libDelete(k))
	}
	// Settings kept with a library: each replies with that library.
	zones, timed := libraries[2], libraries[3]
	zones.put, timed.put = putAlso, putLocation
	h("PUT /api/v1/places/{id}/also", api.libPut(zones))
	h("PUT /api/v1/location", api.libPut(timed))
	zones.put = putOrder
	h("PUT /api/v1/order/{id}", api.libPut(zones))
	h("GET /api/v1/controllers", api.libList(controllers))
	h("GET /api/v1/controllers/{id}", api.controller)
	h("PUT /api/v1/controllers/{id}", api.libPut(controllers))
	h("GET /api/v1/overlays/{overlay}", api.overlay)
	h("GET /api/v1/calibration", api.calibration)
	h("POST /api/v1/calibration/{action}", api.calibrate)
	h("GET /api/v1/why", api.why)
	h("GET /api/v1/lights/{light}", api.light)
	h("GET /api/v1/status", api.status)
	h("POST /api/v1/reload", api.reload)
	s.Handle("GET /api/v1/ws", http.HandlerFunc(api.ws))
	h("/api/v1/", func(w http.ResponseWriter, r *http.Request) error {
		return errorf(http.StatusNotFound, "no such endpoint: %s %s", r.Method, r.URL.Path)
	})
}

func (api *API) index(w http.ResponseWriter, r *http.Request) error {
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{
		"name": "glowstack",
		"api":  "v1",
		"endpoints": []string{
			"site", "geometry", "scene", "layers", "undo", "redo", "dimmers", "presets",
			"shows", "travels", "zones", "schedule", "controllers", "overlays", "calibration", "why",
			"lights", "status", "reload", "ws",
		},
	})
}

// handlerFunc is an http.Handler that returns an error to report as JSON.
type handlerFunc func(http.ResponseWriter, *http.Request) error

func (fn handlerFunc) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, MaxBody)
	}
	err := fn(w, r)
	if err == nil {
		return
	}
	var e *APIError
	if !errors.As(err, &e) {
		e = &APIError{Status: http.StatusInternalServerError, Message: err.Error()}
	}
	_ = httpserver.WritePrettyJSON(w, e.Status, e)
}

// APIError is an API error as sent to the client.
type APIError struct {
	Status  int      `json:"-"`
	Message string   `json:"error"`
	Details []string `json:"errors,omitempty"`
	// Code names a refusal a client may act on ("needs_confirm", …).
	Code string `json:"code,omitempty"`
}

func (e *APIError) Error() string {
	if len(e.Details) == 0 {
		return e.Message
	}
	return e.Message + ":\n  " + strings.Join(e.Details, "\n  ")
}

func errorf(status int, format string, args ...any) *APIError {
	return &APIError{Status: status, Message: fmt.Sprintf(format, args...)}
}

// invalid wraps err as a 400, or as a 404 for an unknown layer.
func invalid(err error) error {
	var e *APIError
	switch {
	case err == nil:
		return nil
	case errors.As(err, &e):
		return e
	case errors.Is(err, stack.ErrNotFound):
		return &APIError{Status: http.StatusNotFound, Message: err.Error()}
	}
	var cerrs config.Errors
	if errors.As(err, &cerrs) {
		return configError(cerrs)
	}
	return &APIError{Status: http.StatusBadRequest, Message: err.Error()}
}

func configError(errs config.Errors) *APIError {
	e := &APIError{Status: http.StatusUnprocessableEntity, Message: "the config has errors; nothing was changed"}
	for _, x := range errs {
		e.Details = append(e.Details, x.Error())
	}
	return e
}

// readJSON decodes the request body into an object of raw fields.
func readJSON(r *http.Request) (map[string]json.RawMessage, error) {
	var m map[string]json.RawMessage
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(&m); err != nil {
		return nil, errorf(http.StatusBadRequest, "request body: want a JSON object: %v", err)
	}
	if err := dec.Decode(new(any)); err != io.EOF {
		return nil, errorf(http.StatusBadRequest, "request body: trailing data after the JSON object")
	}
	if m == nil {
		return nil, errorf(http.StatusBadRequest, "request body: want a JSON object")
	}
	return m, nil
}
