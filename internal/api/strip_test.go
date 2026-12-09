// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package api

import (
	"bytes"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/strip"
)

// sprite fetches a strip sprite and decodes it.
func (f *fixture) sprite(path string) (*http.Response, [][]uint8) {
	f.t.Helper()
	req := httptest.NewRequest("GET", path, nil)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	res := rec.Result()
	if res.StatusCode != http.StatusOK {
		return res, nil
	}
	img, err := png.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		f.t.Fatalf("%s: %v", path, err)
	}
	b := img.Bounds()
	if b.Dx() != strip.Pixels || b.Dy() != strip.Frames {
		f.t.Fatalf("%s: %dx%d, want %dx%d", path, b.Dx(), b.Dy(), strip.Pixels, strip.Frames)
	}
	rows := make([][]uint8, b.Dy())
	for y := range rows {
		for x := 0; x < b.Dx(); x++ {
			r, g, bl, _ := img.At(x, y).RGBA()
			rows[y] = append(rows[y], uint8(r>>8), uint8(g>>8), uint8(bl>>8))
		}
	}
	return res, rows
}

func rowsDiffer(rows [][]uint8) bool {
	for _, r := range rows[1:] {
		if !bytes.Equal(r, rows[0]) {
			return true
		}
	}
	return false
}

func TestEffectStripSprite(t *testing.T) {
	f := newFixture(t, nil)
	res, solid := f.sprite("/api/v1/effects/solid/strip.png")
	if ct := res.Header.Get("Content-Type"); ct != "image/png" {
		t.Fatalf("content type %q", ct)
	}
	if cc := res.Header.Get("Cache-Control"); cc == "" {
		t.Fatal("a sprite is cacheable")
	}
	if rowsDiffer(solid) {
		t.Error("Solid holds still: every frame is the same")
	}
	if solid[0][0] == 0 && solid[0][1] == 0 && solid[0][2] == 0 {
		t.Error("Solid is lit at its default color")
	}
	_, breathe := f.sprite("/api/v1/effects/breathe/strip.png")
	if !rowsDiffer(breathe) {
		t.Error("Breathe changes from frame to frame")
	}
	if bytes.Equal(breathe[0], solid[0]) && bytes.Equal(breathe[15], solid[15]) {
		t.Error("Breathe and Solid are different pictures")
	}
	// The four palette effects differ from one another in their first frame.
	seen := map[string]string{}
	for _, id := range []string{"gradient", "sparkle", "noise", "burst"} {
		_, rows := f.sprite("/api/v1/effects/" + id + "/strip.png")
		key := string(rows[0]) + string(rows[10])
		if other, dup := seen[key]; dup {
			t.Errorf("%s draws the same as %s", id, other)
		}
		seen[key] = id
	}
}

func TestEffectStripCachesAndRejects(t *testing.T) {
	f := newFixture(t, nil)
	res, _ := f.sprite("/api/v1/effects/gradient/strip.png")
	tag := res.Header.Get("ETag")
	if tag == "" {
		t.Fatal("a sprite has an ETag")
	}
	req := httptest.NewRequest("GET", "/api/v1/effects/gradient/strip.png", nil)
	req.Header.Set("If-None-Match", tag)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotModified {
		t.Errorf("same tag: %d, want 304", rec.Code)
	}
	if code, _ := f.do("GET", "/api/v1/effects/no-such/strip.png", nil); code != http.StatusNotFound {
		t.Errorf("unknown effect: %d", code)
	}
}

func TestPresetStripSprite(t *testing.T) {
	f := newFixture(t, nil)
	f.must(http.StatusCreated, "PUT", "/api/v1/presets/red-only?library=true", map[string]any{"name": "Red only", "effect": "solid", "params": map[string]any{"color": "#ff0000"}})
	_, rows := f.sprite("/api/v1/presets/red-only/strip.png")
	if rows == nil {
		t.Fatal("a saved preset has a sprite")
	}
	if r, g, b := rows[0][0], rows[0][1], rows[0][2]; r < 200 || g > 30 || b > 30 {
		t.Errorf("the preset's own color shows: %d,%d,%d", r, g, b)
	}
	if code, _ := f.do("GET", "/api/v1/presets/no-such/strip.png", nil); code != http.StatusNotFound {
		t.Errorf("unknown preset: %d", code)
	}
}

// litPixels counts a row's pixels that are more than a few levels off black.
func litPixels(row []uint8) int {
	n := 0
	for i := 0; i+2 < len(row); i += 3 {
		if row[i] > 8 || row[i+1] > 8 || row[i+2] > 8 {
			n++
		}
	}
	return n
}

