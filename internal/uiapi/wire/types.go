// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package wire holds the UI API's wire DTO types, SettingLabels, and Wire
// catalog used by uiapi subpackages and tsgen.
package wire

import (
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
)

// This file holds every struct the UI API sends or receives, and nothing
// else. tsgen turns them into ui/src/api/types.gen.ts; after changing one,
// run `go run ./internal/uiapi/tsgen` (TestTypesGenerated fails until you
// do). Field names on the wire are the json tags.

// SettingLabels are the design's names for the engine's settings, by the
// setting's own name (the last part of a part's): what the screens call
// each (ui/src/kit/labels.ts reads them from types.gen.ts, which tsgen
// writes them to) and what a redo's words name it by (undo.go). One
// dictionary, here (E-redo review 2, S3).
var SettingLabels = map[string]string{
	"color":       "Color",
	"colors":      "Colors",
	"background":  "Between the lights",
	"accent":      "Second color",
	"bands":       "Bands",
	"palette":     "Palette",
	"speed":       "Speed",
	"span":        "Palette repeats every",
	"edge":        "Edges",
	"density":     "Sparkles",
	"lifetime":    "Each one stays lit for",
	"decay":       "Then fades over",
	"seed":        "Seed",
	"width":       "Width",
	"spacing":     "From one to the next",
	"order":       "Color order",
	"twinkle":     "Twinkle",
	"swaps":         "Swaps",
	"swap_style":    "Swap style",
	"swap_cue":      "Pre-dance",
	"swap_cue_time": "Pre-dance duration",
	"swap_speed":    "Swap speed",
	"tail":        "Tail",
	"spill_tail":  "Tail on a spill, times",
	"overlay":     "Leaves gaps",
	"scale":       "Size",
	"evolve":      "Changes in place",
	"space":       "Spreads",
	"period":      "One breath takes",
	"min":         "Lowest",
	"max":         "Highest",
	"centers":     "Where bursts start",
	"scatter":     "Scatter",
	"rate":        "Bursts",
	"life":        "Each burst lasts",
	"glow":        "Glow inside",
	"mode":        "Kind",
	"level":       "Level",
	"origin_x":    "Center, across",
	"origin_y":    "Center, deep",
	"origin_z":    "Center, up",
	"phase":       "Phase",
	"length":      "Lasts",
	"loop":        "Plays again at the end",
	"at":          "Starts at",
	"for":         "Plays for",
	"reverse":     "Runs the other way",
	"see-through": "See-through",
	// every look's
	"mapping":    "Travel",
	"offset":     "Shifted along by",
	"brightness": "Brightness",
	"white":      "White LED",
	"smooth":     "Smooth when slow",
	"fade_in":    "Fades in over",
	"fade_out":   "Fades out over",
}

// Wire lists the types tsgen writes, in order. Types they refer to are
// written too, so list only the top-level ones.
var Wire = []any{
	ServerInfo{},
	ErrorReply{},
	Site{},
	SessionRequest{},
	SessionReply{},
	StateMessage{},
	WorkshopTopics{},
	WatchingMessage{},
	PingMessage{},
	PongMessage{},
	Freshness{},
	CheckRequest{},
	CheckReply{},
	CommandRequest{},
	CommandReply{},
	DimmerSet{},
	LookChange{},
	LookTakeOff{},
	QuickLight{},
	ConflictSettle{},
	Undo{},
	Redo{},
	DimmerRaise{},
	LooksDescribe{},
	Why{},
	PlaceRename{},
	PlaceAlso{},
	PlaceMove{},
	PlaceGroupSet{},
	PlaceUngroup{},
	ControllerMarkOff{},
	TravelSave{},
	TravelRename{},
	TravelID{},
	TravelDuplicate{},
	TravelMove{},
	TravelPath{},
	PathView{},
	TravelDraft{},
	TravelDiscard{},
	TryOnLookSet{},
	TryOnChange{},
	TryOnItem{},
	TryOnPutOn{},
	TryOnBar{},
	LooksSave{},
	LooksRename{},
	LooksDuplicate{},
	LookID{},
	LooksFavorite{},
	ScheduleSave{},
	ScheduleSwitch{},
	ScheduleRemove{},
	ScheduleLocate{},
	ScheduleCheck{},
	ScheduleCheckReply{},
	ScheduleNight{},
	Light{},
	WatchMessage{},
	AckMessage{},
	CalibrationTopic{},
	CalAim{},
	CalStart{},
	CalNudge{},
	CalSet{},
	CalSide{},
	CalConfirm{},
	CalOut{},
	CalRestore{},
	CalPass{},
	CalPhoto{},
	CalAt{},
	ShowSet{},
	ShowCueAdd{},
	ShowCueChange{},
	ShowCueMove{},
	ShowPart{},
	ShowActAdd{},
	ShowActChange{},
	ShowUndo{},
	ShowRedo{},
	ShowDiscard{},
	ShowSave{},
	ShowID{},
	ShowPutOn{},
	Rehearse{},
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
	// Zone is the house's zone (the schedule's site; an IANA name), "" when
	// it is the server's own unnamed one: a time of day a screen sends is
	// read on it, and the screen says so when its own zone is another.
	Zone string `json:"zone"`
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
	// Places are the named places, Everything first, then the order
	// given in the app (places.yaml) and, for the rest, the config's.
	// Each is what a look's place set takes. Bookkeeping areas
	// ("status-…", "_…") are left out.
	Places []Place `json:"places"`
	// Groups are the groups, in their order: made in the app, or from
	// the config files (Group.Config).
	Groups []Group `json:"groups"`
	// NewGroupAfter is the group a group made now would follow in
	// Groups, or "" when it would be first (FX6c, WT2): the form that
	// makes one says where it will be from this, never from a rule of its
	// own. A new group is added after the groups made here; then the
	// groups' order sorts them, where a group it does not list goes last.
	NewGroupAfter string `json:"new_group_after"`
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
	// Nodes are the layout's nodes, which a path's start and a pin snap
	// to (TravelHandle).
	Nodes []SiteNode `json:"nodes"`
	Scene Scene      `json:"scene"`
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
	// Renamed is set when the name was given in the app; ConfigName is
	// then the name it has without that ("Use the config's name").
	Renamed    bool   `json:"renamed,omitempty"`
	ConfigName string `json:"config_name,omitempty"`
	// Also are other names it is found by in a search (places.yaml's also;
	// FX1, D19).
	Also []string `json:"also,omitempty"`
}

// Group is places used together: a group made in the app, or a place
// from the config files that is exactly several of the stack's columns.
// It is a place everywhere, but not a column. A group from the config is
// also in Site.Places (it is an area). One made in the app is not, since
// a look's place set never holds it: a command that names it (a look's
// place or add, take off, a quick light) is given its places instead, so
// a look that is on keeps its places when the group changes.
type Group struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Places are its places' ids: as they were added, for one made here;
	// the columns it is made of, in the house's order, for one from the
	// config. A zone in a group made here means the whole zone.
	Places []string `json:"places"`
	// Config is set on a group from the config files: its places are
	// changed there, and it has no "Change its places" or "Delete".
	Config bool `json:"config,omitempty"`
	// Renamed and ConfigName are as for a place.
	Renamed    bool   `json:"renamed,omitempty"`
	ConfigName string `json:"config_name,omitempty"`
	Lights     int    `json:"lights"`
	// Spans are its lights as inclusive ranges of global ids.
	Spans [][2]int32 `json:"spans" ts:"[number, number][]"`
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
	// Renamed is set when its name was given in the app.
	Renamed bool `json:"renamed,omitempty"`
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
	// zone, the zone, any zone holding that zone, then everything. Each
	// rung holds every light of the one before, so a place that overlaps a
	// smaller rung without holding it is left out. A rung is never a place with part of a strip, so a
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
	Also  []string `json:"also"`
	Strip bool     `json:"strip,omitempty"`
	// Named is set when a named place (of the config's or the owner's)
	// gives this rung its name; a strip's own rung with no such place is
	// named for the strip and has it unset. A one-strip place called as
	// its strip is told from that rung by this, never by its name (FX3a
	// review 1, S3).
	Named      bool   `json:"named,omitempty"`
	Zone       string `json:"zone,omitempty"`
	Everything bool   `json:"everything,omitempty"`
	Lights     int    `json:"lights"`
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
	// Outputs are its outputs in WLED's order, each as a range of the
	// controller's own light indices (from 0): what the Wiring view says
	// feeds a strip (slice W2a). Empty when the config names no outputs.
	Outputs []ControllerOutput `json:"outputs"`
}

// ControllerOutput is one output of a controller: WLED's number for it,
// and the controller's own indices it carries, Start to Start+Count-1.
type ControllerOutput struct {
	Output int `json:"output"`
	Start  int `json:"start"`
	Count  int `json:"count"`
}

// Point is a position in meters, Z up.
type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

// Travel is a way a pattern moves across the house: one of the config's
// (mappings.yaml), one made in the app (mappings.saved.yaml, slice E4), or
// a built-in. The site document lists them in the order given in the app,
// then the config's; a travel deleted here is not listed.
type Travel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Kind is how it is made: flow, local, index, axis, radial, route,
	// plan or angular (config.Kind…), as its definition says (see
	// Fallback for one that doesn't fit the house).
	Kind string `json:"kind" ts:"'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular'"`
	// Source is where it comes from: "builtin" (local, index and plan),
	// "config" (mappings.yaml) or "saved" (made in the app). Only a saved
	// one can be deleted; a config one changed here can be restored.
	Source string `json:"source" ts:"'builtin' | 'config' | 'saved'"`
	// ChangedHere is set on a config travel whose definition was changed
	// in the app ("Changed here", with "Restore original").
	ChangedHere bool `json:"changed_here,omitempty"`
	// Renamed is set when its name was given in the app.
	Renamed bool `json:"renamed,omitempty"`
	// Path is set on a travel that is a path a look can be put on and
	// that can be saved: not local, index or plan ("each strip by itself"
	// and the wiring's and the plan's own orders are not paths).
	Path bool `json:"path"`
	// Version names its definition as it is now: travel.save, .restore
	// and .delete carry the one the screen showed (decision 19).
	Version string `json:"version"`
	// Def is its definition, as a mappings.yaml entry's fields without the
	// id: what travel.save takes, with the handles' values put in.
	Def map[string]any `json:"def"`
	// Handle is what the studio draws and drags for it on the house, from
	// its definition (Def), so a travel that fell back can be redrawn.
	Handle TravelHandle `json:"handle"`
	// Fallback is set on a travel kept by the app whose definition no
	// longer fits the house (a node it names was removed by hand): what it
	// is used as meanwhile, and why. Kind, Path, Def and Handle are still
	// its definition's, which travel.save repairs under the same id.
	Fallback *TravelFallback `json:"fallback,omitempty"`
}

// TravelFallback is what a travel that doesn't fit the house is used as.
type TravelFallback struct {
	// Kind is the kind in use: the config's own travel of that id
	// ("Changed here" that no longer fits), else "local", each strip by
	// itself.
	Kind string `json:"kind" ts:"'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular'"`
	// Problem says why, in words: "unknown node \"gate-x\"".
	Problem string `json:"problem"`
}

// TravelHandle is what the studio's handle for a travel needs (slice D6
// draws it): by kind, the points to draw and drag, the travel's two
// directions in words, and the lights at its two ends. Positions are in
// meters, Z up; a point whose position is not known is null.
type TravelHandle struct {
	// Kind is the handle: "path" (a flow: the path along the strips and
	// its start pin), "arrow" (axis: an arrow across the property with a
	// turn handle), "pin" (radial: a pin and rings out from it), "around"
	// (angular: a center pin and a curved arrow), "route" (strips clicked
	// in order) or "none" (local, index and plan).
	Kind string `json:"kind" ts:"'path' | 'arrow' | 'pin' | 'around' | 'route' | 'none'"`
	// Start is a path's start (a flow's origin node), a pin's point
	// (radial) or the middle a travel goes around (angular).
	Start *TravelPoint `json:"start,omitempty"`
	// Points are a route's points, in order.
	Points []TravelPoint `json:"points,omitempty"`
	// Closed is set on a route whose last point joins its first.
	Closed bool `json:"closed,omitempty"`
	// Lap is the meters of pattern one lap carries: a route's lap (its
	// length when it gives none) or an angular travel's lap; 0 for none.
	Lap float64 `json:"lap,omitempty"`
	// Direction is an arrow's direction, a unit vector.
	Direction *Point `json:"direction,omitempty"`
	// Heading is an arrow's direction across the ground, in degrees
	// counter-clockwise from +x seen from above (as mappings.yaml's
	// angle); null when it points straight up or down.
	Heading *float64 `json:"heading,omitempty"`
	// Upright is set on an arrow that points more up or down than across:
	// it has little or no length on the ground (D6 settles its start
	// mark).
	Upright bool `json:"upright,omitempty"`
	// Horizontal is set on a pin whose distances ignore height.
	Horizontal bool `json:"horizontal,omitempty"`
	// Angle is where an angular travel's lap starts, in degrees
	// counter-clockwise from +x seen from above.
	Angle float64 `json:"angle,omitempty"`
	// Forward and Backward say the travel's two directions: a pattern
	// moving forward (a positive speed) goes the first way. "Away from the
	// start", "Toward the start"; "Down", "Up".
	Forward  string `json:"forward"`
	Backward string `json:"backward"`
	// Near and Far are the lights the travel reaches first and last (the
	// smallest and the largest distance along it; a tie goes to the first
	// light in the house's order); absent for local, index and plan and
	// when it reaches no light.
	Near *TravelLight `json:"near,omitempty"`
	Far  *TravelLight `json:"far,omitempty"`
}

// TravelPath is GET /travels/path's answer: what the studio draws along a
// path that travels along the roofline (a flow): its strips' pieces, each
// from the end the pattern reaches first, and the gaps it crosses in step.
type TravelPath struct {
	Pieces []TravelPiece `json:"pieces"`
	Gaps   []TravelGap   `json:"gaps"`
	// Gen is the site generation the path was solved and drawn in (Site.Gen).
	Gen uint64 `json:"gen"`
}

// PathView is GET /views/travel (and /views/stretch, the same document):
// what the Travel and Stretch views draw for one path (slices W5a, W5b),
// a saved travel (?path=) or a definition not saved (?def=, the Travel
// paths page's moved path). Every figure is the engine's (the solved
// mapping's distance and stretch at each light, Mapping.U and Stretch):
// the view draws them and works out nothing about the path again.
//
// Levels and Steps are one byte per light, in global-id order, base64:
// Levels is the light's place on the less-to-more scale, 0 (From, the
// darker end) to 250 (To, the lighter end), and Steps its stretch step,
// 0 (squeezed, under ×0.5) to 4 (stretched, over ×2); 255 in either is a
// light not on this path (a hairline). A strip the engine lists as
// unreached is 255 throughout, whatever distance it carries.
type PathView struct {
	Gen uint64 `json:"gen"`
	// Travel is the saved travel shown, or "" for a definition.
	Travel string `json:"travel"`
	// Kind is how it travels.
	Kind string `json:"kind" ts:"'flow' | 'axis' | 'radial' | 'route' | 'angular'"`
	// Laps is set on a path that laps (a closed route, around the house):
	// a light's distance is taken within one lap, Lap meters.
	Laps bool    `json:"laps"`
	Lap  float64 `json:"lap"`
	// From and To are the scale's ends, in meters (W5a, S3): from 0 along
	// the roofline and out from a point (from its smallest where that is
	// below 0), from the nearest light across the property, 0 to the
	// route's length on an open route, 0 to one lap on a path that laps.
	// Equal ends: every light takes the first color.
	From   float64 `json:"from"`
	To     float64 `json:"to"`
	Levels string  `json:"levels"`
	Steps  string  `json:"steps"`
	// Strips are the strips on the path, in the order the path reaches
	// them; Unreached the strips not on it (hairlines), in the house's.
	Strips    []PathStrip `json:"strips"`
	Unreached []int       `json:"unreached"`
	// Pieces are the straight parts of the strips on the path, each cut
	// where the distance turns or a lap starts over (W5a, S1).
	Pieces []PathPiece `json:"pieces"`
	// Start is where the path starts: a flow's origin, a route's first
	// point, the middle around the house or out from a point; nil across
	// the property, which has no pin.
	Start *Point `json:"start"`
	// LapLine is, around the house, the line from the middle to the
	// farthest light's radius along where a lap starts.
	LapLine []Point `json:"lap_line,omitempty"`
	// Direction is the way a path across the property points.
	Direction *Point `json:"direction,omitempty"`
	// Near and Far are the lights at the smallest and the largest
	// distance as the scale takes it (within one lap on a path that
	// laps); a tie goes to the earliest light in the house's order (S11).
	Near *TravelLight `json:"near"`
	Far  *TravelLight `json:"far"`
	// End is an open route's last point, at the route's length.
	End *TravelLight `json:"end,omitempty"`
	// Gaps the pattern crosses in step, and Joins where two strips meet
	// at the same distance: a path along the roofline only.
	Gaps  []TravelGap `json:"gaps"`
	Joins []PathJoin  `json:"joins"`
	// Meters are the meters of strip on the path in each stretch step
	// (squeezed under ×0.5 … stretched over ×2), and Length their sum.
	Meters [5]float64 `json:"meters"`
	Length float64    `json:"length"`
	// Even is set when every light on the path is at ×1.
	Even bool `json:"even"`
}

