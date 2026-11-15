// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// TestTheFirstCauseIsTheOneThatExplainsMost holds FX1c's PT14: the cause said first, and the step marked as the break,
// is the one that stops the most lights, a fact about the house before a choice on a tie (FX1, D6). A small covered part
// no longer leads over strips not wired that explain most of the dark. The path keeps its six steps in their order.
func TestTheFirstCauseIsTheOneThatExplainsMost(t *testing.T) {
	step := func(s, status string, n int) WhyStep { return WhyStep{Step: s, Status: status, Lights: n} }
	for _, c := range []struct {
		name  string
		steps []WhyStep
		want  int
	}{
		{"a small covered part, many lights on strips not wired", []WhyStep{step(stepLook, "blocking", 40), step(stepDimmers, "fine", 0), step(stepPower, "fine", 0), step(stepControllers, "fine", 0), step(stepStrips, "blocking", 900), step(stepHouse, "blocking", 940)}, 4},
		{"a tie: the fact before the choice", []WhyStep{step(stepLook, "fine", 0), step(stepDimmers, "blocking", 300), step(stepPower, "fine", 0), step(stepControllers, "fine", 0), step(stepStrips, "blocking", 300), step(stepHouse, "blocking", 300)}, 4},
		{"one step stops them", []WhyStep{step(stepLook, "blocking", 12), step(stepDimmers, "fine", 0), step(stepPower, "fine", 0), step(stepControllers, "fine", 0), step(stepStrips, "fine", 0), step(stepHouse, "blocking", 12)}, 0},
		{"nothing stops them", []WhyStep{step(stepLook, "fine", 0), step(stepHouse, "fine", 0)}, -1},
	} {
		if got := firstBlocking(c.steps); got != c.want {
			t.Errorf("%s: the break is step %d, want %d", c.name, got, c.want)
		}
	}
	r := pathResult{stopped: map[string]int{stepLook: 40, stepStrips: 900}, causes: map[string]map[string]int{stepLook: {"covered": 40}, stepStrips: {"not_wired": 900}}}
	if s, c := r.firstCause(); s != stepStrips || c != "not_wired" {
		t.Errorf("Tonight's first cause: %s/%s, want strips/not_wired", s, c)
	}
}

// TestALoweredDimmerIsNotFine holds FX1c's PT15: on the dimmers step, "Fine" (no cause) only when no dimmer over these
// lights is under 100%; under 100% and above 0 the step is not the break and not a fault, and says which dimmers and to
// what; at 0 it is the break, as before.
func TestALoweredDimmerIsNotFine(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	g := u.gens.get(r.a)
	r.pushLook("yard", "solid", map[string]any{"color": "#ff0000"})
	r.measured(1)
	_, paths := u.houseDetail()
	lp := paths[0]
	dimmers := func(master float64) WhyStep {
		h := u.pathNow(g)
		h.master = master
		res := h.walk(lp.input(), false)
		return h.steps(res, lp.lights, h.lit(lp), WhyStep{Step: "look", Status: "fine"}, lp.id, lp.name, 1, lp.lights)[1]
	}
	if d := dimmers(1); d.Status != "fine" || d.Cause != "" || d.Title != "Dimmers" {
		t.Errorf("at 100%%: %s/%s %q", d.Status, d.Cause, d.Title)
	}
	if d := dimmers(0.39); d.Status != "fine" || d.Cause != "lowered" || d.Title != "Dimmers: The whole house at 39%" {
		t.Errorf("at 39%%: %s/%s %q", d.Status, d.Cause, d.Title)
	}
	if d := dimmers(0); d.Status != "blocking" || d.Cause != "house_dimmer" {
		t.Errorf("at 0%%: %s/%s %q", d.Status, d.Cause, d.Title)
	}
}

// FX1c, PT14 with FX1's D11: the first cause is the confirmed one that explains most of the dark; controllers that do
// not answer leave their lights not known, so they lead only when nothing confirmed stops a light (the Workshop's
// O3: a strip with no look on it, its controller not answering, says first that no look is on it).
func TestAConfirmedCauseLeadsAControllerNotAnswering(t *testing.T) {
	for _, c := range []struct {
		name        string
		stopped     map[string]int
		causes      map[string]map[string]int
		step, cause string
	}{
		{"no look, controller not answering", map[string]int{stepControllers: 373, stepLook: 373},
			map[string]map[string]int{stepControllers: {"not_answering": 373}, stepLook: {"no_look": 373}}, stepLook, "no_look"},
		{"controller only", map[string]int{stepControllers: 40},
			map[string]map[string]int{stepControllers: {"not_answering": 40}}, stepControllers, "not_answering"},
		{"fewer lights confirmed still lead", map[string]int{stepControllers: 300, stepStrips: 20},
			map[string]map[string]int{stepControllers: {"not_answering": 300}, stepStrips: {"not_wired": 20}}, stepStrips, "not_wired"},
	} {
		step, cause := pathResult{stopped: c.stopped, causes: c.causes}.firstCause()
		if step != c.step || cause != c.cause {
			t.Errorf("%s: first cause %s/%s, want %s/%s", c.name, step, cause, c.step, c.cause)
		}
	}
}
