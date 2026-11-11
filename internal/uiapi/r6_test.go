// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// A promise holds at the house version it was worked out at (review 6 of
// WP2, M1): a look edited after the samples (white to black, black to
// white, or another look on the same lights) leaves no sample of the
// house as it is, so nothing is promised until one comes; the fix
// worked out before the edit is refused as "changed" and raises nothing;
// and the fix worked out after a new sample does what it says.
func TestAPromiseHoldsAtItsVersion(t *testing.T) {
	for _, c := range []struct {
		name         string
		from, to     string
		other        bool // edit another look over it instead
		litAfterEdit bool
	}{
		{"white to black", "#ffffff", "#000000", false, false},
		{"black to white", "#000000", "#ffffff", false, true},
		{"another look changed", "#ffffff", "", true, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRig(t, false)
			setLevels(t, r.a, 0, nil)
			id := r.put(t, "porch", c.from, nil)
			other := ""
			if c.other {
				// A look over it adding nothing; edited to an opaque black.
				other = r.put(t, "porch", "#000000", map[string]any{"blend": "add"})
			}
			seq := uint64(0)
			start := r.clock.Now()
			r.samples(t, &seq, start)
			before, _ := r.u.whyLook(r.u.gens.get(r.a), id)
			fix1 := before.Steps[1].Fix
			if fix1 == nil || fix1.Version != r.a.HouseVersion().String() {
				t.Fatalf("fix %+v at %s", fix1, r.a.HouseVersion())
			}
			edit, color := id, c.to
			if c.other {
				edit, color = other, "#000000"
			}
			if _, err := r.a.Stack.Edit(journal.API, edit, func(l *stack.Layer) {
				l.Params["color"] = color
				if c.other {
					l.Params["blend"] = "over"
				}
			}); err != nil {
				t.Fatal(err)
			}
			// Before a sample of the house as it is: nothing promised.
			w, _ := r.u.whyLook(r.u.gens.get(r.a), id)
			f := w.Steps[1].Fix
			if f == nil || len(f.promise.IDs("lit")) != 0 || len(f.promise.IDs("dark")) != 0 || !strings.Contains(f.Also, "not known") {
				t.Errorf("before a sample: %+v", f)
			}
			if w.Lit != 0 || w.Unknown != w.Lights {
				t.Errorf("before a sample: %d lit, %d unknown of %d", w.Lit, w.Unknown, w.Lights)
			}
			// The fix from before the edit is refused, raising nothing.
			if refused := r.raise(fix1.Look, fix1.Version); refused == nil || refused.Code != "changed" {
				t.Errorf("the old fix: %+v", refused)
			}
			if r.a.Brightness().Master != 0 {
				t.Fatal("the refused fix raised the house")
			}
			// Sampled, the fix says what it does, and does it.
			r.samples(t, &seq, start.Add(3*time.Second))
			w, _ = r.u.whyLook(r.u.gens.get(r.a), id)
			f = w.Steps[1].Fix
			promised := len(f.promise.IDs("lit")) > 0
			if promised != c.litAfterEdit {
				t.Errorf("after a sample: %q", f.Also)
			}
			if refused := r.raise(f.Look, f.Version); refused != nil {
				t.Fatalf("the new fix: %+v", refused)
			}
			sent := r.samples(t, &seq, start.Add(6*time.Second))
			if lit := r.litIn(sent, "porch"); (lit > 0) != promised {
				t.Errorf("promised %v (%q); the fakes' porch has %d lit", promised, f.Also, lit)
			}
		})
	}
}

// raise runs dimmer.raise for look, naming version, as a screen does.
func (r *agreeRig) raise(look, version string) *ErrorDetail {
	r.cmd++
	id := fmt.Sprintf("raise-%d", r.cmd)
	_, refused := r.u.do("dimmer.raise", commandTable["dimmer.raise"], CommandRequest{ID: id},
		&DimmerRaise{Look: look, Version: version}, id, journal.API, r.u.clock.ms())
	return refused
}