// PathStrip is one strip on a path.
type PathStrip struct {
	Strip int `json:"strip"`
	// Ranges are its lights' distances as the scale takes them, smallest
	// to largest: one range, or two on a path that laps where the strip
	// lies across where a lap starts (the higher first: "47.0 to 50.0 m
	// and 0 to 2.6 m", S10).
	Ranges [][2]float64 `json:"ranges"`
	// Stretch is its lights' smallest and largest stretch.
	Stretch [2]float64 `json:"stretch"`
	// Runs is how its data runs against the path: "with" (the way the
	// pattern travels), "against", "both", or "together" where the path
	// reaches all of it at about once.
	Runs string `json:"runs" ts:"'with' | 'against' | 'both' | 'together'"`
}

// PathPiece is a straight part of a strip on a path, from its end the
// pattern reaches first (From) to the other (To), with its middle light's
// position. Arrow is set where the distance changes along it by a tenth
// of its length or more (meters of pattern against meters of strip);
// without, the pattern reaches all of it at about once ("lit together").
type PathPiece struct {
	Strip int   `json:"strip"`
	From  Point `json:"from"`
	To    Point `json:"to"`
	Mid   Point `json:"mid"`
	Arrow bool  `json:"arrow"`
}

// PathJoin is a point where two strips of a path along the roofline meet,
// both at the same distance there.
type PathJoin struct {
	At       Point   `json:"at"`
	Distance float64 `json:"distance"`
}

// TravelDraft is travel.draft: this screen's moved path, set whole (the
// Travel paths page). The first change of a travel makes this screen's
// draft of it, kept on the server, private to the screen; nothing opens
// or closes one (decisions 28 and 32). It changes no look and no file.
type TravelDraft struct {
	Travel string         `json:"travel"`
	Def    map[string]any `json:"def"`
	// Version is the saved version the screen showed when the move was
	// made (decision 19). The first move makes the draft from it, and is
	// refused "changed" when the path was saved since: a draft never
	// takes a version its screen did not see (WP16 review 1, M1). A move
	// of a draft already made keeps the draft's own.
	Version string `json:"version,omitempty"`
}

// TravelDiscard is travel.discard: this screen's moved path thrown away.
// It records its seq as the travel's mark, also when there is no draft,
// so a change pressed before it and arriving after it makes nothing.
type TravelDiscard struct {
	Travel string `json:"travel"`
}

// PathDraft is one of this screen's moved paths, in its mine topic.
type PathDraft struct {
	Travel string `json:"travel"`
	// Name is the travel's name at the last move: a path deleted on
	// another screen since is still named where its draft is offered.
	Name string         `json:"name"`
	Def  map[string]any `json:"def"`
	// Base is the saved version the first change moved: when the travel
	// is saved elsewhere since, it differs from the site's ("Changed on
	// another screen").
	Base string `json:"base"`
	// Seq is the screen's press that set it last.
	Seq uint64 `json:"seq"`
}

// TravelPiece is a part of a strip between two nodes the path reaches,
// from the end the pattern reaches first (From) to the other (To). Rises
// is false where both ends are reached at the same moment (lit together:
// no arrow).
type TravelPiece struct {
	Strip int   `json:"strip"`
	From  Point `json:"from"`
	To    Point `json:"to"`
	Rises bool  `json:"rises"`
}

// TravelGap is a gap between strips the pattern crosses in step, from its
// end reached first, and its length in meters.
type TravelGap struct {
	From   Point   `json:"from"`
	To     Point   `json:"to"`
	Length float64 `json:"length"`
}

// TravelPoint is a point a handle draws: a node of the layout, or a
// point given in meters.
type TravelPoint struct {
	// Node is the layout node it is at, or "" for a point given in meters.
	Node string `json:"node,omitempty"`
	// At is where it is; null when its position is not known.
	At *Point `json:"at"`
}

// TravelLight is a light at one end of a travel: its global id, where it
// is (null when not known) and its distance along the travel in meters.
type TravelLight struct {
	Light    int32   `json:"light"`
	At       *Point  `json:"at"`
	Distance float64 `json:"distance"`
}

// SiteNode is a point of the layout a path can start at or a pin can be put
// on: where strips meet, end or are joined.
type SiteNode struct {
	ID string `json:"id"`
	// At is where it is; null when its position is not known.
	At *Point `json:"at"`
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
	// Gaps is whether a look of this pattern leaves some lights
	// transparent: "never", "always", "setting" (when the on-or-off
	// setting GapsWhen is on) or "depends" (on several settings: read the
	// look's own answer, About.SeeThrough.Gaps). Decision E2.1.
	Gaps     string `json:"gaps" ts:"'never' | 'always' | 'setting' | 'depends'"`
	GapsWhen string `json:"gaps_when,omitempty"`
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

// SessionRequest is the body of POST /api/ui/v1/sessions: a screen asks
// for its session, before every socket it opens.
type SessionRequest struct {
	// Device is the kind of screen: "phone", "desktop" or anything short.
	// It names a screen that has no name of its own ("Phone 2").
	Device string `json:"device"`
	// Name is what the screen's person called it ("Kitchen tablet"); ""
	// for none. Other screens read it in "Changed on …".
	Name string `json:"name"`
	// Resume is the session the screen had, if any (from sessionStorage).
	Resume string `json:"resume,omitempty"`
	// Rename gives the resumed session Name even when it is "": the
	// screen's person renamed it, or cleared its name, on This phone. A
	// screen with no name is called by its kind and a number ("Phone 3").
	// Without it, an empty Name leaves the session's name as it is.
	Rename bool `json:"rename,omitempty"`
}

// SessionReply answers POST /sessions.
type SessionReply struct {
	// Session is the session to open the socket with. It is secret to the
	// screen: commands made with it are this screen's.
	Session string `json:"session"`
	// Screen is the session's public name for itself, as other screens
	// see it in a Source.
	Screen string `json:"screen"`
	// Boot is the server's start (ServerInfo.Boot).
	Boot string `json:"boot"`
	// Resumed is true when Session is the one asked for. When the screen
	// had a session and this is false, the server restarted or forgot it:
	// its try-on and undo are gone, and the screen says so.
	Resumed bool `json:"resumed"`
}

// StateMessage is every text message the server sends but WatchingMessage:
// the state, as named topics, each whole.
//
// V only goes up on a socket. Every change to any topic raises it, so
// two screens see the same V for the same house. The first message on a
// socket carries Session, Screen and Epoch and every watched topic; later
// ones carry only the topics that changed, and the changes that caused
// them. A topic in a message replaces the client's copy whole.
type StateMessage struct {
	Type string `json:"type" ts:"'state'"`
	V    uint64 `json:"v"`
	// Gen is the config generation the topics describe (Site.Gen). When it
	// is not the site document's, the client fetches the site again.
	Gen uint64 `json:"gen"`
	// Epoch is the socket's: it goes up with every socket the session
	// opens. Commands carry it, and one made under an older socket is
	// refused (stale), so nothing is applied late.
	Epoch uint64 `json:"epoch"`
	// First marks the first message on a socket. Session and Screen are
	// set only on it: the session this socket is bound to, which may be a
	// new one (a duplicated tab), so the client stores it.
	First   bool   `json:"first,omitempty"`
	Session string `json:"session,omitempty"`
	Screen  string `json:"screen,omitempty"`
	// Seq is set only on the first message: the highest seq this
	// session's commands have brought this boot. The client raises its
	// counter above it before it enables a command, so a screen resuming
	// the session with a lower counter never stamps below it.
	Seq    uint64 `json:"seq,omitempty"`
	Topics Topics `json:"topics"`
	// Changes are the changes listed since the socket's last message,
	// oldest first, each with the V it was listed at; the topics in this
	// message or an earlier one already hold their effect. The first
	// message has none: there is no replay.
	Changes []Change `json:"changes"`
	// Touched are the writes made since the socket's last message, oldest
	// first, each as decision 18's marking point saw it, with the lock
	// held: who made it and the things it touched (decision 34). A write
	// is listed no later than the message whose topics first hold it, and
	// an equal value written is still listed. The first message has none.
	Touched []Touch `json:"touched"`
	// Gap is set when writes since the socket's last message were dropped
	// from the hub's record (it keeps the last keepChanges): a screen
	// takes every list it holds as changed by another hand.
	Gap bool `json:"gap,omitempty"`
}

// Topics are the state's named parts. A message holds the ones watched
// that changed (all of them, on a socket's first message).
type Topics struct {
	Server   *ServerInfo `json:"server,omitempty"`
	House    *House      `json:"house,omitempty"`
	Strips   *Strips     `json:"strips,omitempty"`
	Dimmers  *Dimmers    `json:"dimmers,omitempty"`
	Looks    *Library    `json:"looks,omitempty"`
	Presence *Presence   `json:"presence,omitempty"`
	Power    *Power      `json:"power,omitempty"`
	// Mine is private to this screen: no other screen is ever sent it.
	Mine *Mine `json:"mine,omitempty"`
}

// WorkshopTopics are the topics only the Workshop asks for. A screen
// gets one only when its watch names it (a new socket watches the others,
// decision E5.1), and a state message's topics then hold it beside
// Topics' own.
type WorkshopTopics struct {
	Health *Health `json:"health,omitempty"`
	// Calibration is the calibration topic (E6): the Wiring view's card
	// reads a strip's corners from it (WP15 review 1, S5).
	Calibration *CalibrationTopic `json:"calibration,omitempty"`
	Schedule    *ScheduleTopic    `json:"schedule,omitempty"`
	// Shows is asked for by the show editor (decision 32).
	Shows *ShowsTopic `json:"shows,omitempty"`
}

// Health is the health topic (slice E5): what needs the owner, each
// controller's state, the frames, power against the limits and the
// strips' conditions. Nothing in it changes the lights, and nothing in it
// says lights are dark because a controller stopped answering: a board
// that does not answer may still be showing frames, holding the last one
// or running its own fallback, so its lights' state is unknown. It is
// read about once a second.
type Health struct {
	// Needs are what needs the owner, most urgent first; empty when
	// nothing does ("Nothing needs you.").
	Needs []Need `json:"needs"`
	// Controllers are the config's controllers (stand-ins left out): not
	// answering first, then lighting, idle, powered off, the config's
	// order inside each.
	Controllers []ControllerHealth `json:"controllers"`
	// Unassigned are the strips no controller feeds yet: one line for
	// them, never a controller.
	Unassigned StripGroup `json:"unassigned"`
	// Strips are the strips by condition, in the order working,
	// not_wired, repair, replace; only conditions that have strips.
	Strips []ConditionStrips `json:"strips"`
	Frames HouseFrames       `json:"frames"`
}

// Need is one thing that needs the owner: a card with what, how much and
// where, and the tile whose detail it opens.
type Need struct {
	// Kind is "not_answering" (a controller with a working strip stopped
	// answering), "at_limit" (a supply is holding its lights back),
	// "light_out" (calibration recorded lights as out), "settings" (a
	// controller's settings are not what Glowstack needs) or "late_frames"
	// (more than DefaultLateNeed of the frames sent to a controller over
	// the window were slow sends: FX3a, WS2). That one is the hour's
	// history, not a reading of now: it clears as the hour passes (review
	// 1, N1).
	Kind string `json:"kind" ts:"'not_answering' | 'at_limit' | 'light_out' | 'settings' | 'late_frames'"`
	// Tile is the detail it opens, with its row open: "controllers",
	// "power", "strips" or "frames".
	Tile string `json:"tile" ts:"'controllers' | 'power' | 'strips' | 'frames'"`
	// Controller is the controller's id, for a controller's card.
	Controller string `json:"controller,omitempty"`
	// Strip is the strip's index in Site.Strips, for a light that is out.
	Strip *int `json:"strip,omitempty"`
	// Since is when it began, where that is known.
	Since *time.Time `json:"since,omitempty"`
	// Text is the card's line: "Awning is not answering".
	Text string `json:"text"`
}

// ControllerHealth is one controller as Health has it.
type ControllerHealth struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// State is one of four: "lighting" (it answers, is sent frames, and
	// Glowstack sends at least one of its lights lit now: Lit > 0),
	// "idle" (it answers and none of its lights is sent lit, or that is
	// not known yet), "powered_off" (it does not answer, and none of its
	// strips works or it is marked as expected to be off) and
	// "not_answering" (it does not answer and has a working strip).
	// Lighting is what Glowstack sends, never a measure of the light on
	// the house (decision 20; FX3a, WS1). Whether it was checked is in
	// Answers; a controller not yet checked, or not checked because
	// nothing is sent to it, is lighting or idle by what Glowstack sends
	// it, with Answers null.
	State string `json:"state" ts:"'lighting' | 'idle' | 'powered_off' | 'not_answering'"`
	// Why says why a powered-off one is quiet: "no_working_strip" or
	// "expected".
	Why string `json:"why,omitempty" ts:"'' | 'no_working_strip' | 'expected'"`
	// Answers is whether its last check answered; null when it has not
	// been checked (not yet, or never, since nothing is sent to it).
	Answers *bool `json:"answers"`
	// Sending is whether Glowstack sends it frames (--output).
	Sending bool `json:"sending"`
	// Since is when it entered its state, as far as Glowstack has seen;
	// LastAnswered when it last answered a check (null if never, since
	// the start).
	Since        *time.Time `json:"since"`
	LastAnswered *time.Time `json:"last_answered"`
	// LightUnknown is set when what its lights show is not known: it does
	// not answer, so it may still be showing frames, holding the last one
	// or running its own fallback. Never read it as dark.
	LightUnknown bool `json:"light_unknown,omitempty"`
	// Expected is set while it carries the "expected to be off" mark, a
	// note someone made, not proof of anything. A marked controller that
	// answers keeps its real state with the note. CanMark is set where
	// the mark changes the answer: on one that is not answering, and on
	// one that carries it.
	Expected bool `json:"expected,omitempty"`
	CanMark  bool `json:"can_mark,omitempty"`
	// Notes are on its state, not states: "rebooted" (Reboots since
	// Glowstack started), "not_sent" (deliberately not sent to) and
	// "expected_off" (marked, yet answering).
	Notes   []string `json:"notes"`
	Reboots int      `json:"reboots"`
	// Problems are its settings that are not what Glowstack needs, from
	// its last check.
	Problems []string `json:"problems"`
	// Board is the firmware it reports; Host where it is reached.
	Board  string `json:"board,omitempty"`
	Host   string `json:"host"`
	Lights int    `json:"lights"`
	// Strips are the strips it feeds (indexes in Site.Strips), and how
	// many of them are working.
	Strips  []int `json:"strips"`
	Working int   `json:"working"`
	// Lit is how many of its strips Glowstack sends a light lit now, after
	// the dimmers and the power limit: lit in some sample of the house at
	// its version now, the samples and the rule a strip's card reads
	// (claim.Window.LitAt). Null when that is not known: no sample since
	// the house last changed, or sampling stopped (FX3a, WS1; review 1,
	// M4).
	Lit *int `json:"lit"`
	// Power is its supply against its limit now; null while it is not
	// answering (Last has the figures then) or nothing is known.
	Power *ControllerDraw `json:"power"`
	// Frames is what it is sent now; null when nothing is sent to it or
	// it is not answering.
	Frames *ControllerFrames `json:"frames"`
	// Last are its last figures from while it answered, with when; null
	// when it has not answered since the start. Shown as "then", never as
	// current.
	Last *LastFigures `json:"last"`
}

// ControllerDraw is a controller's estimated current against its limits.
type ControllerDraw struct {
	// Known is false when the config does not say what a light draws, so
	// there are no figures.
	Known bool `json:"known"`
	// DrawnMA is what it draws after the limit; MaxMA its supply's limit
	// (0 for none). Held is set when the limit holds its lights back.
	DrawnMA float64      `json:"drawn_ma"`
	MaxMA   float64      `json:"max_ma"`
	Held    bool         `json:"held"`
	Outputs []OutputDraw `json:"outputs"`
	// Strips are each of its strips' estimates (WP16): the same estimate
	// as an output's, worked out from what that strip's own lights show,
	// with their idle current. An estimate, never a reading at the supply.
	Strips []StripDraw `json:"strips"`
}

// StripDraw is one strip's estimated current: Strip is its index in
// Site.Strips.
type StripDraw struct {
	Strip   int     `json:"strip"`
	DrawnMA float64 `json:"drawn_ma"`
}

