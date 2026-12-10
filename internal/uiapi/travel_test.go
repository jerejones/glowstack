// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"math"
	"net/url"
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
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// travel is the site document's travel id, or a failure.
func siteTravel(s *Site, t *testing.T, id string) Travel {
	t.Helper()
	for _, tr := range s.Travels {
		if tr.ID == id {
			return tr
		}
	}
	t.Fatalf("no travel %s", id)
	return Travel{}
}

// hasTravel reports whether the site document lists travel id.
func siteHasTravel(s *Site, id string) bool {
	for _, tr := range s.Travels {
		if tr.ID == id {
			return true
		}
	}
	return false
}

// sameLight reports whether two frames sent to a controller show the
// same light: every channel within one step, the most the fictional
// site's temporal dithering moves a channel from one frame to the next.
func sameLight(a, b []byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if d := int(a[i]) - int(b[i]); d > 1 || d < -1 {
			return false
		}
	}
	return true
}

// yes sends a command from this screen with the person's yes to its
// question (confirm).
func (sc *screen) yes(name, id string, fields map[string]any) answer {
	sc.r.t.Helper()
	req := sc.req(id)
	req.Confirm = true
	return sc.r.send(name, req, fields)
}

// A travel of each kind is made, changed, renamed and deleted through
// commands, and what was saved survives a restart: the definition, the
// name, and a deletion (the id then travels each strip by itself, so a
// look that names it is not dropped).
func TestATravelOfEachKindSurvivesARestart(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	kinds := []struct {
		name      string
		made, now map[string]any
	}{
		{"Roof wave", map[string]any{"origin": "gate-w"}, map[string]any{"origin": "shed-se", "unreached": "dark"}},
		{"Sweep north", map[string]any{"kind": "axis", "angle": "90 deg"}, map[string]any{"kind": "axis", "direction": []any{0, 0, -1}}},
		{"Ripple", map[string]any{"kind": "radial", "center": "gate-w"}, map[string]any{"kind": "radial", "center": "shed-se", "horizontal": true}},
		{"Around", map[string]any{"kind": "angular", "center": []any{5, 5}, "lap": "20 m"}, map[string]any{"kind": "angular", "center": "gate-w", "lap": "30 m"}},
		{"Route", map[string]any{"kind": "route", "points": []any{"shed-se", "gate-w"}, "closed": false}, map[string]any{"kind": "route", "points": []any{"gate-w", "shed-se", "tower-top"}}},
	}
	ids := map[string]string{}
	for i, k := range kinds {
		rep := sc.do("travel.save", "m"+k.name, map[string]any{"name": k.name, "def": k.made}).must(t)
		id := rep.IDs[0]
		ids[k.name] = id
		tr := siteTravel(r.site(), t, id)
		if tr.Name != k.name || tr.Source != "saved" || !tr.Path || tr.Version != config.TravelVersion(k.made) {
			t.Errorf("%s made: %+v", k.name, tr)
		}
		// Changed, naming the version shown; renamed.
		sc.do("travel.save", "c"+k.name, map[string]any{"travel": id, "def": k.now, "version": tr.Version}).must(t)
		sc.do("travel.rename", "r"+k.name, map[string]any{"travel": id, "name": k.name + " " + string(rune('A'+i))}).must(t)
	}
	// Two are deleted, a flow and another kind (the code differs: a
	// flow's id leaves the flows for a mapping of each strip by itself); a
	// look on one stays on.
	gone, goneFlow := ids["Ripple"], ids["Roof wave"]
	look := r.pushLook("yard", "gradient", map[string]any{"mapping": gone})
	sc.yes("travel.delete", "d", map[string]any{"travel": gone, "version": siteTravel(r.site(), t, gone).Version}).must(t)
	sc.do("travel.delete", "e", map[string]any{"travel": goneFlow, "version": siteTravel(r.site(), t, goneFlow).Version}).must(t)
	r.stop()

	r2 := newRig(t, rigOptions{data: r.data})
	s := r2.site()
	for i, k := range kinds {
		id := ids[k.name]
		if id == gone || id == goneFlow {
			if siteHasTravel(s, id) {
				t.Errorf("deleted %s is listed after a restart", id)
			}
			continue
		}
		tr := siteTravel(s, t, id)
		if tr.Name != k.name+" "+string(rune('A'+i)) || tr.Version != config.TravelVersion(k.now) || tr.Source != "saved" {
			t.Errorf("%s after a restart: %+v", k.name, tr)
		}
	}
	for _, id := range []string{gone, goneFlow} {
		if mp, ok := r2.a.Current().Mappings.Get(id); !ok || mp.Kind != config.KindLocal {
			t.Errorf("the deleted travel %s's id after a restart: %+v", id, mp)
		}
	}
	if _, on := r2.a.Stack.Get(look); !on {
		t.Error("a look on a deleted travel was dropped at the restart")
	}
	// No new travel takes a deleted travel's id.
	sc2 := r2.screen("Hall phone")
	if rep := sc2.do("travel.save", "again", map[string]any{"name": "Ripple", "def": map[string]any{"kind": "radial", "center": "gate-w"}}).must(t); rep.IDs[0] == gone {
		t.Errorf("a new travel took the deleted id %s", gone)
	}
}

