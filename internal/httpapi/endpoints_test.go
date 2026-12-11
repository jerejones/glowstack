// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
)

func TestGeometryAndSceneAnswerNotModified(t *testing.T) {
	f := newFixture(t, nil)
	for _, path := range []string{"/api/v1/geometry", "/api/v1/scene"} {
		rec := httptest.NewRecorder()
		f.h.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		tag := rec.Header().Get("ETag")
		if rec.Code != http.StatusOK || tag == "" || rec.Body.Len() == 0 {
			t.Fatalf("%s: %d, ETag %q, %d bytes", path, rec.Code, tag, rec.Body.Len())
		}
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("If-None-Match", tag)
		rec = httptest.NewRecorder()
		f.h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
			t.Errorf("%s with its ETag: %d, %d bytes", path, rec.Code, rec.Body.Len())
		}
	}
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/v1/geometry", nil))
	if b := rec.Body.Bytes(); len(b) < 4 || string(b[:4]) != "GSG1" {
		t.Errorf("geometry magic % x", b[:min(len(b), 4)])
	}
}

func TestLibraries(t *testing.T) {
	f := newFixture(t, nil)
	// The libraries answer with the whole list, a JSON array.
	list := func(method, path string, body any, want int) string {
		t.Helper()
		b, _ := json.Marshal(body)
		rec := httptest.NewRecorder()
		f.h.ServeHTTP(rec, httptest.NewRequest(method, path, bytes.NewReader(b)))
		if rec.Code != want {
			t.Fatalf("%s %s: %d, want %d: %s", method, path, rec.Code, want, rec.Body)
		}
		return rec.Body.String()
	}
	for _, k := range []string{"shows", "travels", "zones", "schedule"} {
		rec := httptest.NewRecorder()
		f.h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/v1/"+k, nil))
		if rec.Code != http.StatusOK || rec.Body.Bytes()[0] != '[' {
			t.Errorf("GET %s: %d %s", k, rec.Code, rec.Body)
		}
	}
	// A zone of places: saved, listed, resolved by places overlay and Why, deleted.
	if out := list("PUT", "/api/v1/zones/back", map[string]any{"name": "Back", "zones": []string{"shed", "yard"}}, http.StatusOK); !strings.Contains(out, `"back"`) {
		t.Errorf("zones after a save: %s", out)
	}
	if out := list("GET", "/api/v1/overlays/places", nil, http.StatusOK); !strings.Contains(out, `"zone": "back"`) {
		t.Errorf("places overlay missing saved group back: %s", out)
	}
	if out := list("GET", "/api/v1/why?zone=back", nil, http.StatusOK); !strings.Contains(out, `"id": "back"`) {
		t.Errorf("why for saved group back: %s", out)
	}
	if code, _ := f.do("PUT", "/api/v1/zones/empty", map[string]any{"zones": []string{}}); code != http.StatusBadRequest {
		t.Errorf("a zone with no places: %d", code)
	}
	if out := list("DELETE", "/api/v1/zones/back", nil, http.StatusOK); strings.Contains(out, `"back"`) {
		t.Errorf("zones after a delete: %s", out)
	}
	// A config zone and a strip are renamed, read back via GET /api/v1/site, and the name taken away.
	list("PUT", "/api/v1/zones/porch", map[string]any{"name": "Front porch"}, http.StatusOK)
	list("PUT", "/api/v1/zones/run:shed-eave", map[string]any{"name": "Main eave"}, http.StatusOK)
	if out := list("GET", "/api/v1/site", nil, http.StatusOK); !strings.Contains(out, `"name":"Front porch"`) || !strings.Contains(out, `"name":"Main eave"`) {
		t.Errorf("site missing saved renames: %s", out)
	}
	if code, _ := f.do("PUT", "/api/v1/zones/porch", map[string]any{"zones": []string{"shed"}}); code != http.StatusBadRequest {
		t.Errorf("a config zone given members: %d", code)
	}
	list("DELETE", "/api/v1/zones/porch", nil, http.StatusOK)
	if out := list("GET", "/api/v1/site", nil, http.StatusOK); strings.Contains(out, `"name":"Front porch"`) {
		t.Errorf("site still has deleted rename: %s", out)
	}
	// A travel keeps its name; one deleted comes back with a PUT.
	if out := list("PUT", "/api/v1/travels/mine", map[string]any{"kind": "index", "name": "Mine"}, http.StatusOK); !strings.Contains(out, `"name": "Mine"`) {
		t.Errorf("travels after a named save: %s", out)
	}
	list("DELETE", "/api/v1/travels/mine", nil, http.StatusOK)
	if d := f.app.Current().Config.Travels.Deleted; !slices.Contains(d, "mine") {
		t.Errorf("deleted travels after a delete: %v", d)
	}
	list("PUT", "/api/v1/travels/mine", map[string]any{"kind": "index"}, http.StatusOK)
	if tr := f.app.Current().Config.Travels; slices.Contains(tr.Deleted, "mine") || tr.Find("mine") < 0 {
		t.Errorf("travels after a restore: %+v", tr)
	}
	// A controller is marked powered off, read back via GET /api/v1/controllers/{id}, then on.
	if out := list("PUT", "/api/v1/controllers/shed", map[string]any{"powered_off": true}, http.StatusOK); !strings.Contains(out, `"powered_off": true`) {
		t.Errorf("controllers after a mark: %s", out)
	}
	if out := list("GET", "/api/v1/controllers/shed", nil, http.StatusOK); !strings.Contains(out, `"powered_off": true`) {
		t.Errorf("GET controller after mark: %s", out)
	}
	if code, _ := f.do("GET", "/api/v1/controllers/nowhere", nil); code != http.StatusNotFound {
		t.Errorf("GET unknown controller: %d", code)
	}
	if out := list("PUT", "/api/v1/controllers/shed", map[string]any{"powered_off": false}, http.StatusOK); strings.Contains(out, `"powered_off": true`) {
		t.Errorf("controllers after the mark is taken off: %s", out)
	}
	if code, _ := f.do("PUT", "/api/v1/controllers/nowhere", map[string]any{"powered_off": true}); code != http.StatusNotFound {
		t.Errorf("an unknown controller: %d", code)
	}
	if code, _ := f.do("DELETE", "/api/v1/shows/no-such-show", nil); code != http.StatusNotFound {
		t.Errorf("delete of a show that isn't saved: %d", code)
	}
	// A timed look.
	list("PUT", "/api/v1/schedule/dusk", map[string]any{"look": "slow-crawl", "place": "porch",
		"start": map[string]any{"sunset": -30}, "end": map[string]any{"at": "23:00"}, "days": []string{"wed", "thu"}, "on": true}, http.StatusOK)
	if code, _ := f.do("PUT", "/api/v1/schedule/bad", map[string]any{"look": "slow-crawl"}); code != http.StatusBadRequest {
		t.Errorf("a timed look without a place: %d", code)
	}
	list("DELETE", "/api/v1/schedule/dusk", nil, http.StatusOK)
}