// OutputDraw is one output's estimated current.
type OutputDraw struct {
	Output  int     `json:"output"`
	DrawnMA float64 `json:"drawn_ma"`
	MaxMA   float64 `json:"max_ma"`
	Held    bool    `json:"held"`
	// FullMA is what it would draw with every light fully on, by the
	// config's figures (W5b, S7: one of the three figures Power's scale
	// takes its top from); 0 when the config does not say.
	FullMA float64 `json:"full_ma"`
}

// ControllerFrames is what a controller is sent.
type ControllerFrames struct {
	// FPS is frames sent a second, over the last second; Max the most it
	// takes (the config's max_fps, 0 when not set).
	FPS float64 `json:"fps"`
	Max float64 `json:"max"`
	// Dropped are frames replaced by a newer one before they were sent,
	// since the start.
	Dropped uint64 `json:"dropped"`
	// Late are its slow sends (ddp.Stats.Late): frames whose send took
	// longer than its frame period, timed from the send's start, since the
	// start of Glowstack, and LateHour in the window (windowStart: the last
	// 60 whole minutes and the minute under way, each minute aged by its
	// start). SentHour are the frames sent to it in that window, the
	// share's whole (FX3a, WS2; review 1, M3, M5). A frame waiting to be
	// sent, a frame drawn late, or a receiver slow to show it is not in it.
	Late     uint64 `json:"late"`
	LateHour uint64 `json:"late_hour"`
	SentHour uint64 `json:"sent_hour"`
}

// LastFigures are a controller's figures from when it last answered: At
// is the time of that check (Glowstack does not know it answered later),
// and the figures are what was sent in the second after it.
type LastFigures struct {
	At    time.Time       `json:"at"`
	Power *ControllerDraw `json:"power"`
	FPS   float64         `json:"fps"`
}

// StripGroup is some strips and their lights.
type StripGroup struct {
	Strips []int `json:"strips"`
	Lights int   `json:"lights"`
}

// ConditionStrips are the strips in one condition.
type ConditionStrips struct {
	Condition string `json:"condition" ts:"'working' | 'not_wired' | 'repair' | 'replace'"`
	StripGroup
}

// HouseFrames is the frame loop: its rate and how often its drawing ran
// over its frame time.
type HouseFrames struct {
	// FPS is the measured rate, Target the one asked for.
	FPS    float64 `json:"fps"`
	Target float64 `json:"target"`
	// LateHour are the times the loop's drawing ran over its frame time
	// in the window (clock.Ticker.Late: one long overrun is one, however
	// many frame times it lost), Late since the start. DrawnHour are the
	// frames it drew in that window (FX3a, WS2; review 1, M3). Never a
	// total of the controllers' slow sends.
	LateHour  uint64 `json:"late_hour"`
	Late      uint64 `json:"late"`
	DrawnHour uint64 `json:"drawn_hour"`
	// Hour is the last hour, a minute a point, oldest first: the tile's
	// line. A minute Glowstack was not running is not in it.
	Hour []MinuteFrames `json:"hour"`
}

// MinuteFrames is one minute of the frame loop.
type MinuteFrames struct {
	At    time.Time `json:"at"`
	FPS   float64   `json:"fps"`
	Late  uint64    `json:"late"`
	Drawn uint64    `json:"drawn"`
}

// Change is one change someone made: to the house, a dimmer or the
// library. Its sentence is for the screen as it is.
type Change struct {
	// V is the state version the change was listed at. The state already
	// holds its effect then, from this message or an earlier one; the look
	// it names may since have changed again or gone, so a screen never
	// assumes it is still there.
	V  uint64    `json:"v"`
	At time.Time `json:"at"`
	By Source    `json:"by"`
	// What is the kind of change: put_on, change, take_off, take_off_all,
	// put_back, reinstate, expire, drop, dimmer, save_look, delete_look,
	// pin_look, unpin_look.
	What string `json:"what"`
	// IDs are what it changed: look ids, a zone, a saved look.
	IDs []string `json:"ids"`
	// Text is the change as a person reads it ("Home Assistant put Warm
	// white on Everything"), with places named as the site document names
	// them (app.PlaceWord): never an id.
	Text string `json:"text"`
}

// Wrote is what one command wrote (CommandReply.Wrote), as the topic or
// the site document shows it. Gen and Rev say where a screen's list has
// it; the value fields are set by the command that wrote that value.
type Wrote struct {
	// Gen is the site generation that holds a places write (Site.Gen): a
	// site document of this generation or later is past it.
	Gen uint64 `json:"gen,omitempty"`
	// Rev is the timed look's revision it wrote (TimedLook.Rev).
	Rev string `json:"rev,omitempty"`
	// Name is a place's name as the site document shows it after a
	// rename (place.rename).
	Name string `json:"name,omitempty"`
	// Also is a place's other names as written (place.also): null for
	// the other commands, empty for none.
	Also []string `json:"also"`
	// Group is a group's name and places as written (place.group).
	Group *WroteGroup `json:"group,omitempty"`
	// Location is where the house is, as written (schedule.locate).
	Location *SiteLocation `json:"location,omitempty"`
	// Places says a places write: Gen is filled in once it is published.
	Places bool `json:"-"`
}

// WroteGroup is a group as place.group wrote it.
type WroteGroup struct {
	Name   string   `json:"name"`
	Places []string `json:"places"`
}

// Touch is one write, as decision 18's marking point saw it (decision 34):
// a screen tells its own from another hand's by By.Screen, never by
// comparing values.
type Touch struct {
	// V is the state version it was listed at.
	V  uint64 `json:"v"`
	By Source `json:"by"`
	// Things are what it touched, named as the marks name them
	// ("look:<id>/<key>", "look:<id>/*", "dimmer:<zone>", a places name).
	Things []string `json:"things"`
	// Seq is the seq of the session's command that made it, when a
	// session's command made it.
	Seq uint64 `json:"seq,omitempty"`
}

// Source is who made a change.
type Source struct {
	Kind string `json:"kind" ts:"'screen' | 'automation' | 'cli' | 'api' | 'schedule' | 'timer' | 'calibration' | 'system'"`
	// Label is what a person reads: "Home Assistant", "Command line", a
	// screen's name.
	Label string `json:"label"`
	// Screen is set for a screen that is still known: its public name
	// (SessionReply.Screen), so a screen can tell its own changes.
	Screen string `json:"screen,omitempty"`
	// Timed, for the schedule, is the timed look that made the change
	// (TimedLook.ID): which run put a look on, and which ended it.
	Timed string `json:"timed,omitempty"`
}

// House is the house topic: the looks on the house, top first.
type House struct {
	Looks []HouseLook `json:"looks"`
	// Version is the house's version now (app.HouseVersion): it changes
	// with every change to the looks or the dimmers, and only then. A
	// screen showing a claim (GET /why) asks again when it or the power
	// topic's Measured changes (decision 20).
	Version string `json:"version"`
	// Places say, for each place of the site document that any look shows
	// on, which looks show there and whether they show on all of it
	// (placeshow.go; FX1, D2), in the site document's order. A place no
	// look shows on is not listed.
	Places []HousePlace `json:"places"`
	// UnderPutOn are the looks a show put on now would go over (FX4b,
	// TB14): every look whose place has a light where show.put_on puts a
	// show (the whole house, on top), in the stack's order, top first. The
	// show editor's foot says, before the press, what Put on will cover,
	// leaving out the show's own look. Worked out with the looks' places,
	// as each look's HiddenBy is; read-only.
	UnderPutOn []LookName `json:"under_put_on"`
	// Zones are each zone's own claim (FX1c, review 1, M1), in the site
	// document's order: of the looks on the house, how many are on its
	// lights, how many light some of them, and how many are known to light
	// none of them only because what its lights show is not known. Counted
	// as the light path counts (claim.Measured over the look's lights in
	// the zone: lit in the frames sent, after every dimmer; dark; on strips
	// that cannot light; not measured), never from where a look is. Read
	// only.
	Zones []HouseZone `json:"zones"`
}

// HouseZone is one zone's claim: the looks on it and what the record has
// them do to its lights.
type HouseZone struct {
	// Zone is the zone's id in the site document.
	Zone string `json:"zone"`
	// On is how many looks have any light in the zone.
	On int `json:"on"`
	// Showing is how many of them lit some light of the zone in the newest
	// samples.
	Showing int `json:"showing"`
	// NotKnown is how many lit none of its lights while some of those
	// lights could light and are not measured (a controller not
	// answering), or the look is not measured yet.
	NotKnown int `json:"not_known"`
}

// HousePlace is what shows on one place: by coverage from place sets, as
// the place sheet's core sample (a see-through look shows with what is
// under it).
type HousePlace struct {
	// ID is the place's id in the site document.
	ID string `json:"id"`
	// Looks are the ids of the looks that show on any of its lights, top
	// first.
	Looks []string `json:"looks"`
	// Whole is set when every one of its lights shows the same looks: one
	// look that is Whole is what the whole place shows.
	Whole bool `json:"whole"`
}

// Power is the power topic: what the power limit lets through, from one
// sample of a frame taken every half second (decisions E3b.1 and E3b.2).
// It is its own topic so that it is sent only when a sample changed it:
// never with a house message built for another reason, so at most twice
// a second whatever else changes. A look's brightness is in house, at
// once; its figures here lag it by a sample.
type Power struct {
	// Looks are the looks on the house the sample has figures for, top
	// first. A look that is not listed has none: covered, mixing with
	// another look, fading, at part opacity, put on since the sample, or
	// nothing is known.
	Looks []LookPower `json:"looks"`
	// Controllers are the power limit's scale per controller, in the site
	// document's controller order (stand-ins left out); null when not
	// known.
	Controllers []ControllerPower `json:"controllers"`
	// Measured names the measurement the claims about light rest on: the
	// newest sample's house version and the evidence of the samples drawn
	// at it (claim.Window.Evidence, a digest of their distinct contents).
	// It changes whenever the measured evidence changes, at most once a
	// sample, and not while the house shows the same thing, so the topic
	// is not sent again for nothing (WP4 review 3, R1). Left out before any
	// sample. It ends "/not-lately" while sampling has stopped, so a claim
	// open on a screen is asked for again then, and again when it starts
	// (FX3a review 2, M4).
	Measured string `json:"measured,omitempty"`
}

// LookPower is one look's figures.
type LookPower struct {
	// ID is the look's id in house.
	ID string `json:"id"`
	// Delivered is how bright the house shows it, 0 to 1 in whole
	// percent: on the dimmest light it alone set in the sampled frame, its
	// brightness then times the dimmers' gain and the power limit's scale
	// there. Only lights it alone sets count, at full opacity and not
	// fading, so it is exact for that frame.
	Delivered float64 `json:"delivered"`
	// Held is set when the power limit holds back some of those lights:
	// which limits, and the line that says so. Null otherwise.
	Held *Held `json:"held"`
}

// ControllerPower is what the power limit is doing on one controller. It
// is the output stage's calculation from the frame, not a measurement:
// it says nothing of whether the controller answers or its lights are on
// (the strips topic says that).
type ControllerPower struct {
	Controller string `json:"controller"`
	// Scale is the lowest scale the power limit gave any of its lights in
	// the sampled frame, 0 to 1 in whole percent: 1 when nothing is held
	// back.
	Scale float64 `json:"scale"`
	// AtLimit are its own limits that are at their limit: 0 for its power
	// supply (the controller's total), any other number for that output.
	// It can be empty while Scale is below 1, when the power group shares
	// another controller's limit with it.
	AtLimit []int `json:"at_limit"`
}

// Held says how the power limit holds a look back, on the lights the look
// alone set in the sampled frame.
type Held struct {
	// Lights is how many of its lights the limit holds back. Fewer than
	// the look's Place.Lights when only part of it is, or when part of it
	// is covered or mixes with another look.
	Lights int `json:"lights"`
	// Shows is what the house shows of it on the dimmest of those lights,
	// 0 to 1 in whole percent: its brightness times the dimmers' gain
	// times the limit's scale there.
	Shows float64 `json:"shows"`
	// By are the limits at their limit that hold them back, in the
	// config's order.
	By []PowerLimit `json:"by"`
	// Reason is "supply" when a controller's power supply is among them,
	// otherwise "output".
	Reason string `json:"reason" ts:"'supply' | 'output'"`
	// Text is the line a look's own screen shows under its brightness, true
	// of the light the house is sent: "You asked for 80%. The house shows
	// 66%: the power supply is at its limit." It says "and the dimmers
	// leave 40%" when the dimmers lower it there, and "Part of it shows"
	// when the figure is not every light's.
	Text string `json:"text"`
}

// PowerLimit is one current limit.
type PowerLimit struct {
	Controller string `json:"controller"`
	// Output is the WLED output number, or 0 for the controller's power
	// supply.
	Output int `json:"output"`
}

// HouseLook is one look on the house.
type HouseLook struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Look is the saved look it shows, or "" for a raw pattern; Pattern
	// is the pattern either way.
	Look    string `json:"look"`
	Pattern string `json:"pattern"`
	// ShowVersion is the saved version of the show it plays, when it plays a show (FX4, T1): the show editor says
	// whether the house has the version it shows, or an earlier one.
	ShowVersion string `json:"show_version,omitempty"`
	Place       Where  `json:"place"`
	// Travel is the travel its pattern moves along.
	Travel string `json:"travel"`
	// Travels are every saved travel it moves along: its own (or its
	// place's), and, for a show, each its cues name. A travel saved,
	// restored or deleted changes it at once ("Used by", "on the house
	// now"). Absent when none (optional on the wire, so older fixtures
	// type-check).
	Travels []string `json:"travels,omitempty"`
	// Brightness is the brightness it asks for, 0 to 1.
	Brightness float64 `json:"brightness"`
	// Its delivered brightness, through the power limit, is in the power
	// topic.
	// Settings are the settings it sets itself, over its look's.
	Settings map[string]any `json:"settings"`
	// Values are the settings it plays with: its saved look's, with its
	// own (Settings) over them. A setting not here plays at its pattern's
	// default (the site document's schema). A screen that edits a look's
	// settings reads them here.
	Values map[string]any `json:"values"`
	// Pitch is the meters a light of it takes, as the renderer turns a
	// length in lights ("12 px") into meters for it: the pitch of the run
	// that has most of its lights (the engine's areaPitch). A screen says
	// and writes lights with this and nothing else. 0 when it cannot be
	// inspected.
	Pitch float64 `json:"pitch"`
	// Until is when it takes itself off; null if it stays on.
	Until *time.Time `json:"until"`
	// Ends is Until as the site's clock reads it (WallEnd); null if it stays on.
	Ends *WallEnd `json:"ends"`
	// Owner is who it belongs to: "api", "cli", "calibration", or
	// "wled-device:<zone>/<segment>" for one a WLED device's segment
	// holds; Device is that zone, then.
	Owner  string `json:"owner"`
	Device string `json:"device,omitempty"`
	// Started is when it went on.
	Started time.Time `json:"started"`
	// ChangedBy and ChangedAt are who changed it last and when; null when
	// that is not known (a look from before it was recorded).
	ChangedBy *Source    `json:"changed_by"`
	ChangedAt *time.Time `json:"changed_at"`
	// About describes it: its line, tags, main settings, travel kind and
	// See-through, as it is on the house (its own settings included).
	About
	// Showing is how much of it shows, by coverage alone, as measured
	// from the composition (decisions E3a.1, E3c.3): "all", "part" (a
	// look above hid some of its lights), "hidden" (looks above hid all of
	// them), "none" (it has no lights) or "unknown" (put on or changed
	// since the last sample, at most half a second ago).
	Showing string `json:"showing" ts:"'all' | 'part' | 'hidden' | 'none' | 'unknown'"`
	// HiddenBy are the looks above it that cover some of its lights, top
	// first: on each covered light, the topmost look that covers it.
	HiddenBy []LookName `json:"hidden_by"`
	// Cells are its cell per column of the site document's Columns, in
	// that order: "on" where its place holds all of the column's lights,
	// "part" where some, "off" where none.
	Cells []string `json:"cells" ts:"('on' | 'part' | 'off')[]"`
	// Covered says, per column, how much of what it is on there looks
	// above it hid: "none", "part" or "all" ("none" for an "off" cell;
	// "unknown" while it is not measured).
	Covered []string `json:"covered" ts:"('none' | 'part' | 'all' | 'unknown')[]"`
	// NotShowing is set when none of its lights shows: the first step of
	// the light path that stops it (GET /why), in a line. Null when some
	// of it shows.
	NotShowing *NotShowing `json:"not_showing"`
	// CantLight is set when some of it shows and some of its lights are on
	// strips that cannot light (not wired, to repair, to replace) or whose
	// controller does not answer or is not sent to: that fact about the
	// house, in a line ("Gable east south isn't wired yet"), with how many
	// of its lights it is (Lights). Tonight says it under the house and
	// leads to the light path (FX1, D27). Null otherwise.
	CantLight *NotShowing `json:"cant_light"`
}

