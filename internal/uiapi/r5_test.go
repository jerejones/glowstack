// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
)

// A raise is promised on the frame it produces, the power limit worked out
// for the new demand (review 5 of WP2, M1). With the shed's supply limit
// just above its idle current, raising the whole house from 0% lights
// nothing: the promise says so, and the fakes, after the command is run,
// show nothing lit. With the site's limit the same raise lights the
// porch, as promised.
func TestTheRaiseIsPromisedThroughTheLimit(t *testing.T) {
	for _, c := range []struct {
		name  string
		limit string
		lit   bool
	}{
		{"a limit that takes it all", "605", false},
		{"the site's limit", "5000", true},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRigWith(t, configEdit{"glowstack.yaml", `dither: true`, "dither: false"},
				configEdit{"controllers.yaml", `max_ma: 5000`, "max_ma: " + c.limit})
			setLevels(t, r.a, 0, nil)
			id := r.put(t, "everything", "#ffffff", nil)
			seq := uint64(0)
			start := r.clock.Now()
			r.samples(t, &seq, start)
			w, _ := r.u.whyLook(r.u.gens.get(r.a), id)
			fix := w.Steps[1].Fix
			if fix == nil || fix.Command != "dimmer.raise" {
				t.Fatalf("no raise offered: %+v", w.Steps[1])
			}
			promised := slices.Contains(fix.promise.IDs("lit"), id)
			t.Logf("fix: %s. %s", fix.Text, fix.Also)
			if promised != c.lit {
				t.Errorf("the fix says %q", fix.Also)
			}
			rs := r.u.raiseFor(liveView{r.a}, w2lights(t, r.u, id), id)
			if _, err := r.a.SetDimmers(journal.API, rs.changes, nil); err != nil {
				t.Fatal(err)
			}
			sent := r.samples(t, &seq, start.Add(5*time.Second))
			if lit := r.litIn(sent, "porch"); (lit > 0) != promised {
				t.Errorf("the fix promised light %v; the fakes' porch has %d lit", promised, lit)
			}
			// The strip asked about afterwards says where the look is, not
			// that it shows, when the record has nothing lit (M3).
			after := r.why("porch")
			if !c.lit && strings.Contains(after.Steps[0].Text, "shows") {
				t.Errorf("look step %q with %d lit", after.Steps[0].Text, after.Lit)
			}
			if c.lit && after.Steps[0].Text != "Solid shows on Porch." {
				t.Errorf("look step %q with %d lit", after.Steps[0].Text, after.Lit)
			}
		})
	}
}

// The power step says what the record shows the limit did (review 5 of
// WP2, M2): two looks mixed on the house under a supply limit that holds
// them back, though not to black, are said to be held back, for the look
// on top and for a strip; with no limit, not held back.
func TestThePowerStepIsTheRecord(t *testing.T) {
	for _, c := range []struct {
		name  string
		edits []configEdit
		held  bool
	}{
		{"held back", []configEdit{{"glowstack.yaml", `dither: true`, "dither: false"}, {"controllers.yaml", `max_ma: 5000`, "max_ma: 1000"}}, true},
		{"no limit", noDitherNoLimit, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRigWith(t, c.edits...)
			r.put(t, "everything", "#ff0000", nil)
			id := r.put(t, "everything", "#0000ff", map[string]any{"opacity": 0.5})
			seq := uint64(0)
			sent := r.samples(t, &seq, r.clock.Now())
			if r.litIn(sent, "porch") == 0 {
				t.Fatal("nothing lit")
			}
			w, _ := r.u.whyLook(r.u.gens.get(r.a), id)
			for _, step := range []WhyStep{w.Steps[2], r.why("shed-eave").Steps[2]} {
				t.Logf("power: %s", step.Text)
				said := !strings.Contains(step.Text, "isn't holding") && strings.Contains(step.Text, "holding")
				if strings.HasPrefix(step.Text, "You asked for") {
					said = true // E3b's line: only when held back
				}
				if said != c.held {
					t.Errorf("power step %q", step.Text)
				}
			}
		})
	}
}

// A strip that is not working is fixed by working on it: the fix is the
// instruction, never a promise that it lights, which a strip under no look
// or a dimmer at 0% would not (review 5 of WP2, M3).
func TestAStripFixIsAnInstruction(t *testing.T) {
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	setLevels(t, a, 0, nil)
	site := siteOf(t, a)
	seen := map[string]bool{}
	for _, s := range site.Strips {
		if s.Condition == ConditionWorking || seen[s.Condition] {
			continue
		}
		seen[s.Condition] = true
		measureNow(t, a, u)
		w, _ := u.whyStrip(u.gens.get(a), s.ID)
		f := w.Steps[4].Fix
		want := map[string]string{ConditionNotWired: "Wire ", ConditionRepair: "Repair ", ConditionReplace: "Replace "}[s.Condition]
		if f == nil || !strings.HasPrefix(f.Text, want) || strings.Contains(strings.ToLower(f.Text), "light") {
			t.Errorf("%s (%s): fix %+v", s.ID, s.Condition, f)
		}
	}
	if len(seen) < 3 {
		t.Errorf("conditions seen: %v", seen)
	}
}