func TestOverlays(t *testing.T) {
	f := newFixture(t, nil)
	for _, name := range Overlays() {
		out := f.must(http.StatusOK, "GET", "/api/v1/overlays/"+name, nil)
		if out["overlay"] != name || out["data"] == nil {
			t.Errorf("%s: %v", name, out)
		}
	}
	f.must(http.StatusNotFound, "GET", "/api/v1/overlays/nope", nil)
}

func TestTravelOverlaySavedAndDraft(t *testing.T) {
	f := newFixture(t, nil)
	lights := len(f.app.Current().Layout.Pixels)
	us := func(out map[string]any) []any {
		t.Helper()
		u, _ := out["data"].(map[string]any)["u"].([]any)
		if len(u) != lights {
			t.Fatalf("u has %d values for %d lights: %v", len(u), lights, out)
		}
		return u
	}
	id := f.app.Current().Mappings.Default
	l := f.app.Current().Layout
	porchIdx := -1
	for i, s := range l.Strips {
		if s.ID == "porch" {
			porchIdx = i
		}
	}
	if porchIdx < 0 {
		t.Fatal("fixture missing porch strip")
	}
	if out := f.must(http.StatusOK, "GET", "/api/v1/overlays/travel?travel="+id, nil); out["data"].(map[string]any)["travel"] != id {
		t.Errorf("?travel=%s answered %v", id, out["data"])
	} else {
		uFlow := us(out)
		data := out["data"].(map[string]any)
		ps, _ := data["pieces"].([]any)
		if len(ps) == 0 {
			t.Errorf("?travel=%s returned no pieces", id)
		}
		// porch is unreached by front-sweep (even with unreached: local), so it must
		// have no pieces and null u values.
		for _, raw := range ps {
			if int(raw.(map[string]any)["strip"].(float64)) == porchIdx {
				t.Errorf("?travel=%s emitted a piece for unreached strip porch", id)
			}
		}
		for _, p := range l.Strips[porchIdx].Pixels {
			if uFlow[p] != nil {
				t.Fatalf("?travel=%s kept non-null u=%v on unreached strip porch pixel %d", id, uFlow[p], p)
			}
		}
		if gs, _ := data["gaps"].([]any); len(gs) == 0 {
			t.Errorf("?travel=%s returned no gaps (expected gate gap)", id)
		}
		if js, _ := data["joins"].([]any); len(js) == 0 {
			t.Errorf("?travel=%s returned no joins", id)
		}
	}
	// An angular travel whose lap seam cuts across the middle of porch must split
	// cleanly into two forward pieces, never emitting a backward piece across the seam.
	porch := l.Strips[porchIdx]
	p0, pMid, pEnd := l.Pixels[porch.Pixels[0]], l.Pixels[porch.Pixels[len(porch.Pixels)/2]], l.Pixels[porch.Pixels[len(porch.Pixels)-1]]
	vx, vy := float64(pEnd.X-p0.X), float64(pEnd.Y-p0.Y)
	// Place center 1 m to the left of pMid along p0→pEnd so bearing increases along p0→pEnd,
	// and aim angle at pMid so the 10 m → 0 m lap boundary crosses right through pMid.
	cx, cy := float64(pMid.X)-vy, float64(pMid.Y)+vx
	angDeg := math.Atan2(float64(pMid.Y)-cy, float64(pMid.X)-cx) * 180 / math.Pi
	angDef := fmt.Sprintf(`{"kind":"angular","center":[%.4f,%.4f,0],"angle":"%.4f deg","lap":"10 m"}`, cx, cy, angDeg)
	angOut := f.must(http.StatusOK, "GET", "/api/v1/overlays/travel?def="+url.QueryEscape(angDef), nil)
	us(angOut)
	// It says where its nearest and farthest lit lights are, and draws its lap's seam from the center.
	angData := angOut["data"].(map[string]any)
	if ll, _ := angData["lap_line"].([]any); len(ll) != 2 || angData["near"] == nil || angData["far"] == nil {
		t.Errorf("angular travel lap_line=%v near=%v far=%v", angData["lap_line"], angData["near"], angData["far"])
	}
	var porchPieces []map[string]any
	for _, raw := range angOut["data"].(map[string]any)["pieces"].([]any) {
		pm := raw.(map[string]any)
		if int(pm["strip"].(float64)) == porchIdx {
			porchPieces = append(porchPieces, pm)
		}
	}
	if len(porchPieces) != 2 {
		t.Fatalf("angular seam across porch produced %d pieces (want 2): %v", len(porchPieces), porchPieces)
	}
	for i, pm := range porchPieces {
		from := pm["from"].(map[string]any)
		to := pm["to"].(map[string]any)
		dx := to["x"].(float64) - from["x"].(float64)
		dy := to["y"].(float64) - from["y"].(float64)
		if dx*vx+dy*vy <= 0 {
			t.Errorf("angular porch piece %d points backward across lap seam: from=%v to=%v", i, from, to)
		}
	}
	// A definition not saved is solved on the layout in use: across the property, 0 at the origin.
	def := url.QueryEscape(`{"kind":"axis","angle":0}`)
	draftOut := f.must(http.StatusOK, "GET", "/api/v1/overlays/travel?def="+def, nil)
	u := us(draftOut)
	if u[0] == nil {
		t.Errorf("the draft reaches no light: %v", u[:3])
	}
	if ps, _ := draftOut["data"].(map[string]any)["pieces"].([]any); len(ps) == 0 {
		t.Errorf("draft travel returned no pieces")
	}
	f.must(http.StatusBadRequest, "GET", "/api/v1/overlays/travel?def=nope", nil)
	f.must(http.StatusBadRequest, "GET", "/api/v1/overlays/travel?def="+url.QueryEscape(`{"kind":"axis","bogus":1}`), nil)
	f.must(http.StatusNotFound, "GET", "/api/v1/overlays/travel?travel=no-such", nil)
}

