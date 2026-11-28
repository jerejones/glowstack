// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
	"github.com/jerejones/glowstack/internal/uiapi/power"
)

// A sparkle look over a solid one: with blend over the sparkle leaves
// gaps, so the solid one shows, and reads the same every time the house is
// built; with replace the sparkle covers it, and the solid one is hidden
// under it. The samples are the test's: four, half a second apart on its
// clock (further apart than a sparkle lasts, as the reread's are), so a
// light a sparkle covers for a moment is not covered in every one.
func TestSparkleOverSolidCoverage(t *testing.T) {
	t.Parallel()
	r := newAgreeRig(t, true)
	a, u := r.a, r.u
	seq := uint64(0)
	push := func(effect string, params map[string]any) string {
		t.Helper()
		l, err := a.Stack.Push(journal.API, stack.Layer{Effect: effect, Target: "everything", Params: params})
		if err != nil {
			t.Fatal(err)
		}
		return l.ID
	}
	houseLook := func(id string) HouseLook {
		h, _ := u.houseDetail()
		i := slices.IndexFunc(h.Looks, func(l HouseLook) bool { return l.ID == id })
		if i < 0 {
			t.Fatalf("no look %s", id)
		}
		return h.Looks[i]
	}
	solid := push("solid", map[string]any{"color": "#ff0000", "fade_in": "0 s"})
	sparkle := push("sparkle", map[string]any{"blend": "over", "fade_in": "0 s"})
	start := r.clock.Now()
	r.samples(t, &seq, start)
	first, _ := json.Marshal(u.house())
	for range 5 {
		if again, _ := json.Marshal(u.house()); string(again) != string(first) {
			t.Fatal("the house reads differently with nothing changed")
		}
	}
	if l := houseLook(solid); l.Showing != "all" || len(l.HiddenBy) != 0 || l.NotShowing != nil {
		t.Errorf("under a sparkle with over: %s, %+v, %+v", l.Showing, l.HiddenBy, l.NotShowing)
	}
	if l := houseLook(sparkle); l.Showing != "all" {
		t.Errorf("the sparkle: %s", l.Showing)
	}
	r.clock.Set(start.Add(3 * time.Second))
	if _, err := a.Stack.Edit(journal.API, sparkle, func(l *stack.Layer) { l.Params["blend"] = "replace" }); err != nil {
		t.Fatal(err)
	}
	r.samples(t, &seq, r.clock.Now())
	l := houseLook(solid)
	if l.Showing != "hidden" || len(l.HiddenBy) != 1 || l.HiddenBy[0].ID != sparkle {
		t.Errorf("under a sparkle with replace: %s, %+v", l.Showing, l.HiddenBy)
	}
	if l.NotShowing == nil || l.NotShowing.Step != "look" || l.NotShowing.Cause != "covered" || l.NotShowing.Text != "hidden under Sparkle" {
		t.Errorf("its line: %+v", l.NotShowing)
	}
	for i, c := range l.Covered {
		if l.Cells[i] == "on" && c != "all" {
			t.Errorf("column %d: covered %q", i, c)
		}
	}
}

// A see-through look covers nothing: one at half strength, and one that
// adds its light.
func TestSeeThroughCoversNothing(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	under := r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	r.pushLook("everything", "solid", map[string]any{"color": "#0000ff", "opacity": 0.5})
	r.pushLook("everything", "solid", map[string]any{"color": "#00ff00", "blend": "add"})
	if l := r.houseLook(under); l.Showing != "all" || slices.Contains(l.Covered, "all") || slices.Contains(l.Covered, "part") {
		t.Errorf("under see-through looks: %s, %v", l.Showing, l.Covered)
	}
}

// columnOf is the index in the site's columns of the column holding strip.
func columnOf(t *testing.T, s *Site, strip string) int {
	t.Helper()
	si := slices.IndexFunc(s.Strips, func(x Strip) bool { return x.ID == strip })
	for c, col := range s.Columns {
		if slices.Contains(col.Strips, si) {
			return c
		}
	}
	t.Fatalf("no column holds %s", strip)
	return -1
}