// LookName names a look on the house.
type LookName struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// NotShowing is why a look on the house shows nothing: the first step of
// its light path that stops it.
type NotShowing struct {
	// Step is the step of the light path (WhyStep.Step).
	Step string `json:"step" ts:"'look' | 'dimmers' | 'power' | 'controllers' | 'strips' | 'house'"`
	// Cause says which of the step's causes (WhyStep.Cause).
	Cause string `json:"cause"`
	// Text is the amber line, after "Not showing: " on a card: "Porch is
	// at 0%", "hidden under Northern veil".
	Text string `json:"text"`
	// Lights is how many of the look's lights the cause stops (set on
	// CantLight).
	Lights int `json:"lights,omitempty"`
}

// About is how a look describes itself (slice E2). Each of Line, Tags and
// Main is what looks.describe saved, else the config's describe, else
// worked out from the look's pattern, settings and travel.
type About struct {
	// Line is one plain line about how it moves: "Drifts along Yard
	// sweep", "Still warm white", "Show · 6 min".
	Line string `json:"line"`
	// Tags are moods and occasions, never a pattern or a travel's kind.
	Tags []string `json:"tags"`
	// Main are its main settings, at most three, by name: settings of its
	// pattern in the site document.
	Main []string `json:"main"`
	// TravelKind is the kind of the travel it moves along (the site
	// document's Travel.Kind), or "show" for a show, which plays its cues
	// along their own.
	TravelKind string `json:"travel_kind" ts:"'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular' | 'show'"`
	// Moves is false for a look that holds still.
	Moves bool `json:"moves"`
	// SeeThrough is how it combines with what is under it.
	SeeThrough SeeThrough `json:"see_through"`
	// Described is set when any of Line, Tags or Main was set by a
	// describe, not worked out.
	Described bool `json:"described"`
}

// SeeThrough is a look's See-through reading (decision E2.1).
type SeeThrough struct {
	// Mode is "off" (covers what is underneath), "mixes" (Mixes with it),
	// "adds" (Adds its light), "brighter" (Keeps the brighter) or "tints"
	// (Tints it).
	Mode string `json:"mode" ts:"'off' | 'mixes' | 'adds' | 'brighter' | 'tints'"`
	// Amount is how strongly the look is applied, 0 to 1: "This look".
	Amount float64 `json:"amount"`
	// Gaps is whether the look leaves some lights transparent with its
	// settings, so that with Mixes it shows what is under it there.
	Gaps bool `json:"gaps"`
}

// Where is a look's place: the places it is on, less the ones taken off.
type Where struct {
	Targets []PlaceRef `json:"targets"`
	Except  []PlaceRef `json:"except"`
	// Name says it in words, as a change's sentence does (app.PlaceName):
	// "Porch", "Shed, except Shed door", "Everything".
	Name string `json:"name"`
	// Spans are the lights it is on, as inclusive ranges of global ids:
	// the targets' lights less the exceptions'. It is the exact account,
	// whatever ids the place names.
	Spans  [][2]int32 `json:"spans" ts:"[number, number][]"`
	Lights int        `json:"lights"`
}

// PlaceRef is one id in a look's place.
type PlaceRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Listed is false for an id the site document has no place for: a
	// strip's own id ("run:<strip>", which the site's strips name), or an
	// area the document leaves out (a bookkeeping area). Its name is then
	// made from the id, and its lights are still in Where.Spans.
	Listed bool `json:"listed"`
}

// Strips is the strips topic: how each strip is doing now, in the site
// document's strip order.
type Strips struct {
	// Gen is the site generation the order is from.
	Gen    uint64       `json:"gen"`
	Strips []StripState `json:"strips"`
}

// StripState is one strip now.
type StripState struct {
	ID        string `json:"id"`
	Condition string `json:"condition" ts:"'working' | 'not_wired' | 'repair' | 'replace'"`
	// Answers is whether its controller answered its last check; null
	// until one is made (and always with nothing sent).
	Answers *bool `json:"answers"`
	// Sending is true when frames are sent to its controller.
	Sending bool `json:"sending"`
}

// Dimmers is the dimmers topic.
type Dimmers struct {
	House Dimmer `json:"house"`
	// Zones are in the config's order.
	Zones []ZoneDimmer `json:"zones"`
}

// Dimmer is one dimmer's level and who set it.
type Dimmer struct {
	Level float64 `json:"level"`
	// By and At are who set it last and when; null when that is not
	// known (never set here, or lost in a hard stop). It is never guessed.
	By *Source    `json:"by"`
	At *time.Time `json:"at"`
}

// ZoneDimmer is a zone's dimmer.
type ZoneDimmer struct {
	Zone string `json:"zone"`
	Name string `json:"name"`
	Dimmer
}

// Library is the looks topic: the saved looks and shows.
type Library struct {
	Looks []LibraryLook `json:"looks"`
	// Shows are the shows in effect (slice E9b): the config's, each in its
	// version changed here where it was, then the ones made here. A show
	// is a pattern, so a look of its own or a raw pattern plays it. Left
	// out when there are none.
	Shows []LibraryShow `json:"shows,omitempty"`
}

// LibraryShow is one show in the library.
type LibraryShow struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Source is "config" for a show from presets.yaml (no Delete; once
	// changed here, Shadows and show.restore) or "saved" for one made here.
	Source string `json:"source" ts:"'config' | 'saved'"`
	// Shadows is "Changed here": the app's version of a config show.
	// OriginalChanged says the original in presets.yaml changed since.
	Shadows         bool `json:"shadows,omitempty"`
	OriginalChanged bool `json:"original_changed,omitempty"`
	// Version names what the show draws, with every show it contains:
	// show.put_on names the version the screen showed (decision 19).
	Version string `json:"version"`
	// Length is in seconds (0 for a show that never ends); Loop and Hold
	// are what it does at its end.
	Length float64 `json:"length"`
	Loop   bool    `json:"loop"`
	Hold   bool    `json:"hold"`
	Acts   int     `json:"acts"`
	Cues   int     `json:"cues"`
	// Contains are the shows it plays as cues, at any depth; In, the shows
	// it is a cue of. A show can't go inside one that it contains, or
	// inside itself.
	Contains []string `json:"contains"`
	In       []string `json:"in"`
	// Problem, when set, says why the show can't be played (it doesn't
	// build as it is): it can't be put on.
	Problem string `json:"problem,omitempty"`
}

// LibraryLook is one look in the library.
type LibraryLook struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Pattern string `json:"pattern"`
	// Show is set for a show: a look that plays places over time.
	Show bool `json:"show,omitempty"`
	// Favorite is a look pinned to Tonight.
	Favorite bool `json:"favorite"`
	// Source is "config" (presets.yaml, never changed here) or "saved".
	Source string `json:"source" ts:"'config' | 'saved'"`
	// Shadows is set on a saved look that hides a config one of the same id.
	Shadows bool `json:"shadows,omitempty"`
	// Travel is the travel it names, "" for the place's own.
	Travel string `json:"travel"`
	// Travels are every travel it names: its own, and, for a show, each
	// its cues name ("Used by" on Travel paths). Absent when none.
	Travels []string `json:"travels,omitempty"`
	// Thumb is the thumbnail's URL relative to the API, with its version:
	// it changes when the look does.
	Thumb string `json:"thumb"`
	// About describes it.
	About
	// OriginalChanged is set on a config look changed here (Shadows: it
	// reads "Changed here") whose original in the config files has
	// changed since it was first changed here.
	OriginalChanged bool `json:"original_changed,omitempty"`
}

// Presence is the presence topic: who else is here.
type Presence struct {
	// Screens are the screens with a socket open, this one included.
	Screens []ScreenInfo `json:"screens"`
	// Others are the other sources that changed something in the last ten
	// minutes, the latest first.
	Others []Active `json:"others"`
}

// ScreenInfo is a connected screen.
type ScreenInfo struct {
	Screen string `json:"screen"`
	Label  string `json:"label"`
	Device string `json:"device"`
}

// Active is a source that changed something lately.
type Active struct {
	By Source    `json:"by"`
	At time.Time `json:"at"`
}

// WatchingMessage answers each WatchMessage, and is sent again after a
// reload: what the socket's binary frames now carry.
type WatchingMessage struct {
	Type string `json:"type" ts:"'watching'"`
	// Gen is the generation the ranges are in.
	Gen uint64 `json:"gen"`
	// Topics are the topics watched.
	Topics []string `json:"topics"`
	// FPS is the frame rate granted (0: no frames). Show is the feed.
	FPS  float64 `json:"fps"`
	Show string  `json:"show" ts:"'mine' | 'house' | 'rehearsal'"`
	// Of is the show a rehearsal feed draws. No frame of the feed watched
	// before follows this message.
	Of string `json:"of,omitempty"`
	// Count is the lights per frame; Ranges are which, in order, as
	// inclusive ranges of global ids.
	Count  int        `json:"count"`
	Ranges [][2]int32 `json:"ranges" ts:"[number, number][]"`
	// Unknown are asked-for areas that do not exist.
	Unknown []string `json:"unknown"`
}

// PingMessage is what the client sends to ask whether the link is live:
// every 0.5 s, and at once on every uncertainty (docs/architecture.md, "The
// socket", section 8). N counts up from 1 on each socket.
type PingMessage struct {
	Type string `json:"type" ts:"'ping'"`
	N    uint64 `json:"n"`
}

// PongMessage answers a ping, after any state that was pending and ahead
// of frames. It is the only evidence that the link is live, and only for
// a ping the client sent after its last uncertainty, counted from when
// that ping was sent. At is the hub's monotonic clock in ms since it
// started: not a time of day. The hub keeps the pongs it sent on each
// socket, so a command can name only a real one.
type PongMessage struct {
	Type string `json:"type" ts:"'pong'"`
	N    uint64 `json:"n"`
	At   int64  `json:"at"`
	// Wall is the server's time of day when it answered, in Unix ms: the
	// screen counts "9 min left" and "ending now" on the server's clock, not
	// its own (WP7 review 2, N2). Never used for a command's freshness.
	Wall int64 `json:"wall"`
}

// Freshness is a command's stamp (as "fresh"): the newest pong the screen
// counted, its ping's number N and the hub's time At, and Ago, the
// client's monotonic ms from sending that ping to the press. The hub
// admits the command only if (N, At) is a pong it sent on the session's
// current socket, 0 <= Ago < 3000, and no more than 4 s have passed on
// its own clock since At; the command must then be done by At + 4 s
// (decision F3b.10). No client clock can make a command younger: a press
// comes after its pong arrived.
type Freshness struct {
	N   uint64 `json:"n"`
	At  int64  `json:"at"`
	Ago int64  `json:"ago"`
}

// CheckRequest is the body of POST /api/ui/v1/do/check: what every command
// carries for the gate (decision F3b.10). The reply is CheckReply, or
// ErrorReply with code "stale" (409) or "no_session" (404).
type CheckRequest struct {
	Session string    `json:"session"`
	Epoch   uint64    `json:"epoch"`
	Fresh   Freshness `json:"fresh"`
}

// CheckReply says the gate would let a command through now, and by when
// (the hub's clock, ms) a command with this stamp must be done.
type CheckReply struct {
	OK       bool  `json:"ok"`
	Deadline int64 `json:"deadline"`
}

// CommandRequest is what every POST /api/ui/v1/do/{command} carries, in
// the same object as the command's own fields (DimmerSet and the others
// below). Each command is one transaction (decision F5a.11). The reply is
// CommandReply, or ErrorReply, and then nothing changed: "restarted" (409)
// for a command made for an earlier start of the server; "id_reused"
// (409) for an id already used for something else; "expired" (409) for an
// id too old to tell whether it ran; "stale" (409) for one that would have
// been late, or was sent under a socket that is gone; "no_session" (404);
// "bad_request" (400); and each command's own.
//
// With a session, the command passes the gate first (decision F3b.10):
// Boot is the server's (ServerInfo.Boot), Epoch the socket's, Fresh the
// stamp read at the press. Without one (a script, glowctl) it is recorded
// as the API's or the command line's, has no undo, and must be done within
// 4 s of arriving; with Boot it can never run again after a restart, and
// without, it is done at most once within one start of the server only.
type CommandRequest struct {
	Boot    string     `json:"boot,omitempty"`
	Session string     `json:"session,omitempty"`
	Epoch   uint64     `json:"epoch,omitempty"`
	Fresh   *Freshness `json:"fresh,omitempty"`
	// Seq goes up by one per command of a session, across reloads of the
	// tab (the client keeps it with the session). A command that sets a
	// value is not applied if one with a higher Seq already set it, and an
	// id whose record is gone is refused as expired by it.
	Seq uint64 `json:"seq,omitempty"`
	// ID names the command: sent again (the person's "Try again"), one
	// that took effect answers with its first reply and does nothing more.
	ID string `json:"id,omitempty"`
	// Group names an undo step: a session's commands with the same group
	// in a row (the steps of one drag) are one step of its undo.
	Group string `json:"group,omitempty"`
	// Confirm is the person's yes to a command that asked first
	// ("needs_confirm").
	Confirm bool `json:"confirm,omitempty"`
}

// CommandReply is what a command that took effect answers, the same again
// to its id.
type CommandReply struct {
	// V is the state version that holds its effect: the screen's change
	// is pending until its store's v is at least this.
	V uint64 `json:"v"`
	// Wrote is what the command wrote, as the screens read it back, for
	// the commands a draft sends (FX5c review 3): the draft takes it as
	// the version it is on, and any other version arriving as another
	// screen's change. Read-only; absent for the other commands.
	Wrote *Wrote `json:"wrote,omitempty"`
	// Text says what was done: "Phone 1 set Porch to 40%".
	Text string `json:"text"`
	// IDs are the looks or dimmers (zone ids, "" for the whole house) it
	// changed.
	IDs []string `json:"ids"`
	// Skipped is set when the value it set was already overtaken by one
	// from a later command of the session (Seq), so nothing changed.
	Skipped bool `json:"skipped,omitempty"`
	// Undo is what this screen's Undo would now take back, as the button
	// says it ("Set Porch back to 60%"); null when there is nothing, and
	// always without a session.
	Undo *string `json:"undo"`
	// UndoStep is the id of the step Undo would now take back, for undo's
	// step (decision 19); null when there is nothing, and always without a
	// session. A step keeps its id while it lives (a drag's commands join
	// it), and no id is used twice within one start of the server.
	UndoStep *string `json:"undo_step"`
	// Redo and RedoStep are what this screen's Redo would now put back,
	// and its entry's id, for redo's step (decision 33); left out when
	// there is nothing, and always without a session.
	Redo     *string `json:"redo,omitempty"`
	RedoStep *string `json:"redo_step,omitempty"`
	// UndoLabel and UndoFull are the newest undo step said in the
	// design's form, what was done: the label for the button ("Warm
	// white put on"), and the full form, with where, for the line once it
	// is done ("Warm white put on Porch"). RedoLabel and RedoFull are the
	// newest redo entry's, what the redo will apply. Each reads after
	// "Undo:", "Undone:", "Redo:" and "Redone:" (E-words, rule 1). Left out
	// when there is nothing.
	UndoLabel *string `json:"undo_label,omitempty"`
	UndoFull  *string `json:"undo_full,omitempty"`
	RedoLabel *string `json:"redo_label,omitempty"`
	RedoFull  *string `json:"redo_full,omitempty"`
	// Raised and Also are dimmer.raise's: the dimmers it raised, and the
	// other looks that raising them lit too.
	Raised []RaisedDimmer `json:"raised,omitempty"`
	Also   []LookRef      `json:"also,omitempty"`
	// Item is the try-on look tryon.start or tryon.add made, or "b" for
	// the one tryon.bar set.
	Item string `json:"item,omitempty"`
	// Why is set when tryon.bar's reading could not be tried on (a look
	// that is gone, a place that lights nothing, the try-on full): it is
	// answered done, the bar's look removed, and this says why (decision
	// 30).
	Why *ErrorDetail `json:"why,omitempty"`
	// Look is the saved look looks.save or looks.duplicate made or
	// changed.
	Look string `json:"look,omitempty"`
	// Kept are the looks on the house that a change to the library left
	// as they were: they keep showing the look as it was until they are
	// put on again (saving never changes the lights).
	Kept []LookRef `json:"kept,omitempty"`
	// Dropped is look.take_off's with a place: this screen's change to
	// the look, waiting, was on that place only, so it was let go of
	// (the screen's other changes kept): the screen says so (WP9 review
	// 2, S1).
	Dropped bool `json:"dropped,omitempty"`
}

