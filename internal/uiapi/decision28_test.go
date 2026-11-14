// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// Decision 28: at the desk the first change makes the edit. tryon.change
// {edit: L} changes this session's edit of L, making it (appended,
// replacing nothing) if there is none; a change pressed before a Discard,
// a Put on, a replacing start or the edit's drop makes nothing when it
// arrives after (the seq marks). Each test sends requests whose seqs are
// fixed when they are made (sc.req), in the order the test chooses, on the
// manual clock: the orders the browser cannot make without holding a
// command the server has not seen.

// d28 is a manual rig with two looks on the house (a, b) and one screen.
func d28(t *testing.T) (r *rig, u *ui, sc *screen, a, b string) {
	t.Helper()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r = newRig(t, rigOptions{manual: true, clock: clk})
	a = r.push("porch", "#ff0000")
	b = r.push("shed", "#00ff00")
	return r, r.uiOf(), r.screen(""), a, b
}

// tried is the screen's try-on as the server holds it: each item's key, its color, and what it sets.
func tried(sc *screen, u *ui) map[string]string {
	out := map[string]string{}
	t := u.sessions.get(sc.session.Session).try.Load()
	if t == nil {
		return out
	}
	for _, it := range t.load().items {
		sets := slices.Sorted(maps.Keys(it.set))
		c, _ := it.layer.Params["color"].(string)
		out[it.key] = c + " " + joinSets(sets)
	}
	return out
}

func joinSets(s []string) string {
	out := ""
	for i, x := range s {
		if i > 0 {
			out += ","
		}
		out += x
	}
	return out
}

func colored(look, c string) map[string]any {
	return map[string]any{"edit": look, "settings": map[string]any{"color": c}}
}

func TestD28AFirstChangeMakesTheEdit(t *testing.T) {
	t.Parallel()
	r, u, sc, a, _ := d28(t)
	house := r.a.Stack.Version()
	reply := sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
	if reply.Item != "e"+a || reply.Undo != nil || reply.Skipped {
		t.Fatalf("the first change: %+v", reply)
	}
	if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + a: "#0000ff settings/color"}) {
		t.Fatalf("the try-on: %v", got)
	}
	// The next change changes it; nothing on the house, nothing on Undo.
	sc.do("tryon.change", "", colored(a, "#00ffff")).must(t)
	if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + a: "#00ffff settings/color"}) {
		t.Fatalf("the second change: %v", got)
	}
	if r.a.Stack.Version() != house {
		t.Error("the house changed before Put on")
	}
}

// Review 4, M1: two rows' first changes, in either order of arrival, keep both.
func TestD28TwoLooksFirstChangesInEitherOrderKeepBoth(t *testing.T) {
	t.Parallel()
	for _, order := range []string{"a then b", "b then a"} {
		t.Run(order, func(t *testing.T) {
			t.Parallel()
			r, u, sc, a, b := d28(t)
			ra, rb := sc.req(""), sc.req("")
			if order == "a then b" {
				r.send("tryon.change", ra, colored(a, "#0000ff")).must(t)
				r.send("tryon.change", rb, colored(b, "#ff00ff")).must(t)
			} else {
				r.send("tryon.change", rb, colored(b, "#ff00ff")).must(t)
				r.send("tryon.change", ra, colored(a, "#0000ff")).must(t)
			}
			want := map[string]string{"e" + a: "#0000ff settings/color", "e" + b: "#ff00ff settings/color"}
			if got := tried(sc, u); !maps.Equal(got, want) {
				t.Fatalf("%s: %v, want %v", order, got, want)
			}
		})
	}
}

func TestD28TwoSettingsOfOneLookCrossing(t *testing.T) {
	t.Parallel()
	r, u, sc, a, _ := d28(t)
	rc, rs := sc.req(""), sc.req("")
	r.send("tryon.change", rs, map[string]any{"edit": a, "settings": map[string]any{"brightness": 0.5}}).must(t)
	r.send("tryon.change", rc, colored(a, "#0000ff")).must(t) // the older first step of another setting arrives second
	if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + a: "#0000ff settings/brightness,settings/color"}) {
		t.Fatalf("one edit with both: %v", got)
	}
}

