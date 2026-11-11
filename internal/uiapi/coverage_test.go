// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
	"slices"
	"testing"
	"time"
)

// A sparkle look over a solid one: with blend over the sparkle leaves
// gaps, so the solid one shows, and reads the same every time the house is
// built (coverage is structural, never from a frame); with replace the
// sparkle covers it, and the solid one is hidden under it.
func TestSparkleOverSolidCoverage(t *testing.T) {
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	solid := r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	sparkle := r.pushLook("everything", "sparkle", map[string]any{"blend": "over"})
	// Four samples, further apart than a sparkle lasts (as the reread's
	// half second is): a sparkle at its height covers a light for a
	// moment, and only a light covered in every sample of the window is
	// covered.
	for n := 1; n <= claim.WindowSize; n++ {
		time.Sleep(150 * time.Millisecond)
		r.measured(n)
	}
	first, _ := json.Marshal(u.house())
	for range 5 {
		if again, _ := json.Marshal(u.house()); string(again) != string(first) {
			t.Fatal("the house reads differently with nothing changed")
		}
	}
	if l := r.houseLook(solid); l.Showing != "all" || len(l.HiddenBy) != 0 || l.NotShowing != nil {
		t.Errorf("under a sparkle with over: %s, %+v, %+v", l.Showing, l.HiddenBy, l.NotShowing)
	}
	if l := r.houseLook(sparkle); l.Showing != "all" {
		t.Errorf("the sparkle: %s", l.Showing)
	}
	sc := r.screen("")
	sc.do("look.change", "c1", map[string]any{"look": sparkle, "settings": map[string]any{"blend": "replace"}}).must(t)
	l := r.houseLook(solid)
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
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	r.pushLook("everything", "solid", map[string]any{"color": "#ff0000"})
	r.pushLook("porch", "sparkle", nil)
	u.hub.update()
	v := u.hub.version()
	for n := 1; n <= 8; n++ {
		u.hub.mark(rereadTopics(2 * n)...)
		u.hub.mark(topicHouse)
		u.hub.update()
	}
	if got := u.hub.version(); got != v {
		t.Errorf("v went from %d to %d with nothing changed", v, got)
	}
}
