// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/units"
)

// Layer is a stack layer as the API returns it.
type Layer struct {
	stack.Layer
	// Position is the layer's place in the stack: 0 is the top.
	Position int `json:"position"`
	// Expires is when the layer removes itself, if it has a lifetime.
	Expires *time.Time `json:"expires,omitempty"`
	// Preview is true for preview-only layers (rendered on the live map,
	// not sent to the lights).
	Preview bool `json:"preview,omitempty"`
}

// Request fields for push and edit, besides the common parameters (mapping,
// blend, opacity, brightness, fade_in, …), which may be given at the top
// level as well as in params.
//
//	id        push only: choose the layer id (default: the next number)
//	owner     push only: api (default) | cli | wled-device:<zone>/<n>
//	target    single area id (mutually exclusive with targets). In an edit
//	          without except it replaces the whole place with that one area.
//	targets   list of area ids (union of areas; mutually exclusive with target)
//	except    list of area ids subtracted from target/targets
//	effect    effect id, with params as its parameters; or
//	preset    preset id, with params as overrides; or
//	use       an effect or preset id (effects win a clash)
//	params    parameter values; in an edit they're merged, and null
//	          removes an override
//	replace   edit only: params replace the old ones instead of merging
//	lifetime  {"for": "10 s"} and/or {"until": RFC 3339}; null in an edit
//	          makes the layer permanent
//	for       shorthand for lifetime.for. In an edit it counts from now.
//	until     shorthand for lifetime.until
//	preview   push only: put the layer on the preview stack
var requestFields = []string{"id", "owner", "target", "targets", "except", "effect", "preset", "use", "params", "replace", "lifetime", "for", "until", "preview"}

type layerRoutes struct {
	api     *API
	preview bool
}

func (ls layerRoutes) stack() *stack.Stack { return ls.api.stackFor(ls.preview) }

func (api *API) stackFor(preview bool) *stack.Stack {
	if preview {
		return api.app.Preview
	}
	return api.app.Stack
}

func (ls layerRoutes) path(id string) string {
	if ls.preview {
		return Prefix + "preview/layers/" + id
	}
	return Prefix + "layers/" + id
}

// layers returns s's layers, top first, as the API shows them.
func (api *API) layers(s *stack.Stack, preview bool) []Layer {
	list := s.List()
	out := make([]Layer, len(list))
	for i, l := range list {
		out[i] = api.toLayer(l, i, preview)
	}
	return out
}

// toLayer is l as the API shows it: as App.Shown says, naming its saved
// look only while the library's version is the one it owns.
func (api *API) toLayer(l stack.Layer, pos int, preview bool) Layer {
	l = api.app.Shown(l)
	out := Layer{Layer: l, Position: pos, Preview: preview}
	if t, ok := l.Lifetime.Expires(l.Created); ok {
		out.Expires = &t
	}
	return out
}

func (ls layerRoutes) list(w http.ResponseWriter, r *http.Request) error {
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{"layers": ls.api.layers(ls.stack(), ls.preview)})
}

func (ls layerRoutes) find(id string) (Layer, error) {
	for _, l := range ls.api.layers(ls.stack(), ls.preview) {
		if l.ID == id {
			return l, nil
		}
	}
	return Layer{}, errorf(http.StatusNotFound, "no layer %q", id)
}

func (ls layerRoutes) get(w http.ResponseWriter, r *http.Request) error {
	l, err := ls.find(r.PathValue("id"))
	if err != nil {
		return err
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, l)
}

func (api *API) buildPushLayer(req *request) (stack.Layer, error) {
	if req.owner == stack.OwnerCalibration {
		return stack.Layer{}, errorf(http.StatusBadRequest, "owner %q is reserved for calibration mode", req.owner)
	}
	l := stack.Layer{
		ID: req.id, Owner: cmp.Or(req.owner, stack.OwnerAPI),
		Params: map[string]any{},
	}
	if err := api.setLook(&l, req); err != nil {
		return stack.Layer{}, err
	}
	switch {
	case req.targetsSet:
		l.SetPlace(req.targets, req.except)
	case req.target != "":
		l.SetPlace([]string{req.target}, req.except)
	case l.Preset != "":
		if p, ok := api.app.Current().Config.Preset(l.Preset); ok && len(p.Targets) > 0 {
			except := p.Except
			if req.exceptSet {
				except = req.except
			}
			l.SetPlace(p.Targets, except)
		} else {
			return stack.Layer{}, errorf(http.StatusBadRequest, "a layer needs a target area")
		}
	default:
		return stack.Layer{}, errorf(http.StatusBadRequest, "a layer needs a target area")
	}
	for k, v := range req.params {
		if v != nil {
			l.Params[k] = v
		}
	}
	if req.lifetime != nil {
		l.Lifetime = *req.lifetime
	}
	if err := api.check(&l); err != nil {
		return stack.Layer{}, err
	}
	return l, nil
}

