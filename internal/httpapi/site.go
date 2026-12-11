// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
)

// The site: what is installed, read once per config generation.
//
//	GET /api/v1/site      strips, zones, corners, effects, palettes, travels
//	GET /api/v1/geometry  every light's position (GSG1, below)
//	GET /api/v1/scene     the scene model (.glb), when the site has one
//
// Geometry and scene carry an ETag and answer If-None-Match with 304.
//
// GSG1 is little-endian: "GSG1", u32 gen, u32 light count, u32 strip
// count, then per light f32 x, y, z in meters (NaN when not placed), u16
// strip index into site.strips (0xffff: none) and u16 flags (bit 0: dead).

// GeometryHeader is the GSG1 header's length in bytes, and GeometryStride
// each light's.
const (
	GeometryHeader = 16
	GeometryStride = 16
	NoStrip        = 0xffff
	FlagDead       = 1
)

// Site is GET /api/v1/site.
type Site struct {
	// Gen counts config reloads; Lights is the light count.
	Gen    uint64 `json:"gen"`
	Lights int    `json:"lights"`
	// GeometryVersion changes only when the lights move.
	GeometryVersion string      `json:"geometry_version"`
	Scene           *SceneInfo  `json:"scene,omitempty"`
	Controllers     []SiteCtl   `json:"controllers"`
	Strips          []SiteStrip `json:"strips"`
	Zones           []SiteZone  `json:"zones"`
	Corners         []Corner    `json:"corners"`
	Effects         []Effect    `json:"effects"`
	Common          []Param     `json:"common"`
	Palettes        []Palette   `json:"palettes"`
	Travels         []Travel    `json:"travels"`
	// DefaultTravel is the travel a layer uses unless it says otherwise.
	DefaultTravel string `json:"default_travel"`
	// Practice: calibration saves nothing (--output=none).
	Practice bool `json:"practice"`
	// Camera is the site's home view, if it sets one.
	Camera     *Camera `json:"camera,omitempty"`
	AutoRotate bool    `json:"auto_rotate"`
	// Groups are the places made here of other places; Also, other
	// names places are found by; Order, the order given here.
	Groups []LibZone           `json:"groups"`
	Also   map[string][]string `json:"also"`
	Order  config.PlaceOrder   `json:"order"`
}

// Camera is a view of the house: where from, looking at or along.
type Camera struct {
	From      []float64 `json:"from,omitempty"`
	To        []float64 `json:"to,omitempty"`
	Direction []float64 `json:"direction,omitempty"`
	FOV       float64   `json:"fov"`
}

// SceneInfo is the scene model's version, its ETag without quotes.
type SceneInfo struct {
	Version string       `json:"version"`
	Layers  []SceneLayer `json:"layers"`
}

// SceneLayer is one of the scene model's drawing layers, with the site's
// style for it.
type SceneLayer struct {
	Name    string   `json:"name"`
	Kind    string   `json:"kind"`
	Color   string   `json:"color,omitempty"`
	Opacity *float64 `json:"opacity,omitempty"`
	Visible *bool    `json:"visible,omitempty"`
}

// SiteCtl is a controller.
type SiteCtl struct {
	ID      string       `json:"id"`
	Name    string       `json:"name"`
	Host    string       `json:"host"`
	Lights  int          `json:"lights"`
	Outputs []SiteOutput `json:"outputs"`
	// Base is the controller's first light in the geometry.
	Base int32 `json:"base"`
	// At is where the scene model puts the controller, if it does.
	At *[3]float64 `json:"at,omitempty"`
}

// SiteOutput is one of a controller's outputs: its number (from 1) and
// its lights, controller indices Start to Start+Count-1.
type SiteOutput struct {
	Output int `json:"output"`
	Start  int `json:"start"`
	Count  int `json:"count"`
}

