// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/schedule"
)

// A library is one kind of thing kept in the data folder's library.yaml:
// GET lists it, PUT {id} saves one entry (the body is the entry), DELETE
// {id} takes one out. Each write holds the data gate for its one change.
type library struct {
	name string
	list func(api *API, h app.Held) (any, error)
	// put and del make the change; told, if not nil, is run once the gate
	// is let go (it records the change in the history).
	put func(api *API, h app.Held, by journal.By, id string, body []byte) (told func(), err error)
	del func(api *API, h app.Held, by journal.By, id string) (told func(), err error)
}

var libraries = []library{
	{"shows", listShows, putShow, deleteShow},
	{"travels", listTravels, putTravel, deleteTravel},
	{"zones", listZones, putZone, deleteZone},
	{"schedule", listSchedule, putTimed, deleteTimed},
}

func (api *API) libList(k library) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		h, unlock := api.app.LockData()
		out, err := k.list(api, h)
		unlock()
		if err != nil {
			return libError(err)
		}
		return httpserver.WritePrettyJSON(w, http.StatusOK, out)
	}
}

func (api *API) libPut(k library) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			return errorf(http.StatusBadRequest, "request body: %v", err)
		}
		return api.libWrite(w, k, func(h app.Held) (func(), error) {
			return k.put(api, h, httpserver.Source(r), r.PathValue("id"), body)
		})
	}
}

func (api *API) libDelete(k library) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		return api.libWrite(w, k, func(h app.Held) (func(), error) {
			return k.del(api, h, httpserver.Source(r), r.PathValue("id"))
		})
	}
}

// libWrite makes one change under the data gate and replies with the
// library as it is after it.
func (api *API) libWrite(w http.ResponseWriter, k library, change func(app.Held) (func(), error)) error {
	h, unlock := api.app.LockData()
	told, err := change(h)
	unlock()
	if err != nil {
		return libError(err)
	}
	if told != nil {
		told()
	}
	api.hub.mark("shows", "schedule", "site_gen")
	h, unlock = api.app.LockData()
	out, err := k.list(api, h)
	unlock()
	if err != nil {
		return libError(err)
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, out)
}

// libError maps a library write's refusal to a status: what was asked is
// wrong (400), isn't there (404), or can't be kept here now (409).
func libError(err error) error {
	var e *APIError
	switch {
	case errors.As(err, &e):
		return e
	case errors.Is(err, app.ErrBadShow), errors.Is(err, app.ErrTravelFit), errors.Is(err, app.ErrPlacesShadow):
		return errorf(http.StatusBadRequest, "%v", err)
	}
	return errorf(http.StatusConflict, "%v", err)
}