func (ls layerRoutes) push(w http.ResponseWriter, r *http.Request) error {
	body, err := readJSON(r)
	if err != nil {
		return err
	}
	req, err := parseRequest(body, false)
	if err != nil {
		return err
	}
	preview := ls.preview || req.preview
	routes := layerRoutes{api: ls.api, preview: preview}
	l, err := ls.api.buildPushLayer(req)
	if err != nil {
		return err
	}
	if l.ID != "" {
		if _, ok := routes.stack().Get(l.ID); ok {
			return errorf(http.StatusConflict, "layer %q already exists", l.ID)
		}
	}
	pushed, err := ls.api.pushTo(httpserver.Source(r), routes.stack(), l, preview)
	if err != nil {
		return invalid(err)
	}
	w.Header().Set("Location", routes.path(pushed.ID))
	return httpserver.WritePrettyJSON(w, http.StatusCreated, ls.api.toLayer(pushed, 0, preview))
}

// replaceAll atomically replaces the entire stack (PUT /api/v1/layers),
// optionally applying fade_out to removed layers and setting master/zone
// brightness in the same call.
func (ls layerRoutes) replaceAll(w http.ResponseWriter, r *http.Request) error {
	body, err := readJSON(r)
	if err != nil {
		return err
	}
	for k := range body {
		switch k {
		case "layers", "fade_out", "master", "zones":
		default:
			return errorf(http.StatusBadRequest, "unknown field %q (fields: layers, fade_out, master, zones)", k)
		}
	}
	fadeOut := time.Duration(-1)
	if raw, ok := body["fade_out"]; ok && string(raw) != "null" {
		var d units.Duration
		if err := json.Unmarshal(raw, &d); err != nil {
			return errorf(http.StatusBadRequest, `fade_out: want a duration such as "60 s": %v`, err)
		}
		if d < 0 {
			return errorf(http.StatusBadRequest, "fade_out must be non-negative")
		}
		fadeOut = time.Duration(d)
	}
	var master *float64
	if raw, ok := body["master"]; ok && string(raw) != "null" {
		if ls.preview {
			return errorf(http.StatusBadRequest, "master cannot be set on preview layers")
		}
		v, err := level(raw)
		if err != nil {
			return errorf(http.StatusBadRequest, "master: %v", err)
		}
		master = &v
	}
	zones := map[string]float64{}
	if raw, ok := body["zones"]; ok && string(raw) != "null" {
		if ls.preview {
			return errorf(http.StatusBadRequest, "zones cannot be set on preview layers")
		}
		var m map[string]json.RawMessage
		if err := json.Unmarshal(raw, &m); err != nil {
			return errorf(http.StatusBadRequest, `zones: want {"zone-id": 0.5, …}`)
		}
		cfg := ls.api.app.Current().Config
		for z, raw := range m {
			v, err := level(raw)
			if err != nil {
				return errorf(http.StatusBadRequest, "zones.%s: %v", z, err)
			}
			if !hasZone(cfg, z) {
				return errorf(http.StatusBadRequest, "no zone %q", z)
			}
			zones[z] = v
		}
	}
	var built []stack.Layer
	if raw, ok := body["layers"]; ok && string(raw) != "null" {
		var items []map[string]json.RawMessage
		if err := json.Unmarshal(raw, &items); err != nil {
			return errorf(http.StatusBadRequest, "layers: want an array of layer objects")
		}
		seenIDs := map[string]bool{}
		for i, item := range items {
			req, err := parseRequest(item, false)
			if err != nil {
				return errorf(http.StatusBadRequest, "layers[%d]: %v", i, err)
			}
			if req.preview && !ls.preview {
				return errorf(http.StatusBadRequest, "layers[%d]: use PUT /api/v1/preview/layers for preview layers", i)
			}
			l, err := ls.api.buildPushLayer(req)
			if err != nil {
				return err
			}
			if l.ID != "" {
				if seenIDs[l.ID] {
					return errorf(http.StatusConflict, "duplicate layer id %q", l.ID)
				}
				seenIDs[l.ID] = true
			}
			built = append(built, l)
		}
	}

	// Everything validated — apply atomically.
	by := httpserver.Source(r)
	s := ls.stack()
	tx := s.Begin()
	tx.ClearWithFade(by, fadeOut)
	// Input is top-first (matching GET /api/v1/layers); push bottom-first.
	for i := len(built) - 1; i >= 0; i-- {
		l := built[i]
		if ls.preview && l.ID == "" {
			l.ID = ls.api.app.NextPreviewID()
		}
		if _, err := tx.Push(by, l); err != nil {
			tx.Abort()
			return invalid(err)
		}
	}
	notify, err := tx.Commit(nil)
	if err != nil {
		return invalid(err)
	}
	notify()
	if master != nil {
		if err := ls.api.app.SetMaster(by, *master); err != nil {
			return invalid(err)
		}
	}
	for z, v := range zones {
		if err := ls.api.app.SetZoneBrightness(by, z, v); err != nil {
			return invalid(err)
		}
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{"layers": ls.api.layers(s, ls.preview)})
}

