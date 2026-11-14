// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// Package E-private: a command that changes only its session's own state
// takes none of the house's locks. Each test holds a private command in
// the middle of its build (hooks.privateBuilding, when it takes the engine
// it builds with) and does, meanwhile, what needs the house's locks, on
// the manual clock.

// heldPrivate starts command name from sc in the background, held in its
// build until the returned release is called; done answers its reply.
func heldPrivate(t *testing.T, sc *screen, name string, fields map[string]any) (release func(), done <-chan answer) {
	t.Helper()
	u := sc.r.uiOf()
	inside, free := make(chan struct{}), make(chan struct{})
	once := false
	hook := func() {
		if once {
			return
		}
		once = true
		close(inside)
		<-free
	}
	u.hooks.privateBuilding.Store(&hook)
	out := make(chan answer, 1)
	req := sc.req("")
	go func() { out <- sc.r.send(name, req, fields) }()
	<-inside
	u.hooks.privateBuilding.Store(nil)
	return func() { close(free) }, out
}

// While a private command is held in its build, the house's frame is
// drawn and another screen's house command is answered: for a try-on's
// change and for a show's.
func TestAPrivateCommandHoldsNothingOfTheHouse(t *testing.T) {
	t.Parallel()
	for _, c := range []string{"tryon.change", "show.set"} {
		t.Run(c, func(t *testing.T) {
			t.Parallel()
			clk := clock.NewManual(time.Unix(1_790_000_000, 0))
			r := newRig(t, rigOptions{manual: true, clock: clk})
			look := r.push("porch", "#ff0000")
			a, b := r.screen("A"), r.screen("B")
			fields := map[string]any{"edit": look, "settings": map[string]any{"color": "#0000ff"}}
			if c == "show.set" {
				fields = a.of("evening", map[string]any{"speed": 2.0})
			}
			release, done := heldPrivate(t, a, c, fields)
			// The house, meanwhile: a frame drawn, a house command answered.
			// Done aside, so a house that waited would fail here, not hang.
			house := make(chan string, 1)
			go func() {
				clk.Advance(time.Second)
				if y := r.frame()["yard"]; len(y) < 480*3 || !red(y[390*3:]) {
					house <- "the house's frame wasn't drawn as the house is"
					return
				}
				if ans := b.do("look.change", "", map[string]any{"look": look, "settings": map[string]any{"brightness": 0.5}}); ans.status != 200 {
					house <- "look.change: " + string(ans.raw)
					return
				}
				house <- ""
			}()
			var said string
			select {
			case said = <-house:
			case <-time.After(5 * time.Second): // a watchdog: the house waits on the held command
				release()
				<-done
				<-house // the house's work ends too, so the failure reports, not hangs
				t.Fatalf("the house's frame and a house command waited for %s held in its build", c)
			}
			if said != "" {
				t.Fatal(said)
			}
			select {
			case <-done:
				t.Fatal("the private command finished while it was held")
			default:
			}
			release()
			(<-done).must(t)
		})
	}
}

// A try-on's change made on a reading of the house that the house moves
// past while it computes: another screen changes the look it edits (the
// try-on's next reading takes the house's new value for what it doesn't
// set), or takes it off (the edit is gone, and a put on naming a version
// shown before is refused).
func TestAPrivateTryOnChangeCrossedByTheHouse(t *testing.T) {
	t.Parallel()
	for _, c := range []string{"changed", "taken off"} {
		t.Run(c, func(t *testing.T) {
			t.Parallel()
			r, u, a, look, _ := d28(t)
			b := r.screen("B")
			shownBefore := ""
			if m, _ := latest(a.c, mine); m != nil && m.TryOn != nil {
				shownBefore = m.TryOn.Version
			}
			release, done := heldPrivate(t, a, "tryon.change", map[string]any{"edit": look, "settings": map[string]any{"brightness": 0.4}})
			if c == "changed" {
				b.do("look.change", "", map[string]any{"look": look, "settings": map[string]any{"color": "#00ffff"}}).must(t)
			} else {
				b.do("look.take_off", "", map[string]any{"look": look}).must(t)
			}
			release()
			(<-done).must(t)
			st := u.view(u.sessions.get(a.session.Session).try.Load(), r.a.Stack.List())
			it := st.items[st.find("e"+look)]
			switch c {
			case "changed":
				if it.gone || it.layer.Params["color"] != "#00ffff" || it.layer.Params["brightness"] != 0.4 {
					t.Fatalf("the edit after the house moved: gone %v, %v", it.gone, it.layer.Params)
				}
			default:
				if !it.gone {
					t.Fatal("the edit of a look taken off isn't gone")
				}
				m := a.mineAt(0, "the edit, gone", func(m *Mine) bool {
					return m.TryOn != nil && len(m.TryOn.Looks) == 1 && m.TryOn.Looks[0].Gone
				})
				if m.TryOn.Version == shownBefore {
					t.Fatal("the version shown didn't move")
				}
			}
		})
	}
}

// A show's edit crossed by a reload while it computes: its rehearsal's
// state, built on the config before the reload, isn't put in place, and
// the next read builds it on the new one; the edit itself is kept.
func TestAPrivateShowEditCrossedByAReload(t *testing.T) {
	t.Parallel()
	r, _, sc := d32(t)
	sc.do("rehearse", "", map[string]any{"show": "evening", "at": 1.0}).must(t)
	release, done := heldPrivate(t, sc, "show.set", sc.of("evening", map[string]any{"speed": 2.0}))
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	release()
	(<-done).must(t)
	if st := sc.draft("evening"); st == nil || st.spec.Speed == nil || *st.spec.Speed != 2 {
		t.Fatal("the edit wasn't kept")
	}
	u := r.uiOf()
	u.built(sc.sess(), sc.slot())
	if st := sc.slot().state.Load(); st.cfg != r.a.Current().Config || st.ed != sc.sess().editingOf() {
		t.Fatal("the rehearsal isn't built on the config and the drafts there are")
	}
}

// E-private review 1, N2: run.house and run.houseLook inside a house
// transaction read that transaction's stack (no production caller is
// there now; a bulk replace once made them call themselves).
func TestRunHouseReadsTheTransactionsStack(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	notify, err := r.a.Change(nil, func(h *app.House) error {
		x := &run{u: r.uiOf(), h: h}
		if got := x.house(); len(got) != 1 || got[0].ID != id {
			t.Errorf("house: %v", got)
		}
		if l, ok := x.houseLook(id); !ok || l.ID != id {
			t.Errorf("houseLook(%s): %v %v", id, l.ID, ok)
		}
		if _, ok := x.houseLook("none"); ok {
			t.Error("houseLook found a look that isn't there")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	notify()
}
