// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/api"
	"github.com/jerejones/glowstack/internal/httpserver"
)

func TestThumbnails(t *testing.T) {
	a := newSiteApp(t, "fictional-large")
	s := httpserver.New("", Mount(Options{Files: built}), api.Mount)
	if err := s.Mount(a); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(s.Handler())
	t.Cleanup(srv.Close)

	// A look from the config and a saved one draw as the control API's
	// strip sprite, byte for byte.
	for _, id := range []string{"hearth-glow", "amber-tide", "firefly-glitter"} {
		res, body := get(t, srv.URL+"/api/ui/v1/looks/"+id+"/thumb.png?gen=0")
		if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "image/png" || res.Header.Get("X-Strip-Frames") != "30" ||
			res.Header.Get("X-Strip-FPS") != "10" || res.Header.Get("X-Strip-Rest") != "15" || res.Header.Get("ETag") == "" {
			t.Fatalf("%s: %d %v", id, res.StatusCode, res.Header)
		}
		img, err := png.Decode(strings.NewReader(body))
		if err != nil || img.Bounds().Dx() != api.StripPixels || img.Bounds().Dy() != api.StripFrames {
			t.Errorf("%s: %v %v", id, err, img.Bounds())
		}
		_, old := get(t, srv.URL+"/api/v1/presets/"+id+"/strip.png")
		if !bytes.Equal([]byte(body), []byte(old)) {
			t.Errorf("%s: the thumbnail is not the control API's sprite", id)
		}
	}
	res, body := get(t, srv.URL+"/api/ui/v1/patterns/chase/thumb.png")
	_, old := get(t, srv.URL+"/api/v1/effects/chase/strip.png")
	if res.StatusCode != http.StatusOK || body != old {
		t.Errorf("pattern: %d", res.StatusCode)
	}
	for path, code := range map[string]string{
		"looks/night-market/thumb.png":    "no_thumbnail", // a show
		"patterns/night-market/thumb.png": "no_thumbnail",
		"looks/nothing/thumb.png":         "not_found",
		"patterns/nothing/thumb.png":      "not_found",
	} {
		if res, body := get(t, srv.URL+"/api/ui/v1/"+path); res.StatusCode != http.StatusNotFound || !strings.Contains(body, `"code":"`+code+`"`) {
			t.Errorf("%s: %d %s", path, res.StatusCode, body)
		}
	}
	if res, _ := get(t, srv.URL+"/api/ui/v1/looks/hearth-glow/thumb.png?gen=1"); res.StatusCode != http.StatusConflict {
		t.Errorf("another generation: %d", res.StatusCode)
	}
}
