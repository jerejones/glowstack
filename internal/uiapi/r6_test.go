// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// A fix holds at the house version it was given at (decision 19): a
// look edited after it (white to black, black to white, or another look
// over it) moves the house, and the fix is refused as "changed", raising
// nothing. Until a frame of the house as it is now is sampled, what its
// lights do is not known (decision 20); after one, and the fix given
// then, the record says what is lit, as the fakes show.
func TestAFixHoldsAtItsVersion(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name     string
		from, to string
		other    bool // edit another look over it instead
		lit      bool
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
			if fix1 == nil || fix1.Version != r.a.HouseVersion().String() || fix1.Text != "Raise the whole house to 100%" {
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
			// Before a frame of the house as it is: not known.
			w, _ := r.u.whyLook(r.u.gens.get(r.a), id)
			if w.Lit != 0 || w.Unknown != w.Lights || !strings.Contains(w.Steps[5].Text, "has changed") {
				t.Errorf("before a sample: %d lit, %d unknown of %d, %q", w.Lit, w.Unknown, w.Lights, w.Steps[5].Text)
			}
			// The fix from before the edit is refused, raising nothing.
			if refused := r.raise(fix1.Look, fix1.Version); refused == nil || refused.Code != "changed" {
				t.Errorf("the old fix: %+v", refused)
			}
			if r.a.Brightness().Master != 0 {
				t.Fatal("the refused fix raised the house")
			}
			// Sampled, the fix given now is accepted and sets what it says;
			// then the record says what is lit.
			r.samples(t, &seq, start.Add(3*time.Second))
			w, _ = r.u.whyLook(r.u.gens.get(r.a), id)
			f := w.Steps[1].Fix
			if refused := r.raise(f.Look, f.Version); refused != nil {
				t.Fatalf("the new fix: %+v", refused)
			}
			sent := r.samples(t, &seq, start.Add(6*time.Second))
			lit := r.litIn(sent, "porch")
			if (lit > 0) != c.lit {
				t.Errorf("the fakes' porch has %d lit", lit)
			}
			if after := r.why("porch"); after.Lit != lit {
				t.Errorf("why says %d lit; the fakes %d", after.Lit, lit)
			}
		})
	}
}

// raise runs dimmer.raise for look, naming version, as a screen does.
func (r *agreeRig) raise(look, version string) *ErrorDetail {
	r.cmd++
	id := fmt.Sprintf("raise-%d", r.cmd)
	_, refused := r.u.do(context.Background(), "dimmer.raise", commandTable["dimmer.raise"], CommandRequest{ID: id},
		&DimmerRaise{Look: look, Version: version}, id, journal.API, r.u.clock.ms())
	return refused
}
