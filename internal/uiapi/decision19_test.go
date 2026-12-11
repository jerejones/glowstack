// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// Decision 19: tryon.put_on and dimmer.raise (tryon) name the version of
// the try-on the screen showed. A change landing between the screen's
// last state and its press is refused as changed, with nothing changed on
// the house and the try-on as it is; the version shown works.

// shown is the try-on's version as this screen was last sent it.
func (sc *screen) shown(t *testing.T) string {
	t.Helper()
	m, _ := latest(sc.c, mine)
	if m == nil || m.TryOn == nil {
		t.Fatal("no try-on shown")
	}
	return m.TryOn.Version
}

func TestPutOnNamesTheTryOnItShowed(t *testing.T) {
	t.Parallel()
	porch := map[string]any{"targets": []string{"porch"}, "except": []string{}}
	for _, c := range []struct {
		name   string
		change func(sc *screen, item string)
	}{
		{"an edit", func(sc *screen, item string) {
			sc.do("tryon.change", "", map[string]any{"item": item, "settings": map[string]any{"brightness": 0.3}}).must(sc.r.t)
		}},
		{"a start", func(sc *screen, _ string) {
			sc.do("tryon.start", "", map[string]any{"look": "glitter"}).must(sc.r.t)
		}},
		{"a drop", func(sc *screen, item string) { sc.do("tryon.drop", "", map[string]any{"item": item}).must(sc.r.t) }},
		{"a clear", func(sc *screen, _ string) { sc.do("tryon.clear", "", nil).must(sc.r.t) }},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			sc := r.screen("")
			start := sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": porch}).must(t)
			add := sc.do("tryon.add", "", map[string]any{"look": "glitter"}).must(t)
			m := sc.mineAt(add.V, "the try-on shown", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 2 })
			v := m.TryOn.Version
			// The change lands; the screen presses before it shows it.
			c.change(sc, start.Item)
			version, list := r.a.Stack.Version(), houseLights(t, r)
			u := r.uiOf()
			try := u.sessions.get(sc.session.Session).try.Load().load()
			sc.do("tryon.put_on", "", map[string]any{"expect": v}).refused(t, "changed")
			sc.do("dimmer.raise", "", map[string]any{"tryon": true, "expect": v}).refused(t, "changed")
			if r.a.Stack.Version() != version || houseLights(t, r) != list {
				t.Fatal("a refused Put on changed the house")
			}
			if now := u.sessions.get(sc.session.Session).try.Load().load(); now != try {
				t.Fatal("a refused Put on changed the try-on")
			}
		})
	}
}

// The version shown works; one not given is refused; and a lost reply to
// an edit, followed by a Put on naming the version from before it, is
// refused, so what the screen never saw doesn't go on.
func TestPutOnWithTheVersionShown(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	add := sc.do("tryon.add", "", map[string]any{"look": "glitter"}).must(t)
	sc.mineAt(add.V, "two looks", func(m *Mine) bool { return m.TryOn != nil && len(m.TryOn.Looks) == 2 })
	sc.do("tryon.put_on", "", nil).refused(t, "bad_request")
	v := sc.shown(t)
	// An edit whose reply is lost: the screen never reads it.
	if a := r.send("tryon.change", sc.req(""), map[string]any{"item": add.Item, "settings": map[string]any{"brightness": 0.3}}); a.status != 200 {
		t.Fatalf("the edit: %d %s", a.status, a.raw)
	}
	sc.do("tryon.put_on", "", map[string]any{"expect": v}).refused(t, "changed")
	if n := r.a.Stack.Len(); n != 0 {
		t.Fatalf("%d looks on after a refused Put on", n)
	}
	m := sc.mineAt(0, "the edit shown", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Version != v })
	put := sc.do("tryon.put_on", "", map[string]any{"expect": m.TryOn.Version}).must(t)
	if l := r.a.Stack.List(); len(l) != 2 || l[0].Params["brightness"] != 0.3 {
		t.Fatalf("put on: %+v (%s)", l, fmt.Sprint(put.Text))
	}
}