// SiteStrip is a strip, its lights in run order on one or more spans.
type SiteStrip struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Controller string  `json:"controller"`
	Lights     int     `json:"lights"`
	Length     float64 `json:"length_m"`
	// Pitch is the meters between its lights.
	Pitch float64 `json:"pitch"`
	Spans []Span  `json:"spans"`
	// Corners are the strip's corners in run order.
	Corners []string `json:"corners"`
	// Condition is the strip's recorded condition: working, repair,
	// replace or not_wired. Dead counts its dead lights; Drawn is whether
	// its lights are placed; Reversed whether it counts down.
	Condition string `json:"condition"`
	Dead      int    `json:"dead"`
	Drawn     bool   `json:"drawn"`
	Reversed  bool   `json:"reversed,omitempty"`
	// Renamed is whether its name was given here, over the config's.
	Renamed bool `json:"renamed,omitempty"`
}

// Span is consecutive lights of a strip on one controller: controller
// indices First to Last, starting K lights along the strip, and Light the
// geometry index of First.
type Span struct {
	Controller string `json:"controller"`
	First      int    `json:"first"`
	Last       int    `json:"last"`
	K          int    `json:"k"`
	Light      int32  `json:"light"`
}

// SiteZone is a zone: the strips and zones it includes (a DAG), its own
// dimmer, and the WLED device it answers as, if any.
type SiteZone struct {
	ID       string      `json:"id"`
	Name     string      `json:"name"`
	Includes []ZonePart  `json:"includes"`
	Lights   int         `json:"lights"`
	Dimmer   bool        `json:"dimmer"`
	Device   *ZoneDevice `json:"device,omitempty"`
	Travel   string      `json:"travel,omitempty"`
	// Renamed is whether its name was given here, over the config's.
	Renamed bool `json:"renamed,omitempty"`
	// Spans are the zone's lights as inclusive geometry index ranges.
	Spans [][2]int32 `json:"spans"`
}

// ZonePart is a strip (or a part of one, from/to a corner or index) or
// another zone.
type ZonePart struct {
	Strip string `json:"strip,omitempty"`
	Zone  string `json:"zone,omitempty"`
	From  string `json:"from,omitempty"`
	To    string `json:"to,omitempty"`
}

// ZoneDevice is a zone's virtual WLED device.
type ZoneDevice struct {
	Name     string   `json:"name"`
	IP       string   `json:"ip,omitempty"`
	MAC      string   `json:"mac,omitempty"`
	Segments []string `json:"segments"`
}

// Corner is a corner (a node where strips meet or end).
type Corner struct {
	ID    string      `json:"id"`
	Label string      `json:"label,omitempty"`
	At    *[3]float64 `json:"at,omitempty"` // meters; nil when not placed
}

// Travel is a mapping: how an effect travels over the lights.
type Travel struct {
	ID        string   `json:"id"`
	Kind      string   `json:"kind"`
	Summary   string   `json:"summary"`
	Origin    string   `json:"origin,omitempty"`
	Unreached []string `json:"unreached,omitempty"`
	// Saved is true for a travel the library holds (editable).
	Saved bool `json:"saved"`
}

// blob is a reply body and its ETag.
type blob struct {
	body []byte
	tag  string
}

func newBlob(b []byte) blob { return blob{body: b, tag: `"` + version(b) + `"`} }

func version(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:12])
}

// siteData is what one config generation serves.
type siteData struct {
	gen      uint64
	cfg      *config.Config
	site     blob
	geometry blob
	scene    blob
	sceneErr error
}

type siteCache struct {
	mu  sync.Mutex
	cur *siteData
}

