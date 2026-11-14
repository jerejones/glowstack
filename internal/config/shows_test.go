// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"reflect"
	"strings"
	"testing"
)

// A show written as shows.saved.yaml reads back as it was, and the file
// is read strictly: anything not of its shape is refused, never guessed.
func TestSavedShowsRoundTripAndStrictness(t *testing.T) {
	hold, op := false, 0.5
	in := ShowsFile{
		Shows: []Show{{
			ID: "dusk-walk", Name: "Dusk walk", Length: "60 s", Loop: true, Hold: &hold,
			Acts: []ShowAct{{Name: "Arrival", For: "20 s"}, {Name: "Lanterns", At: "20 s"}},
			Cues: []ShowCue{
				{Name: "ground", Effect: "solid", Params: map[string]any{"color": "#200800"}},
				{Name: "run", Effect: "chase", At: "5 s", For: "30 s", FadeIn: "1 s", FadeOut: "2 s",
					Target: "porch", Mapping: map[string]any{"kind": "angular", "center": []any{11, 10}, "lap": "40 m"}, Reverse: true,
					Blend: "add", Opacity: &op, Params: map[string]any{"speed": "2 m/s"}},
			},
		}},
		Originals: map[string]string{"dusk-walk": "abc"},
	}
	b, err := EncodeShowsFile(in)
	if err != nil {
		t.Fatal(err)
	}
	out, err := DecodeShowsFile(b)
	if err != nil {
		t.Fatalf("%v\n%s", err, b)
	}
	got := out.Shows[0]
	if !got.Saved {
		t.Error("a saved show isn't marked Saved")
	}
	got.Saved = false
	clearPos(&got)
	want := in.Shows[0]
	if !reflect.DeepEqual(got, want) {
		t.Errorf("read back\n%#v\nwant\n%#v\n%s", got, want, b)
	}
	if out.Originals["dusk-walk"] != "abc" {
		t.Errorf("originals: %v", out.Originals)
	}

	for name, bad := range map[string]string{
		"unknown field":   "schema: 1\nshows:\n  - id: a\n    color: red\n    cues: [{effect: solid}]\n",
		"empty value":     "schema: 1\nshows:\n  - id: a\n    name:\n    cues: [{effect: solid}]\n",
		"key twice":       "schema: 1\nshows:\n  - id: a\n    id: b\n    cues: [{effect: solid}]\n",
		"two documents":   "schema: 1\nshows: []\n---\nschema: 1\n",
		"no schema":       "shows: []\n",
		"no cues":         "schema: 1\nshows:\n  - id: a\n    cues: []\n",
		"id twice":        "schema: 1\nshows:\n  - id: a\n    cues: [{effect: solid}]\n  - id: a\n    cues: [{effect: solid}]\n",
		"bad time":        "schema: 1\nshows:\n  - id: a\n    cues: [{effect: solid, at: soon}]\n",
		"act unnamed":     "schema: 1\nshows:\n  - id: a\n    acts: [{at: 1 s}]\n    cues: [{effect: solid}]\n",
		"act named twice": "schema: 1\nshows:\n  - id: a\n    acts: [{name: x}, {name: x}]\n    cues: [{effect: solid}]\n",
		"alias":           "schema: 1\nshows:\n  - id: &x a\n    name: *x\n    cues: [{effect: solid}]\n",
	} {
		if _, err := DecodeShowsFile([]byte(bad)); err == nil {
			t.Errorf("%s: read", name)
		} else if !strings.Contains(err.Error(), SavedShowsFileName) {
			t.Errorf("%s: %v doesn't name the file", name, err)
		}
	}
}

func clearPos(s *Show) {
	s.Pos = Pos{}
	for i := range s.Acts {
		s.Acts[i].Pos = Pos{}
	}
	for i := range s.Cues {
		s.Cues[i].Pos = Pos{}
	}
}

// A show cue's brightness (WP20b): written and read back, absent as full (nil), and kept to 0–1.
func TestShowCueBrightnessField(t *testing.T) {
	f, err := DecodeShowsFile([]byte("schema: 1\nshows:\n  - id: a\n    cues:\n      - {effect: solid, brightness: 0.25}\n      - {effect: solid}\n"))
	if err != nil {
		t.Fatal(err)
	}
	cues := f.Shows[0].Cues
	if cues[0].Brightness == nil || *cues[0].Brightness != 0.25 || cues[1].Brightness != nil {
		t.Fatalf("read: %v, %v; want 0.25 and none (full)", cues[0].Brightness, cues[1].Brightness)
	}
	for _, bad := range []string{"1.5", "-0.1"} {
		if _, err := DecodeShowsFile([]byte("schema: 1\nshows:\n  - id: a\n    cues: [{effect: solid, brightness: " + bad + "}]\n")); err == nil || !strings.Contains(err.Error(), "brightness") {
			t.Errorf("brightness %s: err %v, want refused", bad, err)
		}
	}
}
