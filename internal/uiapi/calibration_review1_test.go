// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/fakewled"
)

// dithered compares two frames' bytes allowing the output's temporal
// dither of a dim look (a few steps either way). The look is pure red,
// and every calibration color but the red ruler has green or blue, which
// the look has none of.
func dithered(a, b []byte, w int) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		lim := 3
		if i%w == 0 {
			lim = 20 // red, the look's own channel, dithers most
		}
		if d := int(a[i]) - int(b[i]); d > lim || d < -lim {
			return false
		}
	}
	return true
}

// settle waits for two more frames on d (or a second without one, when
// nothing changed), so what it shows follows the last step.
func settle(d *fakewled.Device) {
	for range 2 {
		select {
		case <-d.Shown():
		case <-time.After(time.Second):
		}
	}
}

// A calibration lights only its own target, at every moment (decisions
// E6.4, E6.11): a whole session (the old API before it and beside it, a
// screen taking over, every kind of step, the end of a strip, a gap, a
// light out, a pass, wall photo mode, stop, an abandoned session the lease
// ends, and the end) checked after every step against what the fakes were
// sent. Every light outside the strips the session is on (or was on, for
// the flash of the point just saved) shows exactly what the house's looks
// alone give; the old API's mark may also stand on the light it was put on
// past its strip's end.
//
// It begins from each state the old API can leave a session in: an end
// with its mark past the strip, the band view and a dead range (which
// light a whole controller, the old API's own targets) stopped by a
// screen, timed out, or still lighting when a screen arrives, and a corner
// a screen takes over. A screen never resumes or keeps going the old
// API's whole-controller targets (decision E6.13). After a stop or the
// lease, no light at all may differ from the looks alone.
func TestACalibrationLightsOnlyItsTarget(t *testing.T) {
	bands := map[string]any{"kind": "bands", "controller": "shed"}
	dead := map[string]any{"kind": "dead", "controller": "shed", "indices": []int{10, 30}}
	end := map[string]any{"kind": "end", "run": "shed-eave", "end": "last"}
	type step struct {
		what string
		do   func(w *walker)
		// exempt is which lights may differ from the looks alone: ""
		// the strips the session is on or was just on, "none" none at
		// all, or "old API" every light, while the old API's own
		// whole-controller target is lit (it lights a controller at full,
		// and the power limit may hold the other lights back for it).
		exempt string
	}
	legacyStart := func(target map[string]any) func(w *walker) {
		return func(w *walker) { w.legacy("/start", map[string]any{"target": target}) }
	}
	preludes := map[string][]step{
		"an end past the strip": {
			{"the old API starts an end", legacyStart(end), ""},
			{"the old API puts it past the strip", func(w *walker) {
				st := w.legacy("/set", map[string]any{"index": 483})
				w.beyond = map[string]int{"shed": st.Cursors[0].Index}
			}, ""},
			{"a screen takes it over", func(w *walker) { w.beyond = nil; w.ui("cal.start", map[string]any{"target": end}) }, ""},
			{"its nudge past the end", func(w *walker) { w.ui("cal.nudge", map[string]any{"by": 10}) }, ""},
			{"its nudge back", func(w *walker) { w.ui("cal.nudge", map[string]any{"by": -30}) }, ""},
		},
		"the band view, stopped by a screen": {
			{"the old API's band view", legacyStart(bands), "old API"},
			{"a screen's stop", func(w *walker) { w.ui("cal.stop", nil) }, "none"},
			{"a screen can't start it by name", func(w *walker) { w.refused("cal.start", map[string]any{"target": bands}, "not_here") }, "none"},
			{"a screen's start is the walk", func(w *walker) { w.ui("cal.start", nil) }, ""},
		},
		"a dead range, timed out": {
			{"the old API's dead range", legacyStart(dead), "old API"},
			{"the lease ends", func(w *walker) { w.expire() }, "none"},
			{"a screen's start is refused", func(w *walker) { w.refused("cal.start", nil, "not_here") }, "none"},
			{"nor kept going", func(w *walker) { w.refused("cal.keep", nil, "not_here") }, "none"},
			{"a screen aims elsewhere", func(w *walker) { w.ui("cal.aim", map[string]any{"target": eaveMid}) }, "none"},
		},
		"the band view, still lighting": {
			{"the old API's band view", legacyStart(bands), "old API"},
			{"a screen can't keep it going", func(w *walker) { w.refused("cal.keep", nil, "not_here") }, "old API"},
			{"nor start it", func(w *walker) { w.refused("cal.start", nil, "not_here") }, "old API"},
			{"a screen's stop", func(w *walker) { w.ui("cal.stop", nil) }, "none"},
		},
		"a corner a screen takes over": {
			{"the old API's corner", legacyStart(eaveMid), ""},
			{"a screen takes it over", func(w *walker) { w.ui("cal.start", nil) }, ""},
		},
	}
	ui := func(name string, fields map[string]any) func(w *walker) {
		return func(w *walker) { w.ui(name, fields) }
	}
	main := []step{
		{"aim at a corner", ui("cal.aim", map[string]any{"target": eaveMid}), ""},
		{"start", ui("cal.start", nil), ""},
		{"nudge it", ui("cal.nudge", map[string]any{"by": 2}), ""},
		{"the old API beside it", func(w *walker) { w.legacy("/nudge", map[string]any{"by": 1}) }, ""},
		{"confirm it", ui("cal.confirm", nil), ""},
		{"a light out", ui("cal.out", nil), ""},
		{"it works after all", ui("cal.out", map[string]any{"works": true}), ""},
		{"skip", ui("cal.skip", nil), ""},
		{"a gap", ui("cal.aim", map[string]any{"target": map[string]any{"kind": "gap", "from": "gate-w", "to": "gate-e"}}), ""},
		{"confirm the gap", ui("cal.confirm", map[string]any{"length": "1.3 m"}), ""},
		{"measure all again", ui("cal.pass", map[string]any{"run": "shed-eave"}), ""},
		{"pass corner 1", ui("cal.confirm", nil), ""},
		{"pass corner 2", ui("cal.confirm", nil), ""},
		{"pass corner 3", ui("cal.confirm", nil), ""},
		{"undo the pass", ui("cal.undo", nil), ""},
		{"the end from a corner", ui("cal.aim", map[string]any{"target": end, "from": "corner"}), ""},
		{"the strip ends early", ui("cal.set", map[string]any{"light": 470}), ""},
		{"save the end", ui("cal.confirm", nil), ""},
		// Undone, so the lights past it are the strip's again and the looks
		// alone are what they were.
		{"undo the end", ui("cal.undo", nil), ""},
		{"wall photo mode", ui("cal.photo", map[string]any{"scope": "strip", "run": "shed-eave"}), ""},
		{"its brightness", ui("cal.photo", map[string]any{"bright": 0.8}), ""},
		{"blocks off", ui("cal.photo", map[string]any{"off": true}), ""},
		{"stop", ui("cal.stop", nil), "none"},
		{"start again", ui("cal.start", nil), ""},
		{"abandoned: the lease ends", func(w *walker) { w.expire() }, "none"},
		{"the old API ends it", func(w *walker) { w.legacy("/end", nil) }, "none"},
	}
	for name, prelude := range preludes {
		t.Run(name, func(t *testing.T) {
			w := newWalker(t)
			for _, s := range append(slices.Clone(prelude), main...) {
				w.step(s.what, s.do, s.exempt)
			}
			w.final()
		})
	}
}

