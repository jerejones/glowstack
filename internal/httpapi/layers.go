// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/httpserver"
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
	// Occlusion is how much of the layer the layers above it hide.
	Occlusion Occlusion `json:"occlusion"`
	// Pitch is the meters between lights the engine resolves the layer's
	// lengths at (its place's most common pitch); 0 when it can't resolve.
	Pitch float64 `json:"pitch"`
}

// Request fields for push and edit, besides the common parameters (travel,
// blend, opacity, brightness, fade_in, …), which may be given at the top
// level as well as in params.
//
//	id        push only: choose the layer id (default: the next number)
//	owner     push only: api (default) | cli | wled-device:<zone>/<n>
//	remove_area  edit only, alone: subtract this zone or group
//	add_area     edit only: add this zone or group, keeping unrelated exclusions
//	target    single zone id (mutually exclusive with targets). In an edit
//	          without except it replaces the whole target with that one zone.
//	targets   list of zone ids (union of zones; mutually exclusive with target)
//	except    list of zone ids subtracted from target/targets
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
//	drag_id   writes with the same drag_id one after another are one undo
//	          step (a slider being dragged); a put-on of several layers
//	          sharing one drag_id is one step too
var requestFields = []string{"remove_area", "add_area", "drag_id", "id", "owner", "target", "targets", "except", "effect", "preset", "use", "params", "replace", "lifetime", "for", "until"}

type layerRoutes struct {
	api *API
}

func (ls layerRoutes) stack() *stack.Stack { return ls.api.app.Stack }

func (ls layerRoutes) path(id string) string { return Prefix + "layers/" + id }

// layers returns s's layers, top first, as the API shows them.
func (api *API) layers(s *stack.Stack) []Layer {
	list := s.List()
	out := make([]Layer, len(list))
	for i, l := range list {
		out[i] = api.toLayer(l, i)
	}
	return out
}

// toLayer is l as the API shows it: as App.Shown says, naming its saved
// look only while the library's version is the one it owns.
func (api *API) toLayer(l stack.Layer, pos int) Layer {
	l = api.app.Shown(l)
	out := Layer{Layer: l, Position: pos, Occlusion: api.occ.of(l.ID)}
	if L, err := api.app.Current().Engine.Inspect(&l); err == nil {
		out.Pitch = L.Pitch
	}
	if t, ok := l.Lifetime.Expires(l.Created); ok {
		out.Expires = &t
	}
	return out
}

func (ls layerRoutes) list(w http.ResponseWriter, r *http.Request) error {
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{"layers": ls.api.layers(ls.stack())})
}