func TestScheduleNightAndCheck(t *testing.T) {
	f := newFixture(t, nil) // its clock reads Thursday 2026-01-01 18:00 UTC
	put := func(path string, body any) {
		t.Helper()
		b, _ := json.Marshal(body)
		rec := httptest.NewRecorder()
		f.h.ServeHTTP(rec, httptest.NewRequest("PUT", path, bytes.NewReader(b)))
		if rec.Code != http.StatusOK {
			t.Fatalf("PUT %s: %d: %s", path, rec.Code, rec.Body)
		}
	}
	put("/api/v1/location", map[string]any{"latitude": 30, "longitude": -81, "time_zone": "UTC"})
	draft := map[string]any{"look": "slow-crawl", "place": "porch",
		"start": map[string]any{"at": "20:00"}, "end": map[string]any{"for": "1 h"}, "days": []string{"fri"}}
	put("/api/v1/schedule/fri", map[string]any{"look": "slow-crawl", "place": "porch",
		"start": map[string]any{"at": "20:00"}, "end": map[string]any{"for": "1 h"}, "days": []string{"fri"}, "on": true})
	runs := func(date string) []any {
		t.Helper()
		out := f.must(http.StatusOK, "GET", "/api/v1/schedule/night?date="+date, nil)
		if out["date"] != date || out["sunset"] == nil {
			t.Errorf("night of %s: %v", date, out)
		}
		r, _ := out["runs"].([]any)
		return r
	}
	if r := runs("2026-01-02"); len(r) != 1 || r[0].(map[string]any)["start"] != "2026-01-02T20:00:00Z" {
		t.Errorf("Friday's night: %v", r)
	}
	if r := runs("2026-01-03"); len(r) != 0 {
		t.Errorf("Saturday's night has runs: %v", r)
	}
	f.must(http.StatusBadRequest, "GET", "/api/v1/schedule/night?date=soon", nil)

	// The check: when a draft first runs, without saving it; or what is wrong with it.
	out := f.must(http.StatusOK, "POST", "/api/v1/schedule/check", map[string]any{"draft": draft})
	if first, _ := out["first"].(map[string]any); first == nil || first["start"] != "2026-01-02T20:00:00Z" || out["problems"] != nil {
		t.Errorf("check of a good draft: %v", out)
	}
	draft["days"] = []string{}
	out = f.must(http.StatusOK, "POST", "/api/v1/schedule/check", map[string]any{"draft": draft})
	if p, _ := out["problems"].([]any); len(p) != 1 || out["first"] != nil {
		t.Errorf("check of a draft with no days: %v", out)
	}
}