// strictJSON decodes body into v, refusing unknown fields.
func strictJSON(body []byte, v any) error {
	dec := json.NewDecoder(strings.NewReader(string(body)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errorf(http.StatusBadRequest, "request body: %v", err)
	}
	if dec.More() {
		return errorf(http.StatusBadRequest, "request body: want one JSON object")
	}
	return nil
}

// Shows.

// LibShow is a show in effect: the config's, or one saved here.
type LibShow struct {
	config.Show
	Saved bool `json:"saved"`
}

func listShows(api *API, _ app.Held) (any, error) {
	out := []LibShow{}
	for _, s := range api.app.Current().Config.ShowsInEffect() {
		out = append(out, LibShow{Show: s, Saved: s.Saved})
	}
	return out, nil
}

func putShow(_ *API, h app.Held, by journal.By, id string, body []byte) (func(), error) {
	var s config.Show
	if err := strictJSON(body, &s); err != nil {
		return nil, err
	}
	if s.ID != "" && s.ID != id {
		return nil, errorf(http.StatusBadRequest, "id %q in the body is not %q", s.ID, id)
	}
	s.ID = id
	return h.SetSavedShow(by, app.ShowChange{ID: id, Show: &s, What: journal.SaveShow, Text: "saved show " + id})
}

func deleteShow(api *API, h app.Held, by journal.By, id string) (func(), error) {
	if _, ok := api.app.Current().Config.SavedShow(id); !ok {
		return nil, errorf(http.StatusNotFound, "no show %q saved here", id)
	}
	return h.SetSavedShow(by, app.ShowChange{ID: id, What: journal.DeleteShow, Text: "deleted show " + id})
}

// Travels.

// LibTravel is a travel in use, with the fields that define it.
type LibTravel struct {
	Travel
	Name   string         `json:"name,omitempty"`
	Fields map[string]any `json:"fields"`
}

func listTravels(api *API, _ app.Held) (any, error) {
	v := api.app.Current()
	out := []LibTravel{}
	for _, t := range travels(v) {
		out = append(out, LibTravel{Travel: t, Name: v.Config.Travels.Names[t.ID], Fields: v.Config.TravelFields(t.ID)})
	}
	return out, nil
}

func putTravel(api *API, h app.Held, by journal.By, id string, body []byte) (func(), error) {
	if !config.ValidTravelID(id) {
		return nil, errorf(http.StatusBadRequest, "travel id %q: use letters, digits, '.', '_' and '-'", id)
	}
	var fields map[string]any
	if err := strictJSON(body, &fields); err != nil {
		return nil, err
	}
	if f, ok := fields["id"]; ok {
		if f != id {
			return nil, errorf(http.StatusBadRequest, "id %v in the body is not %q", f, id)
		}
		delete(fields, "id")
	}
	name, _ := fields["name"].(string)
	delete(fields, "name")
	s, err := config.ParseTravel(id, fields)
	if err != nil {
		return nil, errorf(http.StatusBadRequest, "%v", err)
	}
	t := api.app.Current().Config.Travels.Clone()
	if i := t.Find(id); i >= 0 {
		t.Saved[i] = s
	} else {
		t.Saved = append(t.Saved, s)
	}
	t.Deleted = slices.DeleteFunc(t.Deleted, func(d string) bool { return d == id })
	if name != "" {
		if t.Names == nil {
			t.Names = map[string]string{}
		}
		t.Names[id] = name
	}
	_, told, err := h.SetTravels(app.TravelsWrite{Travels: t, By: by, Text: "saved travel " + id, IDs: []string{id}, Things: []string{id}, Words: "saved"})
	return told, err
}

func deleteTravel(api *API, h app.Held, by journal.By, id string) (func(), error) {
	cfg := api.app.Current().Config
	t := cfg.Travels.Clone()
	i := t.Find(id)
	if i < 0 {
		return nil, errorf(http.StatusNotFound, "no travel %q saved here", id)
	}
	t.Saved = slices.Delete(t.Saved, i, i+1)
	if !cfg.TravelFromConfig(id) {
		t.Deleted = append(t.Deleted, id)
		delete(t.Names, id)
	}
	_, told, err := h.SetTravels(app.TravelsWrite{Travels: t, By: by, Text: "deleted travel " + id, IDs: []string{id}, Things: []string{id}, Words: "deleted"})
	return told, err
}

// Zones: the groups of places made here (the config's zones are in site).
// A PUT to a config zone's id, or a strip's ("run:<strip>"), with only a
// name renames it; its DELETE takes the name given here away.

// LibZone is a zone made here of other places.
type LibZone struct {
	ID    string   `json:"id"`
	Name  string   `json:"name,omitempty"`
	Zones []string `json:"zones"`
}

func listZones(api *API, _ app.Held) (any, error) {
	return groupsOf(api.app.Current().Config.Places), nil
}

func groupsOf(p config.Places) []LibZone {
	out := []LibZone{}
	for _, g := range p.Groups {
		out = append(out, LibZone{ID: g.ID, Name: p.Names[g.ID], Zones: slices.Clone(g.Places)})
	}
	return out
}

func putZone(api *API, h app.Held, by journal.By, id string, body []byte) (func(), error) {
	var z LibZone
	if err := strictJSON(body, &z); err != nil {
		return nil, err
	}
	if z.ID != "" && z.ID != id {
		return nil, errorf(http.StatusBadRequest, "id %q in the body is not %q", z.ID, id)
	}
	v := api.app.Current()
	p := v.Config.Places.Clone()
	if _, ok := v.Layout.Area(id); ok {
		if len(z.Zones) > 0 || z.Name == "" {
			return nil, errorf(http.StatusBadRequest, "%s is in the config files: give it only a name", id)
		}
		if p.Names == nil {
			p.Names = map[string]string{}
		}
		p.Names[id] = z.Name
		_, told, err := h.SetPlaces(app.PlacesWrite{Places: p, By: by, Text: "renamed " + id, IDs: []string{id}, Things: []string{id}, Words: "renamed"})
		return told, err
	}
	if len(z.Zones) == 0 {
		return nil, errorf(http.StatusBadRequest, "a zone needs member zones")
	}
	g := config.PlaceGroup{ID: id, Places: z.Zones}
	if i := slices.IndexFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == id }); i >= 0 {
		p.Groups[i] = g
	} else {
		p.Groups = append(p.Groups, g)
	}
	if z.Name != "" {
		if p.Names == nil {
			p.Names = map[string]string{}
		}
		p.Names[id] = z.Name
	}
	_, told, err := h.SetPlaces(app.PlacesWrite{Places: p, By: by, Text: "saved zone " + id, IDs: []string{id}, Things: []string{id}, Words: "saved"})
	return told, err
}

