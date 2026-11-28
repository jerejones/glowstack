// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/output"
)

// WP12 review 1: one test per finding, each through the commands as a
// screen sends them.

// placesFile is places.yaml in the rig's data folder.
func (r *rig) placesFile() string { return r.dataFile("places.yaml") }

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(b)
}

// M1: a places.yaml that does not load is never written over: the command
// is refused, says why, and the owner's bytes stay as they were.
func TestPlacesFileThatDoesNotLoadIsNotWrittenOver(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	broken := "schema: 1\nnames: [unfinished owner edit\n"
	if err := os.WriteFile(r.placesFile(), []byte(broken), 0o644); err != nil {
		t.Fatal(err)
	}
	a := sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Back garden"})
	if a.status == 200 || readFile(t, r.placesFile()) != broken {
		t.Fatalf("%d %s; the file is now:\n%s", a.status, a.raw, readFile(t, r.placesFile()))
	}
	if !strings.Contains(a.err.Text, "places.yaml") {
		t.Errorf("the refusal doesn't say which file: %+v", a.err)
	}
	// Loaded that way it is a warning, never a failed start, and still
	// not written over.
	r2 := newRig(t, rigOptions{data: r.data})
	if a := r2.screen("Phone").do("place.rename", "r2", map[string]any{"place": "yard", "name": "Back garden"}); a.status == 200 || a.err.Code != "places_unreadable" {
		t.Errorf("after a start with it: %d %s", a.status, a.raw)
	}
	if readFile(t, r.placesFile()) != broken {
		t.Errorf("written over after a start")
	}
}

// M1: a places.yaml the owner changed on disk since it was read is never
// written over: not by a command, not by undo. After a reload the edit is
// read and kept.
func TestPlacesFileChangedOnDiskIsNotWrittenOver(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	sc.do("place.rename", "r1", map[string]any{"place": "yard", "name": "Back garden"}).must(t)
	edited := readFile(t, r.placesFile()) + "columns: [shed]\n"
	if err := os.WriteFile(r.placesFile(), []byte(edited), 0o644); err != nil {
		t.Fatal(err)
	}
	sc.do("place.rename", "r2", map[string]any{"place": "shed", "name": "Barn"}).refused(t, "places_changed")
	sc.do("undo", "u1", nil).refused(t, "places_changed")
	if got := readFile(t, r.placesFile()); got != edited {
		t.Fatalf("the owner's edit was written over:\n%s", got)
	}
	if code := r.do("POST", r.url+"/api/v1/reload", nil, nil); code != 200 {
		t.Fatalf("reload: %d", code)
	}
	sc.do("place.rename", "r3", map[string]any{"place": "shed", "name": "Barn"}).must(t)
	if got := readFile(t, r.placesFile()); !strings.Contains(got, "columns:") || !strings.Contains(got, "Barn") || !strings.Contains(got, "Back garden") {
		t.Errorf("after the reload the edit is gone:\n%s", got)
	}
}

// withArea is examples/fictional's config with one more area.
func withArea(t *testing.T, area string) string {
	t.Helper()
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS("../../examples/fictional/config")); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(cfg, "areas.yaml"))
	head, tail, _ := strings.Cut(string(b), "\nzones:")
	if err := os.WriteFile(filepath.Join(cfg, "areas.yaml"), []byte(head+"\n"+area+"\nzones:"+tail), 0o644); err != nil {
		t.Fatal(err)
	}
	return cfg
}

// lightsOf is a look's lights, as the house topic has them.
func (r *rig) spansOf(look string) [][2]int32 { return r.lookOn(look).Place.Spans }

// M2: a group made here never takes an id the config defines, so a
// command naming the config's place lights the config's lights.
func TestAGroupNeverTakesAConfigID(t *testing.T) {
	t.Parallel()
	cfg := withArea(t, "  - id: group:entry\n    include: [porch]")
	r := newRig(t, rigOptions{config: cfg})
	sc := r.screen("Hall phone")
	area := sitePlace(r.site(), t, "group:entry")
	rep := sc.do("place.group", "g1", map[string]any{"name": "Entry", "places": []string{"shed", "yard"}}).must(t)
	if rep.IDs[0] == "group:entry" {
		t.Fatalf("the group took the config's id %s", rep.IDs[0])
	}
	on := sc.do("quick_light", "q1", map[string]any{"place": "group:entry", "color": "white"}).must(t)
	if got := r.spansOf(on.IDs[0]); !reflect.DeepEqual(got, area.Spans) {
		t.Errorf("group:entry lit %v, the config's place is %v", got, area.Spans)
	}
}

