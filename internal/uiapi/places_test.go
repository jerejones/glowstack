// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
)

// place is the site document's place id.
func sitePlace(s *Site, t *testing.T, id string) Place {
	t.Helper()
	for _, p := range s.Places {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("no place %s", id)
	return Place{}
}

// site is the site document as the API serves it now.
func (r *rig) site() *Site {
	r.t.Helper()
	var s Site
	if code := r.do("GET", r.url+APIPath+"site", nil, &s); code != 200 {
		r.t.Fatalf("GET site: %d", code)
	}
	return &s
}

// lookOn is the house topic's look id.
func (r *rig) lookOn(id string) HouseLook {
	r.t.Helper()
	for _, l := range r.uiOf().house().Looks {
		if l.ID == id {
			return l
		}
	}
	r.t.Fatalf("look %s is not on", id)
	return HouseLook{}
}

// segments are a zone's WLED device's segments as Home Assistant reads
// them: names, starts and stops.
func (r *rig) segments(zone string) any {
	r.t.Helper()
	var st struct {
		Seg []struct {
			ID    int    `json:"id"`
			Name  string `json:"n"`
			Start int    `json:"start"`
			Stop  int    `json:"stop"`
		} `json:"seg"`
	}
	r.do("GET", "http://"+r.wled[zone]+"/json/state", nil, &st)
	var info struct {
		Name string `json:"name"`
	}
	r.do("GET", "http://"+r.wled[zone]+"/json/info", nil, &info)
	return []any{info.Name, st.Seg}
}

// withoutGen is a site document with its generation cleared, to compare
// two across a reload.
func withoutGen(s *Site) string {
	c := *s
	c.Gen = 0
	c.Scene.URL = ""
	c.Scene.Plans = nil
	b, _ := json.Marshal(c)
	return string(b)
}

// A renamed place shows everywhere at once: the site document (its
// place, its column, a strip's ladder), the house topic and the history's
// sentences; a zone's name in the dimmers. The WLED devices keep their
// names and segments, and the lights do not change. Undo and "Use the
// config's name" each put the document back exactly as it was.
func TestARenamedPlaceShowsEverywhere(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{wled: true})
	id := r.push("yard", "#ff0000")
	before := r.site()
	segs := map[string]any{"front": r.segments("front"), "porch": r.segments("porch")}
	stack := r.a.Stack.List()
	sc := r.screen("Hall phone")

	rep := sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Back garden"}).must(t)
	if rep.Text != "Hall phone renamed Yard to Back garden" || *rep.Undo != "Rename Back garden back to Yard" {
		t.Errorf("reply %+v", rep)
	}
	s := r.site()
	if p := sitePlace(s, t, "yard"); p.Name != "Back garden" || !p.Renamed || p.ConfigName != "Yard" {
		t.Errorf("place %+v", p)
	}
	if got := zoneOfSite(s, t, "front").Columns[1]; got.Place != "yard" || got.Name != "Back garden" {
		t.Errorf("column %+v", got)
	}
	rung := siteStrip(s, t, "fence-west").Ladder[1]
	if rung.Place != "yard" || rung.Name != "Back garden" {
		t.Errorf("rung %+v", rung)
	}
	if l := r.lookOn(id); l.Place.Name != "Back garden" || l.Place.Targets[0].Name != "Back garden" {
		t.Errorf("house %+v", l.Place)
	}
	h := r.history()
	if last := h[len(h)-1]; last.Text != "Hall phone renamed Yard to Back garden" || last.What != "place" {
		t.Errorf("history %+v", last)
	}
	// A zone's name, in the dimmers and the document.
	sc.do("place.rename", "r2", map[string]any{"place": "porch", "name": "Veranda"}).must(t)
	if z := zoneOfSite(r.site(), t, "porch"); z.Name != "Veranda" {
		t.Errorf("zone %+v", z)
	}
	found := false
	for _, z := range r.uiOf().dimmers().Zones {
		found = found || z.Zone == "porch" && z.Name == "Veranda"
	}
	if !found {
		t.Errorf("dimmers %+v", r.uiOf().dimmers().Zones)
	}
	// Nothing else moved: the devices and the stack.
	for zone, want := range segs {
		if got := r.segments(zone); !reflect.DeepEqual(got, want) {
			t.Errorf("%s's device changed: %v, was %v", zone, got, want)
		}
	}
	if now := r.a.Stack.List(); len(now) != len(stack) || now[0].ID != stack[0].ID || now[0].Target != stack[0].Target {
		t.Errorf("the stack changed: %+v", now)
	}

	// Refused: another's name whatever the capitals, Everything's, too long,
	// and renaming Everything. Its own name in other capitals is fine.
	sc.do("place.rename", "r3", map[string]any{"place": "shed", "name": "back GARDEN"}).refused(t, "name_taken")
	sc.do("place.rename", "r4", map[string]any{"place": "shed", "name": "everything"}).refused(t, "name_taken")
	sc.do("place.rename", "r5", map[string]any{"place": "shed", "name": strings.Repeat("x", 41)}).refused(t, "bad_name")
	sc.do("place.rename", "r6", map[string]any{"place": "everything", "name": "All of it"}).refused(t, "not_renamed")
	sc.do("place.rename", "r7", map[string]any{"place": "yard", "name": "back garden"}).must(t)
	// Strips may share a name, and are numbered.
	sc.do("place.rename", "r8", map[string]any{"place": "run:fence-west", "name": "Fence"}).must(t)
	sc.do("place.rename", "r9", map[string]any{"place": "run:fence-east", "name": "Fence"}).must(t)
	if a, b := siteStrip(r.site(), t, "fence-west").Name, siteStrip(r.site(), t, "fence-east").Name; a != "Fence 1" || b != "Fence 2" {
		t.Errorf("strips %q %q", a, b)
	}

	// Undo, step by step, puts it all back.
	for i := 0; i < 5; i++ {
		sc.do("undo", "u"+string(rune('0'+i)), nil).must(t)
	}
	if got := withoutGen(r.site()); got != withoutGen(before) {
		t.Errorf("after undo the document is not as it was:\n%s\n%s", got, withoutGen(before))
	}
	// "Use the config's name" too.
	sc.do("place.rename", "r10", map[string]any{"place": "yard", "name": "Back garden"}).must(t)
	sc.do("place.rename", "r11", map[string]any{"place": "yard", "name": ""}).must(t)
	if got := withoutGen(r.site()); got != withoutGen(before) {
		t.Errorf("with the config's name again the document is not as it was")
	}
	sc.do("place.rename", "r12", map[string]any{"place": "yard", "name": ""}).refused(t, "not_renamed")
	// Its config name typed in is its config name again, not a rename.
	sc.do("place.rename", "r13", map[string]any{"place": "yard", "name": "Back garden"}).must(t)
	sc.do("place.rename", "r14", map[string]any{"place": "yard", "name": "Yard"}).must(t)
	if p := sitePlace(r.site(), t, "yard"); p.Renamed {
		t.Errorf("renamed to its config name: %+v", p)
	}
}

