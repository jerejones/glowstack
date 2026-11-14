// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// D3a: "Take off here" on a row with an edit waiting acts on the house at
// once and keeps the edit, less that place (trimEdit). One case per path:
// an edit that sets its own place loses the place too; one that sets no
// place follows the house already; one left on nothing is let go of alone
// (the screen's other looks waiting kept), never widened to the house's
// place (review 1, M2); another screen's edit is never touched.

// editPlace is the place of this screen's edit of look, as stored, and whether the edit sets it.
func editPlace(t *testing.T, u *ui, sc *screen, look string) (targets, except []string, sets bool) {
	t.Helper()
	for _, it := range u.sessions.get(sc.session.Session).try.Load().load().items {
		if it.edit == look {
			return it.layer.Areas(), it.layer.Except, it.set["place"]
		}
	}
	t.Fatalf("no edit of %s", look)
	return nil, nil, false
}

func TestTakeOffHereKeepsTheEditLessThatPlace(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	u := r.uiOf()
	sc, other := r.screen(""), r.screen("")
	a := r.push("everything", "#ff0000")
	b := r.push("everything", "#00ff00")
	// This screen's edit of a sets its own place (a bar's end dragged in): everything but the porch.
	sc.do("tryon.change", "", map[string]any{"edit": a, "place": map[string]any{"targets": []string{"everything"}, "except": []string{"porch"}}}).must(t)
	// Its edit of b sets only a color; another screen's edit of a sets a place of its own.
	sc.do("tryon.change", "", colored(b, "#0000ff")).must(t)
	other.do("tryon.change", "", map[string]any{"edit": a, "place": map[string]any{"targets": []string{"everything"}, "except": []string{}}}).must(t)

	if sc.do("look.take_off", "", map[string]any{"look": a, "place": "yard"}).must(t).Dropped {
		t.Fatalf("an edit kept less the place is not let go of")
	}
	if got := r.layer(a).Except; !slices.Equal(got, []string{"yard"}) {
		t.Fatalf("the house look's except: %v", got)
	}
	if _, except, sets := editPlace(t, u, sc, a); !sets || !slices.Equal(except, []string{"porch", "yard"}) {
		t.Fatalf("this screen's edit keeps its place less the yard: except %v (sets %v)", except, sets)
	}
	if _, except, _ := editPlace(t, u, other, a); len(except) != 0 {
		t.Fatalf("another screen's edit is not touched: except %v", except)
	}

	sc.do("look.take_off", "", map[string]any{"look": b, "place": "shed"}).must(t)
	if _, except, sets := editPlace(t, u, sc, b); sets || !slices.Equal(except, []string{"shed"}) {
		t.Fatalf("an edit that sets no place follows the house's: except %v (sets %v)", except, sets)
	}

	// An edit on the shed alone, at 13%, the look then taken off the shed: nothing of the edit's own place is
	// left, so that edit alone is let go of. It is not widened to the house's place, where it would show 13%
	// on everything but the shed (review 1, M2), and the screen's other edits wait on.
	c := r.push("everything", "#ffffff")
	sc.do("tryon.change", "", map[string]any{"edit": c, "settings": map[string]any{"brightness": 0.13}, "place": map[string]any{"targets": []string{"shed"}, "except": []string{}}}).must(t)
	out := sc.do("look.take_off", "", map[string]any{"look": c, "place": "shed"}).must(t)
	if !out.Dropped {
		t.Fatalf("the reply says the change waiting was let go of (review 2, S1): %+v", out)
	}
	var edits []string
	for _, it := range u.sessions.get(sc.session.Session).try.Load().load().items {
		edits = append(edits, it.edit)
	}
	if slices.Contains(edits, c) || !slices.Contains(edits, a) || !slices.Contains(edits, b) {
		t.Fatalf("the edit left on nothing is let go of alone: edits waiting %v (a %s, b %s, c %s)", edits, a, b, c)
	}
	if got := r.layer(c).Except; !slices.Equal(got, []string{"shed"}) {
		t.Fatalf("the house look is taken off the shed: except %v", got)
	}
}