// RaisedDimmer is a dimmer dimmer.raise raised: a zone, or the whole house
// (Zone ""), from 0 to its last level above zero, else 1.
type RaisedDimmer struct {
	Zone string  `json:"zone"`
	Name string  `json:"name"`
	From float64 `json:"from"`
	To   float64 `json:"to"`
}

// LookRef names a look on the house and where it is, in words.
type LookRef struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Place string `json:"place"`
}

// DimmerSet is dimmer.set: set the whole house's dimmer (Zone "") or a
// zone's to Level, 0 to 1. It sets a value, so it obeys Seq.
type DimmerSet struct {
	Zone  string  `json:"zone"`
	Level float64 `json:"level"`
}

// LookChange is look.change: change a look that is on, as it plays. Only
// the fields given change. It sets values, so it obeys Seq, each setting,
// the place and the lifetime on their own.
type LookChange struct {
	Look string `json:"look"`
	// Settings are merged into the look's own; a null removes one, so the
	// look's saved value shows again. Brightness is "brightness", 0 to 1.
	Settings map[string]any `json:"settings,omitempty"`
	// Place replaces where it is: targets (place ids, in order) less
	// except. A target that would light nothing is refused.
	Place *PlaceSet `json:"place,omitempty"`
	// Add puts it on this place as well. A place inside one it was taken
	// off is refused, with which.
	Add string `json:"add,omitempty"`
	// Lifetime replaces when it takes itself off.
	Lifetime *LifetimeSet `json:"lifetime,omitempty"`
}

// PlaceSet is a place: the places in Targets, less those in Except.
type PlaceSet struct {
	Targets []string `json:"targets"`
	Except  []string `json:"except"`
}

// LifetimeSet is when a look takes itself off: For from now ("10 min",
// "1 h"), or at Until, or At, or, with none, never.
//
// At is a time of day as the person chose it ("23:30"): the server takes it
// as the next moment its own clock, in the site's zone (the schedule's), reads
// that time, and keeps it as Until, which is what it then shows. A screen
// sends At, never a moment of its own reckoning, so a phone whose date or
// zone is wrong cannot set a deadline years away.
type LifetimeSet struct {
	For   string     `json:"for,omitempty"`
	Until *time.Time `json:"until,omitempty"`
	At    string     `json:"at,omitempty"`
	// Asked is kept by the server beside Until when the moment came from At:
	// the time of day the person chose, so a skipped time can be said moved.
	// A screen does not send it.
	Asked string `json:"asked,omitempty"`
}

// WallEnd is when a look ends as the site's clock reads it (the schedule's
// zone): a screen shows these words, and fills its time field with Clock,
// formatting nothing in its own zone (WP7 review 2, M1).
type WallEnd struct {
	// Clock is the reading in the site's zone, "23:30": what the time field holds.
	Clock string `json:"clock"`
	// Words is the same reading as a person reads it: "11:30 pm".
	Words string `json:"words"`
	// Day is the site's day it falls on, against the server's now when the
	// topic was made: today, tomorrow, or later. Date is that day
	// ("2026-11-16"), and DateWords as a person reads it ("Nov 16"): a screen
	// that counts on the server's clock in the site's zone works the day out
	// again as midnight passes.
	Day       string `json:"day" ts:"'today' | 'tomorrow' | 'later'"`
	Date      string `json:"date"`
	DateWords string `json:"date_words"`
	// Zone is the site's zone (an IANA name), "" when it is the server's own
	// unnamed one: a screen in another zone says the time is the house's.
	Zone string `json:"zone"`
	// Moved is the time of day asked for when the clock never reads it that
	// night (it jumps over it), so the end is the moment it jumps: "02:30".
	Moved string `json:"moved,omitempty"`
}

// LookTakeOff is look.take_off: take a look off, everywhere, or only off
// Place ("Take it off, just here"), so what is underneath shows there.
type LookTakeOff struct {
	Look  string `json:"look"`
	Place string `json:"place,omitempty"`
}

// QuickLight is quick_light: White or Dark on a place, on top of
// everything, for a while (For, "10 min") or until taken off (no For).
type QuickLight struct {
	Place string `json:"place"`
	Color string `json:"color" ts:"'white' | 'dark'"`
	For   string `json:"for,omitempty"`
}

// PlaceRename is place.rename: Place (a place, a zone's place, a group,
// or a strip's own place) takes Name, 1 to 40 characters. A place, a
// group and a zone cannot take another one's name, whatever the capitals,
// or "Everything"; strips may share one. An empty Name gives back the
// config's name. Everything is not renamed. The home-automation system
// keeps its own names.
type PlaceRename struct {
	Place string `json:"place"`
	Name  string `json:"name"`
	// Expect, when given, is the name the screen showed: the command is
	// refused "changed" if the place is called something else now
	// (decision 19; WP18 review 1, M2).
	Expect *string `json:"expect,omitempty"`
}

// PlaceAlso is place.also (WP18, after FX1): the other names Place is
// found by (places.yaml's also), set whole; none clears them. Each is 1 to
// 40 characters, not blank, and none is the name of a place, a group or a
// zone, whatever the capitals, nor said twice. Expect, when given, is the
// list the screen showed: refused "changed" if it is not the list now. It
// changes no light, and is one step for Undo.
type PlaceAlso struct {
	Place  string   `json:"place"`
	Also   []string `json:"also"`
	Expect []string `json:"expect,omitempty"`
}

// PlaceMove is place.move: Place goes before Before, another of its kind,
// or last when Before is empty. A zone moves among the zones, a place
// among the other places of its zone, a group among the groups. The order
// is the studio's columns', the list of places' and the views'.
type PlaceMove struct {
	Place  string `json:"place"`
	Before string `json:"before"`
	// Expect, when given, is the order the screen showed of the places
	// Place moves among (its kind's list, as the site document orders
	// it): refused "changed" if that order is not the same now.
	Expect []string `json:"expect,omitempty"`
}

// PlaceGroupSet is place.group: with no group (its field is "place", as
// "group" is the request's undo group), a new group of Places named Name;
// with one, that group (made here) takes Places, and Name when given. It needs two places or more, counting a zone as its places,
// and is refused when it is exactly the lights of a place already there.
// No light changes: a look that is on keeps its places.
type PlaceGroupSet struct {
	Group  string   `json:"place,omitempty"`
	Name   string   `json:"name"`
	Places []string `json:"places"`
	// Expect, when given with a group, is the group as the screen showed
	// it: refused "changed" if its name or places are not those now.
	Expect *ShownGroup `json:"expect,omitempty"`
}

// ShownGroup is a group as a screen showed it: its name and its places,
// in their order.
type ShownGroup struct {
	Name   string   `json:"name"`
	Places []string `json:"places"`
}

// PlaceUngroup is place.ungroup: the group made here ("place") is
// deleted. A look
// that is on keeps the places it is on.
type PlaceUngroup struct {
	Group string `json:"place"`
	// Expect, when given, is the group as the screen showed it.
	Expect *ShownGroup `json:"expect,omitempty"`
}

// TravelSave is travel.save (slice E4): with no travel, a new travel
// named Name, made from Def; with one, that travel's definition becomes
// Def (a config travel is then "Changed here"). Def takes a mappings.yaml
// entry's fields (Travel.Def). A change names the Version the screen
// showed, and is refused "changed" when the travel is no longer that.
// When looks use the travel it asks first (needs_confirm), naming them;
// confirmed, each look that is on follows the new path at once. Item, when
// set, is a look of this screen's try-on that carries this travel unsaved
// (an inline mapping): it is made to travel along the saved one, in the
// same change.
type TravelSave struct {
	Travel  string         `json:"travel,omitempty"`
	Name    string         `json:"name,omitempty"`
	Def     map[string]any `json:"def"`
	Version string         `json:"version,omitempty"`
	Item    string         `json:"item,omitempty"`
	// Expect is the try-on's version the screen showed, with Item
	// (TryOn.Version, decision 19): a screen must name it, and Save is
	// refused "changed" when a change of the try-on landed after it.
	Expect string `json:"expect,omitempty"`
	// Ends is the travel whose moved path on this screen (travel.draft)
	// the save ends: saved under its id, or as a new path ("Save as a new
	// path"). Its seq is then that travel's mark, as travel.discard's.
	Ends string `json:"ends,omitempty"`
}

// TravelRename is travel.rename: the travel takes Name, 1 to 40
// characters and no other travel's; with no name, its config name again.
// No look changes.
type TravelRename struct {
	Travel string `json:"travel"`
	Name   string `json:"name"`
}

// TravelID is travel.delete (a travel made here; the looks on it then
// travel each strip by itself) and travel.restore (a config travel
// changed here goes back to the config's). Version is the one the screen
// showed. When looks use it, it asks first (needs_confirm), naming them.
type TravelID struct {
	Travel  string `json:"travel"`
	Version string `json:"version,omitempty"`
	// Ends, when set (to Travel), ends this screen's moved path of it, as
	// TravelSave's does.
	Ends string `json:"ends,omitempty"`
}

// TravelDuplicate is travel.duplicate: a new travel made here with the
// travel's definition, named Name or "<name> 2". No look uses it.
type TravelDuplicate struct {
	Travel string `json:"travel"`
	Name   string `json:"name,omitempty"`
}

// TravelMove is travel.move: the travel goes before Before, or last when
// Before is empty, in the order the lists show. No look changes.
type TravelMove struct {
	Travel string `json:"travel"`
	Before string `json:"before"`
}

// ControllerMarkOff is controller.mark_off: a note that the controller is
// switched off on purpose (Off), or no longer. It switches nothing. It is
// offered only where it changes the answer (ControllerHealth.CanMark).
type ControllerMarkOff struct {
	Controller string `json:"controller"`
	Off        bool   `json:"off"`
}

// ConflictSettle is conflict.settle: a look this screen changed was then
// changed elsewhere. Keep "theirs" leaves it so, and takes it out of this
// screen's undo; "mine" puts it back as this screen left it, a step Undo
// takes back.
//
// Expect is the conflict's version as the screen showed it
// (Conflict.Version), which a screen must give (decision 19): what either
// choice acts on is the server's (this screen's change to put back, the
// undo steps to drop), so if it is no longer the conflict shown, because
// this screen's step changed or ended since, the command is refused as
// "changed" and nothing changes.
type ConflictSettle struct {
	Look   string `json:"look"`
	Keep   string `json:"keep" ts:"'theirs' | 'mine'"`
	Expect string `json:"expect,omitempty"`
}

// Undo is undo: take back this screen's newest step, which must be the
// one Step names (the reply's undo_step the screen was showing at the
// press; decision 19). When it is not, it is refused as "changed" and
// nothing changes. It answers "needs_confirm" first when someone else
// changed what that step covers (send it again with confirm).
type Undo struct {
	Step string `json:"step"`
}

// Redo is redo (decision 33): put back what this screen's newest undo
// took back, as a step of this screen's that Undo takes back again. Step
// is the redo entry the screen showed (Mine.RedoStep), which must be the
// newest; another is refused as "changed" (decision 19). It asks first
// (needs_confirm, then confirm) when anyone else has changed what it
// covers since the undo, as an undo does. This screen's next change of
// its own (a step that is not an undo or a redo) leaves nothing to redo.
type Redo struct {
	Step string `json:"step"`
}

// DimmerRaise is dimmer.raise: one press that raises only the dimmers at
// 0% that keep a look dark (Look, on the house) or this screen's try-on
// (TryOn), each to its last level above zero, else 100%; the reply says
// what else that lights. It never sends a power command.
type DimmerRaise struct {
	Look  string `json:"look,omitempty"`
	TryOn bool   `json:"tryon,omitempty"`
	// Version is the house's version the screen's fix was worked out at
	// (WhyFix.Version): when set and the house has moved since, the
	// command is refused as "changed" and raises nothing (decision 19).
	Version string `json:"version,omitempty"`
	// Expect is, with TryOn, the version of the try-on the screen showed
	// (TryOn.Version), which must be given; another is refused as
	// "changed" (decision 19).
	Expect string `json:"expect,omitempty"`
}

// TryOnLookSet is tryon.start (this screen's try-on is then this one
// look) and tryon.add ("Try another look with it": one more, put on after
// the others). It names one of: Look, a saved look; Pattern, a raw
// pattern ("Build your own"); or Edit, a look on the house, to try a
// change to it before it is made. Place is where (Everything when none is
// given; an edit keeps its own), Settings are merged over the look's
// (Brightness is "brightness"), and Lifetime is how long it will stay on
// once put on (until taken off when none is given). Nothing reaches the
// house: a try-on is drawn only in this screen's own frames (show
// "mine") and its mine topic.
type TryOnLookSet struct {
	Look     string         `json:"look,omitempty"`
	Pattern  string         `json:"pattern,omitempty"`
	Edit     string         `json:"edit,omitempty"`
	Place    *PlaceSet      `json:"place,omitempty"`
	Settings map[string]any `json:"settings,omitempty"`
	Lifetime *LifetimeSet   `json:"lifetime,omitempty"`
}

// TryOnChange is tryon.change: change one look of this screen's try-on.
// Only the fields given change, each obeying Seq on its own, as
// look.change does. Look or Pattern swaps a new look for another, keeping
// its place and lifetime and dropping its settings; a try-on of a change
// to a look on the house cannot swap. Add puts it on one more place.
type TryOnChange struct {
	// Item names the look in the try-on to change; or Edit names a look on
	// the house, and the change is made to this session's edit of it, which
	// the change makes if there is none (appended, replacing nothing;
	// decision 28). Exactly one of the two.
	Item     string         `json:"item,omitempty"`
	Edit     string         `json:"edit,omitempty"`
	Look     string         `json:"look,omitempty"`
	Pattern  string         `json:"pattern,omitempty"`
	Settings map[string]any `json:"settings,omitempty"`
	Place    *PlaceSet      `json:"place,omitempty"`
	Add      string         `json:"add,omitempty"`
	Lifetime *LifetimeSet   `json:"lifetime,omitempty"`
}

// TryOnBar is tryon.bar: the command bar's try-on (decision 30), one look
// per screen with a fixed item ("b"), set whole by each reading. A saved
// Look or a Quick light ("white", "dark") on Place, with Settings and a
// Lifetime, put in place of the bar's look (or after the others); or
// None, which takes the bar's look away. It touches no other look and is
// not a step for Undo. A press older than the bar's last, or than a
// Discard, a Put on or a replacing start, is skipped and changes nothing.
type TryOnBar struct {
	Look     string         `json:"look,omitempty"`
	Quick    string         `json:"quick,omitempty" ts:"'white' | 'dark'"`
	Place    *PlaceSet      `json:"place,omitempty"`
	Settings map[string]any `json:"settings,omitempty"`
	Lifetime *LifetimeSet   `json:"lifetime,omitempty"`
	None     bool           `json:"none,omitempty"`
}

// TryOnItem is tryon.drop: take one look out of this screen's try-on.
// tryon.clear has no fields: it drops them all.
type TryOnItem struct {
	Item string `json:"item"`
}

// TryOnPutOn is tryon.put_on: put this screen's try-on on the house, in
// order (the first sentence first, so the last ends on top), as one step
// for Undo, and then clear it. A new look goes on top; a change to a look
// on the house is made to it in place. Only also takes off every other
// look ("Put on, and take everything else off").
type TryOnPutOn struct {
	Only bool `json:"only,omitempty"`
	// Expect is the version of the try-on the screen showed at the press
	// (TryOn.Version). It must be given; if the try-on is no longer that
	// version, nothing is put on and the reply is "changed" (decision 19).
	Expect string `json:"expect,omitempty"`
}

// LooksSave is looks.save: keep a look in the library. From is a look of
// this screen's try-on (Item) or a look on the house (Look). With Replace
// it replaces that look (editing a saved look through a try-on; a config
// look is then "Changed here"); without, it is a new look named Name. It
// never changes the lights: a look on the house that shows the look
// saved over keeps showing it as it was (the reply's Kept).
type LooksSave struct {
	Item    string `json:"item,omitempty"`
	Look    string `json:"look,omitempty"`
	Replace string `json:"replace,omitempty"`
	Name    string `json:"name,omitempty"`
	// Expect, with Item, is the try-on's version the screen showed at the
	// press (mine.tryon.version, decision 19): a try-on changed since (a
	// setting whose change arrived after it) is refused as "changed", and
	// nothing is saved, so a save never leaves out a change the screen made.
	// The phone always sends it; without it the item is saved as it is.
	Expect string `json:"expect,omitempty"`
}

// LooksRename is looks.rename. A config look renamed is "Changed here".
type LooksRename struct {
	Look string `json:"look"`
	Name string `json:"name"`
}

// LooksDuplicate is looks.duplicate: a saved copy of a look, named Name
// ("{name} copy" when none is given).
type LooksDuplicate struct {
	Look string `json:"look"`
	Name string `json:"name,omitempty"`
}

// LookID names a look in the library: looks.delete (a saved look; one
// from the config files is refused, with why) and looks.restore (a
// config look changed here: its original comes back).
type LookID struct {
	Look string `json:"look"`
}

