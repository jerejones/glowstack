// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "time"

// This file holds every struct the UI API sends or receives, and nothing
// else. tsgen turns them into ui/src/api/types.gen.ts; after changing one,
// run `go run ./internal/uiapi/tsgen` (TestTypesGenerated fails until you
// do). Field names on the wire are the json tags.

// Wire lists the types tsgen writes, in order. Types they refer to are
// written too, so list only the top-level ones.
var Wire = []any{
	ServerInfo{},
	ErrorReply{},
	Site{},
}

// ServerInfo is the server topic: what the client needs to know about the
// program it is talking to. GET /api/ui/v1/server.
type ServerInfo struct {
	// Version is the build: a module version, a VCS revision (with
	// "-dirty" for a modified tree) or "dev".
	Version string `json:"version"`
	// Boot changes every time the server starts. A client that sees it
	// change knows its session and try-on are gone.
	Boot string `json:"boot"`
	// Gen is the config generation; it goes up on every reload.
	Gen uint64 `json:"gen"`
	// Practice is true when nothing is sent to any controller.
	Practice bool `json:"practice"`
	// Started is when the server started.
	Started time.Time `json:"started"`
}

// ErrorReply is the body of every refused UI API request.
type ErrorReply struct {
	Error ErrorDetail `json:"error"`
}

// ErrorDetail says what went wrong in words for the screen, and what to do.
type ErrorDetail struct {
	// Code is stable and for programs: "not_found", "stale" and so on.
	Code string `json:"code"`
	// Text is the sentence shown at the control that caused it.
	Text string `json:"text"`
	// Fix, when there is one, is what to do about it.
	Fix string `json:"fix,omitempty"`
}

// Site is the site document: everything about the installation that
// changes only on a reload. GET /api/ui/v1/site?gen=N.
//
// Strips are numbered by their place in Strips; the geometry's per-light
// strip index (GET /geometry) uses the same numbers. A place is named by
// the target a look takes: an area's id, "run:<strip id>" for a strip
// that is no named area, or "all".
type Site struct {
	// Gen is the config generation this describes (ServerInfo.Gen).
	Gen uint64 `json:"gen"`
	// Lights is every light on the controllers, in global-id order.
	Lights int `json:"lights"`
	// Everything is the place that is every strip.
	Everything string `json:"everything"`
	// Places are the named places, Everything first, then the config's
	// order. Bookkeeping areas ("status-…", "_…") are left out.
	Places []Place `json:"places"`
	// Columns are the stack's columns for the whole house: every strip is
	// in exactly one. Each zone lists the ones with strips in it
	// (Zone.Columns); a strip in no zone is only here.
	Columns     []Column     `json:"columns"`
	Zones       []Zone       `json:"zones"`
	Strips      []Strip      `json:"strips"`
	Controllers []Controller `json:"controllers"`
	// Travels are the ways a pattern can move across the house (the
	// config's mappings and the built-in ones).
	Travels []Travel `json:"travels"`
	// DefaultTravel is the travel a look uses when nothing else says.
	DefaultTravel string `json:"default_travel"`
	// Patterns are the raw patterns a look is made from, with the
	// settings each takes. CommonSettings apply to every pattern.
	Patterns       []Pattern `json:"patterns"`
	CommonSettings []Setting `json:"common_settings"`
	Palettes       []Palette `json:"palettes"`
	// Cameras are the views of the house the config names; empty when it
	// names none, and the house frames its lights itself.
	Cameras []Camera `json:"cameras"`
	Scene   Scene    `json:"scene"`
	// GeometryVersion names the geometry's content apart from its
	// generation field: when it is the same after a reload, the lights
	// did not move and a client may keep the geometry it has.
	GeometryVersion string `json:"geometry_version"`
}

// Place is somewhere a look can go.
type Place struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Zone is the zone this place is the whole of, if it is one.
	Zone string `json:"zone,omitempty"`
	// Everything is set on the place that is every strip.
	Everything bool `json:"everything,omitempty"`
	Lights     int  `json:"lights"`
	// Spans are its lights as inclusive ranges of global ids, in order.
	// For a place that is part of a strip they are the only exact
	// account of which lights it has.
	Spans [][2]int32 `json:"spans" ts:"[number, number][]"`
	// Strips are the strips it has lights on; Partial the ones among
	// them it has only some of the lights of. A place with a partial
	// strip is never a column or a rung of a ladder (see Zone.Columns,
	// Strip.Ladder).
	Strips  []int `json:"strips"`
	Partial []int `json:"partial"`
	// Zones are the zones it has lights in: more than one for a place
	// that spans zones.
	Zones []string `json:"zones"`
}

