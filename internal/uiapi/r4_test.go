// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/uiapi/claim"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// samples takes claim.WindowSize samples through the rig's frames and returns
// what each light was sent in each.
func (r *agreeRig) samples(t *testing.T, seq *uint64, start time.Time) [][][]byte {
	t.Helper()
	var sent [][][]byte
	for k := range claim.WindowSize {
		at := start.Add(time.Duration(k+1) * 500 * time.Millisecond)
		*seq++
		sent = append(sent, r.frame(t, *seq, at, true))
		*seq++
		r.frame(t, *seq, at.Add(25*time.Millisecond), false)
	}
	return sent
}

// litIn counts the lights of strip id lit in some sample.
func (r *agreeRig) litIn(sent [][][]byte, id string) int {
	g := r.u.gens.get(r.a)
	st := g.site.Strips[slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == id })]
	n := 0
	for p := st.First; p <= st.Last; p++ {
		for _, s := range sent {
			if lit8(s[p]) {
				n++
				break
			}
		}
	}
	return n
}

func (r *agreeRig) why(id string) Why {
	g := r.u.gens.get(r.a)
	h, paths := r.u.houseDetail()
	si := slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == id })
	w, _ := r.u.whyStripIn(g, h, paths, si)
	return w
}

func (r *agreeRig) put(t *testing.T, target, color string, extra map[string]any) string {
	t.Helper()
	params := map[string]any{"color": color, "fade_in": "0 s", "fade_out": "0 s"}
	for k, v := range extra {
		params[k] = v
	}
	l, err := r.a.Stack.Push(journal.API, stack.Layer{Effect: "solid", Target: target, Params: params})
	if err != nil {
		t.Fatal(err)
	}
	return l.ID
}

// A power limit's scale is read per light from the bytes sent, never from
// a controller's rounded figure (review 4 of WP2, M1): a global scale
// below half a percent still lets the porch light, and an output at its
// limit darkens its own strips only.
func TestPowerIsReadFromWhatIsSent(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name  string
		edits []configEdit
		strip string
	}{
		{"a scale below half a percent", []configEdit{{"controllers.yaml", `max_ma: 5000`, "max_ma: 650"}}, "porch"},
		{"one output at its limit", []configEdit{{"glowstack.yaml", `group: global`, "group: output"},
			{"controllers.yaml", `count: 484, max_ma: 4000`, "count: 484, max_ma: 484"}}, "tower"},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRigWith(t, c.edits...)
			r.put(t, "everything", "#ffffff", nil)
			seq := uint64(0)
			sent := r.samples(t, &seq, r.clock.Now())
			lit := r.litIn(sent, c.strip)
			w := r.why(c.strip)
			if w.Lit != lit || lit == 0 {
				t.Errorf("why says %d lit; the fakes %d", w.Lit, lit)
			}
			if lit > 0 && (slices.Contains(w.DarkStrips, c.strip) || w.Steps[2].Status == "blocking" && w.Steps[2].Lights >= w.Lights) {
				t.Errorf("a lit strip reads dark: %v, power %+v", w.DarkStrips, w.Steps[2])
			}
			if c.strip == "tower" {
				// The eave's output is at its limit: its lights are dark by
				// the power limit.
				e := r.why("shed-eave")
				if e.Lit != r.litIn(sent, "shed-eave") || e.Steps[2].Status != "blocking" {
					t.Errorf("the eave: %d lit, power %+v", e.Lit, e.Steps[2])
				}
			}
		})
	}
}

// The dimmer fix says what it sets (decision 20; review 4 of WP2's
// cases): another dimmer left low, or a low level remembered to restore,
// and the fix names the level it restores; after it, the record says
// whether the porch is lit, as the fakes show.
func TestTheRaiseIsReadAtItsLevels(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name       string
		brightness float64
		front      float64
		remember   float64 // the porch's level before 0
		words      string  // what the fix says, written out
	}{
		{"another dimmer left low", 0.01, 0.001, 1, "Raise Porch to 100%"},
		{"a low level remembered", 0.5, 1, 0.002, "Raise Porch to 0.2%"},
		{"a raise that lights it", 1, 1, 1, "Raise Porch to 100%"},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newAgreeRig(t, false)
			a, u := r.a, r.u
			setLevels(t, a, 1, map[string]float64{"front": c.front, "porch": c.remember})
			setLevels(t, a, 1, map[string]float64{"front": c.front, "porch": 0})
			id := r.put(t, "porch", "#ffffff", map[string]any{"brightness": c.brightness})
			seq := uint64(0)
			start := r.clock.Now()
			r.samples(t, &seq, start)
			w, _ := u.whyLook(u.gens.get(a), id)
			fix := w.Steps[1].Fix
			if fix == nil || fix.Command != "dimmer.raise" {
				t.Fatalf("no dimmer fix: %+v", w.Steps[1])
			}
			if want := c.words; fix.Text != want {
				t.Errorf("the fix says %q, want %q", fix.Text, want)
			}
			if refused := r.raise(fix.Look, fix.Version); refused != nil {
				t.Fatal(refused)
			}
			if lv := a.Brightness().Zones["porch"]; lv != c.remember {
				t.Errorf("the fix set the porch to %v", lv)
			}
			sent := r.samples(t, &seq, start.Add(5*time.Second))
			lit := r.litIn(sent, "porch")
			if w := r.why("porch"); w.Lit != lit {
				t.Errorf("after the raise why says %d lit; the fakes %d", w.Lit, lit)
			}
		})
	}
}

func w2lights(t *testing.T, u *ui, id string) []int32 {
	t.Helper()
	_, paths := u.houseDetail()
	for _, p := range paths {
		if p.id == id {
			return p.lights
		}
	}
	t.Fatalf("no look %s", id)
	return nil
}