// data is the current generation's, built on first ask after a reload.
func (api *API) siteData() *siteData {
	c := &api.sites
	c.mu.Lock()
	defer c.mu.Unlock()
	v := api.app.Current()
	if c.cur != nil && c.cur.gen == v.Gen && c.cur.cfg == v.Config {
		return c.cur
	}
	st := api.buildSite(v)
	d := &siteData{gen: v.Gen, cfg: v.Config}
	geom := encodeGeometry(v)
	d.geometry = newBlob(geom)
	unpinned := append([]byte(nil), geom...)
	clear(unpinned[4:8]) // the version ignores the gen
	st.GeometryVersion = version(unpinned)
	if v.Layout.Scene != nil {
		d.sceneErr = os.ErrNotExist
		if name := v.Layout.SceneGLB; filepath.IsLocal(name) {
			var b []byte
			b, d.sceneErr = os.ReadFile(filepath.Join(v.Config.Dir, name))
			d.scene = newBlob(b)
		}
		if d.sceneErr == nil {
			st.Scene = &SceneInfo{Version: strings.Trim(d.scene.tag, `"`), Layers: []SceneLayer{}}
			styles := v.Config.Settings.Map.Layers
			for _, ly := range v.Layout.Scene.Layers {
				sl := styles[ly.Name]
				st.Scene.Layers = append(st.Scene.Layers, SceneLayer{Name: ly.Name, Kind: ly.Kind, Color: sl.Color, Opacity: sl.Opacity, Visible: sl.Visible})
			}
		}
	}
	b, err := json.Marshal(st)
	if err != nil {
		b, _ = json.Marshal(map[string]string{"error": err.Error()})
	}
	d.site = newBlob(b)
	c.cur = d
	return d
}

func (api *API) buildSite(v app.Snapshot) *Site {
	l := v.Layout
	cfg := v.Config
	st := &Site{Gen: v.Gen, Lights: len(l.Pixels), Controllers: []SiteCtl{}, Strips: []SiteStrip{}, Zones: []SiteZone{},
		Corners: []Corner{}, Effects: []Effect{}, Common: toParams(render.CommonParams), Palettes: palettes(v),
		Travels: travels(v), DefaultTravel: v.Mappings.Default, Practice: api.opts.Practice,
		AutoRotate: cfg.Settings.Map.AutoRotate, Also: cfg.Places.Also, Order: cfg.Places.Order}
	st.Groups = groupsOf(cfg.Places)
	if mv := cfg.Settings.Map.View; mv != nil {
		st.Camera = &Camera{From: mv.From, To: mv.To, Direction: mv.Direction, FOV: mv.FOV}
	}
	for _, c := range l.Controllers {
		ctl := SiteCtl{ID: c.ID, Name: app.RunName(c.ID), Host: c.Config.Host,
			Lights: c.Pixels, Outputs: []SiteOutput{}, Base: c.Base}
		for k, o := range c.Config.Outputs {
			ctl.Outputs = append(ctl.Outputs, SiteOutput{Output: k + 1, Start: o.Start, Count: o.Count})
		}
		if l.Scene != nil {
			if sc := l.Scene.Controllers[c.ID]; sc != nil {
				ctl.At = &[3]float64{sc.Point.X, sc.Point.Y, sc.Point.Z}
			}
		}
		st.Controllers = append(st.Controllers, ctl)
	}
	for i := range l.Strips {
		s := &l.Strips[i]
		name := app.RunName(s.ID)
		n := cfg.Places.Names[layout.AreaRunPrefix+s.ID]
		if n != "" {
			name = n
		}
		out := SiteStrip{ID: s.ID, Name: name, Renamed: n != "", Controller: l.Controllers[s.Controller].ID,
			Lights: s.Count, Length: round(s.Length, 3), Pitch: s.Pitch, Spans: []Span{}, Corners: []string{}}
		for _, sp := range s.Stretches {
			c := l.Controllers[sp.Controller]
			out.Spans = append(out.Spans, Span{Controller: c.ID, First: sp.First, Last: sp.Last, K: sp.K, Light: c.Base + int32(sp.First)})
		}
		for _, n := range s.Path {
			out.Corners = append(out.Corners, l.Corners[n].ID)
		}
		out.Condition, out.Reversed = "working", s.Step < 0
		for _, p := range s.Pixels {
			if l.Pixels[p].Dead {
				out.Dead++
			}
		}
		out.Drawn = len(s.Pixels) > 0 && l.Pixels[s.Pixels[0]].Placed
		if s.Shape != nil && l.Scene != nil {
			if sr := l.Scene.Runs[s.Shape.ID]; sr != nil {
				out.Condition = condition(sr.Status)
			}
		}
		st.Strips = append(st.Strips, out)
	}
	for i := range cfg.Zones {
		z := &cfg.Zones[i]
		out := SiteZone{ID: z.ID, Name: z.ID, Includes: zoneParts(z), Dimmer: z.Dimmer, Travel: z.Mapping}
		area := z.Area
		if area == "" {
			area = z.ID
		}
		out.Spans = [][2]int32{}
		if a, ok := l.Area(area); ok {
			out.Lights = len(a.Pixels)
			out.Spans = spansOf(a.Pixels)
		}
		if z.Device.Name != "" {
			out.Name = z.Device.Name
			d := &ZoneDevice{Name: z.Device.Name, IP: z.Device.IP, MAC: z.Device.MAC, Segments: []string{}}
			for _, s := range z.Segments {
				d.Segments = append(d.Segments, s.Area)
			}
			out.Device = d
		}
		if n := cfg.Places.Names[z.ID]; n != "" {
			out.Name, out.Renamed = n, true
		}
		st.Zones = append(st.Zones, out)
	}
	for _, c := range l.Corners {
		out := Corner{ID: c.ID, Label: c.Label}
		if c.Placed {
			out.At = &[3]float64{round(c.X, 3), round(c.Y, 3), round(c.Z, 3)}
		}
		st.Corners = append(st.Corners, out)
	}
	for _, d := range api.app.Effects.All() {
		if !d.Internal {
			st.Effects = append(st.Effects, toEffect(d))
		}
	}
	return st
}