// Zone is a part of the house with its own dimmer, which Home Assistant
// sees as one WLED device.
type Zone struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Place is the zone's place (Place.Zone names the zone back).
	Place string `json:"place"`
	// Travel is the zone's own default travel, if it has one.
	Travel string `json:"travel,omitempty"`
	// Strips are the strips with lights in the zone.
	Strips []int `json:"strips"`
	// Columns are the zone's places for the stack's columns: the
	// smallest named places that together cover its strips without
	// overlapping, in strip order. A strip in none is a column of its
	// own; a place that spans zones can be a column of each.
	Columns []Column `json:"columns"`
}

// Column is one column of the stack.
type Column struct {
	Place  string `json:"place"`
	Name   string `json:"name"`
	Strips []int  `json:"strips"`
}

// Strip is a run of lights: the unit a tap on the house picks.
type Strip struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Place is the target that is exactly this strip: a named place
	// with the same lights, or "run:<id>".
	Place string `json:"place"`
	// Unassigned marks a strip whose id says no controller feeds it yet
	// ("unassigned-…"); its controller may be Unassigned too.
	Unassigned bool `json:"unassigned,omitempty"`
	// Controller is the index in Site.Controllers of the one it is on.
	Controller int `json:"controller"`
	// Lights are its global ids, First to Last inclusive. Reversed is set
	// when it runs from Last to First.
	First    int32 `json:"first"`
	Last     int32 `json:"last"`
	Reversed bool  `json:"reversed,omitempty"`
	Lights   int   `json:"lights"`
	// Dead is how many of its lights are marked dead.
	Dead int `json:"dead"`
	// Length is in meters.
	Length float64 `json:"length"`
	// Condition is what the scene model records about the strip:
	// "working", "not_wired", "repair" or "replace". Without a scene
	// model, or a status on the strip, it is "working".
	Condition string `json:"condition" ts:"'working' | 'not_wired' | 'repair' | 'replace'"`
	// Drawn is set when its lights have positions (in the scene model or
	// on a plan).
	Drawn bool `json:"drawn"`
	// Zone is its zone: the smallest one it is wholly in, else the
	// smallest with some of its lights ("" for none).
	Zone string `json:"zone"`
	// Ladder is the places a tap on the strip widens through, smallest
	// first: the strip, the named places that hold all of it inside its
	// zone, the zone, any zone holding that zone, then everything. Each rung holds every light of the
	// one before, so a place that overlaps a smaller rung without holding
	// it is left out. A rung is never a place with part of a strip, so a
	// rung's lights are whole strips. Places with the same lights are one
	// rung. The strip's column is always a rung unless the column reaches
	// outside the strip's zone (such a place can't lie between the strip
	// and its zone): a place that neither lies inside the column nor holds
	// it is left out, so the chain goes through the column.
	Ladder []Rung `json:"ladder"`
}

// Rung is one step of a strip's ladder.
type Rung struct {
	// Place is the target for this rung, and Name what it is called.
	Place string `json:"place"`
	Name  string `json:"name"`
	// Also are the other named places with exactly these lights.
	Also       []string `json:"also"`
	Strip      bool     `json:"strip,omitempty"`
	Zone       string   `json:"zone,omitempty"`
	Everything bool     `json:"everything,omitempty"`
	Lights     int      `json:"lights"`
}

// Controller is a WLED controller the lights are wired to.
type Controller struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Unassigned marks a stand-in, not a board: the config gives strips
	// that no controller feeds yet an "unassigned-…" controller.
	Unassigned bool `json:"unassigned,omitempty"`
	// First is the global id its lights start at.
	First  int32 `json:"first"`
	Lights int   `json:"lights"`
	Strips []int `json:"strips"`
	// At is where the scene model puts it, in meters with Z up; null
	// when its position is not recorded.
	At *Point `json:"at"`
}

// Point is a position in meters, Z up.
type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

// Travel is a way a pattern moves across the house.
type Travel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Kind is how it is made: flow, local, index, axis, radial, route,
	// plan or angular (config.Kind…).
	Kind string `json:"kind" ts:"'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular'"`
}