func deleteZone(api *API, h app.Held, by journal.By, id string) (func(), error) {
	p := api.app.Current().Config.Places.Clone()
	i := slices.IndexFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == id })
	if _, named := p.Names[id]; i < 0 && !named {
		return nil, errorf(http.StatusNotFound, "no zone %q made or named here", id)
	}
	if i >= 0 {
		p.Groups = slices.Delete(p.Groups, i, i+1)
	}
	delete(p.Names, id)
	_, told, err := h.SetPlaces(app.PlacesWrite{Places: p, By: by, Text: "deleted zone " + id, IDs: []string{id}, Things: []string{id}, Words: "deleted"})
	return told, err
}

// Other names and orders, kept with the places or the travels:
//
//	PUT /api/v1/places/{id}/also  ["doorstep"]  other names the place is found by ([] for none)
//	PUT /api/v1/order/{id}        ["a", "b"]    the order given here: id is zones, places, groups or travels

func putAlso(api *API, h app.Held, by journal.By, id string, body []byte) (func(), error) {
	var also []string
	if err := strictJSON(body, &also); err != nil {
		return nil, err
	}
	for _, a := range also {
		if strings.TrimSpace(a) == "" {
			return nil, errorf(http.StatusBadRequest, "an other name can't be blank")
		}
	}
	v := api.app.Current()
	p := v.Config.Places.Clone()
	if _, ok := v.Layout.Area(id); !ok && !slices.ContainsFunc(p.Groups, func(g config.PlaceGroup) bool { return g.ID == id }) {
		return nil, errorf(http.StatusNotFound, "no place %q", id)
	}
	if len(also) == 0 {
		delete(p.Also, id)
	} else {
		if p.Also == nil {
			p.Also = map[string][]string{}
		}
		p.Also[id] = also
	}
	_, told, err := h.SetPlaces(app.PlacesWrite{Places: p, By: by, Text: "named " + id, IDs: []string{id}, Things: []string{id}, Words: "named"})
	return told, err
}

func putOrder(api *API, h app.Held, by journal.By, kind string, body []byte) (func(), error) {
	var ids []string
	if err := strictJSON(body, &ids); err != nil {
		return nil, err
	}
	cfg := api.app.Current().Config
	if kind == "travels" {
		t := cfg.Travels.Clone()
		t.Order = ids
		_, told, err := h.SetTravels(app.TravelsWrite{Travels: t, By: by, Text: "reordered travels", IDs: ids, Things: ids, Words: "moved"})
		return told, err
	}
	p := cfg.Places.Clone()
	switch kind {
	case "zones":
		p.Order.Zones = ids
	case "places":
		p.Order.Places = ids
	case "groups":
		p.Order.Groups = ids
	default:
		return nil, errorf(http.StatusNotFound, "no order %q: zones, places, groups or travels", kind)
	}
	_, told, err := h.SetPlaces(app.PlacesWrite{Places: p, By: by, Text: "reordered " + kind, IDs: ids, Things: ids, Words: "moved"})
	return told, err
}

// Schedule: timed looks. A write is kept and then the app reloads, which
// hands the new schedule to its runner.

func readSchedule(h app.Held) (schedule.Doc, error) {
	b, err := h.Read(schedule.File)
	if errors.Is(err, fs.ErrNotExist) {
		return schedule.Doc{Schema: schedule.SchemaVersion, Entries: []schedule.Entry{}}, nil
	}
	if err != nil {
		return schedule.Doc{}, err
	}
	return schedule.Decode(b)
}

func listSchedule(_ *API, h app.Held) (any, error) {
	d, err := readSchedule(h)
	if err != nil {
		return nil, err
	}
	if d.Entries == nil {
		d.Entries = []schedule.Entry{}
	}
	return d.Entries, nil
}

func putTimed(api *API, h app.Held, by journal.By, id string, body []byte) (func(), error) {
	var e schedule.Entry
	if err := strictJSON(body, &e); err != nil {
		return nil, err
	}
	if e.ID != "" && e.ID != id {
		return nil, errorf(http.StatusBadRequest, "id %q in the body is not %q", e.ID, id)
	}
	e.ID = id
	d, err := readSchedule(h)
	if err != nil {
		return nil, err
	}
	d = d.Clone()
	if old, i := d.Find(id); i >= 0 {
		e.Order = old.Order
		d.Entries[i] = e
	} else {
		e.Order = d.NextOrder()
		d.Insert(e)
	}
	if bad := e.Check(); len(bad) > 0 {
		return nil, errorf(http.StatusBadRequest, "%s", strings.Join(bad, "; "))
	}
	return api.keepSchedule(h, by, d, id, "saved timed look "+id)
}