// LooksFavorite is looks.favorite: pin a look to Tonight, or unpin it.
type LooksFavorite struct {
	Look     string `json:"look"`
	Favorite bool   `json:"favorite"`
}

// Mine is the mine topic: what is private to this screen, sent to it
// alone. A change to it raises v like any other topic, so a command's
// reply's v covers it.
type Mine struct {
	// TryOn is this screen's try-on; null when it has none.
	TryOn *TryOn `json:"tryon"`
	// Editing is this screen's show drafts and the editor's undo list;
	// left out when it has neither (decision 32).
	Editing *ShowEditing `json:"editing,omitempty"`
	// Paths are this screen's moved paths (travel.draft), by travel, in
	// the order they were first moved; left out when it has none.
	Paths []PathDraft `json:"paths,omitempty"`
	// Rehearsal is this screen's rehearsal; left out when it has none and
	// its rehearsal feed, if it watches one, is drawn.
	Rehearsal *RehearsalState `json:"rehearsal,omitempty"`
	// Undo is what this screen's Undo would take back now, as its button
	// says it; null when there is nothing.
	Undo *string `json:"undo"`
	// UndoStep is the id of the step Undo would take back, which undo
	// names (step) so it takes back the step this screen showed (decision
	// 19); null when there is nothing.
	UndoStep *string `json:"undo_step"`
	// Redo is what this screen's Redo would put back now (decision 33):
	// what its newest undo took back, said as that step's command said it
	// ("put Warm white on Porch"); RedoStep is its id, which redo names
	// (step). Both null when there is nothing: no undo since this screen's
	// last change. Several undos in a row give several redos, the newest
	// first.
	Redo     *string `json:"redo"`
	RedoStep *string `json:"redo_step"`
	// UndoLabel and UndoFull, RedoLabel and RedoFull are the newest undo
	// step and redo entry in the design's form, as on a command's reply
	// (E-words, rule 1). Null when there is nothing.
	UndoLabel *string `json:"undo_label"`
	UndoFull  *string `json:"undo_full"`
	RedoLabel *string `json:"redo_label"`
	RedoFull  *string `json:"redo_full"`
	// Conflict is a look this screen changed in its newest step that
	// another hand has changed since; null when there is none. Settle it
	// with conflict.settle, or Undo asks first.
	Conflict *Conflict `json:"conflict"`
	// UndoOf is set only when this screen's Undo would bring back one
	// deleted saved path: read-only, null otherwise (FX5a reviews 2 and
	// 3). A screen says "You deleted …" exactly while it is set, so it
	// reads the server, never its own memory of its presses and answers.
	UndoOf *UndoOf `json:"undo_of"`
}

// UndoOf is the saved path this screen's Undo would bring back: kind
// "travel", its id, and the exact name it had when it was deleted.
type UndoOf struct {
	Kind string `json:"kind" ts:"'travel'"`
	ID   string `json:"id"`
	Name string `json:"name"`
}

// TryOn is a screen's try-on: looks waiting to be put on, drawn in this
// screen's own frames without the dimmers (decision O2).
type TryOn struct {
	// Version is opaque: it changes with every change to anything Put on
	// or a try-on Raise reads (the try-on, the house, the dimmers, the
	// config). tryon.put_on and dimmer.raise (tryon) name the version the
	// screen showed (expect), and are refused as "changed" for another.
	Version string `json:"version"`
	// Looks are its sentences, in order: the first goes on first.
	Looks []TryOnLook `json:"looks"`
	// Dark are the dimmers at 0% that would keep it dark once put on,
	// each with the level dimmer.raise (tryon) would set; Also are the
	// other looks on the house that raising them affects.
	Dark []RaisedDimmer `json:"dark"`
	Also []LookRef      `json:"also"`
	// Over are the looks on the house it would go on top of: those that
	// share a light with it, top first ("Goes on top of …").
	Over []LookRef `json:"over"`
	// TooMany is set when this screen asked for its own frames and
	// Glowstack is already drawing the most try-ons it draws at once: it
	// says so, and this screen is sent the house's frames until a place
	// is free.
	TooMany string `json:"too_many,omitempty"`
}

// TryOnLook is one look of a try-on.
type TryOnLook struct {
	// Item names it in tryon.change, tryon.drop and looks.save.
	Item string `json:"item"`
	// Edit is the look on the house it is a change to; "" for a new look.
	Edit string `json:"edit,omitempty"`
	Name string `json:"name"`
	// Look is the saved look it shows, or "" for a raw pattern; Pattern
	// is the pattern either way.
	Look    string `json:"look"`
	Pattern string `json:"pattern"`
	Place   Where  `json:"place"`
	// Settings are the settings it sets itself, over its look's.
	Settings map[string]any `json:"settings"`
	// Values are the settings it plays with: its look's, with its own
	// over them (as HouseLook.Values), for a settings panel to show.
	Values map[string]any `json:"values"`
	// Travel is the saved travel it moves along: the one it names, else its
	// place's default; absent while its settings carry a travel not saved
	// (an inline mapping, the studio's handles moved: D6).
	Travel string `json:"travel,omitempty"`
	// Pitch is the meters a light of it takes, as HouseLook.Pitch; 0 when
	// it cannot be inspected.
	Pitch float64 `json:"pitch"`
	// SeeThrough is its own See-through reading, as the engine reads the
	// try-on's settings (as HouseLook's About.SeeThrough): a settings
	// panel and the stack read it, never the look on the house it changes.
	// Null only when the engine cannot inspect it.
	SeeThrough *SeeThrough `json:"see_through"`
	Brightness float64     `json:"brightness"`
	// Lifetime is how long it stays on once put on: For ("10 min") or
	// Until; neither for until taken off. For an edit, null keeps the
	// look's own.
	Lifetime *LifetimeSet `json:"lifetime"`
	// Ends is Lifetime's moment as the site's clock reads it; null with none.
	Ends *WallEnd `json:"ends"`
	// Gone is set on an edit whose look is no longer on the house: it is
	// not drawn, and Put on is refused until it is dropped.
	Gone bool `json:"gone,omitempty"`
	// Bar marks the command bar's look (tryon.bar, decision 30), and Seq
	// is the seq of the press that wrote it: the screen compares it with
	// its own newest press before Enter can put it on.
	Bar bool   `json:"bar,omitempty"`
	Seq uint64 `json:"seq,omitempty"`
	// Sets is, for an edit, the values (undo.go's value keys) the try-on
	// sets on the look it changes, sorted; the rest follow the house. An
	// edit that sets none changes nothing yet (the desk's panel starts one
	// as it opens on a look that is on). Empty for a new look.
	Sets []string `json:"sets"`
}

// Conflict is a look this screen changed that someone else then changed
// ("Changed on the kitchen tablet").
//
// Version names this conflict: the step and what the step left on the
// look, so it changes whenever what "Put mine back" would put back, or
// what "Keep theirs" would drop, changes. conflict.settle names it
// (decision 19).
type Conflict struct {
	Look    string    `json:"look"`
	Name    string    `json:"name"`
	By      Source    `json:"by"`
	At      time.Time `json:"at"`
	Version string    `json:"version"`
}

// LooksDescribe is looks.describe: save how a look or a show (by its id in
// the library) is described, in the data folder. Each of Line, Tags and
// Main that is set replaces what is worked out; with none set, what was
// saved is removed and the look is described as before. It changes no
// light, and has no undo step.
type LooksDescribe struct {
	Look string   `json:"look"`
	Line *string  `json:"line,omitempty"`
	Tags []string `json:"tags,omitempty"`
	// Main are at most three settings of its pattern, by name.
	Main []string `json:"main,omitempty"`
}

// WatchMessage is what the client sends to choose its topics and frames.
type WatchMessage struct {
	Type string `json:"type" ts:"'watch'"`
	// Topics replace the watched topics; null keeps them (every topic, on
	// a new socket). The page's client always sends a list.
	Topics []string `json:"topics"`
	// Frames replace the frame subscription; null sends no frames.
	Frames *FrameWatch `json:"frames"`
}

// FrameWatch asks for frames.
type FrameWatch struct {
	// FPS is the most frames a second wanted, up to the server's cap; 0
	// for none (a hidden page).
	FPS float64 `json:"fps"`
	// Show is the feed (decision 32): "house" (what the lights show);
	// "mine", this screen's own frames, the house's looks with its try-on,
	// without the dimmers, with flag bit 0 set (with no try-on, or while
	// Glowstack is drawing as many as it does at once, TryOn.TooMany, the
	// house's frames, without that flag); or "rehearsal", the show Of as
	// this screen has it, alone, with flag bit 0 set, on the rehearsal's
	// clock when the rehearsal is of that show and paused at 0:00 when it
	// is not. A rehearsal feed is never sent the house's frames: when it
	// can't be drawn it is sent none. "mine" never shows a draft or a
	// rehearsal.
	Show string `json:"show" ts:"'mine' | 'house' | 'rehearsal'"`
	// Of is the show a rehearsal feed draws: an id, or ":new".
	Of string `json:"of,omitempty"`
	// Areas are the places to send, none for every light.
	Areas []string `json:"areas"`
}

// AckMessage is what the client sends for each binary frame as it arrives.
// Frames beyond one unacknowledged are dropped, never queued, so state is
// never stuck behind them.
type AckMessage struct {
	Type  string `json:"type" ts:"'ack'"`
	Frame uint32 `json:"frame"`
}

// Why is GET /why?look=ID, ?strip=ID, ?place=ID or ?light=PIXEL: the
// light path (slice E3c). The same six steps every time, in this order:
// the look, the dimmers, power, controllers, strips and the house. Each is
// checked over every light of the look (or the strip, the place, the one
// light), whether or not a step above it stopped them.
//
// Every claim in it about light is the record's at Version, the house
// version it read (decision 20): measured, or not known with its reason.
// It is an answer for that version only. A screen asks again whenever the
// house topic's version or measured changes, and says nothing of light
// from an answer for another version.
type Why struct {
	// Gen is the site generation the strips are named in.
	Gen uint64 `json:"gen"`
	// Version is the house version the answer is for (House.Version).
	Version string `json:"version"`
	// Kind is what was asked about; ID and Name name it. A place is its
	// lights exactly (part of a strip included), a light one light.
	Kind string `json:"kind" ts:"'look' | 'strip' | 'place' | 'light'"`
	ID   string `json:"id"`
	Name string `json:"name"`
	// Shows is what its lights did, as measured: "all" lit, "part",
	// "none", or "unknown" while nothing of it is known lit and some is
	// not known. Says is the path's opening line, from the same claim.
	Shows string `json:"shows" ts:"'all' | 'part' | 'none' | 'unknown'"`
	Says  string `json:"says"`
	// Looks are, for a strip, a place or a light, the looks on the house
	// that have lights there, top first, each with its own claim over
	// exactly those lights. Empty for a look.
	Looks []WhyLook `json:"looks"`
	// Lights are its lights; Lit is how many of them show, through every
	// step, as measured from the composition (E3c.3). Unknown is how many
	// are neither known to show nor known to be dark: on a controller that
	// does not answer or is not sent to, which keeps whatever it last
	// showed, or of a look put on since the last sample.
	Lights  int `json:"lights"`
	Lit     int `json:"lit"`
	Unknown int `json:"unknown"`
	// First is the index in Steps of the first step that stops any of its
	// lights; -1 when none does.
	First int       `json:"first"`
	Steps []WhyStep `json:"steps"`
	// DarkStrips are the strips (site document ids) on which none of its
	// lights shows, in the site document's order: the ones a screen
	// outlines.
	DarkStrips []string `json:"dark_strips"`
	// UnknownStrips are the strips on which none of its lights is known
	// to show and what some show is not known, in the same order.
	UnknownStrips []string `json:"unknown_strips"`
}

// WhyLook is one look's claim over the lights asked about (Why.Looks).
type WhyLook struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Lights is how many of its lights are there; Lit how many of those
	// the record has lit, Unknown how many are not known.
	Lights  int `json:"lights"`
	Lit     int `json:"lit"`
	Unknown int `json:"unknown"`
	// Shows is Why.Shows for its lights there; Text says it ("Shows
	// here.", "Dark here.", "Checking… …").
	Shows string `json:"shows" ts:"'all' | 'part' | 'none' | 'unknown'"`
	Text  string `json:"text"`
}

// WhyStep is one step of the light path.
type WhyStep struct {
	Step string `json:"step" ts:"'look' | 'dimmers' | 'power' | 'controllers' | 'strips' | 'house'"`
	// Status is "fine" (measured fine), "blocking" (it stops some of the
	// lights), "not_checked" (what it does is not measured yet: a
	// controller not checked, no sample of the power limit, a look not
	// measured; never shown as fine, FX1 D4) or "not_applicable" (nothing
	// reaches it to check: no look on a strip; or only lights that cannot
	// light).
	Status string `json:"status" ts:"'fine' | 'blocking' | 'not_checked' | 'not_applicable'"`
	// Cause, when blocking, says which: covered, no_light (the look's own
	// brightness or strength is 0), no_look (a strip with nothing on it),
	// house_dimmer, zone_dimmer, power, not_answering, not_sent,
	// not_wired, repair, replace, dark (the house step, when a step above
	// stops every light). On a fine dimmers step, lowered: a dimmer over
	// these lights is under 100% and above 0 (FX1c, PT15).
	Cause string `json:"cause"`
	// Title is the step's heading: "The look", "Dimmers: Porch is at 0%".
	Title string `json:"title"`
	// Text says what was found, in a line or two.
	Text string `json:"text"`
	// Lights is how many of the lights this step stops.
	Lights int `json:"lights"`
	// Fix is the one thing that mends it, on a blocking step; null
	// otherwise. It is never a power command.
	Fix *WhyFix `json:"fix"`
}

// WhyFix is what mends a step: a press (Command) or what a person has to
// do (Text alone).
type WhyFix struct {
	// Text is the button's words when there is a press ("Turn Porch up to
	// 100%"), otherwise what to do.
	Text string `json:"text"`
	// Command is "dimmer.raise" when one press mends it, with Look the
	// look to raise the dimmers for; "" when a person has to do it.
	Command string `json:"command,omitempty" ts:"'dimmer.raise'"`
	Look    string `json:"look,omitempty"`
	// Also says which other looks are on the dimmers the press raises
	// ("Also on Porch: Hearth glow and Quiet blue."), and AlsoLooks are
	// those looks: where they are, never that they will be lit (decision
	// 20). Whether anything is lit after the press is read from what is
	// then sent.
	Also      string    `json:"also,omitempty"`
	AlsoLooks []LookRef `json:"also_looks"`
	// Raises are exactly the dimmers the press raises, each from its level
	// now to the level it goes to, as the house is when the path is read.
	// A screen that shows the button sends these as dimmer.set at the
	// press, so what changes is what was shown, whatever changes after.
	Raises []RaisedDimmer `json:"raises,omitempty"`
	// Version is the house's version the fix was worked out at (decision
	// 19), with Command: send it as dimmer.raise's version, and the command
	// is refused as "changed", raising nothing, if the house has moved
	// since.
	Version string `json:"version,omitempty"`
}

// Light is GET /api/ui/v1/lights/{pixel}: one light, by its global id, for
// the sheet that press and hold on the house opens (and the list's "Light"
// field). Everything here is the site's and changes only on a reload; what
// shows on the light is read from the house topic by its id.
type Light struct {
	// Gen is the site generation the ids are in.
	Gen   uint64 `json:"gen"`
	Pixel int    `json:"pixel"`
	// Strip is the strip's index in the site document, or -1 for a light
	// on no strip; StripID names it. Number is the light's place along the
	// strip in its own direction, from 1 to Of.
	Strip   int    `json:"strip"`
	StripID string `json:"strip_id"`
	Number  int    `json:"number"`
	Of      int    `json:"of"`
	// Place is the smallest named place that holds the light (a place made
	// of part of a strip included), "" when none but Everything does.
	Place string `json:"place"`
	Zone  string `json:"zone"`
	// Controller is the controller's id, Output WLED's number of the output
	// it is on (0 when the config names none), Index its index on the
	// controller.
	Controller string `json:"controller"`
	Output     int    `json:"output"`
	Index      int    `json:"index"`
	// OutputLight is the light's place on its output, from 1 at the
	// output's start (0 when the config names no output).
	OutputLight int `json:"output_light"`
	// Position is how its place in space is known: "measured" between two
	// measured points (or at one), "estimated" from the drawing, "none".
	Position string `json:"position" ts:"'measured' | 'estimated' | 'none'"`
	Dead     bool   `json:"dead"`
}

