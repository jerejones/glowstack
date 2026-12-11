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

	"github.com/jerejones/glowstack/internal/httpapi"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/strip"
)

func TestThumbnails(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	s := httpserver.New("", Mount(Options{Files: built}), httpapi.Mount)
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
		if err != nil || img.Bounds().Dx() != strip.Pixels || img.Bounds().Dy() != strip.Frames {
			t.Errorf("%s: %v %v", id, err, img.Bounds())
		}
		_, old := get(t, srv.URL+"/api/v1/presets/"+id+"/thumb.png")
		if !bytes.Equal([]byte(body), []byte(old)) {
			t.Errorf("%s: the thumbnail is not the control API's sprite", id)
		}
	}
	res, body := get(t, srv.URL+"/api/ui/v1/patterns/chase/thumb.png")
	_, old := get(t, srv.URL+"/api/v1/effects/chase/thumb.png")
	if res.StatusCode != http.StatusOK || body != old {
		t.Errorf("pattern: %d", res.StatusCode)
	}
	// A show is its cues' strips in sequence: the three-act show's first
	// row is its first cue's (a solid dusk), its last its last act's.
	for _, path := range []string{"looks/night-market/thumb.png", "patterns/night-market/thumb.png", "looks/almanac/thumb.png"} {
		res, body := get(t, srv.URL+"/api/ui/v1/"+path)
		if res.StatusCode != http.StatusOK || res.Header.Get("X-Strip-Frames") != "30" {
			t.Fatalf("%s: %d", path, res.StatusCode)
		}
		img, err := png.Decode(strings.NewReader(body))
		if err != nil || img.Bounds().Dx() != strip.Pixels || img.Bounds().Dy() != strip.Frames {
			t.Fatalf("%s: %v %v", path, err, img.Bounds())
		}
		row := func(y int) string {
			var b strings.Builder
			for x := 0; x < strip.Pixels; x++ {
				r, g, bl, _ := img.At(x, y).RGBA()
				b.WriteString(string(rune(r>>8)) + string(rune(g>>8)) + string(rune(bl>>8)))
			}
			return b.String()
		}
		if row(0) == row(strip.Frames-1) {
			t.Errorf("%s: its first and last rows are the same", path)
		}
	}
	for path, code := range map[string]string{
		"looks/nothing/thumb.png":    "not_found",
		"patterns/nothing/thumb.png": "not_found",
	} {
		if res, body := get(t, srv.URL+"/api/ui/v1/"+path); res.StatusCode != http.StatusNotFound || !strings.Contains(body, `"code":"`+code+`"`) {
			t.Errorf("%s: %d %s", path, res.StatusCode, body)
		}
	}
	if res, _ := get(t, srv.URL+"/api/ui/v1/looks/hearth-glow/thumb.png?gen=1"); res.StatusCode != http.StatusConflict {
		t.Errorf("another generation: %d", res.StatusCode)
	}
}