func TestWhyAndLights(t *testing.T) {
	f := newFixture(t, nil)
	id := f.push("porch", "#ff0000", nil)
	f.render(0)
	for _, q := range []string{"layer=" + id, "zone=porch", "strip=" + f.app.Current().Layout.Strips[0].ID,
		"light=" + strconv.Itoa(int(f.porch))} {
		out := f.must(http.StatusOK, "GET", "/api/v1/why?"+q, nil)
		if out["lights"].(float64) == 0 {
			t.Errorf("why?%s: %v", q, out)
		}
	}
	out := f.must(http.StatusOK, "GET", "/api/v1/why?zone=porch", nil)
	if s := out["showing"].([]any); len(s) != 1 || s[0].(map[string]any)["id"] != id {
		t.Errorf("showing on the porch: %v", s)
	}
	f.must(http.StatusBadRequest, "GET", "/api/v1/why", nil)
	f.must(http.StatusBadRequest, "GET", "/api/v1/why?zone=porch&strip=x", nil)
	f.must(http.StatusNotFound, "GET", "/api/v1/why?zone=nowhere", nil)

	l := f.must(http.StatusOK, "GET", "/api/v1/lights/"+strconv.Itoa(int(f.porch)), nil)
	if l["showing"] != id || l["controller"] == "" {
		t.Errorf("light: %v", l)
	}
	f.must(http.StatusNotFound, "GET", "/api/v1/lights/99999999", nil)
}