// Pattern is a raw pattern and the settings it takes.
type Pattern struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Show is set for a pattern that plays the site's own places over
	// time (a show), which has no strip thumbnail.
	Show     bool      `json:"show,omitempty"`
	Settings []Setting `json:"settings"`
	// WLED is its WLED effect, when Home Assistant can choose it.
	WLED *WLEDEffect `json:"wled,omitempty"`
}

// WLEDEffect is the WLED effect a pattern answers to.
type WLEDEffect struct {
	FX   int    `json:"fx"`
	Name string `json:"name"`
}

// Setting is one setting of a pattern: its value type and limits.
type Setting struct {
	Name string `json:"name"`
	// Type is the value's kind: color, length, speed, palette and so
	// on (docs/design.md, "Parameter types").
	Type    string   `json:"type"`
	Default any      `json:"default,omitempty"`
	Doc     string   `json:"doc,omitempty"`
	Enum    []string `json:"enum,omitempty"`
	Min     *float64 `json:"min,omitempty"`
	Max     *float64 `json:"max,omitempty"`
	// Measure is a length's: "flow" (along the travel) or "physical".
	Measure string `json:"measure,omitempty" ts:"'flow' | 'physical'"`
	// Fields are the settings of each element of a list.
	Fields []Setting `json:"fields,omitempty"`
}

// Palette is a named color gradient.
type Palette struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// WLED is its WLED palette id, when it has one.
	WLED  *int   `json:"wled,omitempty"`
	Stops []Stop `json:"stops"`
	// Step holds each stop's color until the next instead of blending.
	Step bool `json:"step,omitempty"`
	// Wrap blends the last stop back into the first.
	Wrap bool `json:"wrap,omitempty"`
}

// Stop is a palette's color at a position from 0 to 1.
type Stop struct {
	At    float64 `json:"at"`
	Color string  `json:"color"`
}

// Camera is a view of the house: from a point toward another, or along
// a direction with the distance fitted to the screen. Meters, Z up.
type Camera struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	From      []float64 `json:"from,omitempty"`
	To        []float64 `json:"to,omitempty"`
	Direction []float64 `json:"direction,omitempty"`
	// FOV is the vertical field of view in degrees; 0 for the default.
	FOV float64 `json:"fov"`
}

// Scene says what GET /scene serves: the scene model, a plan drawing, or
// nothing.
type Scene struct {
	// Kind is "model" (a .glb in meters, Y up, as glTF is), "plan" (an SVG
	// drawing, whose units times Plans[i].Scale are the lights' x and y)
	// or "none" (the lights have no positions to draw).
	Kind string `json:"kind" ts:"'model' | 'plan' | 'none'"`
	// URL is the scene relative to the API ("scene?gen=7"); "" for none.
	URL string `json:"url"`
	// Version names the file at URL: when it is the same after a reload,
	// a client may keep the copy it has ("" for none, or a file that
	// can't be read).
	Version string `json:"version"`
	// Layers are the model's drawing layers, with how the config styles
	// them. Empty for a plan.
	Layers []SceneLayer `json:"layers"`
	// Plans are the drawings when Kind is "plan", the first at URL.
	Plans []Plan `json:"plans"`
	// AutoRotate asks for the model to turn slowly when nobody is
	// moving it.
	AutoRotate bool `json:"auto_rotate,omitempty"`
}

// SceneLayer is one drawing layer of the scene model.
type SceneLayer struct {
	Name string `json:"name"`
	// Kind is "lines" or "surfaces".
	Kind string `json:"kind" ts:"'lines' | 'surfaces'"`
	// Color, Opacity and Visible are the config's style, when it sets
	// one.
	Color   string   `json:"color,omitempty"`
	Opacity *float64 `json:"opacity,omitempty"`
	Visible *bool    `json:"visible,omitempty"`
}

// Plan is one plan drawing.
type Plan struct {
	URL string `json:"url"`
	// Version names the drawing's content, as Scene.Version does.
	Version string `json:"version"`
	// ViewBox is the SVG's viewBox (min x, min y, width, height) in its
	// own units; zero when it has none.
	ViewBox [4]float64 `json:"view_box" ts:"[number, number, number, number]"`
	// Scale is meters per drawing unit.
	Scale float64 `json:"scale"`
	// Z is the drawing's height in meters.
	Z float64 `json:"z"`
}