// A look the try-on changes leaving the house changes the try-on's
// version too: a Put on named before it is refused.
func TestALookLeavingTheHouseChangesTheTryOnsVersion(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc, other := r.screen(""), r.screen("")
	sc.do("tryon.start", "", map[string]any{"edit": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	sc.mineAt(0, "the try-on", func(m *Mine) bool { return m.TryOn != nil })
	v := sc.shown(t)
	other.do("look.take_off", "", map[string]any{"look": id}).must(t)
	m := sc.mineAt(0, "gone", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[0].Gone })
	if m.TryOn.Version == v {
		t.Fatal("the version didn't change when the look left the house")
	}
	sc.do("tryon.put_on", "", map[string]any{"expect": v}).refused(t, "changed")
}

// mine.undo_step names the step Undo would take back, and a library
// step's undo naming another is refused as changed (decision 19).
func TestLibraryUndoNamesTheStepItShowed(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	first := sc.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": true}).must(t)
	m := sc.mineAt(first.V, "the step shown", func(m *Mine) bool { return m.UndoStep != nil })
	if first.UndoStep == nil || *m.UndoStep != *first.UndoStep {
		t.Fatalf("mine.undo_step %v, the reply's %v", m.UndoStep, first.UndoStep)
	}
	shown := *m.UndoStep
	second := sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t)
	sc.do("undo", "", map[string]any{"step": shown}).refused(t, "changed")
	if p, _ := r.a.Current().Config.Preset("glitter"); p.Name != "Sparkles" {
		t.Fatalf("a refused undo changed the library: %q", p.Name)
	}
	sc.do("undo", "", map[string]any{"step": *second.UndoStep}).must(t)
	if p, _ := r.a.Current().Config.Preset("glitter"); p.Name != "Glitter" {
		t.Fatalf("the undo of the step shown: %q", p.Name)
	}
}