// A look that is on follows its saved path (M4's finding): saving a
// travel, restoring it to its original and deleting it change every look
// that uses it at once, a cue of a show on the house included, and
// nothing else; undo brings the path back.
func TestALookThatIsOnFollowsItsSavedPath(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.clear()
	sc := r.screen("Hall phone")
	// The show Evening's comets travel front-sweep (a config travel) on
	// the shed from 3 s to 23 s; a gradient on the yard travels a travel
	// made here.
	r.pushLook("everything", "evening", nil)
	made := sc.do("travel.save", "m", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
	r.pushLook("yard", "gradient", map[string]any{"mapping": made, "span": "3 m"})
	clk.Advance(10 * time.Second)
	f0 := r.frame()

	// Saving the config travel asks first, naming the show and that it is
	// on; confirmed, the shed changes at once and the yard does not.
	sweep := siteTravel(r.site(), t, "front-sweep")
	moved := sweep.Def
	moved["origin"] = "gate-w"
	save := map[string]any{"travel": "front-sweep", "def": moved, "version": sweep.Version}
	ask := sc.do("travel.save", "s1", save)
	ask.refused(t, "needs_confirm")
	if !strings.Contains(ask.err.Text, "Evening (a show)") || !strings.Contains(ask.err.Text, "Evening is on the house now, and will change at once.") {
		t.Errorf("the question: %+v", ask.err)
	}
	sc.yes("travel.save", "s2", save).must(t)
	f1 := r.frame()
	if sameLight(f1["shed"], f0["shed"]) {
		t.Error("the show's cue on the saved travel did not follow it")
	}
	if !sameLight(f1["yard"], f0["yard"]) {
		t.Error("a look on another travel changed when front-sweep was saved")
	}
	if !siteTravel(r.site(), t, "front-sweep").ChangedHere {
		t.Error("a config travel saved here is not Changed here")
	}
	// Restored: back exactly as it was.
	sc.yes("travel.restore", "s3", map[string]any{"travel": "front-sweep", "version": siteTravel(r.site(), t, "front-sweep").Version}).must(t)
	if f := r.frame(); !sameLight(f["shed"], f0["shed"]) {
		t.Error("restored to its original, the show's cue did not go back")
	}

	// The travel made here, changed and then deleted: the gradient on it
	// follows each time; undo brings the deleted path back.
	drift := siteTravel(r.site(), t, made)
	sc.yes("travel.save", "s4", map[string]any{"travel": made, "def": map[string]any{"kind": "radial", "center": "gate-w"}, "version": drift.Version}).must(t)
	g1 := r.frame()
	if sameLight(g1["yard"], f0["yard"]) {
		t.Error("a look on a travel made here did not follow its save")
	}
	sc.yes("travel.delete", "s5", map[string]any{"travel": made, "version": siteTravel(r.site(), t, made).Version}).must(t)
	if g := r.frame(); sameLight(g["yard"], g1["yard"]) {
		t.Error("a look on a deleted travel did not change to each strip by itself")
	}
	sc.do("undo", "s6", nil).must(t)
	if g := r.frame(); !sameLight(g["yard"], g1["yard"]) {
		t.Error("undoing the delete did not bring the path back")
	}
}

// A change to a travel names the version the screen showed (decision
// 19); one in use asks first, saying they will travel each strip by
// itself when deleted; a config travel has no Delete; a built-in, "each
// strip by itself", is not a path.
func TestTravelRefusals(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	id := sc.do("travel.save", "m", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
	v := siteTravel(r.site(), t, id).Version
	sc.do("travel.save", "a", map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "gate-w"}}).refused(t, "bad_request")
	sc.do("travel.save", "b", map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "gate-w"}, "version": "old"}).refused(t, "changed")
	sc.do("travel.save", "c", map[string]any{"name": "drift", "def": map[string]any{"kind": "axis", "angle": "0 deg"}}).refused(t, "name_taken")
	sc.do("travel.save", "d", map[string]any{"name": "Wiring", "def": map[string]any{"kind": "index"}}).refused(t, "not_a_path")
	sc.do("travel.save", "e", map[string]any{"name": "Nowhere", "def": map[string]any{"origin": "no-such-node"}}).refused(t, "doesnt_fit")
	sc.do("travel.save", "f", map[string]any{"name": "Odd", "def": map[string]any{"kind": "axis", "angel": "0 deg"}}).refused(t, "bad_travel")
	sc.do("travel.delete", "g", map[string]any{"travel": "front-sweep", "version": siteTravel(r.site(), t, "front-sweep").Version}).refused(t, "from_config")
	sc.do("travel.restore", "h", map[string]any{"travel": "front-sweep", "version": siteTravel(r.site(), t, "front-sweep").Version}).refused(t, "not_changed")
	r.pushLook("yard", "gradient", map[string]any{"mapping": id})
	ask := sc.do("travel.delete", "i", map[string]any{"travel": id, "version": v})
	ask.refused(t, "needs_confirm")
	if !strings.Contains(ask.err.Text, "1 look travel along Drift") || !strings.Contains(ask.err.Text, "They will travel each strip by itself.") {
		t.Errorf("the question: %+v", ask.err)
	}
	// The API and the command line may leave the version out.
	if a := r.send("travel.rename", CommandRequest{}, map[string]any{"travel": id, "name": "Slow drift"}); a.status != 200 {
		t.Errorf("rename without a session: %s", a.raw)
	}
}

