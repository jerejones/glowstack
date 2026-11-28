// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// TestSceneFlatSite is the flat site: /scene is its plan drawing, never a
// 404.
func TestSceneFlatSite(t *testing.T) {
	t.Parallel()
	srv := serve(t, newSiteApp(t, "fictional"), Options{Files: built})
	want, err := os.ReadFile("../../examples/fictional/config/plan.svg")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"scene", "scene?gen=0", "scene?gen=0&plan=0"} {
		res, body := get(t, srv.URL+"/api/ui/v1/"+path)
		if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "image/svg+xml" || body != string(want) ||
			res.Header.Get("Content-Security-Policy") != "script-src 'none'" || res.Header.Get("ETag") == "" {
			t.Errorf("%s: %d %v %.80s", path, res.StatusCode, res.Header, body)
		}
	}
	for path, code := range map[string]int{"scene?gen=0&plan=1": 404, "scene?plan=-1": 400, "scene?plan=x": 400, "scene?gen=2": 409} {
		if res, body := get(t, srv.URL+"/api/ui/v1/"+path); res.StatusCode != code || !strings.Contains(body, `"code"`) {
			t.Errorf("%s: %d %s, want %d", path, res.StatusCode, body, code)
		}
	}
}

func TestSceneModel(t *testing.T) {
	t.Parallel()
	srv := serve(t, newSiteApp(t, "fictional-large"), Options{Files: built})
	res, body := get(t, srv.URL+"/api/ui/v1/scene?gen=0")
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "model/gltf-binary" || !strings.HasPrefix(body, "glTF") {
		t.Fatalf("%d %v %.8q", res.StatusCode, res.Header, body)
	}
	if res, _ := get(t, srv.URL+"/api/ui/v1/scene?plan=0"); res.StatusCode != http.StatusNotFound {
		t.Errorf("a plan on a site with only a model: %d", res.StatusCode)
	}
}

// TestSceneNone is a site whose lights have no positions: the site says
// so, and /scene says why.
func TestSceneNone(t *testing.T) {
	t.Parallel()
	v := app.View{Config: &config.Config{}, Layout: &layout.Layout{}, Gen: 4}
	if sc := site.SceneInfo(v); sc.Kind != "none" || sc.URL != "" || sc.Layers == nil || sc.Plans == nil {
		t.Errorf("scene %+v", sc)
	}
	if _, _, status, e := sceneFile(v, ""); status != http.StatusNotFound || e.Code != "no_scene" || e.Fix == "" {
		t.Errorf("%d %+v", status, e)
	}
}