// condition is a strip's condition from the scene model's status.
func condition(status string) string {
	switch status {
	case "", "working":
		return "working"
	case "repair", "replace":
		return status
	}
	return "not_wired"
}

// spansOf is lights as sorted inclusive ranges.
func spansOf(lights []int32) [][2]int32 {
	ps := slices.Clone(lights)
	slices.Sort(ps)
	out := [][2]int32{}
	for _, p := range ps {
		if n := len(out); n > 0 && p <= out[n-1][1]+1 {
			out[n-1][1] = max(out[n-1][1], p)
			continue
		}
		out = append(out, [2]int32{p, p})
	}
	return out
}

func zoneParts(z *config.Zone) []ZonePart {
	out := []ZonePart{}
	if len(z.Include) == 0 && z.Area != "" && z.Area != z.ID {
		return append(out, ZonePart{Zone: z.Area})
	}
	for _, p := range z.Include {
		zp := ZonePart{Strip: p.Strip, Zone: p.Zone}
		if s, after := p.Start(); s != nil {
			zp.From = nodeOrIndex(s, after)
		}
		if p.To != nil {
			zp.To = nodeOrIndex(p.To, false)
		} else if p.Before != nil {
			zp.To = nodeOrIndex(p.Before, true)
		}
		out = append(out, zp)
	}
	return out
}

// nodeOrIndex is a range end as text: a corner id or a light index, with
// a ">" or "<" mark when it excludes that end.
func nodeOrIndex(n *config.NodeOrIndex, exclusive bool) string {
	s := n.Node
	if n.IsIndex {
		s = strconv.Itoa(n.Index)
	}
	if exclusive {
		s = "(" + s + ")"
	}
	return s
}