// Undo asks if another screen changed the travel since (decision 18): a
// travel's definition and name are things its items cover, and making
// one is undone by deleting it.
func TestTravelUndoAsksWhenAnotherChangedIt(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a, b := r.screen("Hall phone"), r.screen("Kitchen tablet")
	id := a.do("travel.save", "m", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
	b.do("travel.rename", "r", map[string]any{"travel": id, "name": "Slow drift"}).must(t)
	a.do("undo", "u1", nil).refused(t, "needs_confirm")
	rep := a.yes("undo", "u2", nil).must(t)
	if siteHasTravel(r.site(), id) {
		t.Errorf("undoing the making left the travel: %+v", rep)
	}
	if mp, ok := r.a.Current().Mappings.Get(id); !ok || mp.Kind != config.KindLocal {
		t.Errorf("an undone travel's id: %+v", mp)
	}
}

// mappings.saved.yaml is written as places.yaml is (decision 16): a hand
// edit on disk at the write refuses the command and leaves the file; one
// that does not load is never written; each write keeps the one before.
func TestTravelsFileIsTheOwners(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	sc.do("travel.save", "m", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t)
	first, _ := os.ReadFile(r.dataFile(config.TravelsFileName))
	sc.do("travel.save", "n", map[string]any{"name": "Sweep", "def": map[string]any{"kind": "axis", "angle": "0 deg"}}).must(t)
	if prev, _ := os.ReadFile(r.dataFile(config.TravelsFileName + ".prev")); !bytes.Equal(prev, first) {
		t.Errorf("the file before is not kept as .prev:\n%s", prev)
	}
	edited := []byte("schema: 1\nnames: { drift: By hand }\n")
	if err := os.WriteFile(r.dataFile(config.TravelsFileName), edited, 0o644); err != nil {
		t.Fatal(err)
	}
	sc.do("travel.rename", "o", map[string]any{"travel": "sweep", "name": "Wide sweep"}).refused(t, "travels_changed")
	if now, _ := os.ReadFile(r.dataFile(config.TravelsFileName)); !bytes.Equal(now, edited) {
		t.Error("a hand edit was written over")
	}
	broken := []byte("schema: 1\ntravels: [ { id: x, kind: nonsense } ]\n")
	if err := os.WriteFile(r.dataFile(config.TravelsFileName), broken, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	if siteHasTravel(r.site(), "drift") || !siteHasTravel(r.site(), "front-sweep") {
		t.Error("with the file not loading, the config's travels alone are not the ones used")
	}
	sc.do("travel.save", "p", map[string]any{"name": "Another", "def": map[string]any{"kind": "axis", "angle": "0 deg"}}).refused(t, "travels_unreadable")
	if now, _ := os.ReadFile(r.dataFile(config.TravelsFileName)); !bytes.Equal(now, broken) {
		t.Error("a file that doesn't load was written over")
	}
}

// A try-on may carry a travel not saved (an inline mapping in its
// settings); saving it with the item makes that look travel along the
// saved one, in the same change, and no look on the house changes.
func TestATryOnCarriesAnUnsavedTravel(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	def := map[string]any{"kind": "axis", "angle": "45 deg"}
	start := sc.do("tryon.start", "t", map[string]any{"pattern": "gradient", "place": map[string]any{"targets": []string{"yard"}, "except": []string{}},
		"settings": map[string]any{"mapping": def}}).must(t)
	house := r.a.Stack.Version()
	shown := sc.mineAt(0, "the try-on", func(m *Mine) bool { return m.TryOn != nil }).TryOn.Version
	// No version named: refused (a screen names the try-on it showed, decision 19).
	sc.do("travel.save", "n", map[string]any{"name": "Diagonal", "def": def, "item": start.Item}).refused(t, "bad_request")
	rep := sc.do("travel.save", "s", map[string]any{"name": "Diagonal", "def": def, "item": start.Item, "expect": shown}).must(t)
	st := r.uiOf().sessions.get(sc.session.Session).try.Load().load()
	if got := st.items[0].layer.Params[render.ParamMapping]; got != rep.IDs[0] {
		t.Errorf("the try-on's look travels %v, want the saved %s", got, rep.IDs[0])
	}
	if r.a.Stack.Version() != house {
		t.Error("saving a try-on's travel changed the house")
	}
	// The try-on says which saved travel it moves along (D6's handles read it): the saved one now, and none while it
	// carried its own.
	m := sc.mineAt(0, "the saved travel", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Travel == rep.IDs[0] })
	sc.do("tryon.change", "c", map[string]any{"item": start.Item, "settings": map[string]any{"mapping": def}}).must(t)
	_ = m
	sc.mineAt(0, "its own again", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Travel == "" })
	sc.do("tryon.change", "d", map[string]any{"item": start.Item, "settings": map[string]any{"mapping": ""}}).must(t)
	own := r.a.Current().Engine.Mapping(&stack.Layer{Target: "yard"})
	sc.mineAt(0, "its place's", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Travel == own })
	now := sc.mineAt(0, "the try-on now", func(m *Mine) bool { return m.TryOn != nil }).TryOn.Version
	sc.do("travel.save", "x", map[string]any{"name": "Other", "def": map[string]any{"kind": "axis", "angle": "10 deg"}, "item": start.Item, "expect": now}).refused(t, "bad_request")
}

// Save this travel names the try-on it showed (review 3, M2): a change of the travel that lands after the press, a
// drag's released value among them, refuses the save, and nothing is kept: no travel, and the look keeps carrying
// the travel it was changed to, its own.
func TestSavingATravelNamesTheTryOnShown(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	first := map[string]any{"kind": "radial", "center": "shed-se"}
	start := sc.do("tryon.start", "t", map[string]any{"pattern": "gradient", "place": map[string]any{"targets": []string{"yard"}, "except": []string{}},
		"settings": map[string]any{"mapping": first}}).must(t)
	shown := sc.mineAt(0, "the try-on", func(m *Mine) bool { return m.TryOn != nil }).TryOn.Version
	released := map[string]any{"kind": "radial", "center": "gate-w"}
	sc.do("tryon.change", "c", map[string]any{"item": start.Item, "settings": map[string]any{"mapping": released}}).must(t)
	sc.do("travel.save", "s", map[string]any{"name": "Drift", "def": first, "item": start.Item, "expect": shown}).refused(t, "changed")
	if siteHasTravel(r.site(), "drift") {
		t.Error("a save refused kept the travel")
	}
	st := r.uiOf().sessions.get(sc.session.Session).try.Load().load()
	if got, _ := st.items[0].layer.Params[render.ParamMapping].(map[string]any); got["center"] != "gate-w" {
		t.Errorf("the look travels %v, want the released center", st.items[0].layer.Params[render.ParamMapping])
	}
}

