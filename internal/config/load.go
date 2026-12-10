// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package config holds the YAML schema types and the loader for Glowstack's
// configuration (see docs/design.md, "Configuration files").
//
// Two folders are read. The config folder is hand-edited and read-only:
// glowstack.yaml (optional settings), controllers.yaml, layout.yaml,
// areas.yaml, mappings.yaml, palettes.yaml and presets.yaml. The data folder
// is written by Glowstack: anchors.yaml (measured anchors that override
// layout.yaml), library.yaml's presets, library.yaml's places and library.yaml's travels. Every file carries `schema: 1`.
//
// Load checks everything that can be checked per file and across files by
// id (controllers, areas, mappings). Graph checks (nodes, anchors, overlaps)
// belong to the layout solver, which reports them with the same positions.
package config

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync/atomic"
)

// Reading, when set (tests), is told the path of every file Load reads,
// just before it reads it.
var Reading atomic.Pointer[func(path string)]

// readFile is os.ReadFile, told to Reading first.
func readFile(path string) ([]byte, error) {
	if hook := Reading.Load(); hook != nil {
		(*hook)(path)
	}
	return os.ReadFile(path)
}

// File names in the config and data folders.
const (
	SettingsFileName    = "glowstack.yaml"
	ControllersFileName = "controllers.yaml"
	LayoutFileName      = "layout.yaml"
	AreasFileName       = "areas.yaml"
	MappingsFileName    = "mappings.yaml"
	PalettesFileName    = "palettes.yaml"
	PresetsFileName     = "presets.yaml"
	AnchorsFileName     = "anchors.yaml" // data dir
	// LibraryFileName (library.go) is the data dir's third file.
	StateFileName = "state.json" // data dir; owned by package stack
)

// Built-in mapping ids, available without declaring them.
const (
	MappingLocal = "local"
	MappingIndex = "index"
	MappingPlan  = "plan"
)

// Config is the whole loaded configuration.
type Config struct {
	Dir     string // config folder
	DataDir string // data folder; may be empty

	Settings    Settings
	Controllers []Controller
	Layout      Layout
	// Zones is every zone, from areas.yaml's areas: list and then the
	// zones: entries that don't merge into one of those (see mergeZones).
	Zones          []Zone
	DefaultMapping string
	Flows          []Flow
	Mappings       []Mapping
	Palettes       []Palette
	PresetPins     map[string]bool
	// own are the config folder's looks, before the data folder's saved
	// ones hide or shadow them (WithSaved).
	ownPresets    []Preset
	ownComposites []Composite
	Presets       []Preset // presets.yaml then library.yaml's presets (Saved set)
	// SavedPresetsRead is the presets section's bytes as Load read them
	// (nil: there was no file), so a write can tell that it changed on
	// disk since (the build's decision 16).
	SavedPresetsRead []byte
	Composites       []Composite // presets.yaml then library.yaml's presets
	Shows            []Show      // presets.yaml
	// SavedShows is the data folder's library.yaml's shows (slice E9b): shows
	// made or changed in the app. SavedShowsRead is its bytes as Load read
	// them (nil: there was no file), so a write can tell that it changed on
	// disk since; SavedShowsErr is why it does not load, and the app then
	// won't write over it. ShowsInEffect puts the two lists together.
	SavedShows     ShowsFile
	SavedShowsRead []byte
	SavedShowsErr  error
	Anchors        []AnchorOverride // anchors.yaml from the data dir
	// AnchorsRead is anchors.yaml's bytes as Load read them (nil: there
	// was no file), so calibration's write can tell that the file changed
	// on disk since (decisions 16 and 25).
	AnchorsRead []byte
	// The rest of anchors.yaml. Load has already applied them to Layout
	// (see measured.go); they're kept so calibration can rewrite the file.
	Ends         []EndOverride
	Gaps         []GapOverride
	MeasuredDead []Dead
	// Places is library.yaml's places from the data dir: names, order and groups
	// kept by the app (slice E7). Load does not check it against the
	// areas; a reader skips an id that no longer names a place.
	Places Places
	// PlacesRead is the places section's bytes as Load read them (nil: there was
	// no file), so a write can tell that the file changed on disk since.
	// PlacesErr is why it does not load: the overlay is then empty, the
	// file is never written over, and the config loads all the same.
	PlacesRead []byte
	PlacesErr  error
	// Travels is library.yaml's travels from the data dir (slice E4): the
	// travels kept by the app, already merged into Flows and Mappings.
	// TravelsRead is its bytes as read (nil: no file), TravelsErr why it
	// does not load (then it is not used and never written over).
	// Library is library.yaml's sections as read (SplitLibrary), with any
	// staged in over put in their place.
	Library map[string][]byte

	Travels     Travels
	TravelsRead []byte
	TravelsErr  error
	// own are the config folder's travels, before the saved ones (checked
	// and with their defaults), and ownFields each one's fields as written.
	ownFlows    []Flow
	ownMappings []Mapping
	ownFields   map[string]map[string]any
	// Warnings are problems that don't stop the config loading, e.g.
	// anchors measured when a run had a different length. The layout
	// solver passes them on in Layout.Warnings.
	Warnings Errors
}

