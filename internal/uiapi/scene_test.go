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

// TestSceneFictional serves the config's scene model as it was when the
// generation was built.
func TestSceneFictional(t *testing.T) {
	t.Parallel()
	srv := serve(t, newSiteApp(t, "fictional"), Options{Files: built})
	want, err := os.ReadFile("../../examples/fictional/config/site.glb")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"scene", "scene?gen=0"} {
		res, body := get(t, srv.URL+"/api/ui/v1/"+path)
		if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "model/gltf-binary" || body != string(want) ||
			res.Header.Get("ETag") == "" {
			t.Errorf("%s: %d %v %.8q", path, res.StatusCode, res.Header, body)
		}
	}
	if res, body := get(t, srv.URL+"/api/ui/v1/scene?gen=2"); res.StatusCode != http.StatusConflict || !strings.Contains(body, `"code"`) {
		t.Errorf("gen=2: %d %s", res.StatusCode, body)
	}
}

func TestSceneModel(t *testing.T) {
	t.Parallel()
	srv := serve(t, newSiteApp(t, "fictional-large"), Options{Files: built})
	res, body := get(t, srv.URL+"/api/ui/v1/scene?gen=0")
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "model/gltf-binary" || !strings.HasPrefix(body, "glTF") {
		t.Fatalf("%d %v %.8q", res.StatusCode, res.Header, body)
	}
}

// TestSceneNone is a site whose lights have no positions: the site says
// so.
func TestSceneNone(t *testing.T) {
	t.Parallel()
	v := app.Snapshot{Config: &config.Config{}, Layout: &layout.Layout{}, Gen: 4}
	if sc := site.SceneInfo(v); sc.Kind != "none" || sc.URL != "" || sc.Layers == nil {
		t.Errorf("scene %+v", sc)
	}
}