// What the handles need, by kind: the start of a path, an arrow's
// direction (one pointing straight down is upright, with no heading, and
// reads Down and Up), a pin, a middle and a route's points, with each
// travel's two directions in words and the lights at its two ends.
func TestTravelHandles(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	down := sc.do("travel.save", "d", map[string]any{"name": "Falling", "def": map[string]any{"kind": "axis", "direction": []any{0, 0, -1}}}).must(t).IDs[0]
	around := sc.do("travel.save", "a", map[string]any{"name": "Round", "def": map[string]any{"kind": "angular", "center": []any{5, 5}, "lap": "20 m", "angle": "90 deg"}}).must(t).IDs[0]
	route := sc.do("travel.save", "r", map[string]any{"name": "Walk", "def": map[string]any{"kind": "route", "points": []any{"shed-se", []any{0, 0}}, "closed": false}}).must(t).IDs[0]
	s := r.site()
	flow := siteTravel(s, t, "front-sweep").Handle
	if flow.Kind != "path" || flow.Start == nil || flow.Start.Node != "shed-se" || flow.Start.At == nil || flow.Forward != "Away from the start" {
		t.Errorf("a flow's handle: %+v", flow)
	}
	arrow := siteTravel(s, t, "east-west").Handle
	if arrow.Kind != "arrow" || arrow.Heading == nil || *arrow.Heading != 0 || arrow.Upright || arrow.Forward != "The way the arrow points" ||
		arrow.Near == nil || arrow.Far == nil || arrow.Near.Distance >= arrow.Far.Distance {
		t.Errorf("an arrow's handle: %+v", arrow)
	}
	fall := siteTravel(s, t, down).Handle
	if fall.Kind != "arrow" || !fall.Upright || fall.Heading != nil || fall.Forward != "Down" || fall.Backward != "Up" {
		t.Errorf("an arrow straight down: %+v", fall)
	}
	// The eave's lights, all at its height, tie for nearest: the first in
	// the house's order is the one named.
	if fall.Near == nil || fall.Near.Light != 0 {
		t.Errorf("a tie for nearest: %+v", fall.Near)
	}
	pin := siteTravel(s, t, "around-gate").Handle
	if pin.Kind != "pin" || pin.Start == nil || pin.Start.Node != "gate-w" || pin.Forward != "Out from the pin" {
		t.Errorf("a pin's handle: %+v", pin)
	}
	round := siteTravel(s, t, around).Handle
	if round.Kind != "around" || round.Start == nil || round.Start.At == nil || round.Start.At.X != 5 || round.Start.At.Y != 5 ||
		round.Lap != 20 || round.Angle != 90 || round.Forward != "Counter-clockwise, seen from above" {
		t.Errorf("an angular travel's handle: %+v", round)
	}
	walk := siteTravel(s, t, route).Handle
	if walk.Kind != "route" || len(walk.Points) != 2 || walk.Points[0].Node != "shed-se" || walk.Points[1].At == nil || walk.Closed || walk.Lap <= 0 {
		t.Errorf("a route's handle: %+v", walk)
	}
	// The built-ins and a config travel of each strip by itself, each by
	// its own kind (review 1, S3).
	for id, want := range map[string]string{"local": "Along each strip", "porch-local": "Along each strip",
		"index": "In wiring order", "plan": "Across the plan"} {
		if h := siteTravel(s, t, id).Handle; h.Kind != "none" || h.Forward != want {
			t.Errorf("%s: %+v, want %q", id, h, want)
		}
	}
	if len(s.Nodes) == 0 {
		t.Error("the document has no nodes for a pin to snap to")
	}
}

// examples/fictional has no mappings.saved.yaml (section 3.7): its
// travels are the config's and the built-ins, none changed here, in the
// config's order, and no look names a travel it does not have.
func TestTravelsWithNoSavedFile(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	if _, err := os.Stat(r.dataFile(config.TravelsFileName)); !os.IsNotExist(err) {
		t.Fatalf("examples/fictional has a %s", config.TravelsFileName)
	}
	var got []string
	for _, tr := range r.site().Travels {
		got = append(got, tr.ID+":"+tr.Source)
		if tr.ChangedHere || tr.Renamed {
			t.Errorf("%s with no saved file: %+v", tr.ID, tr)
		}
	}
	want := "local:builtin index:builtin plan:builtin front-sweep:config from-gate:config porch-local:config east-west:config around-gate:config wled-order:config"
	if strings.Join(got, " ") != want {
		t.Errorf("travels %s", strings.Join(got, " "))
	}
}