// pushTo pushes l (see App.PushPreview for preview ids).
func (api *API) pushTo(by journal.By, s *stack.Stack, l stack.Layer, preview bool) (stack.Layer, error) {
	if preview {
		return api.app.PushPreview(by, l)
	}
	return s.Push(by, l)
}

func (ls layerRoutes) edit(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	body, err := readJSON(r)
	if err != nil {
		return err
	}
	req, err := parseRequest(body, true)
	if err != nil {
		return err
	}
	old, ok := ls.stack().Get(id)
	if !ok {
		return errorf(http.StatusNotFound, "no layer %q", id)
	}
	// The layer is edited as it is shown: one the library has moved away
	// from is a look written out (App.Shown), as the old program kept it.
	old = ls.api.app.Shown(old)
	next := old
	next.Params = maps.Clone(old.Params)
	if next.Params == nil || req.replace {
		next.Params = map[string]any{}
	}
	applyPlace := func(l *stack.Layer) {
		switch {
		case req.targetsSet:
			l.SetPlace(req.targets, req.except)
		case req.target != "":
			if req.exceptSet {
				l.SetPlace([]string{req.target}, req.except)
			} else {
				l.SetTarget(req.target)
			}
		case req.exceptSet:
			l.SetPlace(l.Areas(), req.except)
		}
	}
	applyPlace(&next)
	if req.effect != "" || req.preset != "" || req.use != "" {
		if err := ls.api.setLook(&next, req); err != nil {
			return err
		}
		if !req.replace && (next.Effect != old.Effect || next.Preset != old.Preset) {
			clearEffectParams(&next)
		}
	}
	for k, v := range req.params {
		if v == nil {
			delete(next.Params, k)
		} else {
			next.Params[k] = v
		}
	}
	if req.lifetimeSet {
		next.Lifetime = stack.Lifetime{}
		if req.lifetime != nil {
			next.Lifetime = *req.lifetime
		}
		// In an edit, "for" counts from now, not from creation.
		if d := next.Lifetime.For; d > 0 {
			until := ls.api.app.Clock.Now().Add(time.Duration(d))
			if next.Lifetime.Until.IsZero() || until.Before(next.Lifetime.Until) {
				next.Lifetime.Until = until
			}
			next.Lifetime.For = 0
		}
	}
	if err := ls.api.check(&next); err != nil {
		return err
	}
	edited, err := ls.stack().Edit(httpserver.Source(r), id, func(l *stack.Layer) {
		// Merge into the current layer while the stack lock is held. The
		// preflight snapshot may predate another successful PATCH.
		*l = ls.api.app.Shown(*l)
		if req.replace {
			l.Params = map[string]any{}
		}
		applyPlace(l)
		if req.effect != "" || req.preset != "" || req.use != "" {
			changed := l.Effect != next.Effect || l.Preset != next.Preset
			l.Effect, l.Preset, l.Base = next.Effect, next.Preset, next.Base
			if !req.replace && changed {
				clearEffectParams(l)
			}
		}
		for k, v := range req.params {
			if v == nil {
				delete(l.Params, k)
			} else {
				l.Params[k] = v
			}
		}
		if req.lifetimeSet {
			l.Lifetime = next.Lifetime
		}
	})
	if err != nil {
		return invalid(err)
	}
	l, err := ls.find(edited.ID)
	if err != nil {
		return err
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, l)
}