func TestD28OutOfOrderStepsOfOneSetting(t *testing.T) {
	t.Parallel()
	r, u, sc, a, _ := d28(t)
	r1, r2 := sc.req(""), sc.req("")
	r.send("tryon.change", r2, colored(a, "#0000ff")).must(t)
	old := r.send("tryon.change", r1, colored(a, "#ff0000")).must(t)
	if !old.Skipped {
		t.Errorf("the older step: %+v, want skipped", old)
	}
	if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + a: "#0000ff settings/color"}) {
		t.Fatalf("the newer step stands: %v", got)
	}
}

// A change pressed before a Discard (clear, also on an empty try-on), a drop of its edit, a Put on or a replacing
// start, arriving after it: skipped, nothing made, nothing applied.
func TestD28AChangePressedBeforeAnEndArrivingAfterMakesNothing(t *testing.T) {
	t.Parallel()
	t.Run("a clear of an empty try-on", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		late, clear := sc.req(""), sc.req("")
		r.send("tryon.clear", clear, nil).must(t)
		if got := r.send("tryon.change", late, colored(a, "#0000ff")).must(t); !got.Skipped {
			t.Errorf("%+v, want skipped", got)
		}
		if got := tried(sc, u); len(got) != 0 {
			t.Fatalf("made: %v", got)
		}
	})
	t.Run("a clear", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		late, clear := sc.req(""), sc.req("")
		r.send("tryon.clear", clear, nil).must(t)
		r.send("tryon.change", late, map[string]any{"edit": a, "settings": map[string]any{"brightness": 0.3}}).must(t)
		if got := tried(sc, u); len(got) != 0 {
			t.Fatalf("made again: %v", got)
		}
		// A change pressed after makes it again, without the late one's value.
		sc.do("tryon.change", "", colored(a, "#00ffff")).must(t)
		if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + a: "#00ffff settings/color"}) {
			t.Fatalf("a later change: %v", got)
		}
	})
	t.Run("a drop of the edit", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, b := d28(t)
		sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		lateA, lateB, drop := sc.req(""), sc.req(""), sc.req("")
		r.send("tryon.drop", drop, map[string]any{"item": "e" + a}).must(t)
		r.send("tryon.change", lateA, colored(a, "#00ffff")).must(t)
		r.send("tryon.change", lateB, colored(b, "#ff00ff")).must(t) // another row's: its drop mark is not this one's
		if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + b: "#ff00ff settings/color"}) {
			t.Fatalf("after the drop: %v", got)
		}
	})
	t.Run("a Put on", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		sc.watchMine("mine")
		made := sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		m := sc.mineAt(made.V, "the edit", func(m *Mine) bool { return m.TryOn != nil })
		late, put := sc.req(""), sc.req("")
		on := r.send("tryon.put_on", put, map[string]any{"expect": m.TryOn.Version}).must(t)
		if on.Undo == nil {
			t.Fatalf("Put on: %+v", on)
		}
		r.send("tryon.change", late, colored(a, "#00ffff")).must(t)
		if got := tried(sc, u); len(got) != 0 {
			t.Fatalf("made after Put on: %v", got)
		}
		if l, _ := r.a.Stack.Get(a); l.Params["color"] != "#0000ff" {
			t.Errorf("the house has %v", l.Params["color"])
		}
	})
	t.Run("a replacing start", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		late, start := sc.req(""), sc.req("")
		r.send("tryon.start", start, map[string]any{"look": "warm-white"}).must(t)
		r.send("tryon.change", late, colored(a, "#0000ff")).must(t)
		if got := tried(sc, u); len(got) != 1 || got["e"+a] != "" {
			t.Fatalf("after the start: %v", got)
		}
	})
}