// M2: a places.yaml whose group has an id the config defines (written by
// hand, or before the owner added the area) is read without it.
func TestAGroupFromDiskNeverShadowsTheConfig(t *testing.T) {
	t.Parallel()
	cfg := withArea(t, "  - id: group:entry\n    include: [porch]")
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	if err := os.WriteFile(filepath.Join(data, "places.yaml"), []byte("schema: 1\nnames: {\"group:entry\": Entry}\ngroups:\n  - id: group:entry\n    places: [shed, yard]\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	r := newRig(t, rigOptions{config: cfg, data: data})
	s := r.site()
	area := sitePlace(s, t, "group:entry")
	for _, g := range s.Groups {
		if g.ID == "group:entry" && !g.Config {
			t.Errorf("the overlay's group is listed: %+v", g)
		}
	}
	on := r.screen("Hall phone").do("quick_light", "q1", map[string]any{"place": "group:entry", "color": "white"}).must(t)
	if got := r.spansOf(on.IDs[0]); !reflect.DeepEqual(got, area.Spans) {
		t.Errorf("group:entry lit %v, the config's place is %v", got, area.Spans)
	}
}

// placeIDs are the site document's places in order.
func placeIDs(s *Site) []string {
	var out []string
	for _, p := range s.Places {
		out = append(out, p.ID)
	}
	return out
}

func before(list []string, a, b string) bool {
	return slices.Index(list, a) >= 0 && slices.Index(list, a) < slices.Index(list, b)
}

// M3: moving a place in one zone keeps the order given in another, in the
// list and the columns, and after a restart.
func TestOrderInOneZoneKeepsAnother(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, site: "fictional-large"})
	sc := r.screen("Hall phone")
	sc.do("place.move", "m1", map[string]any{"place": "porch-steps", "before": "porch-rail"}).must(t)
	sc.do("place.move", "m2", map[string]any{"place": "awning-east", "before": "awning-west"}).must(t)
	check := func(r *rig, when string) {
		t.Helper()
		s := r.site()
		ids := placeIDs(s)
		if !before(ids, "porch-steps", "porch-rail") || !before(ids, "awning-east", "awning-west") {
			t.Errorf("%s: places %v", when, ids)
		}
		cols := columnPlaces(zoneOfSite(s, t, "porch"))
		if !before(cols, "porch-steps", "porch-rail") {
			t.Errorf("%s: the porch's columns %v", when, cols)
		}
	}
	check(r, "after both moves")
	r.stop()
	check(newRig(t, rigOptions{manual: true, site: "fictional-large", data: r.data}), "after a restart")
}

// M4: undo takes back only its own order. A moves the zones, B a zone's
// places; A's undo asks nothing and leaves B's order. The same across two
// zones' places.
func TestUndoTakesBackOnlyItsOwnOrder(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, site: "fictional-large"})
	a, b := r.screen("A"), r.screen("B")
	a.do("place.move", "a1", map[string]any{"place": "awning", "before": "shed"}).must(t)
	b.do("place.move", "b1", map[string]any{"place": "porch-steps", "before": "porch-rail"}).must(t)
	a.do("undo", "a2", nil).must(t)
	if ids := placeIDs(r.site()); !before(ids, "porch-steps", "porch-rail") {
		t.Errorf("A's undo of the zones took B's porch order: %v", ids)
	}
	if z := r.site().Zones; z[0].ID == "awning" {
		t.Errorf("A's undo left the zones moved")
	}
	// Across zones.
	a.do("place.move", "a3", map[string]any{"place": "awning-east", "before": "awning-west"}).must(t)
	b.do("place.move", "b2", map[string]any{"place": "porch-posts", "before": "porch-steps"}).must(t)
	a.do("undo", "a4", nil).must(t)
	ids := placeIDs(r.site())
	if !before(ids, "porch-posts", "porch-steps") || before(ids, "awning-east", "awning-west") {
		t.Errorf("across zones: %v", ids)
	}
	// And where B moved A's own set since, A's undo asks first or, where
	// B's move already put the place back as A found it, changes nothing:
	// B's order stands either way.
	a.do("place.move", "a5", map[string]any{"place": "awning-east", "before": "awning-west"}).must(t)
	b.do("place.move", "b3", map[string]any{"place": "awning-west", "before": "awning-east"}).must(t)
	if got := a.do("undo", "a6", nil); got.status != 200 && got.err.Code != "needs_confirm" {
		t.Errorf("A's undo after B's move: %s", got.raw)
	}
	if ids := placeIDs(r.site()); !before(ids, "awning-west", "awning-east") {
		t.Errorf("B's order was not kept: %v", ids)
	}
}