// A group is a place everywhere: the document lists it, a look goes on
// it, and the sentence names it. Changing or deleting it changes no
// lights: a look that is on keeps its places. The three refusals.
func TestGroups(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	sc.do("place.group", "g0", map[string]any{"name": "Entrance", "places": []string{"shed"}}).refused(t, "too_few")
	sc.do("place.group", "g1", map[string]any{"name": "All", "places": []string{"shed", "yard", "porch"}}).refused(t, "already_a_place")
	sc.do("place.group", "g2", map[string]any{"name": "shed", "places": []string{"yard", "porch"}}).refused(t, "name_taken")
	sc.do("place.group", "g3", map[string]any{"name": "Entrance", "places": []string{"yard", "no-such"}}).refused(t, "bad_place")
	rep := sc.do("place.group", "g4", map[string]any{"name": "Entrance", "places": []string{"shed", "porch"}}).must(t)
	gid := rep.IDs[0]
	if gid != "group:entrance" || rep.Text != "Hall phone made the group Entrance: Shed, Porch" {
		t.Errorf("reply %+v", rep)
	}
	s := r.site()
	if len(s.Groups) != 1 || s.Groups[0].ID != gid || !slices.Equal(s.Groups[0].Places, []string{"shed", "porch"}) || s.Groups[0].Config {
		t.Errorf("groups %+v", s.Groups)
	}
	if g := s.Groups[0]; g.Lights != sitePlace(s, t, "shed").Lights+sitePlace(s, t, "porch").Lights || g.Name != "Entrance" || len(g.Spans) == 0 {
		t.Errorf("group %+v", g)
	}
	for _, c := range s.Columns {
		if c.Place == gid {
			t.Errorf("a group is a column")
		}
	}
	// A look on the group is on its places, named for the group.
	on := sc.do("quick_light", "q1", map[string]any{"place": gid, "color": "white"}).must(t)
	l := r.lookOn(on.IDs[0])
	if l.Place.Name != "Entrance" || len(l.Place.Targets) != 2 || l.Place.Targets[0].ID != "shed" || l.Place.Targets[1].ID != "porch" {
		t.Errorf("look on the group %+v", l.Place)
	}
	if h := r.history(); !strings.HasSuffix(h[len(h)-1].Text, "put White on Entrance") {
		t.Errorf("history %q", h[len(h)-1].Text)
	}
	// The group changes: the look keeps its places, now said as them.
	sc.do("place.group", "g5", map[string]any{"place": gid, "places": []string{"shed", "yard"}}).must(t)
	l = r.lookOn(on.IDs[0])
	if l.Place.Name != "Shed and Porch" || len(l.Place.Targets) != 2 || l.Place.Targets[1].ID != "porch" {
		t.Errorf("after the change %+v", l.Place)
	}
	// Deleted: the look keeps its places; undo brings the group back.
	sc.do("place.ungroup", "g6", map[string]any{"place": gid}).must(t)
	if len(r.site().Groups) != 0 || r.lookOn(on.IDs[0]).Place.Name != "Shed and Porch" {
		t.Errorf("after delete: %+v", r.site().Groups)
	}
	sc.do("undo", "u1", nil).must(t)
	if g := r.site().Groups; len(g) != 1 || !slices.Equal(g[0].Places, []string{"shed", "yard"}) {
		t.Errorf("after undo: %+v", g)
	}
	// "Take it off, just here" on the group takes it off the group's places.
	sc.do("look.take_off", "t1", map[string]any{"look": on.IDs[0], "place": gid}).must(t)
	if l := r.lookOn(on.IDs[0]); l.Place.Name != "Porch" {
		t.Errorf("after taking it off the group: %+v", l.Place)
	}
}