func palettes(v app.Snapshot) []Palette {
	list := []Palette{}
	for _, p := range v.Palettes.All() {
		out := Palette{ID: p.ID, Name: p.Name, Wrap: p.Wrap, Interpolate: "linear", Stops: [][]any{}}
		if p.Step {
			out.Interpolate = "step"
		}
		if p.WLED >= 0 {
			id := p.WLED
			out.WLED = &id
		}
		for _, s := range p.Stops {
			out.Stops = append(out.Stops, []any{s.At, s.Color.String()})
		}
		list = append(list, out)
	}
	return list
}

func travels(v app.Snapshot) []Travel {
	list := []Travel{}
	for _, id := range v.Mappings.IDs() {
		m, _ := v.Mappings.Get(id)
		out := Travel{ID: m.ID, Kind: m.Kind, Summary: m.Describe(v.Layout), Saved: v.Config.Travels.Find(m.ID) >= 0}
		if f := m.Flow; f != nil {
			if f.Origin >= 0 && f.Origin < len(v.Layout.Corners) {
				out.Origin = v.Layout.Corners[f.Origin].ID
			}
			out.Unreached = f.Unreached
		}
		list = append(list, out)
	}
	order := v.Config.Travels.Order
	slices.SortStableFunc(list, func(a, b Travel) int { return config.Rank(order, a.ID) - config.Rank(order, b.ID) })
	return list
}

// encodeGeometry is the GSG1 document for v.
func encodeGeometry(v app.Snapshot) []byte {
	l := v.Layout
	b := make([]byte, 0, GeometryHeader+GeometryStride*len(l.Pixels))
	b = append(b, "GSG1"...)
	b = binary.LittleEndian.AppendUint32(b, uint32(v.Gen))
	b = binary.LittleEndian.AppendUint32(b, uint32(len(l.Pixels)))
	b = binary.LittleEndian.AppendUint32(b, uint32(min(len(l.Strips), NoStrip)))
	nan := math.Float32bits(float32(math.NaN()))
	for i := range l.Pixels {
		px := &l.Pixels[i]
		for _, f := range [3]float32{px.X, px.Y, px.Z} {
			bits := math.Float32bits(f)
			if !px.Placed {
				bits = nan
			}
			b = binary.LittleEndian.AppendUint32(b, bits)
		}
		strip := uint16(NoStrip)
		if px.Strip >= 0 && px.Strip < NoStrip {
			strip = uint16(px.Strip)
		}
		var flags uint16
		if px.Dead {
			flags |= FlagDead
		}
		b = binary.LittleEndian.AppendUint16(b, strip)
		b = binary.LittleEndian.AppendUint16(b, flags)
	}
	return b
}

func (api *API) site(w http.ResponseWriter, r *http.Request) error {
	writeVersioned(w, r, "application/json", api.siteData().site)
	return nil
}

func (api *API) geometry(w http.ResponseWriter, r *http.Request) error {
	writeVersioned(w, r, "application/octet-stream", api.siteData().geometry)
	return nil
}

func (api *API) scene(w http.ResponseWriter, r *http.Request) error {
	d := api.siteData()
	if api.app.Current().Layout.Scene == nil {
		return errorf(http.StatusNotFound, "this site has no scene model")
	}
	if d.sceneErr != nil {
		return errorf(http.StatusNotFound, "the scene model can't be read: %v", d.sceneErr)
	}
	writeVersioned(w, r, "model/gltf-binary", d.scene)
	return nil
}

// writeVersioned writes b with its ETag, or 304 when the client has it.
// Clients revalidate every time (no-cache): a generation number starts
// again at 0 when the server restarts.
func writeVersioned(w http.ResponseWriter, r *http.Request, contentType string, b blob) {
	w.Header().Set("ETag", b.tag)
	w.Header().Set("Cache-Control", "no-cache")
	for _, t := range strings.Split(r.Header.Get("If-None-Match"), ",") {
		if t = strings.TrimPrefix(strings.TrimSpace(t), "W/"); t == "*" || t == b.tag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(b.body)))
	_, _ = w.Write(b.body)
}