// Each refusal stages nothing and records no ordering state: a change with a lower seq to the same setting still
// applies after it.
func TestD28RefusalsLeaveTheTryOnAndTheOrderAsTheyWere(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		fields func(a string) map[string]any
		code   string
	}{
		{"gone", func(string) map[string]any { return colored("no-such-look", "#0000ff") }, "not_found"},
		{"both item and edit", func(a string) map[string]any {
			return map[string]any{"item": "e" + a, "edit": a, "settings": map[string]any{"color": "#0000ff"}}
		}, "bad_request"},
		{"neither", func(string) map[string]any { return map[string]any{"settings": map[string]any{"color": "#0000ff"}} }, "bad_request"},
		{"a swap", func(a string) map[string]any {
			return map[string]any{"edit": a, "look": "warm-white", "settings": map[string]any{"color": "#0000ff"}}
		}, "bad_request"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			r, u, sc, a, _ := d28(t)
			lower, refused := sc.req(""), sc.req("")
			r.send("tryon.change", refused, c.fields(a)).refused(t, c.code)
			if got := tried(sc, u); len(got) != 0 {
				t.Fatalf("staged: %v", got)
			}
			r.send("tryon.change", lower, colored(a, "#00ffff")).must(t)
			if got := tried(sc, u); !maps.Equal(got, map[string]string{"e" + a: "#00ffff settings/color"}) {
				t.Fatalf("the refusal consumed the order: %v", got)
			}
		})
	}
	t.Run("too many", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		for i := 0; i < maxTryLooks; i++ {
			sc.do("tryon.add", "", map[string]any{"pattern": "solid"}).must(t)
		}
		before := tried(sc, u)
		lower, refused := sc.req(""), sc.req("")
		r.send("tryon.change", refused, colored(a, "#0000ff")).refused(t, "too_many")
		if got := tried(sc, u); !maps.Equal(got, before) {
			t.Fatalf("staged: %v", got)
		}
		sc.do("tryon.drop", "", map[string]any{"item": "t1"}).must(t)
		r.send("tryon.change", lower, colored(a, "#00ffff")).must(t)
		if got := tried(sc, u)["e"+a]; got != "#00ffff settings/color" {
			t.Fatalf("the refusal consumed the order: %v", got)
		}
	})
}

// The phone's item form and tryon.start {edit} keep their meanings; nothing reaches the house or Undo until Put on.
func TestD28ThePhonesFormsAreUnchanged(t *testing.T) {
	t.Parallel()
	r, u, sc, a, b := d28(t)
	house := r.a.Stack.Version()
	sc.do("tryon.start", "", map[string]any{"edit": a}).must(t)
	sc.do("tryon.change", "", map[string]any{"item": "e" + a, "settings": map[string]any{"color": "#0000ff"}}).must(t)
	sc.do("tryon.add", "", map[string]any{"edit": a}).refused(t, "already")
	sc.do("tryon.change", "", map[string]any{"item": "nope", "settings": map[string]any{"color": "#0000ff"}}).refused(t, "not_found")
	sc.do("tryon.start", "", map[string]any{"edit": b}).must(t) // still replaces
	if got := tried(sc, u); len(got) != 1 || got["e"+b] == "" {
		t.Fatalf("tryon.start {edit} no longer replaces: %v", got)
	}
	if r.a.Stack.Version() != house {
		t.Error("the house changed before Put on")
	}
}

// Review 5 of WP8, M1: the other crossing, forced. An end pressed, then a change pressed, the change delivered first:
// the server orders by arrival here, so the end, arriving after, wins (clear empties the try-on; drop takes the edit
// out; a replacing start replaces it), and an older Put on is refused changed (decision 19). What keeps one screen
// from sending this pair is its lock, not the server: from an end's press its changes are held (ui/src/app/lock.ts,
// ending) until the end's outcome is definite (done, a refusal the server made, a restart) or, unconfirmed, until
// CONFIRM_MS after its press, past its last moment to be admitted (commandMaxAge after a pong that came before the
// press). A screen that does not hold them (another client, or one forced) gets what these record: what the server
// does with the crossing, unchanged by decision 28 (review 6 of WP8, M1; its table is lock.test.ts).
func TestD28AnEndPressedBeforeAChangeArrivingAfterIt(t *testing.T) {
	t.Parallel()
	t.Run("a clear", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		clear, change := sc.req(""), sc.req("")
		r.send("tryon.change", change, colored(a, "#00ffff")).must(t)
		r.send("tryon.clear", clear, nil).must(t)
		if got := tried(sc, u); len(got) != 0 {
			t.Fatalf("the clear, arriving after, did not win: %v", got)
		}
	})
	t.Run("a drop", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		drop, change := sc.req(""), sc.req("")
		r.send("tryon.change", change, colored(a, "#00ffff")).must(t)
		r.send("tryon.drop", drop, map[string]any{"item": "e" + a}).must(t)
		if got := tried(sc, u); len(got) != 0 {
			t.Fatalf("the drop, arriving after, did not win: %v", got)
		}
	})
	t.Run("a replacing start", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		start, change := sc.req(""), sc.req("")
		r.send("tryon.change", change, colored(a, "#00ffff")).must(t)
		r.send("tryon.start", start, map[string]any{"look": "warm-white"}).must(t)
		if got := tried(sc, u); len(got) != 1 || got["e"+a] != "" {
			t.Fatalf("the start, arriving after, did not replace: %v", got)
		}
	})
	t.Run("a Put on", func(t *testing.T) {
		t.Parallel()
		r, u, sc, a, _ := d28(t)
		sc.watchMine("mine")
		made := sc.do("tryon.change", "", colored(a, "#0000ff")).must(t)
		m := sc.mineAt(made.V, "the edit", func(m *Mine) bool { return m.TryOn != nil })
		put, change := sc.req(""), sc.req("")
		r.send("tryon.change", change, colored(a, "#00ffff")).must(t)
		r.send("tryon.put_on", put, map[string]any{"expect": m.TryOn.Version}).refused(t, "changed")
		if got := tried(sc, u); got["e"+a] != "#00ffff settings/color" {
			t.Fatalf("the change was lost: %v", got)
		}
	})
}

