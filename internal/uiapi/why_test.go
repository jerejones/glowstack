// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/uiapi/claim"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// whyOf asks the running program why a look (or a strip) is dark.
func (r *rig) whyOf(query string) Why {
	r.t.Helper()
	r.measured(1)
	var w Why
	if code := r.do("GET", r.url+APIPath+"why?"+query, nil, &w); code != http.StatusOK {
		r.t.Fatalf("why?%s: %d", query, code)
	}
	if len(w.Steps) != 6 {
		r.t.Fatalf("why?%s: %d steps", query, len(w.Steps))
	}
	for i, s := range w.Steps {
		if want := []string{"look", "dimmers", "power", "controllers", "strips", "house"}[i]; s.Step != want {
			r.t.Errorf("step %d is %s, want %s", i, s.Step, want)
		}
		checkFix(r.t, s)
	}
	return w
}

// checkFix fails a fix that would be a power command: a fix is a
// dimmer.raise or words.
func checkFix(t *testing.T, s WhyStep) {
	t.Helper()
	if s.Fix == nil {
		if s.Status == "blocking" && s.Step != "house" {
			t.Errorf("%s blocks with no fix", s.Step)
		}
		return
	}
	if s.Fix.Command != "" && s.Fix.Command != "dimmer.raise" {
		t.Errorf("%s: fix %q", s.Step, s.Fix.Command)
	}
	if low := strings.ToLower(s.Fix.Text); strings.Contains(low, "power off") || strings.Contains(low, "switch off") || strings.Contains(low, "turn off") {
		t.Errorf("%s: fix %q", s.Step, s.Fix.Text)
	}
}

// first is the first blocking step's step and cause.
func whyFirst(w Why) (string, string) {
	if w.First < 0 {
		return "", ""
	}
	return w.Steps[w.First].Step, w.Steps[w.First].Cause
}

func TestWhyEachCauseAlone(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")

	// Nothing stops it.
	lit := r.pushLook("porch", "solid", map[string]any{"color": "#ff0000"})
	w := r.whyOf("look=" + lit)
	if w.First != -1 || w.Lit != w.Lights || w.Lights == 0 || len(w.DarkStrips) != 0 {
		t.Errorf("a lit look: first %d, %d of %d lit, dark %v", w.First, w.Lit, w.Lights, w.DarkStrips)
	}
	for _, s := range w.Steps {
		if s.Status != "fine" {
			t.Errorf("a lit look: %s is %s: %s", s.Step, s.Status, s.Text)
		}
	}
	if r.houseLook(lit).NotShowing != nil {
		t.Error("a lit look has an amber line")
	}

	// A zone at 0%: the fix raises it, and says what else it lights.
	sc.do("dimmer.set", "d1", map[string]any{"zone": "porch", "level": 0}).must(t)
	w = r.whyOf("look=" + lit)
	if step, cause := whyFirst(w); step != "dimmers" || cause != "zone_dimmer" || w.Lit != 0 {
		t.Errorf("a zone at 0%%: %s %s, %d lit", step, cause, w.Lit)
	}
	d := w.Steps[1]
	if d.Title != "Dimmers: Porch is at 0%" || d.Fix == nil || d.Fix.Command != "dimmer.raise" || d.Fix.Look != lit || d.Fix.Text != "Raise Porch to 100%" {
		t.Errorf("the dimmer step: %+v %+v", d, d.Fix)
	}
	// The fix carries exactly what the press changes, so a screen sends that.
	if want := []RaisedDimmer{{Zone: "porch", Name: "Porch", From: 0, To: 1}}; !slices.Equal(d.Fix.Raises, want) {
		t.Errorf("the fix raises %+v, want %+v", d.Fix.Raises, want)
	}
	if !slices.Equal(w.DarkStrips, []string{"porch"}) {
		t.Errorf("dark strips %v", w.DarkStrips)
	}
	if ns := r.houseLook(lit).NotShowing; ns == nil || ns.Step != "dimmers" || ns.Text != "Porch is at 0%" {
		t.Errorf("amber line %+v", ns)
	}
	// Pressing the fix lights it.
	sc.do(d.Fix.Command, "d2", map[string]any{"look": d.Fix.Look}).must(t)
	if w := r.whyOf("look=" + lit); w.First != -1 {
		t.Errorf("after the fix: first %d", w.First)
	}

	// The whole house at 0%.
	sc.do("dimmer.set", "d3", map[string]any{"zone": "", "level": 0}).must(t)
	w = r.whyOf("look=" + lit)
	if step, cause := whyFirst(w); step != "dimmers" || cause != "house_dimmer" || w.Steps[1].Title != "Dimmers: the whole house is at 0%" {
		t.Errorf("the house at 0%%: %s %s %q", step, cause, w.Steps[1].Title)
	}
	if ns := r.houseLook(lit).NotShowing; ns == nil || ns.Text != "the whole house is at 0%" {
		t.Errorf("amber line %+v", ns)
	}
	sc.do("dimmer.set", "d4", map[string]any{"zone": "", "level": 1}).must(t)

	// The look's own brightness at 0.
	off := r.pushLook("yard", "solid", map[string]any{"color": "#ff0000", "brightness": 0})
	w = r.whyOf("look=" + off)
	if step, cause := whyFirst(w); step != "look" || cause != "no_light" || w.Steps[0].Fix == nil {
		t.Errorf("brightness 0: %s %s", step, cause)
	}
	if ns := r.houseLook(off).NotShowing; ns == nil || ns.Cause != "no_light" {
		t.Errorf("amber line %+v", ns)
	}

	// Fully covered.
	under := r.pushLook("porch", "solid", map[string]any{"color": "#00ff00"})
	r.pushLook("porch", "solid", map[string]any{"color": "#0000ff"})
	w = r.whyOf("look=" + under)
	if step, cause := whyFirst(w); step != "look" || cause != "covered" || !strings.HasPrefix(w.Steps[0].Title, "The look: hidden under") {
		t.Errorf("covered: %s %s %q", step, cause, w.Steps[0].Title)
	}

	// No look covers a strip.
	r.clear()
	w = r.whyOf("strip=fence-east")
	if step, cause := whyFirst(w); step != "look" || cause != "no_look" || w.Steps[0].Title != "No look covers this" || w.Kind != "strip" {
		t.Errorf("an empty strip: %s %s %+v", step, cause, w.Steps[0])
	}
	// … and one that a look covers, under a zone at 0%: the fix raises it
	// for that look.
	yard := r.pushLook("yard", "solid", map[string]any{"color": "#ff0000"})
	sc.do("dimmer.set", "d5", map[string]any{"zone": "front", "level": 0}).must(t)
	w = r.whyOf("strip=fence-east")
	if step, _ := whyFirst(w); step != "dimmers" || w.Steps[1].Fix.Look != yard {
		t.Errorf("a strip under a zone at 0%%: %s %+v", step, w.Steps[1].Fix)
	}
}