func TestStripFitsTheLook(t *testing.T) {
	f := newFixture(t, nil)
	looks := map[string]map[string]any{
		"chase-1":  {"name": "Chase one", "effect": "chase", "params": map[string]any{"spacing": "1 m", "colors": []any{"#ffffff", "#ff0000"}}},
		"chase-10": {"name": "Chase ten", "effect": "chase", "params": map[string]any{"width": "30 cm", "spacing": "10 m", "speed": "2 m/s", "tail": "1 m", "colors": []any{"#ff2000", "#ff8000", "#ffffff"}}},
		"chase-60": {"name": "Chase sixty", "effect": "chase", "params": map[string]any{"width": "50 cm", "spacing": "60 m", "speed": "4 m/s", "tail": "3 m", "colors": []any{"#00c0ff", "#ff00c0", "#ffff00", "#00ff40"}}},
		"grad-12":  {"name": "Wide gradient", "effect": "gradient", "params": map[string]any{"palette": "Rainbow", "span": "12 m", "speed": "0.2 m/s"}},
		"still":    {"name": "Still", "effect": "solid", "params": map[string]any{"color": "#00ff00"}},
	}
	for id, body := range looks {
		f.must(http.StatusCreated, "PUT", "/api/v1/presets/"+id+"?library=true", body)
		_, rows := f.sprite("/api/v1/presets/" + id + "/strip.png")
		if rows == nil {
			t.Fatalf("%s: no sprite", id)
		}
		for k, row := range rows {
			// A pulse at least two pixels wide is always on the strip: no row is a black bar.
			if lit := litPixels(row); lit < 2 {
				t.Errorf("%s: frame %d has %d lit pixels", id, k, lit)
				break
			}
		}
		if id != "still" && !rowsDiffer(rows) {
			t.Errorf("%s moves", id)
		}
	}
	// The wide gradient's whole palette is on the strip: red, green and blue each lead somewhere.
	_, grad := f.sprite("/api/v1/presets/grad-12/strip.png")
	leads := map[int]bool{}
	for i := 0; i+2 < len(grad[0]); i += 3 {
		r, g, b := grad[0][i], grad[0][i+1], grad[0][i+2]
		switch {
		case r > g && r > b:
			leads[0] = true
		case g > r && g > b:
			leads[1] = true
		case b > r && b > g:
			leads[2] = true
		}
	}
	if len(leads) < 3 {
		t.Errorf("a 12 m rainbow shows its whole palette, got %v", leads)
	}
	// The ten-meter chase is not drawn at a 2 m strip's pitch: fewer pixels are lit than in the one-meter chase's.
	_, one := f.sprite("/api/v1/presets/chase-1/strip.png")
	_, ten := f.sprite("/api/v1/presets/chase-10/strip.png")
	if litPixels(one[0]) <= litPixels(ten[0])-6 {
		t.Errorf("the strip grows with the spacing: 1 m lit %d, 10 m lit %d", litPixels(one[0]), litPixels(ten[0]))
	}
}

func TestShowHasNoStripEndpoint(t *testing.T) {
	f := newFixture(t, nil)
	// A show has no strip, and the catalog says so, so the map never asks for one.
	if code, _ := f.do("GET", "/api/v1/presets/evening/strip.png", nil); code != http.StatusNotFound {
		t.Errorf("a show's strip: %d", code)
	}
	effects := f.must(http.StatusOK, "GET", "/api/v1/effects", nil)
	shows := map[string]bool{}
	for _, e := range effects["effects"].([]any) {
		m := e.(map[string]any)
		shows[m["id"].(string)] = m["show"] == true
	}
	if !shows["evening"] || shows["chase"] {
		t.Errorf("show flags: %v", shows)
	}
}

func TestStripRestsOnALitFrame(t *testing.T) {
	f := newFixture(t, nil)
	// Breathe is dark at its trough: the resting row is not that frame.
	_, breathe := f.sprite("/api/v1/effects/breathe/strip.png")
	if lit := litPixels(breathe[strip.Rest]); lit < strip.Pixels/2 {
		t.Errorf("Breathe rests on a frame with %d lit pixels", lit)
	}
	best := 0
	for _, row := range breathe {
		best = max(best, litPixels(row))
	}
	if litPixels(breathe[strip.Rest]) != best {
		t.Errorf("the resting row has %d lit pixels; the best frame has %d", litPixels(breathe[strip.Rest]), best)
	}
}

// litShare is the share of a decoded sprite's pixels that are lit.
func litShare(rows [][]byte) float64 {
	lit := 0
	for _, row := range rows {
		lit += litPixels(row)
	}
	return float64(lit) / float64(len(rows)*strip.Pixels)
}

// A swatch is never blank (B3): a sparse effect is drawn denser for its
// sprite, and only for its sprite.
func TestStripIsNeverSparse(t *testing.T) {
	f := newFixture(t, nil)
	for _, id := range []string{"solid", "bands", "gradient", "sparkle", "chase", "noise", "breathe", "burst"} {
		_, rows := f.sprite("/api/v1/effects/" + id + "/strip.png")
		if share := litShare(rows); share < 0.08 {
			t.Errorf("%s: %.1f%% of the sprite is lit, want at least 8%%", id, share*100)
		}
	}
}

func TestPresetStripUnknownEffectReturns404(t *testing.T) {
	f := newFixture(t, nil)
	cfg := f.app.Current().Config
	cfg.Presets = append(cfg.Presets, config.Preset{ID: "broken-effect", Effect: "no-such-effect"})
	if code, _ := f.do("GET", "/api/v1/presets/broken-effect/strip.png", nil); code != http.StatusNotFound {
		t.Errorf("preset with unknown effect: status %d, want 404", code)
	}
}
