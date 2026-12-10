// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/uiapi/site"
)

func TestNoneMatch(t *testing.T) {
	t.Parallel()
	tag := `"abc"`
	for header, want := range map[string]bool{
		`"abc"`: true, `W/"abc"`: true, `"x", W/"abc"`: true, `"x" ,"abc"`: true, `*`: true,
		``: false, `"ab"`: false, `abc`: false, `"x", "y"`: false,
	} {
		if got := noneMatch(header, tag); got != want {
			t.Errorf("If-None-Match %s: %v", header, got)
		}
	}
}

// TestVersionsSurviveAReload: a reload that moves no light and changes no
// drawing keeps the geometry's and the scene's versions, so a client can
// keep what it has, though the generation and the geometry's bytes change.
func TestVersionsSurviveAReload(t *testing.T) {
	t.Parallel()
	for _, site := range []string{"fictional", "fictional-large"} {
		a := newSiteApp(t, site)
		srv := serve(t, a, Options{Files: built})
		read := func() (Site, string, string) {
			_, body := get(t, srv.URL+"/api/ui/v1/site")
			var s Site
			if err := json.Unmarshal([]byte(body), &s); err != nil {
				t.Fatal(err)
			}
			g, _ := get(t, srv.URL+"/api/ui/v1/geometry")
			sc, _ := get(t, srv.URL+"/api/ui/v1/"+s.Scene.URL)
			return s, g.Header.Get("ETag"), sc.Header.Get("ETag")
		}
		s0, geom0, scene0 := read()
		if s0.GeometryVersion == "" || s0.Scene.Version == "" || scene0 != `"`+s0.Scene.Version+`"` {
			t.Errorf("%s: geometry %q, scene %q (ETag %s)", site, s0.GeometryVersion, s0.Scene.Version, scene0)
		}
		if _, err := a.Reload(); err != nil {
			t.Fatal(err)
		}
		s1, geom1, scene1 := read()
		if s1.Gen != s0.Gen+1 || s1.GeometryVersion != s0.GeometryVersion || s1.Scene.Version != s0.Scene.Version ||
			scene1 != scene0 || geom1 == geom0 {
			t.Errorf("%s: after a reload gen %d→%d, geometry %s→%s (ETag %s→%s), scene %s→%s",
				site, s0.Gen, s1.Gen, s0.GeometryVersion, s1.GeometryVersion, geom0, geom1, s0.Scene.Version, s1.Scene.Version)
		}
		// A weak tag, and a list, still match.
		for _, h := range []string{"W/" + scene1, `"other", ` + scene1} {
			req, _ := http.NewRequest("GET", srv.URL+"/api/ui/v1/"+s1.Scene.URL, nil)
			req.Header.Set("If-None-Match", h)
			if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != http.StatusNotModified {
				t.Errorf("%s: If-None-Match %s: %v %v", site, h, res.StatusCode, err)
			}
		}
	}
}

// TestSiteThatCannotBeEncoded: a value JSON can't carry gives a 500 that
// says why, logged once, not an empty 200.
func TestSiteThatCannotBeEncoded(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional")
	var logs bytes.Buffer
	log := slog.New(slog.NewTextHandler(&logs, nil))
	site := site.Build(a.Current(), a.Effects, buildTravels)
	site.Cameras = append(site.Cameras, Camera{ID: "home", FOV: math.NaN()})
	u := &ui{app: a}
	u.gens.cur = newGenData(a.Current(), site, log)
	for range 2 {
		rec := httptest.NewRecorder()
		u.siteDoc(rec, httptest.NewRequest("GET", "/api/ui/v1/site", nil))
		if rec.Code != http.StatusInternalServerError || !strings.Contains(rec.Body.String(), `"site_unencodable"`) {
			t.Errorf("%d %s", rec.Code, rec.Body)
		}
	}
	if n := strings.Count(logs.String(), "level=ERROR"); n != 1 {
		t.Errorf("logged %d times:\n%s", n, logs.String())
	}
}
