// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"testing"
	"time"
)

// A fix says what it sets, and after it the record says what is lit and
// names the next step that blocks (decision 20; review 5 of WP2's case):
// with the shed's supply limit just above its idle current, raising the
// whole house from 0% sets it to 100%, and the porch stays dark, the
// power limit now the blocking step; with the site's limit the porch is
// lit. Both read from what the fakes are sent.
func TestAfterAFixTheRecordSays(t *testing.T) {
	t.Parallel()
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
			if fix == nil || fix.Command != "dimmer.raise" || fix.Text != "Raise the whole house to 100%" {
				t.Fatalf("the fix: %+v", fix)
			}
			if refused := r.raise(fix.Look, fix.Version); refused != nil {
				t.Fatal(refused)
			}
			if r.a.Brightness().Master != 1 {
				t.Fatalf("the fix set the house to %v", r.a.Brightness().Master)
			}
			sent := r.samples(t, &seq, start.Add(5*time.Second))
			lit := r.litIn(sent, "porch")
			if (lit > 0) != c.lit {
				t.Fatalf("the fakes' porch has %d lit", lit)
			}
			after := r.why("porch")
			if after.Lit != lit {
				t.Errorf("why says %d lit; the fakes %d", after.Lit, lit)
			}
			step, cause := whyFirst(after)
			switch {
			case c.lit && after.Steps[0].Text != "Solid shows on Porch.":
				t.Errorf("look step %q with %d lit", after.Steps[0].Text, after.Lit)
			case !c.lit && (step != "power" || strings.Contains(after.Steps[0].Text, "shows")):
				t.Errorf("dark: first %s/%s, look step %q", step, cause, after.Steps[0].Text)
			}
		})
	}
}

// The power step says what the record shows the limit did (review 5 of
// WP2, M2): two looks mixed on the house under a supply limit that holds
// them back, though not to black, are said to be held back, for the look
// on top and for a strip; with no limit, not held back.
func TestThePowerStepIsTheRecord(t *testing.T) {
	t.Parallel()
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
	t.Parallel()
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
		want := map[string]string{ConditionNotWired: " connected.", ConditionRepair: " repaired.", ConditionReplace: " replaced."}[s.Condition] // in a household's words (FX1, D15)
		if f == nil || !strings.HasPrefix(f.Text, "Have ") || !strings.HasSuffix(f.Text, want) || strings.Contains(strings.ToLower(f.Text), "light") {
			t.Errorf("%s (%s): fix %+v", s.ID, s.Condition, f)
		}
	}
	if len(seen) < 3 {
		t.Errorf("conditions seen: %v", seen)
	}
}
