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
func TestACalibrationLightsOnlyItsTarget(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true, live: true})
	// The house's look, at once (no fade), dim enough that the power
	// limit holds nothing back.
	if code := r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "everything", "effect": "solid",
		"params": map[string]any{"color": "#800000", "fade_in": "0s"}}, nil); code/100 != 2 {
		t.Fatalf("push: %d", code)
	} // dim, so the power limit holds nothing back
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
	base := map[string][]byte{"shed": steady(shed, 4), "yard": steady(yard, 3)}
	width := map[string]int{"shed": 4, "yard": 3}

	var mu sync.Mutex
	now := time.Now()
	r.cal().SetClock(func() time.Time { mu.Lock(); defer mu.Unlock(); return now })
	l := r.a.Current().Layout
	span := func(run string) (ctl string, lo, hi int) {
		for i := range l.Runs {
			if l.Runs[i].ID == run {
				lo, hi = l.Runs[i].Config.Span()
				return l.Controllers[l.Runs[i].Controller].ID, lo, hi
			}
		}
		t.Fatalf("no run %s", run)
		return
	}
	// on is the runs the session is on now.
	on := func(st calibrate.State) []string {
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
	sc := r.screen("Phone")
	legacy := func(path string, body any) calibrate.State {
		t.Helper()
		var st calibrate.State
		if code := r.do("POST", r.url+calibrate.Prefix+path, body, &st); code != 200 {
			t.Fatalf("old API %s: %d", path, code)
		}
		return st
	}
	ui := func(name string, fields map[string]any) func() {
		return func() { sc.do(name, "", fields).must(t) }
	}
	var beyond map[string]int // the old API's mark past a strip, by controller
	end := map[string]any{"kind": "end", "run": "shed-eave", "end": "last"}
	steps := []struct {
		what string
		do   func()
	}{
		{"the old API starts an end", func() { legacy("/start", map[string]any{"target": end}) }},
		{"the old API puts it past the strip", func() {
			st := legacy("/set", map[string]any{"index": 483})
			beyond = map[string]int{"shed": st.Cursors[0].Index}
		}},
		{"a screen takes it over", func() { beyond = nil; sc.do("cal.start", "", map[string]any{"target": end}).must(t) }},
		{"its nudge past the end", ui("cal.nudge", map[string]any{"by": 10})},
		{"its nudge back", ui("cal.nudge", map[string]any{"by": -30})},
		{"aim at a corner", ui("cal.aim", map[string]any{"target": eaveMid})},
		{"nudge it", ui("cal.nudge", map[string]any{"by": 2})},
		{"the old API beside it", func() { legacy("/nudge", map[string]any{"by": 1}) }},
		{"confirm it", ui("cal.confirm", nil)},
		{"a light out", ui("cal.out", nil)},
		{"it works after all", ui("cal.out", map[string]any{"works": true})},
		{"skip", ui("cal.skip", nil)},
		{"a gap", ui("cal.aim", map[string]any{"target": map[string]any{"kind": "gap", "from": "gate-w", "to": "gate-e"}})},
		{"confirm the gap", ui("cal.confirm", map[string]any{"length": "1.3 m"})},
		{"measure all again", ui("cal.pass", map[string]any{"run": "shed-eave"})},
		{"pass corner 1", ui("cal.confirm", nil)},
		{"pass corner 2", ui("cal.confirm", nil)},
		{"pass corner 3", ui("cal.confirm", nil)},
		{"undo the pass", ui("cal.undo", nil)},
		{"the end from a corner", ui("cal.aim", map[string]any{"target": end, "from": "corner"})},
		{"the strip ends early", ui("cal.set", map[string]any{"light": 470})},
		{"save the end", ui("cal.confirm", nil)},
		// Undone, so the lights past it are the strip's again and the looks
		// alone are what they were.
		{"undo the end", ui("cal.undo", nil)},
		{"wall photo mode", ui("cal.photo", map[string]any{"scope": "strip", "run": "shed-eave"})},
		{"its brightness", ui("cal.photo", map[string]any{"bright": 0.8})},
		{"blocks off", ui("cal.photo", map[string]any{"off": true})},
		{"stop", ui("cal.stop", nil)},
		{"start again", ui("cal.start", nil)},
		{"abandoned: the lease ends", func() {
			mu.Lock()
			now = now.Add(calibrate.Lease + time.Second)
			mu.Unlock()
			if err := r.cal().Keep(); err != nil {
				t.Fatal(err)
			}
		}},
		{"the old API ends it", func() { legacy("/end", nil) }},
	}
	was := r.cal().State()
	for _, s := range steps {
		s.do()
		st := r.cal().State()
		// A second on: a flash is over by the next step.
		mu.Lock()
		now = now.Add(time.Second)
		mu.Unlock()
		if err := r.cal().Keep(); err != nil {
			t.Fatal(err)
		}
		settle(shed)
		settle(yard)
		allowed := map[string]map[int]bool{"shed": {}, "yard": {}}
		for _, run := range append(on(was), on(st)...) {
			ctl, lo, hi := span(run)
			for i := lo; i <= hi; i++ {
				allowed[ctl][i] = true
			}
		}
		for ctl, i := range beyond {
			allowed[ctl][i] = true
		}
		for _, d := range []struct {
			name string
			dev  *fakewled.Device
		}{{"shed", shed}, {"yard", yard}} {
			f, _ := d.dev.Frame()
			w := width[d.name]
			for i := 0; i*w+w <= len(f) && i*w+w <= len(base[d.name]); i++ {
				if !allowed[d.name][i] && !dithered(f[i*w:i*w+w], base[d.name][i*w:i*w+w], w) {
					t.Errorf("%s: %s:%d shows %v, the looks alone give %v", s.what, d.name, i, f[i*w:i*w+w], base[d.name][i*w:i*w+w])
					break
				}
			}
		}
		was = st
	}
	if f, _ := shed.Frame(); !dithered(f, base["shed"], 4) {
		t.Errorf("after the end the shed doesn't show its looks alone")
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