func (ls layerRoutes) find(id string) (Layer, error) {
	for _, l := range ls.api.layers(ls.stack()) {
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
			return stack.Layer{}, errorf(http.StatusBadRequest, "a layer needs a target zone")
		}
	default:
		return stack.Layer{}, errorf(http.StatusBadRequest, "a layer needs a target zone")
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
	l, err := ls.api.buildPushLayer(req)
	if err != nil {
		return err
	}
	if l.ID != "" {
		if _, ok := ls.stack().Get(l.ID); ok {
			return errorf(http.StatusConflict, "layer %q already exists", l.ID)
		}
	}
	var pushed stack.Layer
	if err := ls.api.app.Undoable(req.dragID, "add a layer", func() (err error) {
		pushed, err = ls.stack().Push(httpserver.Source(r), l)
		return err
	}); err != nil {
		return invalid(err)
	}
	w.Header().Set("Location", ls.path(pushed.ID))
	return httpserver.WritePrettyJSON(w, http.StatusCreated, ls.api.toLayer(pushed, 0))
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
	var removed bool
	err = ls.api.app.Undoable(req.dragID, "change layer "+id, func() error {
		_, err := ls.stack().EditChecked(httpserver.Source(r), id, func(l *stack.Layer) error {
			return ls.api.editLayer(l, req)
		})
		if errors.Is(err, stack.ErrTakenOff) {
			removed = true
			return nil
		}
		return err
	})
	if errors.Is(err, stack.ErrNotFound) {
		return errorf(http.StatusNotFound, "no layer %q", id)
	}
	if err != nil {
		return invalid(err)
	}
	if removed {
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	l, err := ls.find(id)
	if err != nil {
		return err
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, l)
}

// editLayer merges into a private copy of the current layer under the stack lock.
func (api *API) editLayer(l *stack.Layer, req *request) error {
	*l = api.app.Shown(*l)
	if l.Params == nil || req.replace {
		l.Params = map[string]any{}
	}
	switch {
	case req.removeArea != "":
		// Stack checks the remaining place and takes an empty layer off.
		return api.changeArea(l, req.removeArea, true)
	case req.addArea != "":
		if err := api.changeArea(l, req.addArea, false); err != nil {
			return err
		}
	case req.targetsSet:
		l.SetPlace(req.targets, req.except)
	case req.target != "":
		l.SetPlace([]string{req.target}, req.except)
	case req.exceptSet:
		l.SetPlace(l.Areas(), req.except)
	}
	if req.effect != "" || req.preset != "" || req.use != "" {
		effect, preset := l.Effect, l.Preset
		if err := api.setLook(l, req); err != nil {
			return err
		}
		if !req.replace && (l.Effect != effect || l.Preset != preset) {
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
		l.Lifetime = stack.Lifetime{}
		if req.lifetime != nil {
			l.Lifetime = *req.lifetime
		}
		// In an edit, "for" counts from now, not from creation.
		if d := l.Lifetime.For; d > 0 {
			until := api.app.Clock.Now().Add(time.Duration(d))
			if l.Lifetime.Until.IsZero() || until.Before(l.Lifetime.Until) {
				l.Lifetime.Until = until
			}
			l.Lifetime.For = 0
		}
	}
	return api.check(l)
}

func (api *API) changeArea(l *stack.Layer, id string, remove bool) error {
	v := api.app.Current()
	areas := []string{id}
	if group := v.Config.Places.Group(id); group != nil {
		areas = group.Places
	}
	if !remove {
		for _, area := range areas {
			l.AddArea(area)
		}
	}
	var lit []string
	for _, area := range areas {
		on, total, err := v.Engine.Showing(l, area)
		if err != nil {
			return err
		}
		if !remove && on < total {
			return fmt.Errorf("part of %q is still excluded", area)
		}
		if on > 0 {
			lit = append(lit, area)
		}
	}
	if remove {
		if len(lit) == 0 {
			return fmt.Errorf("layer %q isn't on %q", l.ID, id)
		}
		l.TakeOffArea(lit...)
	}
	targets, err := v.Engine.LitFirst(l)
	if errors.Is(err, stack.ErrEmptyPlace) {
		return nil
	}
	if err != nil {
		return err
	}
	l.SetPlace(targets, l.Except)
	return nil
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
	err = ls.api.app.Undoable(r.URL.Query().Get("drag_id"), "remove layer "+r.PathValue("id"), func() error {
		if fadeOut >= 0 {
			return ls.stack().RemoveWithFade(httpserver.Source(r), r.PathValue("id"), fadeOut)
		}
		return ls.stack().Remove(httpserver.Source(r), r.PathValue("id"))
	})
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
	// Clearing nothing is no undo step.
	_ = ls.api.app.Undoable(r.URL.Query().Get("drag_id"), "clear layers", func() error {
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
		if len(removed) == 0 {
			return errNoChange
		}
		return nil
	})
	return httpserver.WritePrettyJSON(w, http.StatusOK, map[string]any{"removed": nonNil(removed)})
}

// errNoChange tells Undoable a change changed nothing, so it is no step.
var errNoChange = errors.New("no change")

// request is a parsed push or edit body.
type request struct {
	id, owner, target   string
	removeArea, addArea string
	dragID              string
	targets             []string
	except              []string
	targetsSet          bool
	exceptSet           bool
	effect, preset, use string
	params              map[string]any // nil values delete (edit)
	replace             bool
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
	pushOnly := map[string]bool{"id": true, "owner": true}
	editOnly := map[string]bool{"replace": true, "add_area": true, "remove_area": true}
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
	for name, dst := range map[string]*string{"id": &req.id, "drag_id": &req.dragID, "owner": &req.owner, "target": &req.target,
		"effect": &req.effect, "preset": &req.preset, "use": &req.use} {
		if err := str(name, dst); err != nil {
			return nil, err
		}
	}
	for _, f := range []struct {
		name string
		dst  *string
	}{{"remove_area", &req.removeArea}, {"add_area", &req.addArea}} {
		if _, ok := body[f.name]; !ok {
			continue
		}
		if err := str(f.name, f.dst); err != nil || *f.dst == "" {
			return nil, errorf(http.StatusBadRequest, "%s needs a place", f.name)
		}
		for k := range body {
			if k == f.name || k == "drag_id" {
				continue
			}
			if f.name == "remove_area" || k == "target" || k == "targets" || k == "except" {
				return nil, errorf(http.StatusBadRequest, "give %s or %s, not both", f.name, k)
			}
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
			return errorf(http.StatusBadRequest, "%s: want an array of zone ids", name)
		}
		for _, a := range *dst {
			if a == "" {
				return errorf(http.StatusBadRequest, "%s: zone id must not be empty", name)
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
	for name, dst := range map[string]*bool{"replace": &req.replace} {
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
			return errorf(http.StatusBadRequest, "no zone %q (zones: %s)", id, quoteList(ids))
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

func presetIDs(v app.Snapshot) []string {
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