// A place from the config files that is exactly several columns is a
// group from the config: listed with its columns, renamed, never changed
// or deleted here.
func TestAGroupFromTheConfig(t *testing.T) {
	t.Parallel()
	s := fictionalWith(t, `  - id: out-back
    include: [{ area: yard }, { area: porch }]`, `[{ id: front, area: everything }]`)
	var g *Group
	for i := range s.Groups {
		if s.Groups[i].ID == "out-back" {
			g = &s.Groups[i]
		}
	}
	if g == nil || !g.Config || !slices.Equal(g.Places, []string{"yard", "porch"}) {
		t.Fatalf("groups %+v", s.Groups)
	}
	for _, c := range s.Columns {
		if c.Place == "out-back" {
			t.Errorf("a config group is a column")
		}
	}
}

// The order: zones among zones, a place among its zone's places, groups
// among groups. It is the columns', the places' and the dimmers' order.
// A place cannot move among another kind.
func TestPlacesMove(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	sc.do("place.move", "m1", map[string]any{"place": "porch", "before": "everything"}).must(t)
	if z := r.site().Zones; z[0].ID != "porch" || z[1].ID != "front" {
		t.Errorf("zones %v %v", z[0].ID, z[1].ID)
	}
	if d := r.uiOf().dimmers().Zones; d[0].Zone != "porch" {
		t.Errorf("dimmers %+v", d)
	}
	sc.do("place.move", "m2", map[string]any{"place": "yard", "before": "shed"}).must(t)
	s := r.site()
	if got := columnPlaces(zoneOfSite(s, t, "front")); !slices.Equal(got, []string{"yard", "shed", "porch"}) {
		t.Errorf("columns %v", got)
	}
	var places []string
	for _, p := range s.Places {
		places = append(places, p.ID)
	}
	if places[0] != "everything" || slices.Index(places, "yard") > slices.Index(places, "shed") {
		t.Errorf("places %v", places)
	}
	sc.do("place.move", "m3", map[string]any{"place": "yard", "before": "porch"}).refused(t, "not_moved")
	sc.do("place.move", "m4", map[string]any{"place": "run:fence-west", "before": ""}).refused(t, "not_moved")
	sc.do("place.move", "m5", map[string]any{"place": "shed-north", "before": ""}).refused(t, "not_moved")
	sc.do("undo", "u1", nil).must(t)
	if got := columnPlaces(zoneOfSite(r.site(), t, "front")); !slices.Equal(got, []string{"shed", "yard", "porch"}) {
		t.Errorf("after undo %v", got)
	}
}