// A look on the house owns its copy of its look (decision 17), so the
// travel's question counts it from what it holds, whether the library
// still has the look or has it changed (WP11 review 1, M1): deleted from
// the library, the copy on the house is still asked about; replaced in
// the library by one on another travel, the question about each travel
// says which look is on the house.
func TestTheQuestionCountsALookOnTheHouseByItsOwnCopy(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	drift := sc.do("travel.save", "m", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
	saveLook := func(id, mapping, replace string) string {
		item := sc.do("tryon.start", id+"t", map[string]any{"pattern": "gradient", "place": map[string]any{"targets": []string{"yard"}, "except": []string{}},
			"settings": map[string]any{"mapping": mapping}}).must(t).Item
		fields := map[string]any{"item": item, "name": "Glow"}
		if replace != "" {
			fields = map[string]any{"item": item, "replace": replace}
		}
		look := sc.do("looks.save", id+"s", fields).must(t).Look
		sc.do("tryon.clear", id+"c", nil).must(t)
		return look
	}
	glow := saveLook("a", drift, "")
	var on struct{ ID string }
	if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "yard", "preset": glow}, &on); code/100 != 2 {
		t.Fatal(code)
	}
	question := func(cmd, travel string) ErrorDetail {
		t.Helper()
		a := sc.do(cmd, "", map[string]any{"travel": travel, "version": siteTravel(r.site(), t, travel).Version})
		if a.status == 200 {
			t.Fatalf("%s %s did not ask: %s", cmd, travel, a.raw)
		}
		return a.err
	}
	// Replaced in the library by one on east-west: the copy on the house
	// is the one on Drift.
	saveLook("b", "east-west", glow)
	if q := question("travel.delete", drift); !strings.Contains(q.Text, "Glow is on the house now") {
		t.Errorf("Drift's question with the library's Glow replaced: %s", q.Text)
	}
	// Deleted from the library: still asked about, as the house names it.
	sc.do("looks.delete", "d", map[string]any{"look": glow}).must(t)
	if _, live := r.a.Stack.Get(on.ID); !live {
		t.Fatal("the look left the house with its library entry")
	}
	if q := question("travel.delete", drift); !strings.Contains(q.Text, "1 look travel along Drift: Glow.") || !strings.Contains(q.Text, "Glow is on the house now") {
		t.Errorf("Drift's question with Glow deleted from the library: %s", q.Text)
	}
}

// A saved travel that no longer fits the house (a node it names was
// removed by hand) is used as each strip by itself, says so and why, and
// keeps its own definition, kind and handle, so it is repaired under its
// own id: the looks that name it follow the repair (WP11 review 1, S2).
func TestATravelThatFellBackIsRepairedUnderItsID(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	saved := "schema: 1\ntravels:\n  - { id: lost, kind: radial, center: missing-node }\n"
	if err := os.WriteFile(data+"/"+config.TravelsFileName, []byte(saved), 0o644); err != nil {
		t.Fatal(err)
	}
	r := newRig(t, rigOptions{data: data})
	tr := siteTravel(r.site(), t, "lost")
	if tr.Kind != "radial" || !tr.Path || tr.Handle.Kind != "pin" || tr.Handle.Near != nil || tr.Fallback == nil ||
		tr.Fallback.Kind != "local" || !strings.Contains(tr.Fallback.Problem, "missing-node") {
		t.Errorf("a travel that fell back: %+v, fallback %+v", tr, tr.Fallback)
	}
	sc := r.screen("Hall phone")
	sc.do("travel.save", "s", map[string]any{"travel": "lost", "version": tr.Version, "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t)
	if now := siteTravel(r.site(), t, "lost"); now.Fallback != nil || now.Handle.Near == nil {
		t.Errorf("repaired, it still falls back: %+v", now.Fallback)
	}
	if mp, _ := r.a.Current().Mappings.Get("lost"); mp.Kind != config.KindRadial {
		t.Errorf("repaired, it is drawn as %s", mp.Kind)
	}
}

// Duplicate makes a travel made here with the same definition, which no
// look uses; move puts it in the lists' order; undo takes each back: the
// order as it was, and the copy deleted (its id travels each strip by
// itself).
func TestTravelDuplicateAndMove(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	order := func() []string {
		var ids []string
		for _, tr := range r.site().Travels {
			ids = append(ids, tr.ID)
		}
		return ids
	}
	before := order()
	copyID := sc.do("travel.duplicate", "d", map[string]any{"travel": "front-sweep"}).must(t).IDs[0]
	c, orig := siteTravel(r.site(), t, copyID), siteTravel(r.site(), t, "front-sweep")
	if c.Name != "Front sweep 2" || c.Source != "saved" || c.Version != orig.Version {
		t.Errorf("the copy: %+v", c)
	}
	duplicated := order()
	sc.do("travel.move", "m", map[string]any{"travel": copyID, "before": "front-sweep"}).must(t)
	if got := order(); slices.Index(got, copyID) != slices.Index(got, "front-sweep")-1 {
		t.Errorf("moved before front-sweep, the order is %v", got)
	}
	sc.do("undo", "u1", nil).must(t)
	if got := order(); strings.Join(got, " ") != strings.Join(duplicated, " ") {
		t.Errorf("the move undone, the order is %v, was %v", got, duplicated)
	}
	sc.do("undo", "u2", nil).must(t)
	if got := order(); strings.Join(got, " ") != strings.Join(before, " ") {
		t.Errorf("both undone, the order is %v, was %v", got, before)
	}
	if mp, _ := r.a.Current().Mappings.Get(copyID); mp == nil || mp.Kind != config.KindLocal {
		t.Errorf("the undone copy's id: %+v", mp)
	}
}

// A look on the house that names no travel ("mapping": "", or none)
// draws with its place's default, and the question about that travel
// counts it, as the renderer chooses it (engine.Engine.Travels, one
// answer for both; WP11 review 2, M2): saving the default asks first,
// names the look and a show on the same place that reaches it only by
// its default, and nothing on the house changes until the person says
// yes.
func TestTheQuestionCountsALookOnItsPlacesDefault(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	r.clear()
	sc := r.screen("Hall phone")
	// The show under the gradient (its first cue paints the whole place).
	r.pushLook("shed-north", "evening", nil)
	id := r.pushLook("shed-north", "gradient", map[string]any{"mapping": "", "span": "3 m"})
	l, _ := r.a.Stack.Get(id)
	def := r.a.Engine.Mapping(&l)
	clk.Advance(time.Second)
	before := r.frame()
	tr := siteTravel(r.site(), t, def)
	moved := map[string]any{"travel": def, "version": tr.Version, "def": map[string]any{"kind": "axis", "direction": []any{0, 1, 0}}}
	ask := sc.do("travel.save", "s1", moved)
	if ask.status == 200 {
		t.Fatalf("saving %s, the default under a look on the house, did not ask: %s", def, ask.raw)
	}
	if !strings.Contains(ask.err.Text, "Gradient") || !strings.Contains(ask.err.Text, "Evening (a show)") || !strings.Contains(ask.err.Text, "on the house now") {
		t.Errorf("the question: %s", ask.err.Text)
	}
	if now := r.frame(); !sameLight(now["shed"], before["shed"]) {
		t.Error("the lights changed before the person said yes")
	}
	sc.yes("travel.save", "s2", moved).must(t)
	if now := r.frame(); sameLight(now["shed"], before["shed"]) {
		t.Error("confirmed, the look on the default did not follow it")
	}
}

// A show in the library whose cue names the very travel that is also the
// default is a use of it wherever it goes on (the library leaves out only
// a default a look reaches by its place): Evening's comets travel
// front-sweep, the fictional site's default, and Evening is not on.
func TestALibraryShowWhoseCueNamesTheDefaultUsesIt(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	r.clear()
	sc := r.screen("Hall phone")
	tr := siteTravel(r.site(), t, "front-sweep")
	moved := tr.Def
	moved["origin"] = "gate-w"
	a := sc.do("travel.save", "s", map[string]any{"travel": "front-sweep", "def": moved, "version": tr.Version})
	if a.status == 200 || !strings.Contains(a.err.Text, "Evening (a show)") || strings.Contains(a.err.Text, "on the house now") {
		t.Errorf("saving front-sweep with Evening in the library: %d %s", a.status, a.raw)
	}
	for _, l := range r.uiOf().library().Looks {
		if l.ID == "evening" && !slices.Contains(l.Travels, "front-sweep") {
			t.Errorf("the library's Evening travels %v", l.Travels)
		}
	}
}

// A show inside a show follows its saved path too: Night plays Evening,
// whose comets travel front-sweep. Saving front-sweep asks about Night
// on the house, changes the shed at once, and restoring it puts the
// shed's light back.
func TestAShowInsideAShowFollowsItsSavedPath(t *testing.T) {
	t.Parallel()
	cfgDir := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfgDir)
	f, err := os.OpenFile(cfgDir+"/presets.yaml", os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString("  - id: night\n    name: Night\n    cues:\n      - { name: inner, effect: evening }\n"); err != nil {
		t.Fatal(err)
	}
	f.Close()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk, config: cfgDir})
	r.clear()
	sc := r.screen("Hall phone")
	r.pushLook("everything", "night", nil)
	clk.Advance(10 * time.Second)
	f0 := r.frame()
	sweep := siteTravel(r.site(), t, "front-sweep")
	moved := sweep.Def
	moved["origin"] = "gate-w"
	save := map[string]any{"travel": "front-sweep", "def": moved, "version": sweep.Version}
	if a := sc.do("travel.save", "s1", save); a.status == 200 || !strings.Contains(a.err.Text, "Night is on the house now") {
		t.Errorf("the question with Night on: %d %s", a.status, a.raw)
	}
	sc.yes("travel.save", "s2", save).must(t)
	if f := r.frame(); sameLight(f["shed"], f0["shed"]) {
		t.Error("the show inside a show did not follow the saved travel")
	}
	sc.yes("travel.restore", "s3", map[string]any{"travel": "front-sweep", "version": siteTravel(r.site(), t, "front-sweep").Version}).must(t)
	if f := r.frame(); !sameLight(f["shed"], f0["shed"]) {
		t.Error("restored, the show inside a show did not go back")
	}
}