// Causes the example sites cannot show running in practice (a controller
// not answering, nothing sent to it, a strip not wired) are checked on the
// light path's reading of the house, one at a time and together.
func TestWhyControllersAndStrips(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	g := u.gens.get(r.a)
	id := r.pushLook("yard", "solid", map[string]any{"color": "#ff0000"})
	r.measured(1)
	_, paths := u.houseDetail()
	lp := paths[0]
	if lp.id != id {
		t.Fatal("the look is not first")
	}
	west := slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == "fence-west" })
	no, yes := false, true
	path := func(change func(h *pathHouse)) (pathResult, []WhyStep) {
		h := u.pathNow(g)
		site := *g.site
		site.Strips = slices.Clone(g.site.Strips)
		h.site = &site
		change(h)
		res := h.walk(lp.input(), false)
		steps := h.steps(res, lp.lights, h.lit(lp), WhyStep{Step: "look", Status: "fine"}, lp.id, lp.name, 1, lp.lights)
		for _, s := range steps {
			checkFix(t, s)
		}
		return res, steps
	}
	firstOf := func(steps []WhyStep) string {
		if i := firstBlocking(steps); i >= 0 {
			return steps[i].Step + "/" + steps[i].Cause
		}
		return ""
	}
	_, steps := path(func(h *pathHouse) { h.strips[west].Answers = &no })
	if got := firstOf(steps); got != "controllers/not_answering" || !strings.Contains(steps[3].Title, "isn't answering") {
		t.Errorf("not answering: %s %q", got, steps[3].Title)
	}
	_, steps = path(func(h *pathHouse) { h.practice = false; h.strips[west].Answers = &yes; h.strips[west].Sending = false })
	if got := firstOf(steps); got != "controllers/not_sent" {
		t.Errorf("not sent: %s", got)
	}
	_, steps = path(func(h *pathHouse) { h.site.Strips[west].Condition = ConditionNotWired })
	if got := firstOf(steps); got != "strips/not_wired" || steps[4].Title != "Strips: "+g.site.Strips[west].Name+" isn't wired yet" {
		t.Errorf("not wired: %s %q", got, steps[4].Title)
	}
	_, steps = path(func(h *pathHouse) {
		// The record says the power limit made the west fence black.
		h.powerDark = make([]bool, len(h.x.strip))
		for p := g.site.Strips[west].First; p <= g.site.Strips[west].Last; p++ {
			h.powerDark[p] = true
		}
	})
	if got := firstOf(steps); got != "power/power" {
		t.Errorf("the power limit at 0: %s", got)
	}
	// Together: the dimmer at 0 and the strip needing repair stop the same lights; the cause said first is the one
	// that stops the most, a fact about the house before a choice on a tie (FX1c, PT14; FX1, D6), so the strip's
	// repair; the path keeps its order and the steps below the dimmers are still checked.
	res, steps := path(func(h *pathHouse) {
		h.master = 0
		h.site.Strips[west].Condition = ConditionRepair
		h.strips[west].Answers = &no
	})
	if got := firstOf(steps); got != "strips/repair" || steps[1].Status != "blocking" || steps[3].Status != "blocking" || steps[4].Status != "blocking" || steps[4].Cause != "repair" {
		t.Errorf("together: %s; %s %s", got, steps[3].Status, steps[4].Status)
	}
	if res.lit != 0 || steps[5].Status != "blocking" {
		t.Errorf("together: %d lit, house %s", res.lit, steps[5].Status)
	}
	// Only part of it dark: the house says how much, and it is not a
	// look that shows nothing.
	res, steps = path(func(h *pathHouse) { h.site.Strips[west].Condition = ConditionReplace })
	if res.lit == 0 || res.lit == len(lp.lights) || steps[5].Status != "blocking" || !strings.Contains(steps[5].Text, "of") {
		t.Errorf("part dark: %d of %d lit; %q", res.lit, len(lp.lights), steps[5].Text)
	}
}