// walker is TestACalibrationLightsOnlyItsTarget's rig: the fakes, the
// looks alone, a screen, and the session's clock.
type walker struct {
	t      *testing.T
	r      *rig
	sc     *screen
	base   map[string][]byte
	mu     sync.Mutex
	now    time.Time
	was    calibrate.State
	beyond map[string]int // the old API's mark past a strip, by controller
}

func (w *walker) legacy(path string, body any) calibrate.State {
	w.t.Helper()
	var st calibrate.State
	if code := w.r.do("POST", w.r.url+calibrate.Prefix+path, body, &st); code != 200 {
		w.t.Fatalf("old API %s: %d", path, code)
	}
	return st
}

func (w *walker) ui(name string, fields map[string]any) {
	w.t.Helper()
	w.sc.do(name, "", fields).must(w.t)
}

func (w *walker) refused(name string, fields map[string]any, code string) {
	w.t.Helper()
	w.sc.do(name, "", fields).refused(w.t, code)
}

func (w *walker) advance(d time.Duration) {
	w.mu.Lock()
	w.now = w.now.Add(d)
	w.mu.Unlock()
	if err := w.r.cal().Keep(); err != nil {
		w.t.Fatal(err)
	}
}

func (w *walker) expire() { w.advance(calibrate.Lease + time.Second) }