func deleteTimed(api *API, h app.Held, by journal.By, id string) (func(), error) {
	d, err := readSchedule(h)
	if err != nil {
		return nil, err
	}
	d = d.Clone()
	_, i := d.Find(id)
	if i < 0 {
		return nil, errorf(http.StatusNotFound, "no timed look %q", id)
	}
	d.Entries = slices.Delete(d.Entries, i, i+1)
	return api.keepSchedule(h, by, d, id, "deleted timed look "+id)
}

// putLocation sets where the house is for the schedule (PUT
// /api/v1/location, {latitude, longitude, time_zone}); null takes it
// away, so glowstack.yaml's is used.
func putLocation(api *API, h app.Held, by journal.By, _ string, body []byte) (func(), error) {
	var where *schedule.Location
	if err := strictJSON(body, &where); err != nil {
		return nil, err
	}
	if where != nil {
		if err := where.Check(); err != nil {
			return nil, errorf(http.StatusBadRequest, "%v", err)
		}
	}
	d, err := readSchedule(h)
	if err != nil {
		return nil, err
	}
	d = d.Clone()
	d.Location = where
	return api.keepSchedule(h, by, d, "location", "set where the house is")
}

func (api *API) keepSchedule(h app.Held, by journal.By, d schedule.Doc, id, text string) (func(), error) {
	data := schedule.Encode(d)
	if _, err := schedule.Decode(data); err != nil {
		return nil, errorf(http.StatusBadRequest, "%v", err)
	}
	if err := h.Keep(schedule.File, data, nil, nil, nil); err != nil {
		return nil, err
	}
	return func() {
		api.app.Journal.Record(journal.Entry{By: by, What: journal.Timed, IDs: []string{id}, Text: by.Name() + " " + text})
		api.app.Reload()
	}, nil
}

// Controllers: the mark that a controller is switched off on purpose (a
// note for the health checks, never a power command).
//
//	GET /api/v1/controllers        [{id, powered_off}]
//	GET /api/v1/controllers/{id}   {id, powered_off}
//	PUT /api/v1/controllers/{id}   {"powered_off": true}
var controllers = library{name: "controllers", list: listControllers, put: putController}

// LibController is a controller and its mark.
type LibController struct {
	ID         string `json:"id"`
	PoweredOff bool   `json:"powered_off"`
}

func (api *API) controller(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	v := api.app.Current()
	if !slices.ContainsFunc(v.Layout.Controllers, func(lc layout.Controller) bool { return lc.ID == id }) {
		return errorf(http.StatusNotFound, "no controller %q", id)
	}
	return httpserver.WritePrettyJSON(w, http.StatusOK, LibController{
		ID:         id,
		PoweredOff: slices.Contains(v.Config.Places.ExpectedOff, id),
	})
}

func listControllers(api *API, _ app.Held) (any, error) {
	v := api.app.Current()
	out := []LibController{}
	for _, c := range v.Layout.Controllers {
		out = append(out, LibController{ID: c.ID, PoweredOff: slices.Contains(v.Config.Places.ExpectedOff, c.ID)})
	}
	return out, nil
}

func putController(api *API, h app.Held, by journal.By, id string, body []byte) (func(), error) {
	var c LibController
	if err := strictJSON(body, &c); err != nil {
		return nil, err
	}
	if c.ID != "" && c.ID != id {
		return nil, errorf(http.StatusBadRequest, "id %q in the body is not %q", c.ID, id)
	}
	v := api.app.Current()
	if !slices.ContainsFunc(v.Layout.Controllers, func(lc layout.Controller) bool { return lc.ID == id }) {
		return nil, errorf(http.StatusNotFound, "no controller %q", id)
	}
	p := v.Config.Places.Clone()
	p.ExpectedOff = slices.DeleteFunc(p.ExpectedOff, func(o string) bool { return o == id })
	words := "marked on"
	if c.PoweredOff {
		p.ExpectedOff = append(p.ExpectedOff, id)
		slices.Sort(p.ExpectedOff)
		words = "marked off"
	}
	if len(p.ExpectedOff) == 0 {
		p.ExpectedOff = nil
	}
	_, told, err := h.SetPlaces(app.PlacesWrite{Places: p, By: by, Text: words + " " + id, IDs: []string{id}, Things: []string{id}, Words: words})
	return told, err
}