// A controller known not to answer (review 2 of WP2, M3): what its lights
// show is not known, never dark, and the dimmer fix never promises to
// light what it alone feeds.
func TestWhyAnOfflineController(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	g := u.gens.get(r.a)
	id := r.pushLook("yard", "solid", map[string]any{"color": "#ff0000"})
	sc := r.screen("")
	sc.do("dimmer.set", "d1", map[string]any{"zone": "front", "level": 0}).must(t)
	r.measured(1)
	_, paths := u.houseDetail()
	lp := paths[0]
	if lp.id != id {
		t.Fatal("the look is not first")
	}
	strip := func(name string) int {
		return slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == name })
	}
	west, east := strip("fence-west"), strip("fence-east")
	no := false
	read := func(offline ...int) (pathResult, []WhyStep, *pathHouse) {
		h := u.pathNow(g)
		h.strips = slices.Clone(h.strips)
		for _, s := range offline {
			h.strips[s].Answers = &no
		}
		h.looks = paths
		res := h.walk(lp.input(), false)
		steps := h.steps(res, lp.lights, h.lit(lp), WhyStep{Step: "look", Status: "fine"}, lp.id, lp.name, 1, lp.lights)
		for _, s := range steps {
			checkFix(t, s)
		}
		return res, steps, h
	}
	// One strip of the two does not answer: its lights are not known, not
	// dark, and the fix says what it sets, nothing of what will light
	// (decision 20).
	res, steps, h := read(west)
	fix := steps[1].Fix
	if fix == nil || fix.Command != "dimmer.raise" || fix.Text != "Raise Everything to 100%" || fix.Also != "" {
		t.Errorf("one strip offline: fix %+v", fix)
	}
	if res.unknown != g.site.Strips[west].Lights || slices.Contains(darkOf(h.stripsOf(lp.lights, h.lit(lp))), "fence-west") || !slices.Contains(unknownOf(h.stripsOf(lp.lights, h.lit(lp))), "fence-west") {
		t.Errorf("one strip offline: %d unknown, dark %v, unknown %v", res.unknown, darkOf(h.stripsOf(lp.lights, h.lit(lp))), unknownOf(h.stripsOf(lp.lights, h.lit(lp))))
	}
	// Both: the same fix, and the house not known.
	res, steps, h = read(west, east)
	fix = steps[1].Fix
	if fix == nil || fix.Text != "Raise Everything to 100%" || fix.Also != "" || len(fix.AlsoLooks) != 0 {
		t.Errorf("both offline: fix %+v", fix)
	}
	if res.lit != 0 || res.unknown != len(lp.lights) || len(darkOf(h.stripsOf(lp.lights, h.lit(lp)))) != 0 || steps[5].Cause != "unknown" || strings.Contains(steps[5].Text, "Dark") {
		t.Errorf("both offline: %d lit, %d unknown, dark %v, house %q %q", res.lit, res.unknown, darkOf(h.stripsOf(lp.lights, h.lit(lp))), steps[5].Cause, steps[5].Text)
	}
	// A black look on both: the composition is dark, but what the yard
	// shows is not known, and nothing says it stays dark (review 3, M4).
	sc.do("look.change", "c1", map[string]any{"look": id, "settings": map[string]any{"color": "#000000"}}).must(t)
	r.measured(1)
	_, paths = u.houseDetail()
	lp = paths[0]
	_, steps, _ = read(west, east)
	if fix := steps[1].Fix; fix == nil || strings.Contains(fix.Also, "dark") || strings.Contains(steps[5].Text, "Dark") {
		t.Errorf("a black look, both offline: fix %+v", fix)
	}
}

// A look on strips that are not wired yet, on the large site: its amber
// line says so.
func TestNotWiredOnTheLargeSite(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	i := slices.IndexFunc(site.Strips, func(s Strip) bool { return s.Condition == ConditionNotWired })
	if i < 0 {
		t.Fatal("the large site has no strip that is not wired")
	}
	if _, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Strips[i].Place, Effect: "solid", Params: map[string]any{"color": "#ff0000"}}); err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	h := u.house()
	ns := h.Looks[0].NotShowing
	if ns == nil || ns.Step != "strips" || ns.Cause != "not_wired" || ns.Text != site.Strips[i].Name+" isn't wired yet" {
		t.Errorf("amber line %+v", ns)
	}
}

func TestWhyRequests(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	for _, c := range []struct {
		q    string
		code int
	}{
		{"", http.StatusBadRequest},
		{"look=1&strip=porch", http.StatusBadRequest},
		{"look=999", http.StatusNotFound},
		{"strip=nowhere", http.StatusNotFound},
		{"strip=run:porch", http.StatusOK},
		{"strip=porch&gen=999", http.StatusConflict},
	} {
		if code := r.do("GET", r.url+APIPath+"why?"+c.q, nil, nil); code != c.code {
			t.Errorf("why?%s: %d, want %d", c.q, code, c.code)
		}
	}
}