func newWalker(t *testing.T) *walker {
	r := newRig(t, rigOptions{fakes: true, live: true})
	w := &walker{t: t, r: r, now: time.Now()}
	// The house's look, at once (no fade), dim enough that the power
	// limit holds nothing back.
	if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "everything", "effect": "solid",
		"params": map[string]any{"color": "#800000", "fade_in": "0s"}}, nil); code/100 != 2 {
		t.Fatalf("push: %d", code)
	}
	shed, yard := r.fakes["shed"], r.fakes["yard"]
	shown(t, shed, "the look", func(f []byte) bool { return len(f) >= 604*4 && f[0] > 0 })
	shown(t, yard, "the look", func(f []byte) bool { return len(f) >= 480*3 && f[0] > 0 })
	// The looks alone, once their fade in is over: the same frame twice.
	steady := func(d *fakewled.Device, w int) []byte {
		prev, _ := d.Frame()
		for range 200 {
			settle(d)
			f, _ := d.Frame()
			if dithered(f, prev, w) {
				return f
			}
			prev = f
		}
		t.Fatal("the look never settled")
		return nil
	}
	w.base = map[string][]byte{"shed": steady(shed, 4), "yard": steady(yard, 3)}
	r.cal().SetClock(func() time.Time { w.mu.Lock(); defer w.mu.Unlock(); return w.now })
	w.sc = r.screen("Phone")
	w.was = r.cal().State()
	return w
}

// on is the runs a session is on.
func on(st calibrate.State) []string {
	var runs []string
	if st.Strip != nil {
		runs = append(runs, st.Strip.Run)
	}
	if st.Gap != nil {
		runs = append(runs, st.Gap.From.Run, st.Gap.To.Run)
	}
	if st.Photo != nil {
		for _, s := range st.Photo.Strips {
			runs = append(runs, s.Run)
		}
	}
	return runs
}

// step does one step, lets a second pass (a flash is over by then), and
// checks every light of the fakes against the looks alone.
func (w *walker) step(what string, do func(*walker), exempt string) {
	t := w.t
	t.Helper()
	do(w)
	st := w.r.cal().State()
	w.advance(time.Second)
	shed, yard := w.r.fakes["shed"], w.r.fakes["yard"]
	settle(shed)
	settle(yard)
	l := w.r.a.Current().Layout
	allowed := map[string]map[int]bool{"shed": {}, "yard": {}}
	switch exempt {
	case "":
		for _, run := range append(on(w.was), on(st)...) {
			for i := range l.Runs {
				if l.Runs[i].ID == run {
					lo, hi := l.Runs[i].Config.Span()
					for k := lo; k <= hi; k++ {
						allowed[l.Controllers[l.Runs[i].Controller].ID][k] = true
					}
				}
			}
		}
		for ctl, i := range w.beyond {
			allowed[ctl][i] = true
		}
	case "none":
	default: // the old API lights a controller whole
		w.was = st
		return
	}
	width := map[string]int{"shed": 4, "yard": 3}
	for name, dev := range map[string]*fakewled.Device{"shed": shed, "yard": yard} {
		f, _ := dev.Frame()
		wd := width[name]
		for i := 0; i*wd+wd <= len(f) && i*wd+wd <= len(w.base[name]); i++ {
			if !allowed[name][i] && !dithered(f[i*wd:i*wd+wd], w.base[name][i*wd:i*wd+wd], wd) {
				t.Errorf("%s: %s:%d shows %v, the looks alone give %v", what, name, i, f[i*wd:i*wd+wd], w.base[name][i*wd:i*wd+wd])
				break
			}
		}
	}
	w.was = st
}

// final checks that at the end both fakes show the looks alone.
func (w *walker) final() {
	for name, wd := range map[string]int{"shed": 4, "yard": 3} {
		if f, _ := w.r.fakes[name].Frame(); !dithered(f, w.base[name], wd) {
			w.t.Errorf("after the end %s doesn't show its looks alone", name)
		}
	}
}