func TestStatusAndReload(t *testing.T) {
	f := newFixture(t, nil)
	f.push("porch", "#ff0000", nil)
	st := f.must(http.StatusOK, "GET", "/api/v1/status", nil)
	if st["layers"].(float64) != 1 || st["undo"].(map[string]any)["can_undo"] != true {
		t.Errorf("status %v", st)
	}
	gen := st["config_gen"].(float64)
	f.must(http.StatusOK, "POST", "/api/v1/reload", nil)
	if g := f.must(http.StatusOK, "GET", "/api/v1/status", nil)["config_gen"].(float64); g <= gen {
		t.Errorf("config_gen after reload: %v, was %v", g, gen)
	}
}

func TestCalibrationStartAndStop(t *testing.T) {
	f := newFixture(t, nil)
	before := f.must(http.StatusOK, "GET", "/api/v1/calibration", nil)
	if before["active"] == true {
		t.Fatalf("calibrating at start: %v", before)
	}
	f.must(http.StatusOK, "POST", "/api/v1/calibration/start", map[string]any{})
	if st := f.must(http.StatusOK, "GET", "/api/v1/calibration", nil); st["active"] != true {
		t.Errorf("after start: %v", st)
	}
	f.must(http.StatusOK, "POST", "/api/v1/calibration/stop", nil)
	if st := f.must(http.StatusOK, "GET", "/api/v1/calibration", nil); st["active"] == true {
		t.Errorf("after stop: %v", st)
	}
	f.must(http.StatusNotFound, "POST", "/api/v1/calibration/nonsense", nil)

	// A screen's walk may not light a whole controller; the wide mode may.
	ctl := f.app.Current().Layout.Controllers[0].ID
	bands := map[string]any{"target": map[string]any{"kind": "bands", "controller": ctl}}
	if code, _ := f.do("POST", "/api/v1/calibration/aim", bands); code < 400 {
		t.Errorf("a screen's aim at a controller's bands: %d", code)
	}
	bands["wide"] = true
	f.must(http.StatusOK, "POST", "/api/v1/calibration/aim", bands)
	f.must(http.StatusOK, "POST", "/api/v1/calibration/stop", nil)
}

// A layer that draws nothing over a solid one is not covered by it: the
// lower layer shows through.
func TestWhyLayerOverTransparent(t *testing.T) {
	f := newFixture(t, nil)
	lower := f.push("porch", "#ff0000", nil)
	top := f.push("porch", "#00ff00", map[string]any{"opacity": 0})
	f.render(0)
	out := f.must(http.StatusOK, "GET", "/api/v1/why?layer="+top, nil)
	for _, r := range out["reasons"].([]any) {
		if strings.Contains(r.(string), "covered") {
			t.Errorf("the top layer: %q", r)
		}
	}
	if !strings.Contains(strings.Join(anyStrings(out["reasons"]), "|"), "draws nothing") {
		t.Errorf("the top layer: %v", out["reasons"])
	}
	out = f.must(http.StatusOK, "GET", "/api/v1/why?layer="+lower, nil)
	if r := anyStrings(out["reasons"]); len(r) != 0 {
		t.Errorf("the lower layer: %v", r)
	}
}

func anyStrings(v any) []string {
	var out []string
	for _, s := range v.([]any) {
		out = append(out, s.(string))
	}
	return out
}