// Load reads and validates the config folder dir and the data folder
// dataDir (which may be "" or not exist yet). Errors are an Errors value
// listing every problem found with its file and line.
func Load(dir, dataDir string) (*Config, error) { return LoadOver(dir, dataDir, nil) }

// LoadOver is Load with some of the data folder's files read from over
// instead of the folder: a write staged and not yet made, to be checked
// before it is.
func LoadOver(dir, dataDir string, over map[string][]byte) (*Config, error) {
	c := &Config{Dir: dir, DataDir: dataDir}
	var errs Errors
	load := func(base, name string, required bool, out any) []byte {
		if base == "" {
			return nil
		}
		if data, ok := over[name]; ok && base == dataDir {
			errs = append(errs, decodeFile(name, data, out)...)
			return data
		}
		path := filepath.Join(base, name)
		data, err := readFile(path)
		if errors.Is(err, fs.ErrNotExist) && !required {
			return nil
		}
		if err != nil {
			errs = append(errs, &Error{Pos: Pos{File: name}, Msg: err.Error()})
			return nil
		}
		errs = append(errs, decodeFile(name, data, out)...)
		return data
	}

	var settings SettingsFile
	var controllers ControllersFile
	var layout LayoutFile
	var areas AreasFile
	var mappings MappingsFile
	var palettes PalettesFile
	var presets, saved PresetsFile
	var anchors AnchorsFile
	load(dir, SettingsFileName, false, &settings)
	load(dir, ControllersFileName, true, &controllers)
	load(dir, LayoutFileName, true, &layout)
	load(dir, AreasFileName, false, &areas)
	mappingsRead := load(dir, MappingsFileName, false, &mappings)
	load(dir, PalettesFileName, false, &palettes)
	load(dir, PresetsFileName, false, &presets)
	anchorsRead := load(dataDir, AnchorsFileName, false, &anchors)
	if err := c.loadLibrary(over); err != nil {
		var e *Error
		if !errors.As(err, &e) {
			e = &Error{Pos: Pos{File: LibraryFileName}, Msg: err.Error()}
		}
		errs = append(errs, e)
	}
	savedRead, hasSaved := c.Library[LibPresets]
	if hasSaved {
		errs = append(errs, decodeFile(LibraryFileName+" "+LibPresets, savedRead, &saved)...)
	}
	if len(errs) > 0 {
		return nil, errs
	}

	c.Settings = settings.Settings
	c.Controllers = controllers.Controllers
	c.Layout = layout.Layout
	c.Zones = mergeZones(areas.Areas, areas.Zones)
	c.DefaultMapping, c.Flows, c.Mappings = mappings.Default, mappings.Flows, mappings.Mappings
	c.Palettes = palettes.Palettes
	c.ownPresets, c.ownComposites = presets.Presets, presets.Composites
	c.setSaved(&saved)
	if hasSaved {
		c.SavedPresetsRead = savedRead
	}
	c.Shows = presets.Shows
	c.Anchors, c.AnchorsRead = anchors.Anchors, anchorsRead
	c.Ends, c.Gaps, c.MeasuredDead = anchors.Ends, anchors.Gaps, anchors.Dead
	c.loadPlaces()
	c.loadSavedShows()
	if err := c.resolve(); err != nil {
		return nil, err
	}
	if err := c.applyMeasured(); err != nil {
		return nil, err
	}
	if err := c.Validate(); err != nil {
		return nil, err
	}
	// The app's travels go over the config's once the config stands on
	// its own: the config files never depend on the data folder's.
	c.loadTravels(mappingsRead)
	return c, nil
}