// CalibrationTopic is the calibration topic (slice E6), under the name
// "calibration" in a state message's topics (it is not a field of Topics
// until a screen of the front end watches it): the one
// calibration session every screen shares, sent to the screens that watch
// it (it is not watched unless asked for). Practice is the server's
// practice mode, in which a confirm saves nothing. The session's commands
// are cal.*; each answers with what it did, and the topic carries the
// result. Light numbers in it are the strip's own, from 1 where its data
// comes in (Cursor.Light, StripInfo); indices are the controller's.
type CalibrationTopic struct {
	Practice bool            `json:"practice"`
	Session  calibrate.State `json:"session"`
}

// CalAim is cal.aim: hold Target without lighting anything (the ruler
// moves to it while the session is lighting). From is where the screen
// opened it ("walk", "corner" for an end opened from a corner, or
// "progress"); IfIdle leaves a session that is lighting as it is.
type CalAim struct {
	Target calibrate.Target `json:"target"`
	// Point is the point as a screen keys it (calibrate.PointOf), in place
	// of Target: the screen's subject (decision 31).
	Point string `json:"point,omitempty"`
	// End, with Point, aims at that point's strip's End ("first" or
	// "last"): "Strip ends early" from the corner shown.
	End    string `json:"end,omitempty"`
	From   string `json:"from,omitempty" ts:"'walk' | 'corner' | 'progress'"`
	IfIdle bool   `json:"if_idle,omitempty"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalStart is cal.start, the one command that turns the house's lights on for calibration: at
// Target, or where the session is aimed, or at the walk's next step.
type CalStart struct {
	Target *calibrate.Target `json:"target,omitempty"`
	// Point is the point as a screen keys it (calibrate.PointOf), in place
	// of Target: the screen's subject (decision 31).
	Point string `json:"point,omitempty"`

	// From is where the screen opened Target from (as CalAim's), so the
	// session returns there afterwards.
	From string `json:"from,omitempty" ts:"'walk' | 'corner' | 'progress'"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalNudge is cal.nudge: move the mark By lights along the strip
// (positive: toward its end), as far as its bounds let it.
type CalNudge struct {
	By   int  `json:"by"`
	Side *int `json:"side,omitempty"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalSet is cal.set: put the mark on light Light of its strip, from 1.
type CalSet struct {
	Light int `json:"light"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalSide is cal.side: which of a target's marks moves.
type CalSide struct {
	Side int `json:"side"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalConfirm is cal.confirm: "It's on the corner", "It's the last light",
// "That's the gap" (Length, measured between the two points the session
// names, or Between "lights" for the centers of the two lit lights).
type CalConfirm struct {
	Length  string `json:"length,omitempty"`
	Between string `json:"between,omitempty" ts:"'points' | 'lights'"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalOut is cal.out: "That light is out", or with Works "That light works
// after all".
type CalOut struct {
	Works bool `json:"works,omitempty"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalRestore is cal.restore: use the config's figure again for Target
// (the session's target when left out), as a step Undo takes back.
type CalRestore struct {
	Target *calibrate.Target `json:"target,omitempty"`
	// Out is a light recorded as out, "controller:index", in place of
	// Target: "That light works after all" outside the walk (the Strips
	// detail), its subject's id.
	Out string `json:"out,omitempty"`
	// Point is the point as a screen keys it (calibrate.PointOf), in place
	// of Target: the screen's subject (decision 31).
	Point string `json:"point,omitempty"`

	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalPass is cal.pass: "Measure all again" on a strip.
type CalPass struct {
	Run string `json:"run,omitempty"`
	// Point, in place of Run: the point's strip.
	Point string `json:"point,omitempty"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalAt is the argument of the cal.* commands that take nothing else
// (cal.stop, cal.keep, cal.skip, cal.dark, cal.back, cal.undo): what the
// screen showed at the press, when it names it.
type CalAt struct {
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// CalPhoto is cal.photo: wall photo mode on, its scope or brightness
// changed, or Off.
type CalPhoto struct {
	Scope  string   `json:"scope,omitempty" ts:"'strip' | 'zone' | 'everything'"`
	Run    string   `json:"run,omitempty"`
	Zone   string   `json:"zone,omitempty"`
	Bright *float64 `json:"bright,omitempty"`
	Off    bool     `json:"off,omitempty"`
	// Expect is what the screen showed at the press (decision 19): when
	// the session has moved on since, the command is refused "changed".
	Expect *calibrate.Expect `json:"expect,omitempty"`
}

// The schedule (slice E8): looks that start themselves. A timed look is
// a saved look on a place from a start (a time of day, or sunset with an
// offset) to an end (a time of day, or a length), on days of the week. At
// its start Glowstack puts the look on, on top, for its length, as a
// person would, through the same command path, recorded as the
// schedule's ({kind: "schedule", label: "Schedule", timed: its id}); it
// comes off at its end like any look put on for a time, recorded as the
// schedule's too. A start Glowstack was not running for, or did not reach
// within its minute, is missed and never made up. Nothing here predicts
// light: a run says what the schedule puts on and when, and whether the
// look it put on is on (the house topic says what is lit).

// ScheduleTopic is the schedule topic, under the name "schedule" in a
// state message's topics, sent only to screens that watch it.
type ScheduleTopic struct {
	// Location is where the house is; null when nobody has said, and then
	// a sunset start waits ("Set where the house is"). LocationFrom says
	// whose it is: "here" (schedule.locate, kept in the data folder) or
	// "config" (glowstack.yaml).
	Location     *SiteLocation `json:"location"`
	LocationFrom string        `json:"location_from" ts:"'here' | 'config' | ''"`
	// TimeZone is the zone every time of day is read in: an IANA name, the
	// location's ("site") or the server's own ("server"), or, when the
	// server has no name for its own, its own offset now, "+05:30"
	// ("server_offset"), which does not follow a clock change. A screen reads every time in
	// it, never in its own (WP18 review 1, M5).
	TimeZone     string `json:"time_zone"`
	TimeZoneFrom string `json:"time_zone_from" ts:"'site' | 'server' | 'server_offset'"`
	// Problem, when set, is why schedule.json does not load: nothing in
	// it runs and nothing is written over it until it is fixed.
	Problem *ErrorDetail `json:"problem"`
	// Timed are the timed looks, in the order they were added.
	Timed []TimedLook `json:"timed"`
	// Night is the noon-to-noon day it is now: its runs and its sunset.
	// GET schedule/night?date= gives another.
	Night ScheduleNight `json:"night"`
	// RecordFrom is how far back the history goes (it keeps a week, at
	// most 5,000 changes): a past night before it reads "unknown".
	RecordFrom *time.Time `json:"record_from"`
}

// SiteLocation is where the house is: degrees north and east, and its
// IANA time zone ("" for the server's own).
type SiteLocation struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	TimeZone  string  `json:"time_zone,omitempty"`
}

// TimedLook is one timed look as the schedule holds it.
type TimedLook struct {
	ID string `json:"id"`
	// Rev is its version: schedule.save, switch and remove name it as
	// expect (the build's decision 19).
	Rev string `json:"rev"`
	TimedLookDraft
	// On is whether it is switched on.
	On bool `json:"on"`
	// Armed is when it was saved or last switched on: a start before it
	// neither runs nor is missed.
	Armed time.Time `json:"armed"`
	// LookName and PlaceName are what a person reads.
	LookName  string `json:"look_name"`
	PlaceName string `json:"place_name"`
	// Text is the sentence with a start: "Put Aurora on Porch at sunset
	// until 11:00 pm".
	Text string `json:"text"`
	// Problem, when set, is why it can't run at all now: its look is not
	// in the library, its place is gone, or a sunset start with no
	// location. Its runs then fail at their start and read missed.
	Problem string `json:"problem,omitempty"`
	// Next is its next run that runs ("First runs Fri at 5:32 pm"), null
	// when switched off or none in a year.
	Next *TimedRun `json:"next"`
	// Inside, when set, is the run whose hours it is now and that does not
	// run because the look was saved or switched on after its start (a
	// start before Armed is not made up): the page says why it is not on.
	Inside *TimedRun `json:"inside,omitempty"`
}

// TimedLookDraft is a timed look as a person sets it.
type TimedLookDraft struct {
	// Look is a saved look's id; Place a place, group or zone, or
	// Everything.
	Look  string `json:"look"`
	Place string `json:"place"`
	// Start is a time of day ("18:30") or minutes from sunset (-120 to
	// 120, in steps of 5).
	Start TimedStart `json:"start"`
	// End is a time of day ("23:00") or a length under 24 hours ("3 h").
	// A time of day is the next time the clock reads it after the start,
	// except that a sunset start not before its end, in the noon-to-noon
	// day, does not run that day.
	End TimedEnd `json:"end"`
	// Days are the days of the week its start falls on: "mon" … "sun".
	Days []string `json:"days"`
	// Brightness is the look's brightness, 0 to 1; null for its own.
	Brightness *float64 `json:"brightness"`
}

// TimedStart is a start: a time of day or sunset with an offset.
type TimedStart struct {
	At     string `json:"at,omitempty"`
	Sunset *int   `json:"sunset,omitempty"`
}

// TimedEnd is an end: a time of day or a length.
type TimedEnd struct {
	At  string `json:"at,omitempty"`
	For string `json:"for,omitempty"`
}

// ScheduleNight is one noon-to-noon day of the schedule: from noon on
// Date to noon the next day (23 or 25 hours on a clock change), its
// sunset, and every run whose start falls in it.
type ScheduleNight struct {
	Date   string     `json:"date"`
	From   time.Time  `json:"from"`
	To     time.Time  `json:"to"`
	Sunset *time.Time `json:"sunset"`
	Runs   []TimedRun `json:"runs"`
	// Automation is what the home-automation system did in it, before
	// now, from the record (the history), in the order recorded: the
	// Schedule page's last row. A night ahead has none.
	Automation []AutomationChange `json:"automation"`
}

// AutomationChange is one change the home-automation system made, as the
// history recorded it.
type AutomationChange struct {
	At time.Time `json:"at"`
	// What is put_on, change, take_off, take_off_all, put_back or dimmer.
	What string `json:"what" ts:"'put_on' | 'change' | 'take_off' | 'take_off_all' | 'put_back' | 'dimmer'"`
	// Text is the change as a person reads it ("Home Assistant put Warm
	// white on Everything").
	Text string `json:"text"`
	// Looks are the looks' names as they were then (none for a dimmer, or
	// a change recorded before the history kept names).
	Looks []string `json:"looks"`
	// Zone and Level, for a dimmer: which ("" for the whole house) and the
	// level it was set to, 0 to 1 (null if the record has none).
	Zone  string   `json:"zone,omitempty"`
	Level *float64 `json:"level"`
}

// TimedRun is one run of a timed look.
type TimedRun struct {
	Timed string `json:"timed"`
	// Date is the calendar date its start falls on.
	Date string `json:"date"`
	// Start and End are null when they can't be worked out (no location,
	// no sunset).
	Start *time.Time `json:"start"`
	End   *time.Time `json:"end"`
	// Status: upcoming; on (the look it put on is on the house: Look,
	// whose house entry says whether it shows); off (it was on and came
	// off: Off says when, by whom and how); missed (its start passed and
	// it did not go on: Why); does_not_run (that day it can't: Why);
	// waiting (a sunset start with no location); switched_off; unknown (a
	// past start the history no longer reaches).
	Status string    `json:"status" ts:"'upcoming' | 'on' | 'off' | 'missed' | 'does_not_run' | 'waiting' | 'switched_off' | 'unknown'"`
	Look   string    `json:"look,omitempty"`
	Off    *TimedOff `json:"off,omitempty"`
	Why    string    `json:"why,omitempty"`
}

// TimedOff is how the look a run put on came off.
type TimedOff struct {
	At time.Time `json:"at"`
	By Source    `json:"by"`
	// What is the history's: "expire" (its end, by the schedule or a
	// timer), "take_off", "take_off_all", "drop", "reinstate".
	What string `json:"what"`
	Text string `json:"text"`
}

// ScheduleSave is schedule.save: a new timed look (no Timed), or Timed
// changed to Draft. Saving changes nothing on the house: a look a run
// already put on stays until the end it started with. A change is armed
// from the moment it is saved. A screen changing one names the Rev it
// showed as Expect, and is refused "changed" if it has moved.
type ScheduleSave struct {
	Timed  string         `json:"timed,omitempty"`
	Expect string         `json:"expect,omitempty"`
	Draft  TimedLookDraft `json:"draft"`
	// On is the switch for a new one (on when null); a change keeps it.
	On *bool `json:"on,omitempty"`
}

// ScheduleSwitch is schedule.switch: switch a timed look on or off. Off
// takes nothing off the house; on arms it from now.
type ScheduleSwitch struct {
	Timed  string `json:"timed"`
	On     bool   `json:"on"`
	Expect string `json:"expect,omitempty"`
}

// ScheduleRemove is schedule.remove. It takes nothing off the house.
type ScheduleRemove struct {
	Timed  string `json:"timed"`
	Expect string `json:"expect,omitempty"`
}

// ScheduleLocate is schedule.locate: where the house is, kept in the data
// folder; null forgets it (glowstack.yaml's, if any, is then used).
type ScheduleLocate struct {
	Location *SiteLocation `json:"location"`
	// Expect, when given, is where the house was as the screen showed it
	// (the schedule topic's location, null for none): refused "changed"
	// if it is somewhere else now.
	Expect *ShownLocation `json:"expect,omitempty"`
}

// ShownLocation is the location a screen showed: null for none.
type ShownLocation struct {
	Location *SiteLocation `json:"location"`
}

// ScheduleCheck is POST schedule/check: a draft read before it is saved,
// changing nothing. Timed names the timed look it would change.
type ScheduleCheck struct {
	Timed string         `json:"timed,omitempty"`
	Draft TimedLookDraft `json:"draft"`
}

// ScheduleCheckReply is what Save is told first: what is wrong with the
// draft, its sentence, when it first runs, and the stretches of the next
// year on which it does not run ("From Apr 27 to Aug 24 sunset is not
// before 8:00 pm, so it does not run then").
type ScheduleCheckReply struct {
	Problems []string    `json:"problems"`
	Text     string      `json:"text"`
	First    *TimedRun   `json:"first"`
	Skips    []TimedSkip `json:"skips"`
}

// TimedSkip is a stretch of days a timed look does not run.
type TimedSkip struct {
	From string `json:"from"`
	To   string `json:"to"`
	Why  string `json:"why"`
}

// ShowsTopic is the shows topic (slice E9a; decision 32): every show in
// the library, with its cues and acts, read-only, as ShowView has them.
// Only a screen whose watch names it is sent it (the show editor): the
// phone's watch never does. A screen with no draft of a show draws it from
// here; a show this screen has changed is in Mine.Editing instead.
type ShowsTopic struct {
	Shows []ShowView `json:"shows"`
}

// ShowView is one show as a screen draws it in the editor (slices E9a,
// E9b; decision 32): a saved show as the library has it (the shows topic),
// or this screen's draft of one (Mine.Editing), which the first change to
// it made. Times are seconds of the show. A cue's and an act's key are
// stable: a saved show's are made from their places in it ("cue-1",
// "act-1"), and a draft keeps the keys of the show it was copied from, so
// the cue a change began on is the same before and after the draft
// exists; a cue or act added to a draft gets a key no other has.
type ShowView struct {
	// Show is the show's id, or ":new" for this screen's new show (no
	// saved show's id can be it: an id begins with a letter or a digit).
	Show string `json:"show"`
	// Version names what the screen is shown of the show's document: a
	// draft's, which changes with every change, or a saved show's (with no
	// draft here) as the library has it (Saved.Revision). A first change
	// names it (base), as do show.discard and show.save (decision 19).
	Version string `json:"version"`
	// Draft says this is this screen's draft. Base is the library's
	// revision of the show (Saved.Revision) the draft was made from or
	// last saved as ("" for a new show).
	Draft bool   `json:"draft"`
	Base  string `json:"base"`
	// Source is the saved show's ("config" or "saved"), or "new".
	Source string `json:"source" ts:"'config' | 'saved' | 'new'"`
	Name   string `json:"name"`
	// Changed says a draft has changes not kept (a new show always has).
	// Gone says its show is no longer in the library; Moved, that the
	// library's show was saved by someone else since the draft was made
	// or last saved here.
	Changed bool `json:"changed"`
	Gone    bool `json:"gone,omitempty"`
	Moved   bool `json:"moved,omitempty"`
	// Unsaved says this screen has changes not kept in this show or in
	// any show inside it, at any depth (Changed of any of their drafts):
	// what show.put_on refuses as "unsaved". Put on may be pressed when
	// Unsaved is false, Saved is not null, Drawn equals Saved.Version and
	// Problem is null (WP19b review 2, S1).
	Unsaved bool `json:"unsaved"`
	// Length is the show's length as it plays (the end of its last timed
	// cue when LengthSet is 0; 0 for a show that never ends).
	Length    float64 `json:"length"`
	LengthSet float64 `json:"length_set"`
	Loop      bool    `json:"loop"`
	Hold      bool    `json:"hold"`
	// Speed is the show's own speed (1 is as written).
	Speed float64        `json:"speed"`
	Acts  []ShowViewAct  `json:"acts"`
	Cues  []ShowViewCue  `json:"cues"`
	Saved *ShowSavedInfo `json:"saved"`
	// Drawn names what this screen draws for the show (its rehearsal
	// feed): the show with every show inside it, as this screen has them
	// (its drafts in place of the library's); "" when it can't be drawn.
	// It equals Saved.Version exactly when what this screen draws is what
	// show.put_on of that version would put on: a screen names in
	// show.put_on only a Saved.Version equal to Drawn, and the server
	// refuses one this screen doesn't draw ("unsaved"). Moved says the
	// library moved under a draft; Drawn follows the library at once
	// where this screen has no draft.
	Drawn string `json:"drawn"`
	// Draws is why it can't be drawn as it is; null when it can.
	Draws *ShowDraftProblem `json:"problem"`
	// Contains are the shows it plays as cues, at any depth, and In the
	// shows it is a cue of, as this screen has them.
	Contains []string `json:"contains"`
	In       []string `json:"in"`
}

// ShowSavedInfo is the show in the library, as it has it now. Version
// names what it draws, with every show inside it (the closure; acts left
// out): what show.put_on would put on, and names (expect). Revision names
// its document, everything a person edits and that is kept (name,
// settings, acts, cues), not the shows inside it: what show.save names as
// the version shown (ShowSaveShown.Saved), and what Moved compares.
type ShowSavedInfo struct {
	Version  string `json:"version"`
	Revision string `json:"revision"`
	Name     string `json:"name"`
}

// ShowDraftProblem is why a show can't be drawn as it is.
type ShowDraftProblem struct {
	Text string `json:"text"`
}

// ShowViewAct is one act: a named span of the show's time. End is when it
// ends as drawn (the next act's start, or the show's end, when For is 0).
type ShowViewAct struct {
	Key  string  `json:"key"`
	Name string  `json:"name"`
	At   float64 `json:"at"`
	For  float64 `json:"for"`
	End  float64 `json:"end"`
}

// ShowViewCue is one cue, bottom first. Key is the cue's for good: a cue
// moved, renamed or changed keeps it. Place is the area it plays on ("" for
// the show's whole place); End is when it ends as it plays (For 0 runs to
// the show's end). Light is its own light, for the timeline: colors from
// its pattern's picture, left to right.
type ShowViewCue struct {
	Key       string  `json:"key"`
	Name      string  `json:"name"`
	Pattern   string  `json:"pattern"`
	IsShow    bool    `json:"is_show"`
	At        float64 `json:"at"`
	For       float64 `json:"for"`
	End       float64 `json:"end"`
	FadeIn    float64 `json:"fade_in"`
	FadeOut   float64 `json:"fade_out"`
	Place     string  `json:"place"`
	PlaceName string  `json:"place_name"`
	Travel    string  `json:"travel"`
	Blend     string  `json:"blend"`
	Opacity   float64 `json:"opacity"`
	// Brightness is the cue's own (WP20b): 0–1, 1 when the cue has none.
	Brightness float64        `json:"brightness"`
	Reverse    bool           `json:"reverse"`
	Settings   map[string]any `json:"settings"`
	Light      []string       `json:"light"`
}

// ShowEditing is this screen's show editing (decision 32): its drafts,
// one for each show it has changed (made by the first change, ended only
// by show.discard, the session's end or a restart), and what the editor's
// Undo and Redo offer (decision 35).
type ShowEditing struct {
	// Version changes with every change to the drafts or the lists. Going:
	// the old show.undo (expect alone) names it; show.undo and show.redo
	// name an offer's step instead.
	Version string `json:"version"`
	// Undo is the newest step of the editor's list, whichever show it is
	// in, and UndoShow that show; null for nothing. Going (decision 35,
	// item 5): an editor reads Offers; these are left for the editor on
	// main until FX4 moves it, and then deleted.
	Undo     *string `json:"undo"`
	UndoShow *string `json:"undo_show"`
	// Offers is what Undo and Redo offer in an editor opened for each show
	// (its root: the first show of the trail, the one Put on puts on), by
	// the root's id (":new" for the new show). A root that is not here has
	// nothing to undo or redo. The offer is the newest step whose show is
	// the root or a show inside it at any depth, as this screen has them;
	// the steps of other shows wait for an editor opened for them.
	Offers map[string]ShowEditOffers `json:"offers"`
	// Shows are this screen's drafts (Draft), and every saved show one of
	// them is inside (not Draft): each as this screen draws it, so its
	// Drawn, Length, cue lights and Problem say what this screen's
	// rehearsal draws. A screen draws a show from here when it is here,
	// else from the shows topic.
	Shows []ShowView `json:"shows"`
}

// ShowEditOffers is what an editor opened for one root offers: its Undo
// and its Redo, each null for nothing (at least one is not).
type ShowEditOffers struct {
	Undo *ShowEditOffer `json:"undo"`
	Redo *ShowEditOffer `json:"redo"`
}

// ShowEditOffer is one step Undo (or Redo) offers. Step is what show.undo
// (show.redo) names, with the root (within). Show is the show it changes,
// and Name that show's name as this screen has it. Text is what the step
// did, in the design's form ("comets moved", "Act Opening added"), with
// the show left out: the screen says "Undo: {text}" for the show in view
// and "In {name}: {text}" for another; a redo's Text is what it will
// apply, which is what the step did. Saved says the show was saved after
// the step: undoing it goes back past the save ("past the save"). Refused
// is set when it can't be done as things are; it is offered all the same,
// disabled, with the reason.
type ShowEditOffer struct {
	Step    string           `json:"step"`
	Show    string           `json:"show"`
	Name    string           `json:"name"`
	Text    string           `json:"text"`
	Saved   bool             `json:"saved"`
	Refused *ShowEditRefusal `json:"refused"`
}

// ShowEditRefusal is why an offered step can't be done now: code
// "contains" (it would put a show inside itself; Show is the show to open
// to take it out) or "too_many" (it would bring back a draft past the
// most a screen holds; Show is ""). Text and Fix are what show.undo or
// show.redo would answer.
type ShowEditRefusal struct {
	Code string `json:"code" ts:"'contains' | 'too_many'"`
	Text string `json:"text"`
	Fix  string `json:"fix,omitempty"`
	Show string `json:"show"`
}

// RehearsalState is this screen's rehearsal (decision 32): one slot, set
// whole by rehearse, of one show (Show; "" for none yet) on its own clock.
// A rehearsal feed of another show draws that show paused at 0:00.
type RehearsalState struct {
	Show string `json:"show"`
	// TooMany is set while this screen watches a rehearsal feed and
	// Glowstack is already drawing as many screens' own frames as it does
	// at once: it is sent no frames until one stops (never the house's).
	TooMany string         `json:"too_many,omitempty"`
	Clock   RehearsalClock `json:"clock"`
	// Length is the show's length as it plays (0 for one that never ends).
	Length float64 `json:"length"`
	// Version names what the rehearsal draws (ShowView.Drawn of its show,
	// as it was when the rehearsal was last drawn); "" when it can't be.
	Version string `json:"version"`
	// Problem is why the show can't be drawn as this screen has it, "" when
	// it can.
	Problem string `json:"problem,omitempty"`
}

// RehearsalClock is the rehearsal's clock, private to the screen.
// At is the show's time when the server read it, at Since; while Playing,
// the show's time goes on at Rate seconds a second (Speed, the clock's
// own, times the show's speed), wraps at Length when Loop (the clock's) or
// the show loops, and stops at Length when the show holds. Rehearsing
// never changes anything on the house.
type RehearsalClock struct {
	Playing bool      `json:"playing"`
	At      float64   `json:"at"`
	Since   time.Time `json:"since"`
	Rate    float64   `json:"rate"`
	Speed   float64   `json:"speed"`
	Loop    bool      `json:"loop"`
}

// ShowSet is show.set: a show's own settings. Only the fields given
// change, each obeying Seq. Length 0 is the end of the last timed cue.
//
// Show and Base, on show.set and on every show.cue.* and show.act.*
// command: Show is the show changed (a saved show's id, or ":new" for this
// screen's new show). If this screen has no draft of it, the command makes
// one, a copy of the library's show with the change applied, as one step;
// Base is then the version the screen showed (ShowView.Version), and the
// command is refused as "changed" if the library's show is no longer that.
// With a draft, Base is not read. A change pressed before a show.discard
// or a show.save of that show and arriving after it is skipped.
type ShowSet struct {
	Show   string   `json:"show"`
	Base   string   `json:"base,omitempty"`
	Name   *string  `json:"name,omitempty"`
	Length *float64 `json:"length,omitempty"`
	Loop   *bool    `json:"loop,omitempty"`
	Hold   *bool    `json:"hold,omitempty"`
	Speed  *float64 `json:"speed,omitempty"`
}

// ShowCueAdd is show.cue.add: a new cue, from a saved look (its pattern and
// settings) or a pattern, under the cue Before (on top when ""). Place is
// an area ("" for the show's whole place); Settings are merged over the
// look's. The reply's Item is the new cue's key.
type ShowCueAdd struct {
	Show     string         `json:"show"`
	Base     string         `json:"base,omitempty"`
	Look     string         `json:"look,omitempty"`
	Pattern  string         `json:"pattern,omitempty"`
	Name     string         `json:"name,omitempty"`
	At       float64        `json:"at"`
	For      float64        `json:"for,omitempty"`
	FadeIn   float64        `json:"fade_in,omitempty"`
	FadeOut  float64        `json:"fade_out,omitempty"`
	Place    string         `json:"place,omitempty"`
	Settings map[string]any `json:"settings,omitempty"`
	Before   string         `json:"before,omitempty"`
}

// ShowCueChange is show.cue.change: change one cue. Only the fields given
// change, each obeying Seq on its own; a setting set to null goes back to
// the pattern's own.
type ShowCueChange struct {
	Show    string   `json:"show"`
	Base    string   `json:"base,omitempty"`
	Cue     string   `json:"cue"`
	Name    *string  `json:"name,omitempty"`
	At      *float64 `json:"at,omitempty"`
	For     *float64 `json:"for,omitempty"`
	FadeIn  *float64 `json:"fade_in,omitempty"`
	FadeOut *float64 `json:"fade_out,omitempty"`
	Place   *string  `json:"place,omitempty"`
	Travel  *string  `json:"travel,omitempty"`
	Blend   *string  `json:"blend,omitempty"`
	Opacity *float64 `json:"opacity,omitempty"`
	// Brightness is the cue's own light, 0–1 (WP20b); 1 is full, written as none.
	Brightness *float64       `json:"brightness,omitempty"`
	Reverse    *bool          `json:"reverse,omitempty"`
	Settings   map[string]any `json:"settings,omitempty"`
}

// ShowCueMove is show.cue.move: the cue goes under Before (on top when "").
// The cues' order is ordered by seq as one value: a move pressed before
// another move of the same show's cues, arriving after it, is skipped.
type ShowCueMove struct {
	Show   string `json:"show"`
	Base   string `json:"base,omitempty"`
	Cue    string `json:"cue"`
	Before string `json:"before,omitempty"`
}

// ShowPart is show.cue.remove (Cue) and show.act.remove (Act).
type ShowPart struct {
	Show string `json:"show"`
	Base string `json:"base,omitempty"`
	Cue  string `json:"cue,omitempty"`
	Act  string `json:"act,omitempty"`
}

// ShowActAdd is show.act.add: a new act. For 0 runs to the next act.
type ShowActAdd struct {
	Show string  `json:"show"`
	Base string  `json:"base,omitempty"`
	Name string  `json:"name"`
	At   float64 `json:"at"`
	For  float64 `json:"for,omitempty"`
}

// ShowActChange is show.act.change. Only the fields given change.
type ShowActChange struct {
	Show string   `json:"show"`
	Base string   `json:"base,omitempty"`
	Act  string   `json:"act"`
	Name *string  `json:"name,omitempty"`
	At   *float64 `json:"at,omitempty"`
	For  *float64 `json:"for,omitempty"`
}

// ShowUndo is show.undo (decision 35): take back the step that the editor
// opened for Within (its root) offers, ShowEditing.Offers[Within].Undo,
// named by its Step. The offer for Within is worked out again inside the
// command; when it is not Step, it is refused "changed" (decision 19). It
// is refused "contains" or "too_many" with the offer's reason, changing
// nothing and keeping the step. Undoing the change that made a draft
// leaves no draft; after a save, it makes the show changed again (the
// library is not touched). Steps of other shows stay where they are.
//
// The old shape, going: Expect alone (no Within, no Step) takes back the
// newest step of the list, whichever show it is in, named by the list's
// version (ShowEditing.Version). The editor on main sends it until FX4.
type ShowUndo struct {
	Within string `json:"within,omitempty"`
	Step   string `json:"step,omitempty"`
	Expect string `json:"expect,omitempty"`
}

// ShowRedo is show.redo (decisions 33 and 35): put back what an undo took,
// ShowEditing.Offers[Within].Redo, named by its Step, with show.undo's
// refusals. The step goes back on the undo list with a new id. The
// screen's next change that is not an undo or a redo (an edit of any
// show, a discard, a save that writes) clears the redo list.
type ShowRedo struct {
	Within string `json:"within"`
	Step   string `json:"step"`
}

// ShowDiscard is show.discard: this screen's changes to Show are thrown
// away, and the show is drawn as the library has it. Expect is the
// show's version the screen showed (ShowView.Version: the draft's, or the
// library's when the screen showed no draft); another is refused as
// "changed". It is a step of the editor's undo list, so it can be taken
// back. A change of Show pressed before it and arriving after it is
// skipped, also when there was nothing to discard.
type ShowDiscard struct {
	Show   string `json:"show"`
	Expect string `json:"expect"`
}

// ShowSave is show.save: keep in the library every show in Show's closure
// (Show and every show inside it, at any depth, as this screen has them)
// that this screen has changed, in one write and one step of Undo, or
// none. Expect is each of them as the screen showed it; the save is
// refused as "changed", keeping nothing and leaving every draft as it
// was, if the set is not the one there is, a draft is not at the version
// shown, or the library's show is not at its Saved. With Name, Show is
// kept as a new show of that name (its draft goes with it, to the new id)
// and the others over themselves; without, each over its show (a config
// show is then "Changed here"); a new show needs a Name. A save is a
// checkpoint: the drafts and the editor's undo list stay, each draft now
// not changed. It never changes the lights: a show that is on keeps
// playing as it was given.
// The reply's IDs are the shows written; its Look and Item are the named
// show's id, written or not, the new one when kept as a new show.
type ShowSave struct {
	Show   string          `json:"show"`
	Expect []ShowSaveShown `json:"expect"`
	Name   string          `json:"name,omitempty"`
}

// ShowSaveShown is one show a save keeps, as the screen showed it: its
// draft's version (ShowView.Version) and the library's revision of its
// document (ShowView.Saved.Revision; "" for a new show or one that is
// gone), compared under the write's lock.
type ShowSaveShown struct {
	Show    string `json:"show"`
	Version string `json:"version"`
	Saved   string `json:"saved"`
}

// ShowID is show.restore (a config show changed here gets its original
// back) and show.delete (a show made here leaves the library). Neither
// changes what is on.
type ShowID struct {
	Show string `json:"show"`
}

// ShowPutOn is show.put_on: put the saved show Show on the house, on top,
// on Place (Everything when none is given). Expect is the show's version
// the screen showed (LibraryShow.Version, or ShowView.Saved.Version);
// another is refused as "changed" (decision 19). It is refused as
// "unsaved", naming them, while this screen has changes not kept to Show
// or to any show inside it.
type ShowPutOn struct {
	Show   string    `json:"show"`
	Expect string    `json:"expect"`
	Place  *PlaceSet `json:"place,omitempty"`
}

// Rehearse is rehearse: this screen's one rehearsal (decision 32). Show
// is the show rehearsed (an id, or ":new"), drawn as this screen has it
// (its drafts in place of the library's shows); a rehearse of another
// show than the slot's sets the slot to it, paused at 0:00, then applies
// the rest. Only the fields given change. Play plays or pauses; At seeks
// to that second of the show; Step moves by acts (+1 to the next act's
// start, -1 to this act's start or, near it, the one before; by cue
// starts when there are no acts); Loop loops the rehearsal; Speed is the
// clock's own speed. The slot is ordered whole by seq: a rehearse pressed
// before the last one it took, of this show or another, is skipped. It makes no draft and no undo step, and
// changes nothing but this screen's rehearsal frames.
type Rehearse struct {
	Show  string   `json:"show"`
	Play  *bool    `json:"play,omitempty"`
	At    *float64 `json:"at,omitempty"`
	Step  int      `json:"step,omitempty"`
	Loop  *bool    `json:"loop,omitempty"`
	Speed *float64 `json:"speed,omitempty"`
}