// Every zone has a last_lit: 1 until it has been dimmed to 0, then the
// level it had before.
func TestDimmersLastLit(t *testing.T) {
	f := newFixture(t, nil)
	lit := func() map[string]any {
		t.Helper()
		return f.must(http.StatusOK, "GET", "/api/v1/dimmers", nil)["last_lit"].(map[string]any)
	}
	if l := lit(); l["porch"] != 1.0 || len(l) != len(f.app.Brightness().Zones) {
		t.Errorf("last_lit at the start: %v", l)
	}
	f.must(http.StatusOK, "PUT", "/api/v1/dimmers", map[string]any{"zones": map[string]any{"porch": 0.4}})
	f.must(http.StatusOK, "PUT", "/api/v1/dimmers", map[string]any{"zones": map[string]any{"porch": 0}})
	if l := lit(); l["porch"] != 0.4 {
		t.Errorf("last_lit after dimming to 0: %v", l)
	}
}

// The Workshop's settings kept beside a library: a place's other names,
// the order of each kind of place and of travels, and where the house is.
func TestPlaceSettings(t *testing.T) {
	f := newFixture(t, nil)
	put := func(path string, body any, want int) {
		t.Helper()
		b, _ := json.Marshal(body)
		rec := httptest.NewRecorder()
		f.h.ServeHTTP(rec, httptest.NewRequest("PUT", path, bytes.NewReader(b)))
		if rec.Code != want {
			t.Fatalf("PUT %s: %d, want %d: %s", path, rec.Code, want, rec.Body)
		}
	}
	var site Site
	read := func() {
		t.Helper()
		rec := httptest.NewRecorder()
		f.h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/v1/site", nil))
		site = Site{}
		if err := json.Unmarshal(rec.Body.Bytes(), &site); err != nil {
			t.Fatal(err)
		}
	}
	put("/api/v1/zones/back", map[string]any{"name": "Back", "zones": []string{"shed", "yard"}}, http.StatusOK)
	put("/api/v1/zones/side", map[string]any{"name": "Side", "zones": []string{"porch"}}, http.StatusOK)

	put("/api/v1/places/back/also", []string{"Rear"}, http.StatusOK)
	put("/api/v1/places/nowhere/also", []string{"Rear"}, http.StatusNotFound)
	put("/api/v1/places/back/also", []string{" "}, http.StatusBadRequest)
	put("/api/v1/order/groups", []string{"side", "back"}, http.StatusOK)
	put("/api/v1/order/sideways", []string{"back"}, http.StatusNotFound)
	read()
	if got := site.Also["back"]; len(got) != 1 || got[0] != "Rear" {
		t.Errorf("also: %v", site.Also)
	}
	if got := site.Order.Groups; len(got) != 2 || got[0] != "side" {
		t.Errorf("order: %v", site.Order)
	}
	put("/api/v1/places/back/also", []string{}, http.StatusOK)
	if read(); len(site.Also["back"]) != 0 {
		t.Errorf("also after clearing: %v", site.Also)
	}

	// Travels are listed in the order kept.
	put("/api/v1/travels/a", map[string]any{"kind": "index", "name": "A"}, http.StatusOK)
	put("/api/v1/travels/b", map[string]any{"kind": "index", "name": "B"}, http.StatusOK)
	put("/api/v1/order/travels", []string{"b", "a"}, http.StatusOK)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/v1/travels", nil))
	if out := rec.Body.String(); strings.Index(out, `"id": "b"`) > strings.Index(out, `"id": "a"`) {
		t.Errorf("travels not in the order kept: %s", out)
	}

	// Where the house is: checked, kept, read back by the schedule topic, and taken away.
	put("/api/v1/location", map[string]any{"latitude": 100, "longitude": 0}, http.StatusBadRequest)
	put("/api/v1/location", map[string]any{"latitude": 10, "longitude": 20}, http.StatusOK)
	api := &API{app: f.app}
	st, err := api.scheduleState()
	if err != nil || st.Location == nil || st.Location.Latitude != 10 || st.LocationFrom != "here" {
		t.Fatalf("schedule after a location: %+v %v", st.Location, err)
	}
	put("/api/v1/location", nil, http.StatusOK)
	if st, _ = api.scheduleState(); st.LocationFrom == "here" {
		t.Errorf("location still kept after clearing: %+v", st.Location)
	}
}