// Review 5, M2: a screen resuming its session with a lower seq counter (a
// tab copied before the session's last commands). The reviewer's schedule:
// a Discard at seq 41, the socket closed, the session resumed on a new
// epoch by the copy, whose counter is at 3. Without the floor its first
// change would be below the Discard's mark and make nothing; with it (the
// first message's seq, which the client raises its counter to) the change
// is above 41 and is done. The id and age guarantees hold across it.
func TestD28AResumedSessionStampsAboveItsFloor(t *testing.T) {
	t.Parallel()
	r, u, sc, a, _ := d28(t)
	if f := sc.c.first().Seq; f != 0 {
		t.Fatalf("a new session's floor: %d", f)
	}
	sc.seq = 40
	clear := sc.req("clear")
	if clear.Seq != 41 {
		t.Fatalf("seq %d", clear.Seq)
	}
	r.send("tryon.clear", clear, map[string]any{}).must(t)
	// A seq brought is taken even when the command is refused (here, by
	// its stamp's age): the floor is every seq this session has brought.
	refused := sc.req("")
	refused.Seq = 39 // and only rises
	refused.Fresh = &Freshness{N: refused.Fresh.N, At: refused.Fresh.At, Ago: 60_000}
	if a := r.send("tryon.clear", refused, map[string]any{}); a.status == 200 {
		t.Fatalf("a stamp a minute old was taken: %+v", a.reply)
	}

	s := u.sessions.get(sc.session.Session)
	sc.c.cancel()
	sc.c.ws.CloseNow()
	sc.c.until(5*time.Second, "the old socket gone", func() bool { return u.sessions.current(s) == nil })
	sc.c = r.dial(sc.session.Session)
	first := sc.c.first()
	if first.Session != sc.session.Session || first.Epoch != clear.Epoch+1 {
		t.Fatalf("resumed: session %q epoch %d (was %d)", first.Session, first.Epoch, clear.Epoch)
	}
	if first.Seq != 41 {
		t.Fatalf("the floor on the first message: %d, want 41", first.Seq)
	}
	sc.epoch = first.Epoch

	// The copy's counter, at 3, unraised: its change is below the mark.
	sc.seq = 3
	if got := sc.do("tryon.change", "low", colored(a, "#0000ff")).must(t); !got.Skipped {
		t.Fatalf("a change below the mark was made: %+v", got)
	}
	if got := tried(sc, u); len(got) != 0 {
		t.Fatalf("the try-on after a change below the mark: %v", got)
	}

	// The client raises its counter to the floor before any command
	// (Commands.floor): its press is above 41, and is done.
	sc.seq = max(3, first.Seq)
	got := sc.do("tryon.change", "raised", colored(a, "#0000ff")).must(t)
	if got.Skipped || got.Item != "e"+a {
		t.Fatalf("the change above the floor: %+v", got)
	}
	if want := map[string]string{"e" + a: "#0000ff settings/color"}; !maps.Equal(tried(sc, u), want) {
		t.Fatalf("the try-on: %v", tried(sc, u))
	}

	// The guarantees stand: the Discard's id sent again gives its first
	// answer and does nothing more; the old press under the old epoch is
	// refused stale.
	if again := r.send("tryon.clear", sc.again(clear), map[string]any{}).must(t); again.Skipped {
		t.Fatalf("the Discard sent again: %+v", again)
	}
	if want := map[string]string{"e" + a: "#0000ff settings/color"}; !maps.Equal(tried(sc, u), want) {
		t.Fatalf("the Discard sent again did it again: %v", tried(sc, u))
	}
	old := sc.req("old")
	old.Epoch = clear.Epoch
	r.send("tryon.clear", old, map[string]any{}).refused(t, "stale")
}
