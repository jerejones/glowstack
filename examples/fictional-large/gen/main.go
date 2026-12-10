// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Command gen writes examples/fictional-large: the fictional installation
// of examples/fictional (a shed, a tower, a fence and a porch) grown into
// a worst case for the interface. It writes the config folder (with a
// generated 3-D scene, site.glb), a data folder (calibration and 200 saved
// looks), busy.sh (twelve standard looks put on through glowctl) and the
// flags for cmd/fakewled.
//
//	go run ./examples/fictional-large/gen -out examples/fictional-large
//	go run ./examples/fictional-large/gen -bare -out /tmp/bare
//
// Everything it writes is what the config loader accepts today, and the
// loader rejects unknown fields. A later change that adds an optional
// config field adds it here too, written only when the options say so
// (`if !o.bare { … }`), and regenerates the site in the same commit. -bare
// leaves every such field out: the bare form is the site as a config
// with none of those fields. Nothing is random: the same options always
// give the same bytes, and gen_test.go checks the committed copy against
// a fresh one.
package main

//go:generate go run . -out ..

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
)

// options say which optional fields to write.
type options struct {
	// bare leaves out every optional field a later change adds to the
	// config (a look's and a show's describe, slice E2), and the library
	// sections the app keeps beside it: the places overlay (which holds the
	// expected-to-be-off marks too), the travels, and where the house is
	// and its schedule (slice E8).
	bare bool
	// standIn makes the controller with this id a stand-in, as a config
	// gives strips no controller feeds yet ("unassigned-…"): a fixture for
	// the screens that list such strips (FX6a, WT21). Empty: none.
	standIn string
}

func main() {
	out := flag.String("out", "", "folder to write the site into (required)")
	bare := flag.Bool("bare", false, "leave out the optional fields later changes add")
	standIn := flag.String("stand-in", "", "make the controller with this id a stand-in (unassigned-…), its strips fed by none")
	flag.Parse()
	if *out == "" {
		fmt.Fprintln(os.Stderr, "gen: -out is required")
		os.Exit(2)
	}
	if err := write(*out, generate(options{bare: *bare, standIn: *standIn})); err != nil {
		fmt.Fprintln(os.Stderr, "gen:", err)
		os.Exit(1)
	}
}

// generate returns every file of the site, by path relative to its folder.
func generate(o options) map[string][]byte {
	s := build()
	for _, c := range s.controllers {
		if o.standIn != "" && c.id == o.standIn {
			c.id = "unassigned-" + c.id
		}
	}
	files := map[string][]byte{
		"config/glowstack.yaml":   settingsYAML(o),
		"config/controllers.yaml": controllersYAML(s, o),
		"config/layout.yaml":      layoutYAML(s, o),
		"config/areas.yaml":       areasYAML(s, o),
		"config/mappings.yaml":    mappingsYAML(o),
		"config/palettes.yaml":    palettesYAML(o),
		"config/presets.yaml":     presetsYAML(o),
		"config/site.glb":         sceneGLB(s),
		"data/anchors.yaml":       anchorsYAML(s),
		"busy.sh":                 busyScript(),
		"fake/fakewled.flags":     fakeFlags(s),
	}
	lib := map[string][]byte{config.LibPresets: savedYAML()}
	if !o.bare {
		lib[config.LibPlaces] = placesYAML()
		lib[config.LibSchedule] = scheduleJSON()
		lib[config.LibTravels] = travelsYAML()
	}
	data, err := config.JoinLibrary(lib)
	if err != nil {
		panic(err)
	}
	files["data/"+config.LibraryFileName] = data
	return files
}

func write(dir string, files map[string][]byte) error {
	names := make([]string, 0, len(files))
	for n := range files {
		names = append(names, n)
	}
	slices.Sort(names)
	for _, n := range names {
		p := filepath.Join(dir, filepath.FromSlash(n))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		mode := os.FileMode(0o644)
		if filepath.Ext(n) == ".sh" {
			mode = 0o755
		}
		if err := os.WriteFile(p, files[n], mode); err != nil {
			return err
		}
		if err := os.Chmod(p, mode); err != nil {
			return err
		}
	}
	return nil
}