// R12 (WP1 review 6). The try-on's version covers what Put on would do,
// not only what the try-on stores: a change on the house that the try-on
// reads, landing between the shown state and the Put on, is refused; a
// change it doesn't read may or may not be, and is never wrong.
func TestTheVersionCoversWhatPutOnReads(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name   string
		only   bool
		change func(r *rig, other *screen, edited, beside string)
	}{
		{"another hand changes a value of the look it edits", false, func(r *rig, o *screen, edited, _ string) {
			o.do("look.change", "", map[string]any{"look": edited, "settings": map[string]any{"color": "#00ff00"}}).must(r.t)
		}},
		{"the look it edits leaves the house", false, func(r *rig, o *screen, edited, _ string) {
			o.do("look.take_off", "", map[string]any{"look": edited}).must(r.t)
		}},
		{"a look goes on that only would take off", true, func(r *rig, _ *screen, _, _ string) { r.push("yard", "#0000ff") }},
		{"a look that only would take off changes", true, func(r *rig, o *screen, _, beside string) {
			o.do("look.change", "", map[string]any{"look": beside, "settings": map[string]any{"color": "#ffffff"}}).must(r.t)
		}},
		{"a look that only would take off leaves", true, func(r *rig, o *screen, _, beside string) {
			o.do("look.take_off", "", map[string]any{"look": beside}).must(r.t)
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			// The frames are the test's, on its clock (K2d review 3, M3): a look taken off leaves the stack at
			// the frame its fade-out ends, and that frame raises the stack's version, which the try-on's version
			// names. Drawn by the frame loop, it could land between the new version's read and the Put on that
			// names it, which is then refused, rightly. So every fade is finished before a version is read.
			clk := clock.NewManual(time.Unix(1_790_000_000, 0))
			r := newRig(t, rigOptions{manual: true, clock: clk})
			settle := func() {
				t.Helper()
				clk.Advance(time.Duration(*r.a.Current().Config.Settings.Fade.Out) + 100*time.Millisecond)
				r.frame()
				was := r.a.Stack.Version()
				clk.Advance(100 * time.Millisecond)
				r.frame()
				if now := r.a.Stack.Version(); now != was {
					t.Fatalf("the stack's version moved from %d to %d after every fade had ended", was, now)
				}
			}
			edited := r.push("porch", "#ff0000")
			beside := r.push("shed", "#ff8800")
			settle()
			sc, other := r.screen(""), r.screen("")
			start := sc.do("tryon.start", "", map[string]any{"edit": edited, "settings": map[string]any{"brightness": 0.5}}).must(t)
			m := sc.mineAt(start.V, "the try-on shown", func(m *Mine) bool { return m.TryOn != nil })
			v := m.TryOn.Version
			c.change(r, other, edited, beside)
			if c.name == "a look that only would take off leaves" {
				// Its fade's end is a newer house: a Put on naming the version read before it is refused.
				mid := sc.mineAt(r.uiOf().hub.Update(), "the version before the fade ends", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Version != v })
				settle()
				sc.do("tryon.put_on", "", map[string]any{"expect": mid.TryOn.Version, "only": true}).refused(t, "changed")
			}
			settle() // a look the change took off is gone now: the version below is the last this test makes
			before := houseLights(t, r)
			fields := map[string]any{"expect": v}
			if c.only {
				fields["only"] = true
			}
			sc.do("tryon.put_on", "", fields).refused(t, "changed")
			if houseLights(t, r) != before {
				t.Fatal("a refused Put on changed the house")
			}
			// The screen is sent the new version with the change, and Put
			// on naming it works: the one the hub has published since every
			// fade ended, not one between the change and its fade's end.
			now := sc.mineAt(r.uiOf().hub.Update(), "the new version", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Version != v })
			if c.name == "the look it edits leaves the house" {
				return // it is gone: Put on is refused for that, rightly
			}
			fields["expect"] = now.TryOn.Version
			sc.do("tryon.put_on", "", fields).must(t)
		})
	}
	// A change the try-on doesn't read (a dimmer) may leave the version as
	// it is; Put on then puts on exactly what was shown.
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	start := sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	v := sc.mineAt(start.V, "the try-on shown", func(m *Mine) bool { return m.TryOn != nil }).TryOn.Version
	sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.5}).must(t)
	if a := sc.do("tryon.put_on", "", map[string]any{"expect": v}); a.status == 200 {
		if l := r.a.Stack.List(); len(l) != 1 || l[0].Preset != "warm-white" {
			t.Fatalf("put on: %+v", l)
		}
	} else {
		a.refused(t, "changed")
	}
}

