// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/httpapi"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// newSiteApp runs one of the example sites on a copy of its data folder.
func newSiteApp(t *testing.T, site string) *app.App {
	t.Helper()
	root := filepath.Join("../../examples", site)
	data := t.TempDir()
	if err := os.CopyFS(data, os.DirFS(filepath.Join(root, "data"))); err != nil {
		t.Fatal(err)
	}
	a, err := app.New(app.Options{ConfigDir: filepath.Join(root, "config"), DataDir: data, Log: slog.New(slog.DiscardHandler), Effects: httpapi.RegisterEffects})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

func siteOf(t *testing.T, a *app.App) *Site {
	t.Helper()
	return site.Build(a.Current(), a.Effects, buildTravels)
}

func siteStrip(s *Site, t *testing.T, id string) Strip {
	t.Helper()
	for _, st := range s.Strips {
		if st.ID == id {
			return st
		}
	}
	t.Fatalf("no strip %s", id)
	return Strip{}
}

func zoneOfSite(s *Site, t *testing.T, id string) Zone {
	t.Helper()
	for _, z := range s.Zones {
		if z.ID == id {
			return z
		}
	}
	t.Fatalf("no zone %s", id)
	return Zone{}
}

func columnPlaces(z Zone) []string {
	var out []string
	for _, c := range z.Columns {
		out = append(out, c.Place)
	}
	return out
}

func ladderPlaces(st Strip) []string {
	var out []string
	for _, r := range st.Ladder {
		out = append(out, r.Place)
	}
	return out
}

func placeByID(s *Site, id string) *Place {
	for i := range s.Places {
		if s.Places[i].ID == id {
			return &s.Places[i]
		}
	}
	return nil
}

// lightsOf is a place's lights, sorted: a named place's spans, or a
// strip's own lights for "run:<id>".
func lightsOf(s *Site, id string) []int32 {
	var out []int32
	if p := placeByID(s, id); p != nil {
		for _, sp := range p.Spans {
			for q := sp[0]; q <= sp[1]; q++ {
				out = append(out, q)
			}
		}
		return out
	}
	for _, st := range s.Strips {
		if "run:"+st.ID == id {
			for _, sp := range st.Spans {
				for q := min(sp[0], sp[1]); q <= max(sp[0], sp[1]); q++ {
					out = append(out, q)
				}
			}
		}
	}
	slices.Sort(out)
	return out
}

// TestStripSpans: a strip over outputs that skip one, and one that goes
// backwards on one controller and on onto another, list their lights as
// spans in strip order.
func TestStripSpans(t *testing.T) {
	cfg := t.TempDir()
	for name, body := range map[string]string{
		"controllers.yaml": `schema: 1
controllers:
  - { id: a, host: 192.0.2.1, outputs: [{ count: 10 }, { count: 10 }, { count: 10 }] }
  - { id: b, host: 192.0.2.2, outputs: [{ count: 10 }] }
`,
		"layout.yaml": `schema: 1
pitch: 1/10 m
strips:
  - { id: hop, controller: a, outputs: [1, 3], path: [h0, h1] }
  - id: span
    outputs: [{ controller: a, output: 2, reverse: true }, { controller: b, output: 1, leds: [0, 4] }]
    path: [h1, s1]
`,
	} {
		if err := os.WriteFile(filepath.Join(cfg, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	a, err := app.New(app.Options{ConfigDir: cfg, DataDir: t.TempDir(), Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	s := siteOf(t, a)
	for _, c := range []struct {
		id          string
		spans       string
		first, last int32
		lights      int
	}{
		{"hop", "[[0 9] [20 29]]", 0, 29, 20},
		{"span", "[[19 10] [30 34]]", 10, 34, 15},
	} {
		st := siteStrip(s, t, c.id)
		if fmt.Sprint(st.Spans) != c.spans || st.First != c.first || st.Last != c.last || st.Lights != c.lights {
			t.Errorf("%s: spans %v, %d..%d, %d lights; want %s, %d..%d, %d", c.id, st.Spans, st.First, st.Last, st.Lights, c.spans, c.first, c.last, c.lights)
		}
	}
	checkShape(t, s)
}

// checkShape holds for every site: each zone's columns cover its strips
// once each, and each ladder starts at the strip, ends at everything and
// grows.
func checkShape(t *testing.T, s *Site) {
	t.Helper()
	for _, z := range s.Zones {
		seen := map[int]string{}
		for _, c := range z.Columns {
			for _, k := range c.Strips {
				if !slices.Contains(z.Strips, k) {
					continue // a column that spans zones
				}
				if other, ok := seen[k]; ok {
					t.Errorf("zone %s: strip %s is in columns %s and %s", z.ID, s.Strips[k].ID, other, c.Place)
				}
				seen[k] = c.Place
			}
		}
		for _, k := range z.Strips {
			if _, ok := seen[k]; !ok {
				t.Errorf("zone %s: strip %s is in no column", z.ID, s.Strips[k].ID)
			}
		}
	}
	for k, st := range s.Strips {
		n := 0
		for _, sp := range st.Spans {
			n += int(max(sp[0]-sp[1], sp[1]-sp[0])) + 1
		}
		if n != st.Lights {
			t.Errorf("strip %s: spans %v hold %d lights, not %d", st.ID, st.Spans, n, st.Lights)
		}
		lad := st.Ladder
		if len(lad) < 2 || !lad[0].Strip || lad[0].Place != st.Place || !lad[len(lad)-1].Everything || lad[len(lad)-1].Place != s.Everything {
			t.Errorf("strip %s: ladder %v", st.ID, ladderPlaces(st))
			continue
		}
		if lad[0].Lights != st.Lights {
			t.Errorf("strip %s: first rung has %d lights, the strip %d", st.ID, lad[0].Lights, st.Lights)
		}
		for i := 1; i < len(lad); i++ {
			if lad[i].Lights <= lad[i-1].Lights {
				t.Errorf("strip %s: rung %s (%d lights) after %s (%d)", st.ID, lad[i].Place, lad[i].Lights, lad[i-1].Place, lad[i-1].Lights)
			}
		}
		if st.Zone != "" && !slices.ContainsFunc(lad, func(r Rung) bool { return r.Zone == st.Zone }) {
			t.Errorf("strip %s: no rung for its zone %s in %v", st.ID, st.Zone, ladderPlaces(st))
		}
		// Each rung holds every light of the one before, and no rung is a
		// place with part of a strip.
		for i, r := range lad {
			for _, id := range append([]string{r.Place}, r.Also...) {
				if p := placeByID(s, id); p != nil && len(p.Partial) > 0 {
					t.Errorf("strip %s: rung %s holds part of strips %v", st.ID, id, p.Partial)
				}
			}
			if i > 0 && !site.Subset(lightsOf(s, lad[i-1].Place), lightsOf(s, r.Place)) {
				t.Errorf("strip %s: rung %s does not hold rung %s", st.ID, r.Place, lad[i-1].Place)
			}
			if n := len(lightsOf(s, r.Place)); n != r.Lights {
				t.Errorf("strip %s: rung %s says %d lights, has %d", st.ID, r.Place, r.Lights, n)
			}
		}
		// Its column is on its ladder, unless the column reaches outside
		// the strip's zone.
		for _, c := range s.Columns {
			if !slices.Contains(c.Strips, k) {
				continue
			}
			inside := st.Zone == "" || site.Subset(lightsOf(s, c.Place), lightsOf(s, zoneOfSite(s, t, st.Zone).Place))
			if inside && !slices.ContainsFunc(lad, func(r Rung) bool {
				return r.Place == c.Place || slices.Contains(r.Also, c.Place)
			}) {
				t.Errorf("strip %s: its column %s is not on its ladder %v", st.ID, c.Place, ladderPlaces(st))
			}
		}
		if st.Controller < 0 || !slices.Contains(s.Controllers[st.Controller].Strips, k) {
			t.Errorf("strip %s: controller %d does not list it", st.ID, st.Controller)
		}
	}
	// Values are within the unions types.gen.ts gives them.
	for _, tr := range s.Travels {
		if !slices.Contains([]string{"flow", "local", "index", "axis", "radial", "route", "plan", "angular"}, tr.Kind) {
			t.Errorf("travel %s has kind %q", tr.ID, tr.Kind)
		}
	}
	if !slices.Contains([]string{"model", "none"}, s.Scene.Kind) {
		t.Errorf("scene kind %q", s.Scene.Kind)
	}
	for _, ly := range s.Scene.Layers {
		if ly.Kind != "lines" && ly.Kind != "surfaces" {
			t.Errorf("scene layer %s has kind %q", ly.Name, ly.Kind)
		}
	}
	// The house's columns hold every strip exactly once.
	once := map[int]int{}
	for _, c := range s.Columns {
		for _, k := range c.Strips {
			once[k]++
		}
	}
	for k, st := range s.Strips {
		if once[k] != 1 {
			t.Errorf("strip %s is in %d of the house's columns", st.ID, once[k])
		}
	}
	if s.Places[0].ID != s.Everything || !s.Places[0].Everything {
		t.Errorf("first place %+v, want everything %s", s.Places[0], s.Everything)
	}
}

// TestSiteFictional is the site with none of the new fields: a bare
// scene model, no cameras, no controller positions, no strip conditions.
func TestSiteFictional(t *testing.T) {
	t.Parallel()
	s := siteOf(t, newSiteApp(t, "fictional"))
	checkShape(t, s)
	if s.Gen != 0 || s.Lights != 1084 || len(s.Strips) != 5 || len(s.Controllers) != 2 || s.Everything != "everything" {
		t.Errorf("gen %d, %d lights, %d strips, %d controllers, everything %q", s.Gen, s.Lights, len(s.Strips), len(s.Controllers), s.Everything)
	}
	sc := s.Scene
	if sc.Kind != "model" || sc.URL != "scene?gen=0" {
		t.Errorf("scene %+v", sc)
	}
	if len(s.Cameras) != 0 {
		t.Errorf("cameras %+v; the config names none", s.Cameras)
	}
	for _, c := range s.Controllers {
		if c.At != nil {
			t.Errorf("controller %s at %+v; nothing records where it is", c.ID, c.At)
		}
	}
	for _, st := range s.Strips {
		if st.Condition != ConditionWorking || !st.Drawn {
			t.Errorf("strip %s: condition %s, drawn %v", st.ID, st.Condition, st.Drawn)
		}
	}
	if got := columnPlaces(zoneOfSite(s, t, "front")); !slices.Equal(got, []string{"shed", "yard", "porch"}) {
		t.Errorf("front's columns %v", got)
	}
	if got := columnPlaces(zoneOfSite(s, t, "porch")); !slices.Equal(got, []string{"porch"}) {
		t.Errorf("porch's columns %v", got)
	}
	// The porch strip is the porch place and the porch zone; everything is
	// the front zone.
	porch := siteStrip(s, t, "porch")
	if porch.Place != "porch" || porch.Zone != "porch" || !slices.Equal(ladderPlaces(porch), []string{"porch", "everything"}) ||
		porch.Ladder[0].Zone != "porch" || porch.Ladder[1].Zone != "front" || porch.Ladder[1].Name != "Everything" {
		t.Errorf("porch %+v", porch)
	}
	eave := siteStrip(s, t, "shed-eave")
	if eave.Place != "run:shed-eave" || eave.Name != "Shed eave" || !slices.Equal(ladderPlaces(eave), []string{"run:shed-eave", "shed", "everything"}) {
		t.Errorf("shed eave %s: ladder %v", eave.Place, ladderPlaces(eave))
	}
	// Places that are part of a strip are places, never columns or rungs.
	for _, p := range s.Places {
		if p.ID == "shed-north" && (!slices.Equal(p.Partial, []int{0}) || !slices.Equal(p.Zones, []string{"front"})) {
			t.Errorf("shed-north %+v", p)
		}
	}
	if s.DefaultTravel == "" || !slices.ContainsFunc(s.Travels, func(tr Travel) bool { return tr.ID == "front-sweep" && tr.Kind != "" }) {
		t.Errorf("travels %+v, default %q", s.Travels, s.DefaultTravel)
	}
	if !slices.ContainsFunc(s.Patterns, func(p Pattern) bool { return p.ID == "solid" && len(p.Settings) > 0 && p.WLED != nil }) ||
		len(s.CommonSettings) == 0 || len(s.Palettes) < 70 {
		t.Errorf("%d patterns, %d common settings, %d palettes", len(s.Patterns), len(s.CommonSettings), len(s.Palettes))
	}
}

// TestSiteLargeColumns checks the columns where places nest, overlap and
// span zones.
func TestSiteLargeColumns(t *testing.T) {
	t.Parallel()
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	checkShape(t, s)
	for zone, want := range map[string][]string{
		// Nested: the eave inside the shed, each gable inside the gables.
		// Overlapping: "loft and ridge" overlaps the loft eave and the
		// gables, so it is not a column.
		"shed": {"shed-eave", "loft-eave", "shed-ridge", "east-gable", "west-gable", "shed-door", "shed-windows"},
		// tower-crown (two rings, the spire and the beacon) overlaps the
		// upper rings: the smaller wins, and the two rings left are a
		// column each.
		"tower": {"lower-rings", "tower-legs", "run:tower-ring-5", "run:tower-ring-6", "tower-crown"},
		// The gates span both fence zones and are a column under each; the
		// north fence spans them too but shares the north gate.
		"west-fence": {"far-west-fence-sections-past-the-cart-gate", "all-gates", "run:west-fence-stretch", "run:fence-w7", "run:fence-w8"},
		"east-fence": {"run:fence-e1", "run:fence-e2", "run:fence-e3", "run:fence-e4", "east-side", "all-gates"},
		// "Under the porch roof" spans the shed (its door) and the porch,
		// and overlaps the posts and hoops: not a column.
		"porch":  {"porch-rail", "porch-steps", "porch-posts", "porch-hoops"},
		"awning": {"awning-west", "run:awning-slat-5", "awning-east"},
	} {
		if got := columnPlaces(zoneOfSite(s, t, zone)); !slices.Equal(got, want) {
			t.Errorf("%s's columns\n got %v\nwant %v", zone, got, want)
		}
	}
	gates := zoneOfSite(s, t, "west-fence").Columns[1]
	if gates.Name != "All gates" || len(gates.Strips) != 3 {
		t.Errorf("gates column %+v", gates)
	}
	for _, p := range s.Places {
		if p.ID == "all-gates" && !slices.Equal(p.Zones, []string{"west-fence", "east-fence"}) {
			t.Errorf("all-gates is in zones %v", p.Zones)
		}
	}
}

// TestSiteLargeLadders checks ladders where places nest, overlap and span
// zones.
func TestSiteLargeLadders(t *testing.T) {
	t.Parallel()
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	for strip, want := range map[string][]string{
		// Nested three deep, then a place that overlaps them.
		"gable-east-south": {"run:gable-east-south", "east-gable", "shed-gables", "loft-and-ridge", "shed", "everything"},
		// The strip is a place of its own. The south face holds it but only
		// part of the eave, so it is no rung; the porch roof spans zones and
		// is left out.
		"shed-door":        {"shed-door", "shed", "everything"},
		"shed-window-east": {"run:shed-window-east", "shed-windows", "shed", "everything"},
		// tower-crown (two rings, the spire, the beacon) overlaps the upper
		// rings and the tower's rings without being in them: they would not
		// widen it, so they are left out.
		"tower-ring-7": {"run:tower-ring-7", "tower-crown", "tower", "everything"},
		// A ring outside tower-crown widens through the rings.
		"tower-ring-5": {"run:tower-ring-5", "upper-rings", "tower-rings", "tower", "everything"},
		// Gates and the north fence span zones: from the arch straight to
		// its zone.
		"north-gate-arch": {"run:north-gate-arch", "west-fence", "everything"},
		// The place "west side" is only part of this strip.
		"west-fence-stretch": {"run:west-fence-stretch", "west-fence", "everything"},
	} {
		if got := ladderPlaces(siteStrip(s, t, strip)); !slices.Equal(got, want) {
			t.Errorf("%s's ladder\n got %v\nwant %v", strip, got, want)
		}
	}
	door := siteStrip(s, t, "shed-door")
	if r := door.Ladder[0]; !r.Strip || r.Name != "Shed door" || r.Zone != "" {
		t.Errorf("door's first rung %+v", r)
	}
	if r := door.Ladder[1]; r.Zone != "shed" || r.Name != "Shed" {
		t.Errorf("door's zone rung %+v", r)
	}
}

func TestSiteLargeConditionsAndScene(t *testing.T) {
	t.Parallel()
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	counts := map[string]int{}
	for _, st := range s.Strips {
		counts[st.Condition]++
	}
	if siteStrip(s, t, "shed-eave-west").Condition != ConditionRepair || siteStrip(s, t, "fence-w2").Condition != ConditionReplace ||
		siteStrip(s, t, "shed-door").Condition != ConditionNotWired || siteStrip(s, t, "fence-w1").Condition != ConditionWorking {
		t.Errorf("conditions %v", counts)
	}
	if counts[ConditionRepair] != 1 || counts[ConditionReplace] != 1 || counts[ConditionNotWired] <= counts[ConditionWorking] {
		t.Errorf("conditions %v: most strips are not wired, one needs repair, one is to be replaced", counts)
	}
	sc := s.Scene
	if sc.Kind != "model" || sc.URL != "scene?gen=0" || len(sc.Layers) == 0 {
		t.Errorf("scene %+v", sc)
	}
	styled := 0
	for _, ly := range sc.Layers {
		if ly.Color != "" {
			styled++
		}
	}
	if styled == 0 {
		t.Errorf("no scene layer carries the config's style: %+v", sc.Layers)
	}
	if len(s.Cameras) != 1 || s.Cameras[0].ID != "home" || len(s.Cameras[0].Direction) != 3 || s.Cameras[0].FOV != 35 {
		t.Errorf("cameras %+v", s.Cameras)
	}
	placed := 0
	for _, c := range s.Controllers {
		if c.At != nil {
			placed++
		}
	}
	if len(s.Controllers) != 10 || placed == 0 {
		t.Errorf("%d controllers, %d placed", len(s.Controllers), placed)
	}
}

// TestSiteControllerOutputs: each controller lists its outputs as ranges of
// its own indices, in WLED's order, end to end over its lights (W2a: what
// the Wiring view says feeds a strip).
func TestSiteControllerOutputs(t *testing.T) {
	t.Parallel()
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	for _, c := range s.Controllers {
		if c.Unassigned {
			continue
		}
		if len(c.Outputs) == 0 {
			t.Errorf("%s lists no outputs", c.ID)
			continue
		}
		next := 0
		for i, o := range c.Outputs {
			if o.Output != i+1 || o.Start != next || o.Count <= 0 {
				t.Errorf("%s output %d is %+v, want number %d from %d", c.ID, i, o, i+1, next)
			}
			next = o.Start + o.Count
		}
		if next != c.Lights {
			t.Errorf("%s: outputs end at %d, its lights are %d", c.ID, next, c.Lights)
		}
	}
	// shed-low's second output is 480 lights from index 720 (controllers.yaml).
	if o := s.Controllers[0].Outputs[1]; s.Controllers[0].ID != "shed-low" || o != (ControllerOutput{Output: 2, Start: 720, Count: 480}) {
		t.Errorf("shed-low output 2 is %+v", o)
	}
}

func TestCondition(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{"": "working", "working": "working", "inop": "not_wired",
		"repair": "repair", "replace": "replace", "planned": "not_wired"} {
		if got := site.Condition(in); got != want {
			t.Errorf("site.Condition(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSiteEndpoint(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional")
	srv := serve(t, a, Options{Files: built})
	res, body := get(t, srv.URL+"/api/ui/v1/site")
	var s Site
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "application/json" || json.Unmarshal([]byte(body), &s) != nil || s.Gen != 0 || len(s.Strips) != 5 {
		t.Fatalf("site: %d %s %.200s", res.StatusCode, res.Header.Get("Content-Type"), body)
	}
	tag := res.Header.Get("ETag")
	if tag == "" || res.Header.Get("Cache-Control") != "no-cache" {
		t.Errorf("caching headers %v", res.Header)
	}
	req, _ := http.NewRequest("GET", srv.URL+"/api/ui/v1/site?gen=0", nil)
	req.Header.Set("If-None-Match", tag)
	if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != http.StatusNotModified {
		t.Errorf("revalidating: %v %v", res, err)
	}
	if res, body := get(t, srv.URL+"/api/ui/v1/site?gen=3"); res.StatusCode != http.StatusConflict || !strings.Contains(body, `"gen_changed"`) {
		t.Errorf("another generation: %d %s", res.StatusCode, body)
	}
	if res, body := get(t, srv.URL+"/api/ui/v1/site?gen=x"); res.StatusCode != http.StatusBadRequest || !strings.Contains(body, `"bad_request"`) {
		t.Errorf("a bad generation: %d %s", res.StatusCode, body)
	}
	if res, err := http.Post(srv.URL+"/api/ui/v1/site", "application/json", nil); err != nil || res.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("POST: %v %v", res, err)
	}
	// A reload makes a new generation; the old one is gone.
	if _, err := a.Reload(); err != nil {
		t.Fatal(err)
	}
	if res, body := get(t, srv.URL+"/api/ui/v1/site?gen=1"); res.StatusCode != http.StatusOK || !strings.Contains(body, `"gen":1,`) ||
		!strings.Contains(body, `"url":"scene?gen=1"`) {
		t.Errorf("after a reload: %d %.200s", res.StatusCode, body)
	}
	if res, _ := get(t, srv.URL+"/api/ui/v1/site?gen=0"); res.StatusCode != http.StatusConflict {
		t.Errorf("the old generation after a reload: %d", res.StatusCode)
	}
}

// TestSiteIsJSONOfTheTypes checks that what is sent decodes into the
// types, field for field: nothing is sent that the types do not name.
func TestSiteIsJSONOfTheTypes(t *testing.T) {
	t.Parallel()
	for _, site := range []string{"fictional", "fictional-large"} {
		s := siteOf(t, newSiteApp(t, site))
		b, err := json.Marshal(s)
		if err != nil {
			t.Fatal(err)
		}
		dec := json.NewDecoder(strings.NewReader(string(b)))
		dec.DisallowUnknownFields()
		var back Site
		if err := dec.Decode(&back); err != nil {
			t.Errorf("%s: %v", site, err)
		}
		// The only null is a controller's unrecorded position.
		rest := strings.ReplaceAll(string(b), `"at":null`, "")
		if i := strings.Index(rest, ":null"); i >= 0 {
			t.Errorf("%s: a null: …%s…", site, rest[max(0, i-60):i+5])
		}
	}
}

// TestPlacePartOfAStrip is "west side", the first part of the long fence
// stretch (up to a post along it): a place, with exactly its lights, but
// never a column or a rung, and the geometry still puts its lights on the
// whole strip.
func TestPlacePartOfAStrip(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	s := siteOf(t, a)
	stretch := siteStrip(s, t, "west-fence-stretch")
	k := slices.IndexFunc(s.Strips, func(st Strip) bool { return st.ID == "west-fence-stretch" })
	var side Place
	for _, p := range s.Places {
		if p.ID == "west-side" {
			side = p
		}
	}
	area, _ := a.Current().Layout.Area("west-side")
	if side.ID == "" || !slices.Equal(side.Strips, []int{k}) || !slices.Equal(side.Partial, []int{k}) ||
		side.Lights != len(area.Pixels) || side.Lights == 0 || side.Lights >= stretch.Lights ||
		!slices.Equal(side.Zones, []string{"west-fence"}) || side.Zone != "" {
		t.Fatalf("west-side %+v (the strip has %d lights)", side, stretch.Lights)
	}
	// Its spans are its lights exactly, inside the strip's.
	var ids []int32
	for _, sp := range side.Spans {
		for p := sp[0]; p <= sp[1]; p++ {
			ids = append(ids, p)
		}
	}
	if !slices.Equal(ids, area.Pixels) {
		t.Errorf("spans %v are not the place's %d lights", side.Spans, len(area.Pixels))
	}
	if ids[0] < stretch.First || ids[len(ids)-1] > stretch.Last {
		t.Errorf("spans %v outside the strip %d..%d", side.Spans, stretch.First, stretch.Last)
	}
	// Not a column, not a rung: the strip is its own column, and its
	// ladder goes from the whole strip to its zone.
	for _, z := range s.Zones {
		if slices.Contains(columnPlaces(z), "west-side") {
			t.Errorf("west-side is a column of %s", z.ID)
		}
	}
	if !slices.Contains(columnPlaces(zoneOfSite(s, t, "west-fence")), "run:west-fence-stretch") {
		t.Errorf("the stretch is not its own column")
	}
	for _, st := range s.Strips {
		for _, r := range st.Ladder {
			if r.Place == "west-side" || slices.Contains(r.Also, "west-side") {
				t.Errorf("west-side is on %s's ladder", st.ID)
			}
		}
	}
	// The geometry puts every one of its lights on the strip.
	_, _, _, lights := readGeometry(t, (&genCache{}).get(a).geometry.body)
	for _, p := range area.Pixels {
		if lights[p].strip != uint16(k) {
			t.Fatalf("light %d of west-side is on strip %d, want %d", p, lights[p].strip, k)
		}
	}
	// Every place's spans add up to its lights, on both sites.
	for _, site := range []*Site{s, siteOf(t, newSiteApp(t, "fictional"))} {
		for _, p := range site.Places {
			n := 0
			for i, sp := range p.Spans {
				if sp[1] < sp[0] || i > 0 && sp[0] <= p.Spans[i-1][1]+1 {
					t.Errorf("%s: spans %v not sorted and apart", p.ID, p.Spans)
				}
				n += int(sp[1]-sp[0]) + 1
			}
			if n != p.Lights {
				t.Errorf("%s: spans hold %d lights, the place %d", p.ID, n, p.Lights)
			}
		}
	}
}

// TestPlaceWithWholeStripsAndPartOfAnother is "shed south face": the
// door and a window whole, and part of the eave. It is a place, but no
// rung (a rung's lights are whole strips) and no column.
func TestPlaceWithWholeStripsAndPartOfAnother(t *testing.T) {
	t.Parallel()
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	face := placeByID(s, "shed-south-face")
	eave := slices.IndexFunc(s.Strips, func(st Strip) bool { return st.ID == "shed-eave-south" })
	if face == nil || len(face.Strips) != 3 || !slices.Equal(face.Partial, []int{eave}) {
		t.Fatalf("shed-south-face %+v", face)
	}
	for _, st := range s.Strips {
		for _, r := range st.Ladder {
			if r.Place == face.ID || slices.Contains(r.Also, face.ID) {
				t.Errorf("shed-south-face is a rung of %s: %v", st.ID, ladderPlaces(st))
			}
		}
	}
	for _, c := range s.Columns {
		if c.Place == face.ID {
			t.Errorf("shed-south-face is a column")
		}
	}
}

// fictionalWithZones runs the flat site with its zones replaced by zones
// (YAML for areas.yaml's zones: list, "[]" for none).
func fictionalWithZones(t *testing.T, zones string) *Site { return fictionalWith(t, "", zones) }

// fictionalWith runs the flat site with more areas (YAML list items) and
// its zones replaced by zones.
func fictionalWith(t *testing.T, areas, zones string) *Site {
	t.Helper()
	return fictionalWithPlaces(t, areas, zones, "")
}

// fictionalWithPlaces is fictionalWith with library.yaml's places in its data dir
// (names given in the app) when places is not empty.
func fictionalWithPlaces(t *testing.T, areas, zones, places string) *Site {
	t.Helper()
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS("../../examples/fictional/config")); err != nil {
		t.Fatal(err)
	}
	file, err := os.ReadFile(filepath.Join(cfg, "areas.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	head, _, ok := strings.Cut(string(file), "\nzones:")
	if !ok {
		t.Fatal("areas.yaml has no zones")
	}
	if err := os.WriteFile(filepath.Join(cfg, "areas.yaml"), []byte(head+"\n"+areas+"\nzones: "+zones+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	data := t.TempDir()
	if err := os.CopyFS(data, os.DirFS("../../examples/fictional/data")); err != nil {
		t.Fatal(err)
	}
	if places != "" {
		if err := config.WriteSection(data, config.LibPlaces, []byte(places)); err != nil {
			t.Fatal(err)
		}
	}
	a, err := app.New(app.Options{ConfigDir: cfg, DataDir: data, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	s := siteOf(t, a)
	checkShape(t, s)
	return s
}

// TestARungIsANamedPlaceByItsIdentity (FX3a review 1, S3): a strip's
// first rung says whether a named place gives it its name (Named), by the
// place's identity, never by its name. A place made of exactly the shed's
// eave, named in the app as the strip is named, is a named place; the
// tower, with no place of its own lights, has its own rung unnamed.
func TestARungIsANamedPlaceByItsIdentity(t *testing.T) {
	t.Parallel()
	s := fictionalWithPlaces(t, `  - id: eave-only
    include: [shed-eave]`, `[{ id: front, area: everything }]`, "schema: 1\nnames:\n  eave-only: Shed eave\n")
	for _, tc := range []struct {
		strip, place, name string
		named              bool
	}{
		{"shed-eave", "eave-only", "Shed eave", true},
		{"fence-east", "run:fence-east", "Fence east", false},
	} {
		st := siteStrip(s, t, tc.strip)
		r := st.Ladder[0]
		if tc.named && r.Name != st.Name {
			t.Errorf("%s: the place is named %q and the strip %q: the case needs them alike", tc.strip, r.Name, st.Name)
		}
		if !r.Strip || r.Place != tc.place || r.Name != tc.name || r.Named != tc.named {
			t.Errorf("%s (named %q): first rung %+v, want place %s named %q, Named %v", tc.strip, st.Name, r, tc.place, tc.name, tc.named)
		}
	}
}

// TestStripsInNoZone: strips outside every zone still have columns, in
// the house's list, and ladders.
func TestStripsInNoZone(t *testing.T) {
	t.Parallel()
	houseColumns := func(s *Site) []string {
		var out []string
		for _, c := range s.Columns {
			out = append(out, c.Place)
		}
		return out
	}
	none := fictionalWithZones(t, "[]")
	if len(none.Zones) != 0 || !slices.Equal(houseColumns(none), []string{"shed", "yard", "porch"}) {
		t.Errorf("no zones: zones %v, columns %v", none.Zones, houseColumns(none))
	}
	if eave := siteStrip(none, t, "shed-eave"); eave.Zone != "" || !slices.Equal(ladderPlaces(eave), []string{"run:shed-eave", "shed", "everything"}) {
		t.Errorf("no zones: eave in zone %q, ladder %v", eave.Zone, ladderPlaces(eave))
	}
	porchOnly := fictionalWithZones(t, `[{ id: porch, area: porch }]`)
	if !slices.Equal(houseColumns(porchOnly), []string{"shed", "yard", "porch"}) ||
		!slices.Equal(columnPlaces(zoneOfSite(porchOnly, t, "porch")), []string{"porch"}) {
		t.Errorf("porch zone only: columns %v, porch's %v", houseColumns(porchOnly), columnPlaces(zoneOfSite(porchOnly, t, "porch")))
	}
}

// TestUnassignedController: a config's stand-in for strips no controller
// feeds is marked, and named without its prefix.
func TestUnassignedController(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS("../../examples/fictional/config")); err != nil {
		t.Fatal(err)
	}
	for name, edits := range map[string][2]string{
		"controllers.yaml": {"  - id: yard", "  - id: unassigned-coop"},
		"layout.yaml":      {"controller: yard", "controller: unassigned-coop"},
	} {
		b, err := os.ReadFile(filepath.Join(cfg, name))
		if err != nil || !strings.Contains(string(b), edits[0]) {
			t.Fatalf("%s: %v", name, err)
		}
		if err := os.WriteFile(filepath.Join(cfg, name), []byte(strings.ReplaceAll(string(b), edits[0], edits[1])), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	a, err := app.New(app.Options{ConfigDir: cfg, DataDir: t.TempDir(), Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	s := siteOf(t, a)
	got := map[string]bool{}
	for _, c := range s.Controllers {
		got[c.Name] = c.Unassigned
	}
	if len(got) != 2 || got["Shed"] || !got["Coop"] {
		t.Errorf("controllers %+v", s.Controllers)
	}
	for _, st := range s.Strips {
		if st.Unassigned {
			t.Errorf("strip %s marked unassigned; only its controller is", st.ID)
		}
	}
}

// TestLadderGoesThroughItsColumn is a place that overlaps a strip's
// column without lying inside it or holding it: "tower and east" holds
// the east fence and is smaller than the fences' column, but the ladder
// goes through the column and leaves it out.
func TestLadderGoesThroughItsColumn(t *testing.T) {
	t.Parallel()
	s := fictionalWith(t, `  - id: tower-only
    include: [tower]
  - id: tower-and-east
    include: [tower, fence-east]
  - id: fences
    include: [fence-west, fence-east]`, `[{ id: front, area: everything }]`)
	// "tower only" is now the smallest place for the tower, so the eave
	// is a column of its own.
	if got := columnPlaces(zoneOfSite(s, t, "front")); !slices.Equal(got, []string{"run:shed-eave", "tower-only", "yard", "porch"}) {
		t.Errorf("columns %v", got)
	}
	east := siteStrip(s, t, "fence-east")
	if got := ladderPlaces(east); !slices.Equal(got, []string{"run:fence-east", "yard", "everything"}) || !slices.Equal(east.Ladder[1].Also, []string{"fences"}) {
		t.Errorf("east fence's ladder %v, also %v", got, east.Ladder[1].Also)
	}
	// The tower's column is the tower itself, so nothing constrains its
	// ladder: "tower and east" holds it, and the shed doesn't hold that.
	if got := ladderPlaces(siteStrip(s, t, "tower")); !slices.Equal(got, []string{"tower-only", "tower-and-east", "everything"}) {
		t.Errorf("tower's ladder %v", got)
	}
}

// TestZoneInsideAZone: a zone that holds the strip's zone is a rung of its
// ladder, between the zone and everything.
func TestZoneInsideAZone(t *testing.T) {
	t.Parallel()
	s := fictionalWith(t, `  - id: grounds
    include: [{ area: yard }, { area: porch }]`, `[{ id: front, area: everything }, { id: porch, area: porch }, { id: grounds, area: grounds }]`)
	porch := siteStrip(s, t, "porch")
	if got := ladderPlaces(porch); !slices.Equal(got, []string{"porch", "grounds", "everything"}) ||
		porch.Ladder[0].Zone != "porch" || porch.Ladder[1].Zone != "grounds" || porch.Ladder[2].Zone != "front" {
		t.Errorf("porch's ladder %v (%+v)", got, porch.Ladder)
	}
}

// TestCommonSettingsCarryTheSiteFade holds FX1's D1 for the fades: a look
// with no fade of its own takes the site's, and the site document says so
// as the setting's default, so no screen shows a blank fade as zero or as
// words of its own.
func TestCommonSettingsCarryTheSiteFade(t *testing.T) {
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	want := map[string]any{"fade_in": "300 ms", "fade_out": "500 ms", "mapping": ""}
	for _, c := range s.CommonSettings {
		if w, ok := want[c.Name]; ok && c.Default != w {
			t.Errorf("%s: default %#v, want %#v", c.Name, c.Default, w)
		}
	}
}

// TestAPlaceCarriesItsOtherNames holds FX1's D19: the other names a place
// is given in library.yaml's places are in the site document, for a search to find
// it by; a place given none has none.
func TestAPlaceCarriesItsOtherNames(t *testing.T) {
	s := siteOf(t, newSiteApp(t, "fictional-large"))
	for id, want := range map[string][]string{"porch": {"Doorstep", "Veranda"}, "shed": {"Barn", "Garden shed"}, "porch-rail": nil} {
		i := slices.IndexFunc(s.Places, func(p Place) bool { return p.ID == id })
		if i < 0 {
			t.Fatalf("no place %s", id)
		}
		if got := s.Places[i].Also; !slices.Equal(got, want) {
			t.Errorf("%s: also %v, want %v", id, got, want)
		}
	}
}

// TestZoneWrappingAWrapper: a zone may wrap a zone that itself wraps an
// area (house → front → everything); the layout and the site document
// both follow the chain to everything's lights.
func TestZoneWrappingAWrapper(t *testing.T) {
	t.Parallel()
	s := fictionalWithZones(t, `[{ id: house, area: front }, { id: front, area: everything }, { id: porch, area: porch }]`)
	house, front := zoneOfSite(s, t, "house"), zoneOfSite(s, t, "front")
	if house.Place != "everything" || front.Place != "everything" {
		t.Errorf("house %+v, front %+v: both should show everything", house, front)
	}
}
