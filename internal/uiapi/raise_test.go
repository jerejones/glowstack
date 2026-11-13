// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// dimmer.raise raises only the dimmers at 0% that keep the look dark, each
// to its last level above zero, else 100%, and says what else that lights.
// On examples/fictional the front zone is everything (so it is named
// "Everything") and the porch zone the porch.
func TestDimmerRaise(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	shed := r.push("shed", "#ff0000")
	yard := r.push("yard", "#00ff00")
	porch := r.push("porch", "#0000ff")
	set := func(zone string, levels ...float64) {
		for _, v := range levels {
			var err error
			if zone == "" {
				err = r.a.SetMaster(journal.API, v)
			} else {
				err = r.a.SetZoneBrightness(journal.API, zone, v)
			}
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	set("front", 0.8, 0)
	set("porch", 0) // from 100%
	set("", 0.5, 0) // the whole house
	sc := r.screen("Hall phone")

	// The shed is hidden by the house and the front zone, not the porch's.
	a := sc.do("dimmer.raise", "", map[string]any{"look": shed}).must(t)
	if r.level("") != 0.5 || r.level("front") != 0.8 || r.level("porch") != 0 {
		t.Errorf("after the raise: house %v, front %v, porch %v", r.level(""), r.level("front"), r.level("porch"))
	}
	if len(a.Raised) != 2 || a.Raised[0] != (RaisedDimmer{Zone: "", Name: "the whole house", From: 0, To: 0.5}) ||
		a.Raised[1] != (RaisedDimmer{Zone: "front", Name: "Everything", From: 0, To: 0.8}) {
		t.Errorf("raised %+v", a.Raised)
	}
	// The yard and the porch are on the whole house too, the porch though
	// its own zone stays at 0% (decision 20: where the looks are, not what
	// will light; review 8, S1).
	if !slices.Equal(lookIDs(a.Also), []string{porch, yard}) {
		t.Errorf("also on %+v", a.Also)
	}
	if a.Text != "Hall phone raised the whole house to 50% and Everything to 80%. Also on the whole house: Solid on Porch and Solid on Yard." {
		t.Errorf("text %q", a.Text)
	}
	if *a.Undo != "Set the whole house back to 0% and set Everything back to 0%" {
		t.Errorf("undo %q", *a.Undo)
	}
	sc.do("dimmer.raise", "", map[string]any{"look": shed}).refused(t, "nothing_to_raise")

	// The porch: its own zone, to 100%, the last level it had above zero.
	a = sc.do("dimmer.raise", "", map[string]any{"look": porch}).must(t)
	if r.level("porch") != 1 || len(a.Raised) != 1 || len(a.Also) != 0 {
		t.Errorf("porch %v, %+v", r.level("porch"), a)
	}
	// Undo puts them back to 0, a step at a time.
	sc.do("undo", "", nil).must(t)
	sc.do("undo", "", nil).must(t)
	if r.level("") != 0 || r.level("front") != 0 || r.level("porch") != 0 {
		t.Errorf("after undo: house %v, front %v, porch %v", r.level(""), r.level("front"), r.level("porch"))
	}

	// The try-on form: this screen has none (slice F5b makes them).
	sc.do("dimmer.raise", "", sc.withTry(map[string]any{"tryon": true})).refused(t, "no_tryon")
	r.send("dimmer.raise", CommandRequest{}, map[string]any{"tryon": true}).refused(t, "needs_session")
	sc.do("dimmer.raise", "", map[string]any{}).refused(t, "bad_request")
	sc.do("dimmer.raise", "", map[string]any{"look": "999"}).refused(t, "not_found")
	// Without a session, for a look, it works as the API's.
	if a := r.send("dimmer.raise", CommandRequest{}, map[string]any{"look": porch}).must(t); a.Text != "API raised the whole house to 50%, Everything to 80% and Porch to 100%. Also on the whole house: Solid on Yard and Solid on Shed." {
		t.Errorf("text %q", a.Text)
	}
}

// The rule on its own, for any lights: what the try-on form and the light
// path use.
func TestRaiseFor(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	porch, _ := r.a.Current().Layout.Area("porch")
	if got := u.raiseFor(liveView{r.a}, porch.Pixels, ""); len(got.changes) != 0 {
		t.Errorf("nothing at 0%%: %+v", got)
	}
	_ = r.a.SetZoneBrightness(journal.API, "porch", 0.3)
	_ = r.a.SetZoneBrightness(journal.API, "porch", 0)
	got := u.raiseFor(liveView{r.a}, porch.Pixels, "")
	if len(got.changes) != 1 || got.changes[0].Zone != "porch" || got.changes[0].Level != 0.3 {
		t.Errorf("porch at 0%%: %+v", got)
	}
	if got := u.raiseFor(liveView{r.a}, nil, ""); len(got.changes) != 0 {
		t.Errorf("no lights: %+v", got)
	}
}

func lookIDs(ls []LookRef) []string {
	var out []string
	for _, l := range ls {
		out = append(out, l.ID)
	}
	return out
}
