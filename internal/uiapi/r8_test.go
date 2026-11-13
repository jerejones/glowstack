// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// One decision per answer (review 8 of WP2, M1): a look's record read by
// one reading of the house is not used by an answer made at another. The
// house is read (houseDetail), then a look changes, then the answer is
// made: what its lights do is not known, for all of it, the look's own
// step included: no "darkens" sentence, no blocking step, no fix. The
// same for a strip.
func TestOneAnswerOneMeasurement(t *testing.T) {
	t.Parallel()
	r := newAgreeRig(t, false)
	g := r.u.gens.get(r.a)
	r.put(t, "porch", "#ff0000", nil)
	top := r.put(t, "porch", "#000000", nil)
	seq := uint64(0)
	r.samples(t, &seq, r.clock.Now())
	if w := r.why("porch"); w.Lit != 0 || w.Steps[0].Status != "blocking" {
		t.Fatalf("before: %d lit, look step %+v", w.Lit, w.Steps[0])
	}
	h, paths := r.u.houseDetail()
	if _, err := r.a.Stack.Edit(journal.API, top, func(l *stack.Layer) { l.Params["color"] = "#ffffff" }); err != nil {
		t.Fatal(err)
	}
	w, _ := r.u.whyLookIn(g, h, paths, top)
	si := slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == "porch" })
	ws, _ := r.u.whyStripIn(g, h, paths, si)
	for _, c := range []struct {
		name string
		w    Why
	}{{"look", w}, {"strip", ws}} {
		if c.w.Lit != 0 || c.w.Unknown != c.w.Lights {
			t.Errorf("%s: %d lit, %d unknown of %d", c.name, c.w.Lit, c.w.Unknown, c.w.Lights)
		}
		for _, s := range c.w.Steps[:5] {
			if s.Status == "blocking" || s.Fix != nil || strings.Contains(s.Text, "darkens") || strings.Contains(s.Text, "black") {
				t.Errorf("%s: step %s from a record of another version: %+v", c.name, s.Step, s)
			}
		}
	}
}

// A fix's words are the level it sets (review 8 of WP2, M2): a porch
// remembered at 0.2% is raised to 0.2%, and says so; the house at 40.4%
// says 40.4%.
func TestAFixSaysTheLevelItSets(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		remember float64
		words    string
		sets     float64
	}{
		{0.002, "Raise Porch to 0.2%", 0.002},
		{0.404, "Raise Porch to 40.4%", 0.404},
		{0.5, "Raise Porch to 50%", 0.5},
		{1, "Raise Porch to 100%", 1},
		// Review 9's: the offered level is on the grid its words name.
		{1e-9, "Raise Porch to 0.1%", 0.001},
		{0.404000004, "Raise Porch to 40.4%", 0.404},
		{0.999999999, "Raise Porch to 99.9%", 0.999},
	} {
		r := newAgreeRig(t, false)
		setLevels(t, r.a, 1, map[string]float64{"porch": c.remember})
		setLevels(t, r.a, 1, map[string]float64{"porch": 0})
		id := r.put(t, "porch", "#ffffff", nil)
		seq := uint64(0)
		r.samples(t, &seq, r.clock.Now())
		w, _ := r.u.whyLook(g8(r), id)
		f := w.Steps[1].Fix
		if f == nil || f.Text != c.words {
			t.Errorf("remembered %v: fix %+v, want %q", c.remember, f, c.words)
			continue
		}
		if refused := r.raise(f.Look, f.Version); refused != nil {
			t.Fatal(refused)
		}
		if lv := r.a.Brightness().Zones["porch"]; lv != c.sets {
			t.Errorf("%q set the porch to %v", c.words, lv)
		}
		// The diagnosis says the level set, in the same words.
		w, _ = r.u.whyLook(g8(r), id)
		if want := "Porch " + strings.TrimPrefix(c.words, "Raise Porch to "); !strings.Contains(w.Steps[1].Text, want) {
			t.Errorf("%q: the dimmers step says %q", c.words, w.Steps[1].Text)
		}
	}
}

func g8(r *agreeRig) *genData { return r.u.gens.get(r.a) }

// A look the power limit makes black only in part is said to be so in
// part (review 8 of WP2, M3): the eave's output limited at its idle
// current, a white look on everything; the power step says how many of
// its lights the limit has at 0%, never that it lets no light through.
func TestPowerWordsSayHowMany(t *testing.T) {
	t.Parallel()
	edits := append(slicesClone(noDitherNoLimit), configEdit{"glowstack.yaml", `group: global`, "group: output"},
		configEdit{"controllers.yaml", `count: 484, max_ma: 0`, "count: 484, max_ma: 400"})
	r := newAgreeRigWith(t, edits...)
	id := r.put(t, "everything", "#ffffff", nil)
	seq := uint64(0)
	sent := r.samples(t, &seq, r.clock.Now())
	w, _ := r.u.whyLook(g8(r), id)
	p := w.Steps[2]
	if r.litIn(sent, "shed-eave") != 0 || w.Lit == 0 || p.Status != "blocking" {
		t.Fatalf("setup: eave %d lit, look %d lit, power %+v", r.litIn(sent, "shed-eave"), w.Lit, p)
	}
	if strings.Contains(p.Title+p.Text, "no light through") || strings.Contains(p.Text, "has these lights at 0%") {
		t.Errorf("a part limited, said as all: %q %q", p.Title, p.Text)
	}
	if !strings.Contains(p.Text, " of ") {
		t.Errorf("a part limited, without how many: %q", p.Text)
	}
}

func slicesClone[T any](s []T) []T { return append([]T(nil), s...) }

// "Also on {zone}" is where looks are, nothing more (review 8 of WP2, S1):
// the whole house and the porch at 0%, a look on the shed and one on the
// porch; the shed's fix raises the whole house only, and names the
// porch's look as on the whole house, though the porch's own dimmer stays
// at 0%.
func TestAlsoOnIsWhereLooksAre(t *testing.T) {
	t.Parallel()
	r := newAgreeRig(t, false)
	setLevels(t, r.a, 0, map[string]float64{"porch": 0})
	shed := r.put(t, "shed", "#ffffff", nil)
	porch := r.put(t, "porch", "#ff0000", nil)
	seq := uint64(0)
	r.samples(t, &seq, r.clock.Now())
	w, _ := r.u.whyLook(g8(r), shed)
	f := w.Steps[1].Fix
	if f == nil || f.Text != "Raise the whole house to 100%" {
		t.Fatalf("the fix: %+v", f)
	}
	if !slices.ContainsFunc(f.AlsoLooks, func(l LookRef) bool { return l.ID == porch }) || !strings.Contains(f.Also, "Solid on Porch") {
		t.Errorf("the porch's look is on the whole house: %q %+v", f.Also, f.AlsoLooks)
	}
}