// A show saved in the app, not in the config files, is a use of the
// travels its cues name like any other show (WP11's report left it
// untested): Dusk, a copy of Evening kept in shows.saved.yaml, travels
// front-sweep. In the library only, the question names it; on the house,
// it names it and says it will change at once.
func TestAShowSavedHereUsesItsTravels(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	r.clear()
	sc := r.screen("Hall phone")
	evening, ok := r.a.Current().Config.ConfigShow("evening")
	if !ok {
		t.Fatal("no show evening")
	}
	dusk := *evening
	dusk.ID, dusk.Name = "dusk", "Dusk"
	h, unlock := r.a.LockData()
	_, err := h.SetSavedShow(journal.API, app.ShowChange{ID: "dusk", Show: &dusk, What: journal.SaveShow})
	unlock()
	if err != nil {
		t.Fatal(err)
	}
	ask := func(when string, on bool) {
		t.Helper()
		tr := siteTravel(r.site(), t, "front-sweep")
		moved := tr.Def
		moved["origin"] = "gate-w"
		a := sc.do("travel.save", "", map[string]any{"travel": "front-sweep", "def": moved, "version": tr.Version})
		if a.status == 200 || !strings.Contains(a.err.Text, "Dusk (a show)") || on != strings.Contains(a.err.Text, "Dusk is on the house now") {
			t.Errorf("%s: %d %s", when, a.status, a.raw)
		}
	}
	ask("in the library", false)
	r.pushLook("everything", "dusk", nil)
	ask("on the house", true)
}