// M5: an undo whose places can't be saved changes nothing: not the house,
// not the history, not the undo step. With the file put back, it works.
// A step is places only (K1): a change to the lights can't join a places
// step through its group, and is refused saying so, so a places undo
// never touches the house.
func TestAFailedUndoChangesNothing(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	on := sc.do("quick_light", "q0", map[string]any{"place": "shed", "color": "white"}).must(t)
	sc.r.send("place.rename", sc.reqGroup("r1", "mixed"), map[string]any{"place": "shed", "name": "Barn"}).must(t)
	sc.r.send("quick_light", sc.reqGroup("q1", "mixed"), map[string]any{"place": "shed", "color": "white"}).refused(t, "bad_request")
	stack, history := r.a.Stack.List(), len(r.history())
	saved := readFile(t, r.placesFile())
	if err := os.Remove(r.placesFile()); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(r.placesFile(), 0o755); err != nil {
		t.Fatal(err)
	}
	a := sc.do("undo", "u1", nil)
	if a.status == 200 {
		t.Fatalf("undo answered %s with places.yaml unwritable", a.raw)
	}
	if _, still := r.a.Stack.Get(on.IDs[0]); !still || len(r.a.Stack.List()) != len(stack) {
		t.Errorf("a refused undo took the look off")
	}
	if len(r.history()) != history {
		t.Errorf("a refused undo was recorded: %+v", r.history()[history:])
	}
	if sitePlace(r.site(), t, "shed").Name != "Barn" {
		t.Errorf("a refused undo renamed the shed back")
	}
	os.Remove(r.placesFile())
	os.WriteFile(r.placesFile(), []byte(saved), 0o644)
	sc.do("undo", "u2", nil).must(t)
	if _, still := r.a.Stack.Get(on.IDs[0]); !still || sitePlace(r.site(), t, "shed").Name == "Barn" {
		t.Errorf("the undo did not take back the rename, and only it")
	}
}

// reqGroup is a fresh request from this screen in an undo group.
func (sc *screen) reqGroup(id, group string) CommandRequest {
	sc.seq++
	req := sc.req(id)
	req.Group = group
	return req
}

// M6: a look can be put on a group as well: it is put on the group's
// places, refused where they would show nothing, and undone as one.
func TestAddAGroupToALook(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	gid := sc.do("place.group", "g1", map[string]any{"name": "Out back", "places": []string{"yard", "porch"}}).must(t).IDs[0]
	on := sc.do("quick_light", "q1", map[string]any{"place": "shed", "color": "white"}).must(t).IDs[0]
	sc.do("look.change", "c1", map[string]any{"look": on, "add": gid}).must(t)
	if l := r.lookOn(on); len(l.Place.Targets) != 3 || l.Place.Lights != sitePlace(r.site(), t, "everything").Lights {
		t.Errorf("after adding the group: %+v", l.Place)
	}
	sc.do("undo", "u1", nil).must(t)
	if l := r.lookOn(on); len(l.Place.Targets) != 1 || l.Place.Targets[0].ID != "shed" {
		t.Errorf("after undo: %+v", l.Place)
	}
	// With one of the group's places taken off, adding the group puts it
	// back on there, or says it would show nothing; never "no place".
	sc.do("look.change", "c3", map[string]any{"look": on, "place": map[string]any{"targets": []string{"shed", "yard"}, "except": []string{}}}).must(t)
	sc.do("look.take_off", "c3b", map[string]any{"look": on, "place": "yard"}).must(t)
	if a := sc.do("look.change", "c4", map[string]any{"look": on, "add": gid}); a.status != 200 && a.err.Code != "lights_nothing" {
		t.Errorf("adding a group over one of its places taken off: %d %s", a.status, a.raw)
	}
}

// fakeHealth is a sink whose controllers' checks a test sets (set). The
// hub reads them from its own goroutine (the house topic reads the strips'
// health too), so they are kept under a lock and handed out as a copy.
type fakeHealth struct {
	output.Discard
	mu sync.Mutex
	h  map[string]output.ControllerHealth
}

func (f *fakeHealth) Health() map[string]output.ControllerHealth {
	f.mu.Lock()
	defer f.mu.Unlock()
	return maps.Clone(f.h)
}

// set sets controller id's check.
func (f *fakeHealth) set(id string, h output.ControllerHealth) {
	f.mu.Lock()
	f.h[id] = h
	f.mu.Unlock()
}

// S1: the last good figures carry the time of the check that answered,
// not of a later sample: between checks Glowstack doesn't know it still
// answers.
func TestLastFiguresAreFromTheCheck(t *testing.T) {
	t.Parallel()
	yes := true
	seen := time.Now().Add(-time.Minute).UTC().Truncate(time.Second)
	f := &fakeHealth{h: map[string]output.ControllerHealth{"shed": {Reachable: &yes, LastSeen: &seen, Sending: true}}}
	r := newRig(t, rigOptions{sink: func(a *app.App) (output.Sink, error) { return f, nil }})
	u := r.uiOf()
	clk := clock.NewManual(time.Now())
	u.health.mu.Lock()
	u.health.now = clk.Now
	u.health.mu.Unlock()
	for i := 0; i < 3; i++ {
		u.health.sample()
		clk.Advance(time.Second)
	}
	no := false
	f.set("shed", output.ControllerHealth{Reachable: &no, LastSeen: &seen, Sending: true})
	u.health.sample()
	c := healthController(u.healthTopic(), t, "shed")
	if c.Last == nil || !c.Last.At.Equal(seen) {
		t.Errorf("last figures at %v, the check that answered was at %v", c.Last, seen)
	}
}