// Practice writes nothing: every calibration command, in practice mode,
// leaves the saved calibration data byte for byte as it was, a pass's last
// corner, a light out, the config's figure again and Undo of a step the
// old API saved included.
func TestPracticeWritesNothing(t *testing.T) {
	r := newRig(t, rigOptions{}) // practice
	file := filepath.Join(r.a.Config.DataDir, config.AnchorsFileName)
	// A real step first, by the old API, which practice mode doesn't
	// govern, so there is a saved step to undo.
	r.do("POST", r.url+calibrate.Prefix+"/start", map[string]any{"target": eaveMid}, nil)
	r.do("POST", r.url+calibrate.Prefix+"/confirm", map[string]any{}, nil)
	before, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	sc := r.screen("")
	gate := map[string]any{"kind": "gap", "from": "gate-w", "to": "gate-e"}
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{
		{"cal.undo", map[string]any{"confirm": true}},
		{"cal.aim", map[string]any{"target": eaveMid}},
		{"cal.start", nil},
		{"cal.keep", nil},
		{"cal.nudge", map[string]any{"by": 2}},
		{"cal.set", map[string]any{"light": 420}},
		{"cal.side", map[string]any{"side": 0}},
		{"cal.confirm", nil},
		{"cal.aim", map[string]any{"target": eaveMid}},
		{"cal.out", nil},
		{"cal.out", map[string]any{"works": true}},
		{"cal.restore", map[string]any{"target": eaveMid}},
		{"cal.restore", map[string]any{"target": map[string]any{"kind": "anchor", "run": "shed-eave", "node": "shed-sw"}}},
		{"cal.skip", nil},
		{"cal.aim", map[string]any{"target": gate}},
		{"cal.confirm", map[string]any{"length": "1.3 m"}},
		{"cal.aim", map[string]any{"target": map[string]any{"kind": "end", "run": "shed-eave", "end": "last"}, "from": "progress"}},
		{"cal.set", map[string]any{"light": 470}},
		{"cal.confirm", nil},
		{"cal.pass", map[string]any{"run": "shed-eave"}},
		{"cal.confirm", nil},
		{"cal.back", nil},
		{"cal.confirm", nil},
		{"cal.confirm", nil},
		{"cal.confirm", nil},
		{"cal.aim", map[string]any{"target": eaveMid}},
		{"cal.dark", nil},
		{"cal.photo", map[string]any{"scope": "everything"}},
		{"cal.photo", map[string]any{"off": true}},
		{"cal.undo", nil},
		{"cal.stop", nil},
	} {
		a := sc.do(c.name, "", c.fields)
		got, _ := os.ReadFile(file)
		if !bytes.Equal(got, before) {
			t.Fatalf("practice %s %v (%d %s) wrote anchors.yaml:\n%s", c.name, c.fields, a.status, a.raw, got)
		}
		if a.status == 200 && regexp.MustCompile(`(?i)\bsaved\b`).MatchString(a.reply.Text) && !regexp.MustCompile(`not saved|nothing is saved`).MatchString(a.reply.Text) {
			t.Errorf("practice %s says %q", c.name, a.reply.Text)
		}
	}
}