// A look put on along a travel while that travel is being saved, deleted
// or restored (another hand, at the moment the file is written) ends
// drawn exactly as if it had been put on just after: the order the app
// has always allowed (the build's decision 26). Each case runs twice on
// the same clock, the look put on during the write and after it, and the
// two frames must be the same and differ from the travel as it was.
//
// Not parallel: it sets the storage package's hooks.
func TestALookPutOnDuringATravelsWriteFollowsIt(t *testing.T) {
	type world struct {
		r  *rig
		sc *screen
	}
	start := time.Unix(1_790_000_000, 0)
	cases := []struct {
		name string
		// prep makes the travel the command changes, and returns its id.
		prep func(w world) string
		// command is the change, by id, as the screen shows it.
		command func(w world, id string) answer
	}{
		{"save", func(w world) string {
			return w.sc.do("travel.save", "", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
		}, func(w world, id string) answer {
			return w.sc.do("travel.save", "", map[string]any{"travel": id, "def": map[string]any{"kind": "radial", "center": "gate-w"}, "version": siteTravel(w.r.site(), t, id).Version})
		}},
		{"delete", func(w world) string {
			return w.sc.do("travel.save", "", map[string]any{"name": "Drift", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
		}, func(w world, id string) answer {
			return w.sc.do("travel.delete", "", map[string]any{"travel": id, "version": siteTravel(w.r.site(), t, id).Version})
		}},
		{"restore", func(w world) string {
			tr := siteTravel(w.r.site(), t, "front-sweep")
			moved := tr.Def
			moved["origin"] = "gate-w"
			w.sc.yes("travel.save", "", map[string]any{"travel": "front-sweep", "def": moved, "version": tr.Version}).must(t)
			return "front-sweep"
		}, func(w world, id string) answer {
			// Evening, in the library, travels it: the person says yes.
			return w.sc.yes("travel.restore", "", map[string]any{"travel": id, "version": siteTravel(w.r.site(), t, id).Version})
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			yard := func(during bool) (before, after []byte) {
				clk := clock.NewManual(start)
				w := world{r: newRig(t, rigOptions{manual: true, clock: clk})}
				w.r.clear()
				w.sc = w.r.screen("Hall phone")
				id := c.prep(w)
				put := func() { w.r.pushLook("yard", "gradient", map[string]any{"mapping": id, "span": "3 m"}) }
				if !during {
					// As the travel was: what the look would show had the
					// command not been made.
					put()
					before = w.r.frame()["yard"]
					w.r.clear()
				}
				file := filepath.Join(w.r.data, config.TravelsFileName)
				var once sync.Once
				hook := func(p string) {
					if during && p == file {
						once.Do(put)
					}
				}
				storage.Replacing.Store(&hook)
				a := c.command(w, id)
				storage.Replacing.Store(nil)
				if err := answered(a); err != nil {
					t.Fatalf("%s: %v", c.name, err)
				}
				if !during {
					put()
				}
				clk.Advance(5 * time.Second)
				return before, w.r.frame()["yard"]
			}
			_, during := yard(true)
			was, after := yard(false)
			if !sameLight(during, after) {
				t.Errorf("%s: the look put on during the write is not drawn as one put on after it", c.name)
			}
			if sameLight(during, was) {
				t.Errorf("%s: the case can't tell: the travel draws the same before and after", c.name)
			}
		})
	}
}

// A path along the roofline, as the studio draws it (review 3, S1): each
// piece of strip it reaches from the end the pattern reaches first, as the
// solve has it, and the gate it crosses in step from the side it comes
// from; any other kind has no such path.
func TestARooflinesPathRunsTheWayThePatternMoves(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	def := map[string]any{"origin": "gate-w", "unreached": "dark"}
	raw, _ := json.Marshal(def)
	var p TravelPath
	if code := r.do("GET", r.url+APIPath+"travels/path?def="+url.QueryEscape(string(raw)), nil, &p); code != 200 {
		t.Fatalf("GET travels/path: %d", code)
	}
	st, err := config.ParseTravel("path", def)
	if err != nil {
		t.Fatal(err)
	}
	m, err := r.a.SolveTravel(st)
	if err != nil {
		t.Fatal(err)
	}
	l := r.a.Current().Layout
	nearest := func(at Point, strip int) float32 {
		best, u := math.Inf(1), float32(math.NaN())
		for _, e := range l.Edges {
			if e.Strip != strip {
				continue
			}
			for _, px := range e.Pixels {
				q := l.Pixels[px]
				if d := math.Hypot(float64(q.X)-at.X, float64(q.Y)-at.Y); d < best {
					best, u = d, m.U[px]
				}
			}
		}
		return u
	}
	rising := 0
	for _, pc := range p.Pieces {
		if !pc.Rises {
			continue
		}
		rising++
		if a, b := nearest(pc.From, pc.Strip), nearest(pc.To, pc.Strip); !(a < b) {
			t.Errorf("strip %d runs from %+v (u %v) to %+v (u %v): not the way the pattern moves", pc.Strip, pc.From, a, pc.To, b)
		}
	}
	if rising == 0 {
		t.Error("no piece of the path rises")
	}
	if len(p.Gaps) != 1 || p.Gaps[0].Length != 1.2 {
		t.Errorf("the gate: %+v", p.Gaps)
	}
	radial, _ := json.Marshal(map[string]any{"kind": "radial", "center": "gate-w"})
	if code := r.do("GET", r.url+APIPath+"travels/path?def="+url.QueryEscape(string(radial)), nil, nil); code != 400 {
		t.Errorf("a radial travel's path: %d, want 400", code)
	}
}

// Review 4, S2 and N1. GET /travels/path solves its travel and draws the
// path from one layout, read once, and names that layout's generation: a
// reload landing between the solve and the drawing (fence-east lost
// its model, so its piece of the path is no longer drawn) changes neither. A definition far
// longer than any travel's is refused before it is parsed.
func TestARooflinesPathIsSolvedAndDrawnOnOneLayout(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	r := newRig(t, rigOptions{config: cfg})
	def := map[string]any{"origin": "gate-w", "unreached": "dark"}
	raw, _ := json.Marshal(def)
	st, err := config.ParseTravel("path", def)
	if err != nil {
		t.Fatal(err)
	}
	before := r.a.Current()
	m, err := app.SolveTravelOn(before.Layout, st)
	if err != nil {
		t.Fatal(err)
	}
	want := flowPath(before.Layout, m)
	want.Gen = before.Gen

	file := filepath.Join(cfg, "layout.yaml")
	b, _ := os.ReadFile(file)
	moved := strings.Replace(string(b), "\n    model: { glb: \"site.glb#fence-east\" }", "", 1)
	if moved == string(b) {
		t.Fatal("the layout has no fence-east model to remove")
	}
	reload := func() {
		if err := os.WriteFile(file, []byte(moved), 0o644); err != nil {
			t.Error(err)
		}
		if _, err := r.a.Reload(); err != nil {
			t.Error(err)
		}
	}
	r.uiOf().hooks.pathSolved.Store(&reload)
	var got TravelPath
	code := r.do("GET", r.url+APIPath+"travels/path?def="+url.QueryEscape(string(raw)), nil, &got)
	r.uiOf().hooks.pathSolved.Store(nil)
	if code != 200 {
		t.Fatalf("GET travels/path: %d", code)
	}
	if after := r.a.Current(); after.Gen == before.Gen || reflect.DeepEqual(flowPath(after.Layout, m).Pieces, want.Pieces) {
		t.Fatal("the reload did not move the path: the test reads nothing")
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the path answered across a reload:\n got %+v\nwant %+v (generation %d, solved and drawn on it)", got, want, before.Gen)
	}

	long, _ := json.Marshal(map[string]any{"origin": "gate-w", "unreached": strings.Repeat("x", maxPathDef)})
	if code := r.do("GET", r.url+APIPath+"travels/path?def="+url.QueryEscape(string(long)), nil, nil); code != 413 {
		t.Errorf("a definition of %d bytes: %d, want 413", len(long), code)
	}
}

// FX5a reviews 2 and 3: a screen's mine topic says, read-only, the saved
// path its Undo would bring back (UndoOf), only when that Undo would bring
// back one deleted path, with the exact name it had; otherwise null. Only
// on the screen that deleted it; an Undo of it, or a later step, ends it.
// Never a name made from the path's id.
func TestTheUndoOfferSaysWhichPathItDeleted(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true})
	sc, other := r.screen("Desk"), r.screen("Hall phone")
	u := r.uiOf()
	of := func(sc *screen) *UndoOf { return u.mine(sc.sess()).UndoOf }
	del := func(id, req string) {
		t.Helper()
		sc.do("travel.delete", req, map[string]any{"travel": id, "version": siteTravel(r.site(), t, id).Version}).must(t)
	}
	made := sc.do("travel.save", "m", map[string]any{"name": "LED arc", "def": map[string]any{"kind": "radial", "center": "shed-se"}}).must(t).IDs[0]
	if o := of(sc); o != nil {
		t.Fatalf("after making it: %+v, want null (Undo would not bring back a deleted path)", o)
	}
	del(made, "d")
	if o := of(sc); o == nil || *o != (UndoOf{Kind: "travel", ID: made, Name: "LED arc"}) {
		t.Fatalf("after deleting it: %+v, want LED arc, its name exactly", o)
	}
	if o := of(other); o != nil {
		t.Errorf("another screen's offer: %+v, want null", o)
	}
	sc.do("undo", "u", map[string]any{"step": *u.mine(sc.sess()).UndoStep}).must(t)
	if o := of(sc); o != nil {
		t.Errorf("after its Undo: %+v, want null", o)
	}
	// A renamed path's own name, exactly; then a change of it: null.
	sc.do("travel.rename", "n", map[string]any{"travel": made, "name": "Slow LED arc"}).must(t)
	if o := of(sc); o != nil {
		t.Errorf("after a rename: %+v, want null", o)
	}
	del(made, "d2")
	if o := of(sc); o == nil || o.Name != "Slow LED arc" {
		t.Errorf("a renamed path deleted: %+v, want Slow LED arc", o)
	}
	// A reused id: a new path saved under the name the deleted one had, deleted in turn, says its own name.
	again := sc.do("travel.save", "m2", map[string]any{"name": "Slow LED arc", "def": map[string]any{"kind": "radial", "center": "gate-w"}}).must(t).IDs[0]
	del(again, "d3")
	if o := of(sc); o == nil || o.ID != again || o.Name != "Slow LED arc" {
		t.Errorf("a path saved again under that name, deleted: %+v, want %s, Slow LED arc", o, again)
	}
	// A later step of this screen's, about something else: null.
	sc.do("travel.save", "m3", map[string]any{"name": "Fan", "def": map[string]any{"kind": "radial", "center": "gate-w"}}).must(t)
	if o := of(sc); o != nil {
		t.Errorf("after a later step: %+v, want null", o)
	}
	// A step that touches more than one saved path: null, whatever it did to each.
	gone, kept := travelDef{Gone: true}, travelDef{Fields: map[string]any{"kind": "radial"}}
	two := &undoStep{items: []undoItem{
		{value: &valueItem{key: "travel/a", before: kept, after: gone, text: bringBackTravel + "A"}},
		{value: &valueItem{key: "travel/b", before: kept, after: gone, text: bringBackTravel + "B"}},
	}}
	if o := undoOf(two); o != nil {
		t.Errorf("a step deleting two paths: %+v, want null", o)
	}
}