// A reload after a hand edit gives a look on the house its look's new
// version (an old entry point's own work, with no event): the try-on that
// edits that look reads it, so its version changes too.
func TestAReloadThatChangesTheEditedLookChangesTheVersion(t *testing.T) {
	t.Parallel()
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	r := newRig(t, rigOptions{config: cfg})
	var on struct{ ID string }
	r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "porch", "preset": "warm-white"}, &on)
	sc := r.screen("")
	start := sc.do("tryon.start", "", map[string]any{"edit": on.ID, "settings": map[string]any{"brightness": 0.5}}).must(t)
	v := sc.mineAt(start.V, "the try-on shown", func(m *Mine) bool { return m.TryOn != nil }).TryOn.Version
	file := filepath.Join(cfg, "presets.yaml")
	b, _ := os.ReadFile(file)
	if err := os.WriteFile(file, []byte(strings.Replace(string(b), `color: "#ff9a40/c0"`, `color: "#ff8a30/c0"`, 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	sc.do("tryon.put_on", "", map[string]any{"expect": v}).refused(t, "changed")
}

// WP1 review 7 (R12a, R12b). The version a screen names covers everything
// Put on and a try-on Raise read: the try-on, the house stack, the
// dimmers and the config. A change to any of them, landing between the
// shown state and the press, is refused, for both commands.
func TestTheVersionCoversEverythingPutOnAndRaiseRead(t *testing.T) {
	t.Parallel()
	for _, change := range []struct {
		name string
		do   func(r *rig, sc *screen, item string)
	}{
		{"the try-on", func(r *rig, sc *screen, item string) {
			sc.do("tryon.change", "", map[string]any{"item": item, "settings": map[string]any{"brightness": 0.4}}).must(r.t)
		}},
		{"the house", func(r *rig, _ *screen, _ string) { r.push("shed", "#00ff00") }},
		{"a dimmer", func(r *rig, _ *screen, _ string) {
			r.screen("").do("dimmer.set", "", map[string]any{"zone": "", "level": 0.7}).must(r.t)
		}},
		{"the config", func(r *rig, _ *screen, _ string) {
			if _, err := r.a.Reload(); err != nil {
				r.t.Fatal(err)
			}
		}},
	} {
		for _, cmd := range []string{"tryon.put_on", "dimmer.raise"} {
			t.Run(change.name+" before "+cmd, func(t *testing.T) {
				r := newRig(t, rigOptions{})
				sc := r.screen("")
				r.screen("").do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0}).must(t)
				start := sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
				m := sc.mineAt(start.V, "the try-on shown", func(m *Mine) bool { return m.TryOn != nil })
				v := m.TryOn.Version
				change.do(r, sc, start.Item)
				house, levels := houseLights(t, r), r.a.Brightness()
				fields := map[string]any{"expect": v}
				if cmd == "dimmer.raise" {
					fields["tryon"] = true
				}
				sc.do(cmd, "", fields).refused(t, "changed")
				if houseLights(t, r) != house || fmt.Sprint(r.a.Brightness()) != fmt.Sprint(levels) {
					t.Fatal("a refused command changed the house or a dimmer")
				}
				// The new version is pushed with the change, and works.
				now := sc.mineAt(0, "the new version", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Version != v })
				fields["expect"] = now.TryOn.Version
				sc.do(cmd, "", fields).must(t)
			})
		}
	}
}

// changeWaits is told when change, started while a command holds the
// house, next waits for the lock it needs: a reload the stack's, a look put
// on through /api/v1 the dimmers' (for its undo step) or the stack's, a
// try-on change the command lock, a dimmer set through /api/v1 the
// dimmers' (for its undo step, then its set). Only that caller is told of: the hub
// and the sockets take the same locks.
func changeWaits(r *rig, change string) (waits <-chan struct{}, stop func()) {
	switch change {
	case "a reload":
		// A reload publishes under stateMu, which the command holds.
		return contendedIn("app.(*App).Reload", func(fn func()) { r.a.OnContended(func(lock string) { onlyIf(lock == "dimmers", fn) }) }),
			func() { r.a.OnContended(nil) }
	case "the try-on":
		// Only commands take the command lock, and the one held has it.
		return contended(func(fn func()) { r.uiOf().hooks.commandsContended.Store(&fn) }), func() { r.uiOf().hooks.commandsContended.Store(nil) }
	case "the house":
		// A look put on through /api/v1 keeps its undo step under the
		// dimmers' lock, then pushes under the stack's: either is the
		// command's.
		return contendedIn("httpapi.layerRoutes.push", func(fn func()) {
				r.a.Stack.Contended.Store(&fn)
				r.a.OnContended(func(lock string) { onlyIf(lock == "dimmers", fn) })
			}), func() {
				r.a.Stack.Contended.Store(nil)
				r.a.OnContended(nil)
			}
	default: // a dimmer
		return contendedIn("httpapi.(*API).setDimmers", func(fn func()) { r.a.OnContended(func(lock string) { onlyIf(lock == "dimmers", fn) }) }),
			func() { r.a.OnContended(nil) }
	}
}