// Controller returns the controller with the given id.
func (c *Config) Controller(id string) (*Controller, bool) {
	for i := range c.Controllers {
		if c.Controllers[i].ID == id {
			return &c.Controllers[i], true
		}
	}
	return nil, false
}

// MappingIDs lists every mapping id: flows, other mappings and built-ins.
func (c *Config) MappingIDs() []string {
	ids := []string{MappingLocal, MappingIndex, MappingPlan}
	for _, f := range c.Flows {
		ids = append(ids, f.ID)
	}
	for _, m := range c.Mappings {
		ids = append(ids, m.ID)
	}
	return ids
}

// ReadAnchors decodes dataDir's anchors.yaml as written, in offset form,
// without resolving it against the layout. A missing file is an empty
// one. It's for tools that fix the file when the config won't load.
func ReadAnchors(dataDir string) (*AnchorsFile, error) {
	data, err := os.ReadFile(filepath.Join(dataDir, AnchorsFileName))
	if errors.Is(err, fs.ErrNotExist) {
		return &AnchorsFile{Schema: 1}, nil
	}
	if err != nil {
		return nil, err
	}
	var f AnchorsFile
	if errs := decodeFile(AnchorsFileName, data, &f); len(errs) > 0 {
		return nil, errs
	}
	return &f, nil
}

// setSaved puts the data folder's saved looks (library.yaml's presets) over
// the config folder's.
func (c *Config) setSaved(saved *PresetsFile) {
	c.Presets = slices.Clone(c.ownPresets)
	for _, p := range saved.Presets {
		p.Saved = true
		c.Presets = append(c.Presets, p)
	}
	c.Presets = slices.DeleteFunc(c.Presets, func(p Preset) bool { return slices.Contains(saved.Hidden, p.ID) })
	c.PresetPins = saved.Pins
	c.Composites = append(slices.Clone(c.ownComposites), saved.Composites...)
}

// WithSaved is c with saved as the data folder's saved looks in place of
// the ones it was loaded with, read from read (the file's bytes as now
// written), and nothing else changed: the library a library command
// publishes, without a reload.
func (c *Config) WithSaved(saved *PresetsFile, read []byte) *Config {
	out := *c
	out.setSaved(saved)
	out.SavedPresetsRead = read
	return &out
}

// SavedFile is library.yaml's presets as Load read it (or a library write
// left it): an empty file when there was none.
func (c *Config) SavedFile() (*PresetsFile, error) {
	if c.SavedPresetsRead == nil {
		return &PresetsFile{Schema: 1}, nil
	}
	return DecodePresetsFile(LibPresets, c.SavedPresetsRead)
}

// mergeZones joins areas.yaml's two lists. A zones: entry in the older
// form, `{id, area}` with no include, is a dimmer; one whose area is its
// own id adds its dimmer, device and segments to that areas: entry. Every
// other entry is a zone of its own, after the areas: ones.
func mergeZones(areas, zones []Zone) []Zone {
	out := slices.Clone(areas)
	for _, z := range zones {
		z.Dimmer = z.Dimmer || len(z.Include) == 0
		i := slices.IndexFunc(out[:len(areas)], func(a Zone) bool { return a.ID == z.ID })
		if z.Area != z.ID || len(z.Include) > 0 || i < 0 || out[i].Dimmer || out[i].Device.Present() {
			out = append(out, z)
			continue
		}
		// The zones: entry gives its place in the dimmer order, and its
		// line to the device, mapping and segment messages.
		a := &out[i]
		a.Pos, a.Dimmer, a.Device, a.Mapping, a.Segments = z.Pos, true, z.Device, z.Mapping, z.Segments
	}
	return out
}

// Dimmers lists the zones with a dimmer, in the order the file gives them.
func (c *Config) Dimmers() []*Zone {
	var out []*Zone
	for i := range c.Zones {
		if z := &c.Zones[i]; z.Dimmer || z.Device.Present() {
			out = append(out, z)
		}
	}
	slices.SortStableFunc(out, func(a, b *Zone) int { return a.Line - b.Line })
	return out
}