// A late calibration command changes nothing: each command, admitted and
// then made late before its write (F5a's transaction and deadline), is
// refused as stale, with the session and the saved data as they were.
func TestALateCalibrationCommandChangesNothing(t *testing.T) {
	r := newRig(t, rigOptions{live: true})
	u := r.uiOf()
	file := filepath.Join(r.a.Config.DataDir, config.AnchorsFileName)
	sc := r.screen("")
	sc.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	sc.do("cal.confirm", "", nil).must(t) // a step to undo
	sc.do("cal.aim", "", map[string]any{"target": eaveMid}).must(t)
	now := time.Now()
	r.cal().SetClock(func() time.Time { return now })
	state := func() string {
		b, _ := json.Marshal(r.cal().State())
		f, _ := os.ReadFile(file)
		layers, _ := json.Marshal(r.a.Stack.List())
		return string(b) + string(f) + string(layers)
	}
	late := func(string) { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
	gate := map[string]any{"kind": "gap", "from": "gate-w", "to": "gate-e"}
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{
		{"cal.aim", map[string]any{"target": gate}},
		{"cal.start", nil},
		{"cal.stop", nil},
		{"cal.keep", nil},
		{"cal.nudge", map[string]any{"by": 2}},
		{"cal.set", map[string]any{"light": 420}},
		{"cal.side", map[string]any{"side": 0}},
		{"cal.confirm", nil},
		{"cal.skip", nil},
		{"cal.out", nil},
		{"cal.dark", nil},
		{"cal.restore", map[string]any{"target": eaveMid}},
		{"cal.pass", map[string]any{"run": "shed-eave"}},
		{"cal.undo", nil},
		{"cal.photo", map[string]any{"scope": "everything"}},
	} {
		before := state()
		admitted.Store(&late)
		a := sc.do(c.name, "", c.fields)
		admitted.Store(nil)
		u.clock.skew.Add(-commandMaxAge.Milliseconds() - 100)
		a.refused(t, "stale")
		if got := state(); got != before {
			t.Errorf("%s, late: changed\n%s\nto\n%s", c.name, before, got)
		}
	}
	_ = fmt.Sprint()
}

// A command that changes nothing, late or on time, from a second screen
// nine minutes into the lease, leaves the session's expiry where the last
// change set it: at that time the session goes idle and the fakes show
// the looks alone (here, none: dark). The early returns (a screen joining
// a session that is lighting, blocks off with none on, the pass that is
// open) and the no-ops of every other kind: the side it has, the light it
// is on, a nudge of 0 or past its bound, wall photo mode as it is, and a
// start of the session already lit (decision E6.12).
func TestACommandThatChangesNothingKeepsNothingLit(t *testing.T) {
	sw := map[string]any{"kind": "anchor", "run": "shed-eave", "node": "shed-sw"}
	for _, c := range []struct {
		name   string
		setup  []string // cal.pass, cal.photo, cal.bound: what screen A did first
		fields map[string]any
		late   bool
	}{
		{"cal.aim", []string{"cal.pass"}, map[string]any{"target": sw, "if_idle": true}, true},
		{"cal.photo", []string{"cal.pass"}, map[string]any{"off": true}, true},
		{"cal.pass", []string{"cal.pass"}, map[string]any{"run": "shed-eave"}, true},
		{"cal.aim", nil, map[string]any{"target": sw, "if_idle": true}, false},
		{"cal.photo", nil, map[string]any{"off": true}, false},
		{"cal.pass", []string{"cal.pass"}, map[string]any{"run": "shed-eave"}, false},
		{"cal.side", nil, map[string]any{"side": 0}, false},
		{"cal.nudge", nil, map[string]any{"by": 0}, false},
		{"cal.set", nil, map[string]any{"light": -1}, false}, // -1: the light it is on
		{"cal.nudge", []string{"cal.bound"}, map[string]any{"by": 100000}, false},
		{"cal.photo", []string{"cal.photo"}, map[string]any{"scope": "strip", "run": "shed-eave"}, false},
		{"cal.start", nil, nil, false},
		{"cal.start", nil, map[string]any{"target": eaveMid}, false},
	} {
		t.Run(fmt.Sprintf("%s %v late %v", c.name, c.fields, c.late), func(t *testing.T) {
			r := newRig(t, rigOptions{fakes: true, live: true})
			u := r.uiOf()
			var mu sync.Mutex
			now := time.Now()
			r.cal().SetClock(func() time.Time { mu.Lock(); defer mu.Unlock(); return now })
			a, b := r.screen("Phone"), r.screen("Laptop")
			a.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
			for _, s := range c.setup {
				switch s {
				case "cal.pass":
					a.do("cal.pass", "", map[string]any{"run": "shed-eave"}).must(t)
				case "cal.photo":
					a.do("cal.photo", "", map[string]any{"scope": "strip", "run": "shed-eave"}).must(t)
				case "cal.bound":
					a.do("cal.nudge", "", map[string]any{"by": 100000}).must(t)
				}
			}
			fields := c.fields
			if c.name == "cal.set" {
				st := r.cal().State()
				fields = map[string]any{"light": st.Cursors[st.Side].Light}
			}
			deadline := *r.cal().State().StopsAt
			mu.Lock()
			now = now.Add(9 * time.Minute)
			mu.Unlock()
			if c.late {
				late := func(string) { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
				admitted.Store(&late)
				ans := b.do(c.name, "", fields)
				admitted.Store(nil)
				u.clock.skew.Add(-commandMaxAge.Milliseconds() - 100)
				ans.refused(t, "stale")
			} else {
				b.do(c.name, "", fields).must(t)
			}
			if got := *r.cal().State().StopsAt; !got.Equal(deadline) {
				t.Errorf("stops at %v, was %v", got, deadline)
			}
			mu.Lock()
			now = deadline
			mu.Unlock()
			if err := r.cal().Keep(); err != nil {
				t.Fatal(err)
			}
			if st := r.cal().State(); st.Lighting {
				t.Fatal("still lighting at its original time")
			}
			shown(t, r.fakes["shed"], "the shed dark again", func(f []byte) bool { return len(f) >= 4 && bytes.Equal(f, make([]byte, len(f))) })
		})
	}
}