// The cells: a look taken off one place has a gap there; a look on part
// of a strip has a "part" cell; a look partly covered is partly covered in
// that column only.
func TestCells(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	site := siteOf(t, r.a)
	porch, eave := columnOf(t, site, "porch"), columnOf(t, site, "shed-eave")
	all := r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	sc := r.screen("")
	sc.do("look.take_off", "t1", map[string]any{"look": all, "place": "porch"}).must(t)
	l := r.houseLook(all)
	for c, cell := range l.Cells {
		want := "on"
		if c == porch {
			want = "off"
		}
		if cell != want {
			t.Errorf("everything except the porch: column %d (%s) is %q", c, site.Columns[c].Name, cell)
		}
	}
	if len(l.Cells) != len(site.Columns) || len(l.Covered) != len(site.Columns) {
		t.Fatalf("%d cells and %d covered for %d columns", len(l.Cells), len(l.Covered), len(site.Columns))
	}
	north := r.pushLook("shed-north", "solid", map[string]any{"color": "#00ff00"})
	if l := r.houseLook(north); l.Cells[eave] != "part" {
		t.Errorf("on part of the eave: %v", l.Cells)
	}
	l = r.houseLook(all)
	if l.Showing != "part" || l.Covered[eave] != "part" || l.HiddenBy[0].ID != north {
		t.Errorf("partly covered: %s, %v, %+v", l.Showing, l.Covered, l.HiddenBy)
	}
	for c := range l.Covered {
		if c != eave && l.Covered[c] != "none" {
			t.Errorf("column %d covered %q", c, l.Covered[c])
		}
	}
}

// A look on an id the site document has no place for (a strip's own id)
// still has its cells.
func TestCellsOfAStripsOwnID(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	site := siteOf(t, r.a)
	id := r.pushLook("run:fence-west", "solid", map[string]any{"color": "#ff0000"})
	l := r.houseLook(id)
	if c := columnOf(t, site, "fence-west"); l.Cells[c] == "off" || l.Showing != "all" {
		t.Errorf("on run:fence-west: %v, %s", l.Cells, l.Showing)
	}
}

// The house is not published again while nothing changes: the rereads
// that rebuild it find it the same.
func TestHouseNotResentWhileNothingChanges(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	u := r.uiOf()
	r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	r.pushLook("porch", "sparkle", nil)
	u.hub.Update()
	v := u.hub.Version()
	frames := r.a.Stats().Frames
	for n := 1; n <= 8; n++ {
		u.hub.Mark(hub.RereadTopics(2*n, power.RereadEvery)...)
		u.hub.Mark(topicHouse)
		u.hub.Update()
	}
	// Nothing changed means no frame either: a frame drawn meanwhile can land a
	// power sample, which changes health and the house's measure, and rightly
	// moves v (TestARereadPublishesASampleThatLanded). Before 704879f1 the real
	// frame loop ran here, and that is how this test failed under load.
	if f := r.a.Stats().Frames; f != frames {
		t.Fatalf("%d frames were drawn: not nothing changed", f-frames)
	}
	if got := u.hub.Version(); got != v {
		t.Errorf("v went from %d to %d with nothing changed", v, got)
	}
}

// The other side of TestHouseNotResentWhileNothingChanges, and its failure
// under load before it ran on the manual rig (review 1 of WP8, N1): a power
// sample that lands after the topics were read is a change, and the
// reread publishes it: health's power drawn, the power topic, and v.
func TestARereadPublishesASampleThatLanded(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	u := r.uiOf()
	r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	r.pushLook("porch", "sparkle", nil)
	u.hub.Update()
	v := u.hub.Version()
	health := u.healthTopic()
	u.power.Request()
	r.frame()
	r.frame()
	r.frame()
	for n := 1; n <= 8; n++ {
		u.hub.Mark(hub.RereadTopics(2*n, power.RereadEvery)...)
		u.hub.Mark(topicHouse)
		u.hub.Update()
	}
	if got := u.hub.Version(); got == v {
		t.Errorf("v stayed %d with a sample landed", v)
	}
	was, now := health.Controllers[0].Power, u.healthTopic().Controllers[0].Power
	if was == nil || now == nil || was.DrawnMA == now.DrawnMA {
		t.Errorf("health's power drawn: %+v, then %+v; want it to follow the sample", was, now)
	}
}