func darkOf(dark, _ []string) []string       { return dark }
func unknownOf(_, unknown []string) []string { return unknown }

// TestAFactAboutTheHouseComesBeforeAChoice holds FX1's D6 and D4 on the
// large site: a look on a strip that is not wired, with another look put on
// over the whole house, is not "hidden under" it; its amber line and its
// light path name the strip, and no step advises taking the other look off,
// which cannot light it. And a step is fine only when it was measured fine:
// a controller not checked, or a power limit with no sample, is never
// ticked.
func TestAFactAboutTheHouseComesBeforeAChoice(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	i := slices.IndexFunc(site.Strips, func(s Strip) bool { return s.Condition == ConditionNotWired })
	white, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Strips[i].Place, Effect: "solid", Params: map[string]any{"color": "#ffffff"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Everything, Effect: "solid", Params: map[string]any{"color": "#00ff00"}}); err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	h, paths := u.houseDetail()
	k := slices.IndexFunc(h.Looks, func(l HouseLook) bool { return l.ID == white.ID })
	if ns := h.Looks[k].NotShowing; ns == nil || ns.Step != "strips" || ns.Cause != "not_wired" {
		t.Errorf("amber line %+v, want the strip not wired, not the look over it", ns)
	}
	w, ok := u.whyLookIn(u.gens.get(a), h, paths, white.ID)
	if !ok {
		t.Fatal("no light path")
	}
	if w.First < 0 || w.Steps[w.First].Step != "strips" {
		t.Errorf("the first step that stops it is %d (%+v), want strips", w.First, w.Steps)
	}
	for _, s := range w.Steps {
		if s.Fix != nil && strings.Contains(s.Fix.Text, "off there") {
			t.Errorf("%s advises %q, which cannot light it", s.Step, s.Fix.Text)
		}
		if s.Status == "fine" && (strings.Contains(s.Text, "not checked") || strings.Contains(s.Text, "not known")) {
			t.Errorf("%s is fine and says %q", s.Step, s.Text)
		}
	}
	// Out of practice, with no controller heard from yet: Controllers is not checked, not fine.
	g := u.gens.get(a)
	ph := u.pathNow(g)
	ph.practice = false
	ph.looks = ph.at(paths)
	lp := ph.looks[k]
	res := ph.walk(lp.input(), false)
	steps := ph.steps(res, lp.lights, ph.lit(lp), WhyStep{Step: "look", Status: "fine"}, lp.id, lp.name, 1, lp.lights)
	if c := steps[3]; c.Status != "not_checked" || c.Text == "" {
		t.Errorf("no controller checked yet: controllers %s %q", c.Status, c.Text)
	}
}

// TestALookPartlyOnStripsThatCannotLight holds FX1's D27 on the large
// site: a look on the whole house, some of whose strips are not wired,
// says that fact in a line Tonight can show; a look on a working strip
// says nothing.
func TestALookPartlyOnStripsThatCannotLight(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	j := slices.IndexFunc(site.Strips, func(s Strip) bool { return s.Condition == ConditionWorking })
	working, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Strips[j].Place, Effect: "solid", Params: map[string]any{"color": "#ffffff"}})
	if err != nil {
		t.Fatal(err)
	}
	all, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Everything, Effect: "solid", Params: map[string]any{"color": "#00ff00", "opacity": 0.5, "blend": "add"}})
	if err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	h := u.house()
	for _, l := range h.Looks {
		switch l.ID {
		case all.ID:
			if c := l.CantLight; c == nil || c.Step != "strips" || c.Cause != "not_wired" || c.Lights == 0 || !strings.HasSuffix(c.Text, "wired yet") {
				t.Errorf("the whole house: cant_light %+v", c)
			}
		case working.ID:
			if l.CantLight != nil {
				t.Errorf("a working strip: cant_light %+v", l.CantLight)
			}
		}
	}
}

// TestOneControllerReadsOneWay holds FX1b's P12 and P31 on the large site:
// one controller that answers reads "answering" through a look, a place
// and a strip, and is never listed as not checked beside controllers that
// are; a controller not checked says what that means and that there is
// nothing to do.
func TestOneControllerReadsOneWay(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	if _, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Everything, Effect: "solid", Params: map[string]any{"color": "#ffffff"}}); err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	g := u.gens.get(a)
	k := slices.IndexFunc(site.Strips, func(s Strip) bool { return s.Condition == ConditionWorking && s.Controller >= 0 })
	ci := site.Strips[k].Controller
	ctl := site.Controllers[ci].Name
	yes := true
	read := func(lights []int32) WhyStep {
		h := u.pathNow(g)
		h.practice = false
		h.strips = slices.Clone(h.strips)
		for i := range h.strips {
			h.strips[i].Answers, h.strips[i].Sending = nil, true
			if site.Strips[i].Controller == ci {
				h.strips[i].Answers = &yes
			}
		}
		res := h.walk(pathInput{lights: lights, at: make([]uint8, len(lights))}, false)
		return h.steps(res, lights, h.lit(lookPath{lights: lights}), WhyStep{Step: "look", Status: "fine"}, "", "", -1, lights)[3]
	}
	span := func(first, last int32) []int32 {
		var out []int32
		for p := first; p <= last; p++ {
			out = append(out, p)
		}
		return out
	}
	everything := span(0, int32(site.Lights-1))
	strip := span(site.Strips[k].First, site.Strips[k].Last)
	for name, lights := range map[string][]int32{"a look on everything": everything, "its strip": strip} {
		c := read(lights)
		if !strings.Contains(c.Text, ctl) || !strings.Contains(c.Text, "answering") {
			t.Errorf("%s: %q does not say %s is answering", name, c.Text, ctl)
		}
		if i := strings.Index(c.Text, ": not checked yet"); i >= 0 && strings.Contains(c.Text[:i], ctl+",") || strings.Contains(c.Text, ctl+": not checked") || strings.Contains(c.Text, "and "+ctl+": not checked") {
			t.Errorf("%s: %q lists %s as not checked", name, c.Text, ctl)
		}
	}
	if c := read(everything); c.Status != "not_checked" || !strings.Contains(c.Text, "nothing to do") {
		t.Errorf("controllers not checked: %s %q", c.Status, c.Text)
	}
}