// The overlay's columns (edited by hand) are taken first when they keep
// what the document promises, and an id that can't be a column is left to
// the rule.
func TestOverlayColumns(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS("../../examples/fictional/config")); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(cfg, "areas.yaml"))
	head, tail, _ := strings.Cut(string(b), "\nzones:")
	head += "\n  - id: shed-and-yard\n    include: [{ area: shed }, { area: yard }]\n"
	os.WriteFile(filepath.Join(cfg, "areas.yaml"), []byte(head+"\nzones:"+tail), 0o644)
	data := t.TempDir()
	os.WriteFile(filepath.Join(data, config.PlacesFileName), []byte("schema: 1\ncolumns: [shed-and-yard, shed-north, everything, no-such]\n"), 0o644)
	a, err := app.New(app.Options{ConfigDir: cfg, DataDir: data, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	s := siteOf(t, a)
	if got := columnPlaces(zoneOfSite(s, t, "front")); !slices.Equal(got, []string{"shed-and-yard", "porch"}) {
		t.Errorf("columns %v", got)
	}
	for _, st := range s.Strips {
		if st.Zone == "front" && st.ID != "porch" && !slices.Contains(ladderPlaces(st), "shed-and-yard") {
			t.Errorf("%s's ladder %v does not go through its column", st.ID, ladderPlaces(st))
		}
	}
}

// A config with no overlay loads unchanged: examples/fictional has none,
// and its document is the same with an empty places.yaml.
func TestNoOverlayLoadsUnchanged(t *testing.T) {
	t.Parallel()
	load := func(empty bool) *app.App {
		data := t.TempDir()
		copyTree(t, "../../examples/fictional/data", data)
		if empty {
			os.WriteFile(filepath.Join(data, config.PlacesFileName), []byte("schema: 1\n"), 0o644)
		}
		a, err := app.New(app.Options{ConfigDir: "../../examples/fictional/config", DataDir: data, Log: slog.New(slog.DiscardHandler)})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = a.Close() })
		return a
	}
	plain, a := load(false), load(true)
	if !plain.Config.Places.IsZero() {
		t.Fatalf("examples/fictional has an overlay: %+v", plain.Config.Places)
	}
	if got, want := withoutGen(siteOf(t, a)), withoutGen(siteOf(t, plain)); got != want {
		t.Errorf("an empty overlay changed the document")
	}
	s := siteOf(t, plain)
	if len(s.Groups) != 0 {
		t.Errorf("groups %+v", s.Groups)
	}
	for _, p := range s.Places {
		if p.Renamed {
			t.Errorf("place %+v", p)
		}
	}
}

// The large site's overlay (generated): a group made in the app, listed
// and usable as a place.
func TestLargeSiteOverlay(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional-large/data", data)
	a, err := app.New(app.Options{ConfigDir: "../../examples/fictional-large/config", DataDir: data, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	s := siteOf(t, a)
	if len(s.Groups) == 0 || s.Groups[0].ID != "group:way-in" || s.Groups[0].Name != "Way in" || s.Groups[0].Config {
		t.Fatalf("groups %+v", s.Groups)
	}
	if g := s.Groups[0]; g.Lights != sitePlace(s, t, "porch-steps").Lights+sitePlace(s, t, "awning-west").Lights {
		t.Errorf("the group %+v", g)
	}
}