func parseFadeOutQuery(r *http.Request) (time.Duration, error) {
	vals, ok := r.URL.Query()["fade_out"]
	if !ok || len(vals) == 0 || vals[0] == "" {
		return -1, nil
	}
	d, err := units.ParseDuration(vals[0])
	if err != nil {
		return -1, errorf(http.StatusBadRequest, `fade_out: want a duration such as "60 s": %v`, err)
	}
	if d < 0 {
		return -1, errorf(http.StatusBadRequest, "fade_out must be non-negative")
	}
	return time.Duration(d), nil
}

func (ls layerRoutes) remove(w http.ResponseWriter, r *http.Request) error {
	fadeOut, err := parseFadeOutQuery(r)
	if err != nil {
		return err
	}
	if fadeOut >= 0 {
		err = ls.stack().RemoveWithFade(httpserver.Source(r), r.PathValue("id"), fadeOut)
	} else {
		err = ls.stack().Remove(httpserver.Source(r), r.PathValue("id"))
	}
	if err != nil {
		return invalid(err)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// clear removes every layer, or only those of ?owner=, with optional ?fade_out=.
func (ls layerRoutes) clear(w http.ResponseWriter, r *http.Request) error {
	fadeOut, err := parseFadeOutQuery(r)
	if err != nil {
		return err
	}
	s := ls.stack()
	owner, filtered := r.URL.Query()["owner"]
	var removed []string
	if !filtered {
		for _, l := range s.List() {
			removed = append(removed, l.ID)
		}
		if fadeOut >= 0 {
			s.ClearWithFade(httpserver.Source(r), fadeOut)
		} else {
			s.Clear(httpserver.Source(r))
		}
	} else {
		for _, l := range s.ByOwner(owner[0]) {
			var rerr error
			if fadeOut >= 0 {
				rerr = s.RemoveWithFade(httpserver.Source(r), l.ID, fadeOut)
			} else {
				rerr = s.Remove(httpserver.Source(r), l.ID)
			}
			if rerr == nil {
				removed = append(removed, l.ID)
			}
		}
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{"removed": nonNil(removed)})
}

// request is a parsed push or edit body.
type request struct {
	id, owner, target   string
	targets             []string
	except              []string
	targetsSet          bool
	exceptSet           bool
	effect, preset, use string
	params              map[string]any // nil values delete (edit)
	replace, preview    bool
	lifetime            *stack.Lifetime
	lifetimeSet         bool // lifetime, for or until was given (null clears, in an edit)
}

func parseRequest(body map[string]json.RawMessage, edit bool) (*request, error) {
	req := &request{params: map[string]any{}}
	str := func(name string, dst *string) error {
		raw, ok := body[name]
		if !ok || string(raw) == "null" {
			return nil
		}
		if err := json.Unmarshal(raw, dst); err != nil {
			return errorf(http.StatusBadRequest, "%s: want a string", name)
		}
		return nil
	}
	flag := func(name string, dst *bool) error {
		raw, ok := body[name]
		if !ok || string(raw) == "null" {
			return nil
		}
		if err := json.Unmarshal(raw, dst); err != nil {
			return errorf(http.StatusBadRequest, "%s: want true or false", name)
		}
		return nil
	}
	pushOnly := map[string]bool{"id": true, "owner": true, "preview": true}
	editOnly := map[string]bool{"replace": true}
	var unknown []string
	for k := range body {
		switch {
		case render.IsCommon(k):
		case !slices.Contains(requestFields, k):
			unknown = append(unknown, k)
		case edit && pushOnly[k]:
			return nil, errorf(http.StatusBadRequest, "%s can't be changed by an edit", k)
		case !edit && editOnly[k]:
			return nil, errorf(http.StatusBadRequest, "%s only applies to an edit", k)
		}
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		return nil, errorf(http.StatusBadRequest, "unknown field %s (put effect parameters in \"params\")", quoteList(unknown))
	}
	for name, dst := range map[string]*string{"id": &req.id, "owner": &req.owner, "target": &req.target,
		"effect": &req.effect, "preset": &req.preset, "use": &req.use} {
		if err := str(name, dst); err != nil {
			return nil, err
		}
	}
	strSlice := func(name string, dst *[]string, set *bool) error {
		raw, ok := body[name]
		if !ok {
			return nil
		}
		*set = true
		if string(raw) == "null" {
			return nil
		}
		if err := json.Unmarshal(raw, dst); err != nil {
			return errorf(http.StatusBadRequest, "%s: want an array of area ids", name)
		}
		for _, a := range *dst {
			if a == "" {
				return errorf(http.StatusBadRequest, "%s: area id must not be empty", name)
			}
		}
		return nil
	}
	if err := strSlice("targets", &req.targets, &req.targetsSet); err != nil {
		return nil, err
	}
	if err := strSlice("except", &req.except, &req.exceptSet); err != nil {
		return nil, err
	}
	if req.target != "" && req.targetsSet {
		return nil, errorf(http.StatusBadRequest, "give target or targets, not both")
	}
	if req.targetsSet && len(req.targets) == 0 {
		return nil, errorf(http.StatusBadRequest, "targets must not be empty")
	}
	for name, dst := range map[string]*bool{"replace": &req.replace, "preview": &req.preview} {
		if err := flag(name, dst); err != nil {
			return nil, err
		}
	}
	n := 0
	for _, s := range []string{req.effect, req.preset, req.use} {
		if s != "" {
			n++
		}
	}
	if n > 1 {
		return nil, errorf(http.StatusBadRequest, "give only one of effect, preset or use")
	}
	if !edit && n == 0 {
		return nil, errorf(http.StatusBadRequest, "a layer needs an effect or a preset")
	}
	if raw, ok := body["params"]; ok && string(raw) != "null" {
		if err := json.Unmarshal(raw, &req.params); err != nil {
			return nil, errorf(http.StatusBadRequest, "params: want an object of parameter values")
		}
	}
	// Common parameters at the top level override params.
	for k, raw := range body {
		if render.IsCommon(k) {
			var v any
			if err := json.Unmarshal(raw, &v); err != nil {
				return nil, errorf(http.StatusBadRequest, "%s: %v", k, err)
			}
			req.params[k] = v
		}
	}
	if err := parseLifetime(body, req); err != nil {
		return nil, err
	}
	return req, nil
}

func parseLifetime(body map[string]json.RawMessage, req *request) error {
	var lt stack.Lifetime
	set, any := false, false
	if raw, ok := body["lifetime"]; ok {
		set = true
		if string(raw) != "null" {
			if err := json.Unmarshal(raw, &lt); err != nil {
				return errorf(http.StatusBadRequest, `lifetime: want {"for": "10 s"} or {"until": "2026-01-01T23:00:00Z"}: %v`, err)
			}
			any = true
		}
	}
	if raw, ok := body["for"]; ok && string(raw) != "null" {
		var d units.Duration
		if err := json.Unmarshal(raw, &d); err != nil {
			return errorf(http.StatusBadRequest, `for: want a duration such as "10 s": %v`, err)
		}
		lt.For, set, any = d, true, true
	}
	if raw, ok := body["until"]; ok && string(raw) != "null" {
		var t time.Time
		if err := json.Unmarshal(raw, &t); err != nil {
			return errorf(http.StatusBadRequest, `until: want an RFC 3339 time such as "2026-01-01T23:00:00Z"`)
		}
		lt.Until, set, any = t, true, true
	}
	if lt.For < 0 {
		return errorf(http.StatusBadRequest, "lifetime: for must be positive")
	}
	req.lifetimeSet = set
	if any {
		req.lifetime = &lt
	}
	return nil
}

// setLook sets l's effect or preset from req, resolving "use".
func (api *API) setLook(l *stack.Layer, req *request) error {
	v := api.app.Current()
	effect, preset := req.effect, req.preset
	if req.use != "" {
		if d, ok := api.app.Effects.Get(req.use); ok && !d.Internal {
			effect = req.use
		} else if _, ok := v.Config.Preset(req.use); ok {
			preset = req.use
		} else {
			return errorf(http.StatusBadRequest, "no effect or preset %q (effects: %s; presets: %s)",
				req.use, quoteList(api.effectIDs()), quoteList(presetIDs(v)))
		}
	}
	if effect != "" {
		if d, ok := api.app.Effects.Get(effect); !ok || d.Internal {
			return errorf(http.StatusBadRequest, "no effect %q (effects: %s)", effect, quoteList(api.effectIDs()))
		}
	}
	if preset != "" {
		if _, ok := v.Config.Preset(preset); !ok {
			return errorf(http.StatusBadRequest, "no preset %q (presets: %s)", preset, quoteList(presetIDs(v)))
		}
	}
	l.Effect, l.Preset, l.Name, l.Base = effect, preset, "", nil
	// The layer owns the look it is given, as the library has it now
	// (decision 17), and is checked, and changed, with that version.
	if preset != "" {
		if err := api.app.FillBase(l); err != nil {
			return errorf(http.StatusBadRequest, "%v", err)
		}
	}
	return nil
}

// clearEffectParams drops the old look's overrides when switching looks,
// keeping only the common layer parameters.
func clearEffectParams(l *stack.Layer) {
	for k := range l.Params {
		if !render.IsCommon(k) {
			delete(l.Params, k)
		}
	}
}

// layerEffect returns the effect a layer uses, through its preset.
func (api *API) layerEffect(l *stack.Layer) *render.Def {
	id := l.Effect
	if b := l.Base; l.Preset != "" && b != nil && b.Preset == l.Preset {
		id = b.Effect // the look it owns
	} else if l.Preset != "" {
		p, ok := api.app.Current().Config.Preset(l.Preset)
		if !ok {
			return nil
		}
		id = p.Effect
	}
	def, _ := api.app.Effects.Get(id)
	return def
}

// check validates a layer with friendlier messages than the engine's for
// the common mistakes (an unknown area or parameter), then with the
// engine itself.
func (api *API) check(l *stack.Layer) error {
	v := api.app.Current()
	for _, id := range append(l.Areas(), l.Except...) {
		if _, ok := v.Layout.Area(id); !ok {
			var ids []string
			for _, a := range v.Layout.Areas {
				ids = append(ids, a.ID)
			}
			return errorf(http.StatusBadRequest, "no area %q (areas: %s)", id, quoteList(ids))
		}
	}
	if def := api.layerEffect(l); def != nil {
		var unknown []string
		for k := range l.Params {
			if !render.IsCommon(k) && !slices.ContainsFunc(def.Params, func(p render.Param) bool { return p.Name == k }) {
				unknown = append(unknown, k)
			}
		}
		if len(unknown) > 0 {
			sort.Strings(unknown)
			var names []string
			for _, p := range def.Params {
				names = append(names, p.Name)
			}
			return errorf(http.StatusBadRequest, "effect %q has no parameter %s (its parameters: %s; common: %s)",
				def.ID, quoteList(unknown), orNone(names), commonNames())
		}
	}
	if err := v.Engine.Check(l); err != nil {
		return errorf(http.StatusBadRequest, "invalid layer: %v", err)
	}
	return nil
}

func (api *API) effectIDs() []string {
	var ids []string
	for _, d := range api.app.Effects.All() {
		ids = append(ids, d.ID)
	}
	return ids
}

func presetIDs(v app.View) []string {
	var ids []string
	for _, p := range v.Config.Presets {
		ids = append(ids, p.ID)
	}
	return ids
}

func commonNames() string {
	var names []string
	for _, p := range render.CommonParams {
		names = append(names, p.Name)
	}
	return strings.Join(names, ", ")
}

func quoteList(s []string) string {
	if len(s) == 0 {
		return "none"
	}
	q := make([]string, len(s))
	for i, x := range s {
		q[i] = fmt.Sprintf("%q", x)
	}
	return strings.Join(q, ", ")
}

func orNone(s []string) string {
	if len(s) == 0 {
		return "none"
	}
	return strings.Join(s, ", ")
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}