// TestNoLookIsSaidOnceMeasured holds the schedule behind a chance failure
// of the Wiring view's read (FX1b): a strip with no look on it, asked
// before the house is measured, is not known and its path does not count
// the look step (a light with no look may still be lit by one fading out:
// decision 20); once a sample is in, the look step leads: no look covers it.
func TestNoLookIsSaidOnceMeasured(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	k := slices.IndexFunc(site.Strips, func(s Strip) bool { return s.Condition == ConditionWorking })
	g := u.gens.get(a)
	before, _ := u.whyStrip(g, site.Strips[k].ID)
	if before.Shows != "unknown" || before.Steps[0].Cause == "no_look" {
		t.Errorf("before a sample: shows %s, look step %s %s", before.Shows, before.Steps[0].Status, before.Steps[0].Cause)
	}
	measureNow(t, a, u)
	after, _ := u.whyStrip(u.gens.get(a), site.Strips[k].ID)
	if after.Steps[0].Cause != "no_look" {
		t.Errorf("after a sample: look step %s %s", after.Steps[0].Status, after.Steps[0].Cause)
	}
}

// TestCoveredWhereItCanLight holds WP21's F2 and W1 on the large site: a look on the porch (its rail wired, its
// steps, posts and hoops not) under a look on everything is said to be hidden under it wherever it could show, with
// the rest on strips not wired yet, never that its places are not wired; a silent controller of strips that are not
// wired changes neither that nor what their lights are (dark, not "not known"); a silent controller of a strip that
// can light makes it not known; a look covered on every light is hidden; a dimmer at 0 changes none of it.
func TestCoveredWhereItCanLight(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	porch, err := a.Stack.Push(journal.API, stack.Layer{Target: "porch", Effect: "solid", Params: map[string]any{"color": "#ffffff"}})
	if err != nil {
		t.Fatal(err)
	}
	rail, err := a.Stack.Push(journal.API, stack.Layer{Target: "porch-rail", Effect: "solid", Params: map[string]any{"color": "#0000ff"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Everything, Effect: "solid", Params: map[string]any{"color": "#00ff00"}}); err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	_, paths := u.houseDetail()
	pathOf := func(id string) lookPath {
		k := slices.IndexFunc(paths, func(l lookPath) bool { return l.id == id })
		if k < 0 {
			t.Fatalf("no path for %s", id)
		}
		return paths[k]
	}
	strip := func(prefix string) []int {
		var out []int
		for i, s := range site.Strips {
			if strings.HasPrefix(s.ID, prefix) {
				out = append(out, i)
			}
		}
		if len(out) == 0 {
			t.Fatalf("no strip %s*", prefix)
		}
		return out
	}
	no := false
	g := u.gens.get(a)
	line := func(id string, change func(h *pathHouse)) (*NotShowing, *pathHouse) {
		h := u.pathNow(g)
		h.strips = slices.Clone(h.strips)
		change(h)
		return h.notShowing(h.at([]lookPath{pathOf(id)})[0]), h
	}
	over := pathOf(porch.ID).under()
	for _, c := range []struct {
		what, look        string
		change            func(h *pathHouse)
		step, cause, text string
	}{
		{"covered where it can light, the rest not wired", porch.ID, func(*pathHouse) {}, "look", "covered", "hidden under " + over + " wherever it could show; the rest is on strips not wired yet"},
		{"the same, the hoops' controller silent", porch.ID, func(h *pathHouse) {
			for _, i := range strip("porch-hoop") {
				h.strips[i].Answers = &no
			}
		}, "look", "covered", "hidden under " + over + " wherever it could show; the rest is on strips not wired yet"},
		{"the same, the house dimmed to nothing", porch.ID, func(h *pathHouse) { h.master = 0 }, "look", "covered", "hidden under " + over + " wherever it could show; the rest is on strips not wired yet"},
		{"a strip that can light on a silent controller", porch.ID, func(h *pathHouse) { h.strips[strip("porch-rail-west")[0]].Answers = &no }, "controllers", "not_answering", ""},
		{"covered on every light", rail.ID, func(*pathHouse) {}, "look", "covered", "hidden under " + pathOf(rail.ID).under()},
	} {
		ns, h := line(c.look, c.change)
		if ns == nil || ns.Step != c.step || ns.Cause != c.cause || c.text != "" && ns.Text != c.text {
			t.Errorf("%s: %+v, want %s/%s %q", c.what, ns, c.step, c.cause, c.text)
		}
		if c.what == "the same, the hoops' controller silent" {
			hoop := site.Strips[strip("porch-hoop")[0]]
			if r := h.reasonOf(int32(hoop.First)); r != claim.StripNotWorking {
				t.Errorf("a hoop's light, its strip not wired and its controller silent: reason %v, want the strip's", r)
			}
		}
	}
	// Its light path says the same: the look marked first, and the summary is the line.
	hd, ps := u.houseDetail()
	w, ok := u.whyLookIn(g, hd, ps, porch.ID)
	if !ok {
		t.Fatal("no light path")
	}
	want := "It's on the house, but it's hidden under " + over + " wherever it could show; the rest is on strips not wired yet."
	if w.First < 0 || w.Steps[w.First].Step != "look" || w.Says != want {
		t.Errorf("the light path: first %d (%+v), says %q, want the look first and %q", w.First, w.Steps, w.Says, want)
	}
	// The house step counts its lights where the looks above it show as that, never as dark (WP21, F2): the rest
	// stay dark, on strips not wired.
	house := w.Steps[len(w.Steps)-1]
	shown := len(pathOf(porch.ID).lights) - w.Unknown - w.Lit // its lights on strips that can light
	wantHouse := fmt.Sprintf("%s of %s lights show the looks above it; ", claim.Count(shown), claim.Count(len(pathOf(porch.ID).lights)))
	if house.Step != "house" || house.Lights != 0 || !strings.HasPrefix(house.Text, wantHouse) || strings.Contains(house.Text, " are dark") ||
		!strings.Contains(house.Text, "on strips that aren't connected yet") {
		t.Errorf("the house step: %+v, want 0 dark and %q, then the lights not wired", house, wantHouse)
	}
	// The place's light path (the phone's Porch screen) says the same of it: hidden where it can light, the rest on
	// strips not wired, never only the strips.
	wp, ok := u.whyPlace(g, "porch")
	if !ok {
		t.Fatal("no light path for porch")
	}
	k := slices.IndexFunc(wp.Looks, func(l WhyLook) bool { return l.ID == porch.ID })
	if k < 0 || !strings.HasPrefix(wp.Looks[k].Text, "Hidden here under the looks above. ") || !strings.Contains(wp.Looks[k].Text, "on strips that aren't connected yet") {
		t.Errorf("porch's light path: %+v, want the porch look hidden here, the rest not wired", wp.Looks)
	}
}

// TestTheSameLookTwice: the older of the same look put on twice is under
// the newer, which lights every light it has (WP21, F2): its light path
// says so, and its house step says what the house shows there, never dark.
func TestTheSameLookTwice(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	l := stack.Layer{Target: "porch-rail", Effect: "solid", Params: map[string]any{"color": "#ff8000"}}
	older, err := a.Stack.Push(journal.API, l)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Stack.Push(journal.API, l); err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	g := u.gens.get(a)
	hd, ps := u.houseDetail()
	w, ok := u.whyLookIn(g, hd, ps, older.ID)
	if !ok {
		t.Fatal("no light path")
	}
	house := w.Steps[len(w.Steps)-1]
	want := "The looks above it show on "
	if w.Lit != 0 || w.First < 0 || w.Steps[w.First].Step != "look" || !strings.HasPrefix(w.Says, "It's on the house, but it's hidden under ") ||
		house.Status != "fine" || house.Lights != 0 || !strings.HasPrefix(house.Text, want) {
		t.Errorf("the older: lit %d, first %d, says %q, house %+v; want the look first, hidden, and the house %q", w.Lit, w.First, w.Says, house, want)
	}
}

// TestPartlyCovered: a look partly under another that lights those places
// (WP21, F2): its light path's opening line says those lights show the looks
// above it, and counts none of them dark.
func TestPartlyCovered(t *testing.T) {
	t.Parallel()
	a := newSiteApp(t, "fictional-large")
	u := mountedUI(t, a)
	site := siteOf(t, a)
	under, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Everything, Effect: "solid", Params: map[string]any{"color": "#00ff00"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Stack.Push(journal.API, stack.Layer{Target: "porch-rail", Effect: "solid", Params: map[string]any{"color": "#0000ff"}}); err != nil {
		t.Fatal(err)
	}
	measureNow(t, a, u)
	g := u.gens.get(a)
	hd, ps := u.houseDetail()
	w, ok := u.whyLookIn(g, hd, ps, under.ID)
	if !ok {
		t.Fatal("no light path")
	}
	want := "; 1,080 show the looks above it" // the porch rail's lights on strips that can light (TestCoveredWhereItCanLight)
	if w.Lit == 0 || !strings.Contains(w.Says, want) || strings.Contains(w.Says, " are dark") {
		t.Errorf("the look under porch-rail's: lit %d, says %q; want %q and nothing dark", w.Lit, w.Says, want)
	}
}

// TestCoveredShownIsWhatTheHouseSends: a covered look's lights are said to
// show the looks above it only where the controllers are sent them lit
// (WP21 review 1, M3: before the dimmers, a house dimmed to 0% still had
// them lit, and its light path said thousands of lights showed the looks
// above it while every controller was sent dark). The oracle is the bytes
// the controllers were sent (the wire sink), and the site's record of which
// strips can light, never the claim's own reading. For a look covered on
// every light (the same look twice on the whole house) and one partly
// covered (under the porch rail), with the house as it is, the real house
// dimmer set to 0% and measured again, the look above dimmed to nothing,
// and the power limit holding the look above back: the house step and the
// summary count exactly those lights, the rest of its dark lights dark, and
// the house's line for the look and its light path agree.
func TestCoveredShownIsWhatTheHouseSends(t *testing.T) {
	t.Parallel()
	white := func(b float64) map[string]any { return map[string]any{"color": "#ffffff", "brightness": b} }
	for _, cover := range []string{"all", "part"} {
		for _, cond := range []string{"as it is", "house dimmer at 0%", "the look above dimmed to nothing", "the power limit holding it back"} {
			t.Run(cover+", "+cond, func(t *testing.T) {
				t.Parallel()
				div := 1
				if cond == "the power limit holding it back" {
					div = 2 // held back, not put out (a fiftieth sends every light dark)
				}
				a, u, w := powerApp(t, div)
				site := siteOf(t, a)
				under, err := a.Stack.Push(journal.API, stack.Layer{Target: site.Everything, Effect: "solid", Params: white(1)})
				if err != nil {
					t.Fatal(err)
				}
				top, place := 1.0, site.Everything
				if cond == "the look above dimmed to nothing" {
					top = 0
				}
				if cover == "part" {
					place = "porch-rail"
				}
				if _, err := a.Stack.Push(journal.API, stack.Layer{Target: place, Effect: "solid", Params: white(top)}); err != nil {
					t.Fatal(err)
				}
				if cond == "house dimmer at 0%" {
					// Measured once lit, then the real dimmer changed and measured again.
					sample(t, a, u, later())
					if err := a.SetMaster(journal.API, 0); err != nil {
						t.Fatal(err)
					}
				}
				sample(t, a, u, later())
				g := u.gens.get(a)
				hd, ps := u.houseDetail()
				k := slices.IndexFunc(ps, func(l lookPath) bool { return l.id == under.ID })
				if k < 0 {
					t.Fatal("no path for the look under")
				}
				lp := ps[k]
				// The oracle: covered, on a strip that can light, and sent lit (its red byte above 0).
				canLight := func(p int32) bool {
					for _, s := range site.Strips {
						if p >= s.First && p <= s.Last {
							return s.Condition == ConditionWorking
						}
					}
					return false
				}
				want := 0
				for j, p := range lp.lights {
					if lp.rec.At(j) == atCovered && canLight(p) && w.red(t, a, p) > 0 {
						want++
					}
				}
				held := false
				for j, p := range lp.lights {
					if r := w.red(t, a, p); lp.rec.At(j) == atCovered && canLight(p) && r > 0 && r < 0.99 {
						held = true
					}
				}
				switch cond {
				case "as it is", "the power limit holding it back":
					if want == 0 {
						t.Fatalf("no covered light sent lit: the case is not reached")
					}
					if cond == "the power limit holding it back" && !held {
						t.Fatalf("no covered light held back by the limit and still lit: the case is not reached")
					}
				default:
					if want != 0 {
						t.Fatalf("%d covered lights sent lit: the case is not reached", want)
					}
				}
				wy, ok := u.whyLookIn(g, hd, ps, under.ID)
				if !ok {
					t.Fatal("no light path")
				}
				house := wy.Steps[len(wy.Steps)-1]
				says := " show the looks above it"
				if want > 0 && !(strings.Contains(house.Text, claim.Count(want)+" of ") || strings.HasPrefix(house.Text, "The looks above it show on ")) {
					t.Errorf("the house step: %q, want %d lights showing the looks above it", house.Text, want)
				}
				if want == 0 && (strings.Contains(house.Text, says) || strings.Contains(house.Text, "The looks above it show")) {
					t.Errorf("the house step: %q, but no covered light is sent lit", house.Text)
				}
				// Its dark lights, less those shown, are what the house step counts dark.
				dark := wy.Lights - wy.Lit - wy.Unknown
				if house.Lights != dark-want {
					t.Errorf("the house step counts %d dark, want %d (%d dark, %d shown): %q", house.Lights, dark-want, dark, want, house.Text)
				}
				// The house's line for the look and its light path agree.
				hk := slices.IndexFunc(hd.Looks, func(l HouseLook) bool { return l.ID == under.ID })
				ns := hd.Looks[hk].NotShowing
				if ns != nil && ns.Step == stepLook && ns.Cause == "covered" {
					if wy.First < 0 || wy.Steps[wy.First].Step != stepLook || wy.Says != claim.CoveredSays(ns.Text) {
						t.Errorf("the house's line %q, the light path: first %d, says %q", ns.Text, wy.First, wy.Says)
					}
				} else {
					if want > 0 && cover == "part" && !strings.Contains(wy.Says, "; "+claim.Count(want)+says) {
						t.Errorf("the summary %q, want %d showing the looks above it", wy.Says, want)
					}
					if want == 0 && strings.Contains(wy.Says, says) {
						t.Errorf("the summary %q, but no covered light is sent lit", wy.Says)
					}
				}
				t.Logf("%s, %s: %d covered shown; house step %q (%d dark); says %q; line %+v", cover, cond, want, house.Text, house.Lights, wy.Says, ns)
			})
		}
	}
}

// The same look twice (WP21, R2-M3): the top changes nothing sent, since the
// look under it gives the same light, so by removal it contributes nothing
// (E3c.1), and the one under it is covered. But the top's lights are sent
// lit: the top shows, and nothing says it is dark. Its light path, the
// house's line for it, its line on the place and the house step agree with
// the bytes sent, at ordinary brightness and with the power limit holding
// the lights back (and still lit).
func TestTheSameLookTwiceShowsOnTop(t *testing.T) {
	t.Parallel()
	red := map[string]any{"color": "#ff0000", "brightness": 1.0}
	for _, cond := range []string{"as it is", "the power limit holding it back"} {
		t.Run(cond, func(t *testing.T) {
			t.Parallel()
			div := 1
			if cond == "the power limit holding it back" {
				div = 2
			}
			a, u, w := powerApp(t, div)
			site := siteOf(t, a)
			const place = "porch-rail"
			under, err := a.Stack.Push(journal.API, stack.Layer{Target: place, Effect: "solid", Params: red})
			if err != nil {
				t.Fatal(err)
			}
			top, err := a.Stack.Push(journal.API, stack.Layer{Target: place, Effect: "solid", Params: red})
			if err != nil {
				t.Fatal(err)
			}
			sample(t, a, u, later())
			g := u.gens.get(a)
			hd, ps := u.houseDetail()
			k := slices.IndexFunc(ps, func(l lookPath) bool { return l.id == top.ID })
			if k < 0 {
				t.Fatal("no path for the top look")
			}
			lp := ps[k]
			canLight := func(p int32) bool {
				for _, s := range site.Strips {
					if p >= s.First && p <= s.Last {
						return s.Condition == ConditionWorking
					}
				}
				return false
			}
			// The oracle: the top's lights on strips that can light, and which of them are sent lit.
			working, sentLit, held := 0, 0, false
			for _, p := range lp.lights {
				if !canLight(p) {
					continue
				}
				working++
				if r := w.red(t, a, p); r > 0 {
					sentLit++
					held = held || r < 0.99
				}
			}
			if sentLit == 0 || sentLit != working {
				t.Fatalf("%d of %d working lights sent lit: the case is not reached", sentLit, working)
			}
			if cond == "the power limit holding it back" && !held {
				t.Fatalf("no light held back by the limit and still lit: the case is not reached")
			}
			wy, ok := u.whyLookIn(g, hd, ps, top.ID)
			if !ok {
				t.Fatal("no light path")
			}
			if wy.Lit != sentLit {
				t.Errorf("the light path says %d lit, the house is sent %d lit", wy.Lit, sentLit)
			}
			house := wy.Steps[len(wy.Steps)-1]
			if dark := wy.Lights - wy.Lit - wy.Unknown; house.Lights != dark || dark != 0 {
				t.Errorf("the house step counts %d dark (%d of %d dark): %q", house.Lights, dark, wy.Lights, house.Text)
			}
			for _, s := range wy.Steps {
				if s.Cause == "no_light" || strings.Contains(s.Title, "sends no light") {
					t.Errorf("a step says it sends no light: %+v", s)
				}
			}
			if strings.Contains(wy.Says, "dark") && !strings.Contains(wy.Says, "isn't dark") {
				t.Errorf("the summary says dark: %q", wy.Says)
			}
			if !strings.Contains(wy.Steps[0].Text, "It shows the same as the look under it") {
				t.Errorf("the look step does not say it shows the same as the look under it: %q", wy.Steps[0].Text)
			}
			// The house's line for it (the stack's row, the phone's card): it shows, and no "Not showing".
			hk := slices.IndexFunc(hd.Looks, func(l HouseLook) bool { return l.ID == top.ID })
			if hl := hd.Looks[hk]; hl.NotShowing != nil || (hl.Showing != "all" && hl.Showing != "part") {
				t.Errorf("the house says of the top: showing %q, not showing %+v", hl.Showing, hl.NotShowing)
			}
			// The one under it is covered.
			uk := slices.IndexFunc(ps, func(l lookPath) bool { return l.id == under.ID })
			if c := ps[uk].rec.Covered(); c != len(ps[uk].lights) {
				t.Errorf("the look under it: %d of %d covered", c, len(ps[uk].lights))
			}
			// Its line on the place.
			pw, ok := u.whyPlace(g, place)
			if !ok {
				t.Fatal("no light path for the place")
			}
			lk := slices.IndexFunc(pw.Looks, func(l WhyLook) bool { return l.ID == top.ID })
			if lk < 0 || !strings.HasPrefix(pw.Looks[lk].Text, "Shows ") || !strings.Contains(pw.Looks[lk].Text, "the same as the look under it") {
				t.Errorf("the top's line on the place: %+v", pw.Looks)
			}
			t.Logf("%s: %d sent lit; look step %q; says %q; house step %q; place line %q", cond, sentLit, wy.Steps[0].Text, wy.Says, house.Text, pw.Looks[lk].Text)
		})
	}
}