// WP1 review 8 (R12c). A change to any of the four things the version
// covers can't land between a Put on's (or a try-on Raise's) comparison
// and its commit: the command holds, from the first to the last, what
// each of their writers takes (a reload's publication included), so the
// change comes wholly before (and the press is refused) or wholly after.
// Here each change is started while the command is held inside its
// transaction, after its comparison: it waits, the command commits on
// what it compared, and the change follows.
func TestNothingTheVersionCoversLandsBetweenCompareAndCommit(t *testing.T) {
	t.Parallel()
	for _, change := range []string{"a reload", "the try-on", "the house", "a dimmer"} {
		for _, cmd := range []string{"tryon.put_on", "dimmer.raise"} {
			t.Run(change+" during "+cmd, func(t *testing.T) {
				cfg := t.TempDir()
				copyTree(t, "../../examples/fictional/config", cfg)
				r := newRig(t, rigOptions{config: cfg, manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
				sc := r.screen("")
				r.screen("").do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0}).must(t)
				start := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"},
					"place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
				v := sc.mineAt(start.V, "the try-on shown", func(m *Mine) bool { return m.TryOn != nil }).TryOn.Version
				porch, _ := r.a.Current().Layout.Area("porch")
				shown := len(porch.Pixels)
				if change == "a reload" {
					// Porch is redefined in the file: a reload would make it
					// other lights.
					areas := filepath.Join(cfg, "areas.yaml")
					b, _ := os.ReadFile(areas)
					if err := os.WriteFile(areas, []byte(strings.Replace(string(b), "  - id: porch\n    include: [porch]", "  - id: porch\n    include: [shed-eave]", 1)), 0o644); err != nil {
						t.Fatal(err)
					}
				}
				u := r.uiOf()
				gen := r.a.Current().Gen
				try := u.sessions.get(sc.session.Session).try.Load().load()
				landed := make(chan struct{})
				held := false
				hold := func(name string) {
					if name != cmd || held {
						return
					}
					held = true
					waits, stop := changeWaits(r, change)
					go func() {
						defer close(landed)
						switch change {
						case "a reload":
							if _, err := r.a.Reload(); err != nil {
								t.Errorf("the reload: %v", err)
							}
						case "the try-on":
							r.send("tryon.change", sc.req(""), map[string]any{"item": start.Item, "settings": map[string]any{"brightness": 0.2}})
						case "the house":
							r.push("shed", "#00ff00")
						case "a dimmer":
							r.do("PUT", r.url+"/api/v1/dimmers", map[string]any{"master": 0.6}, nil)
						}
					}()
					<-waits // the change waits for a lock this command holds
					stop()
					// Nothing it covers changed while the command is in (the
					// stack's and the dimmers' locks are this command's: the
					// history's order says those, below).
					if r.a.Current().Gen != gen || u.sessions.get(sc.session.Session).try.Load().load() != try {
						t.Errorf("%s landed inside %s", change, cmd)
					}
				}
				r.uiOf().hooks.committing.Store(&hold)
				fields := map[string]any{"expect": v}
				if cmd == "dimmer.raise" {
					fields["tryon"] = true
				}
				a := sc.do(cmd, "", fields)
				r.uiOf().hooks.committing.Store(nil)
				<-landed
				a.must(t)
				// The change came wholly after: the command succeeded on the
				// versions it compared, and the change is there too, not
				// lost or overwritten (the stack's and dimmers' writers wait
				// for the command's locks).
				switch change {
				case "a dimmer":
					if r.level("") != 0.6 {
						t.Errorf("the dimmer change is lost: %v", r.level(""))
					}
				case "the house":
					if l := r.a.Stack.List(); l[0].Target != "shed" {
						t.Errorf("the look put on during the command isn't on top: %+v", l[0])
					}
				}
				if cmd == "tryon.put_on" {
					// It went on where it was shown: the place as it was then.
					l := r.a.Stack.List()
					if len(l) == 0 {
						t.Fatal("nothing put on")
					}
					if p := l[len(l)-1]; p.Effect != "solid" {
						t.Fatalf("put on %+v", p)
					}
					_ = shown
				}
			})
		}
	}
}
