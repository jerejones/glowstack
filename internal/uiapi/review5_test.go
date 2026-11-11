// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"strings"
	"sync/atomic"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// R9. A failure at each real boundary after the commit: each kind of
// listener the change is told to (the stack's change and event
// listeners, the dimmers', the history's), and each stage that tells and
// publishes. The house changes once, the id sent again answers with its
// first outcome and changes nothing (B's later value stands), and the
// other listeners still hear of the change.
func TestAFailureAtEveryBoundaryAfterTheCommit(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	var failing atomic.Value // the boundary to fail once, or ""
	failing.Store("")
	fail := func(at string) {
		if failing.CompareAndSwap(at, "") {
			panic("failing at " + at)
		}
	}
	var heard atomic.Int64 // a listener after each failing one
	r.a.Stack.OnChange(func() { fail("stack change") })
	r.a.Stack.OnEvent(func(stack.Event) { fail("stack event") })
	r.a.OnBrightness(func(app.BrightnessEvent) { fail("dimmer") })
	r.a.Journal.OnRecord(func(journal.Entry) { fail("history") })
	r.a.Stack.OnEvent(func(stack.Event) { heard.Add(1) })
	r.a.OnBrightness(func(app.BrightnessEvent) { heard.Add(1) })
	stageFail := func(stage string) { fail("stage " + stage) }
	r.uiOf().hooks.failAfterCommit.Store(&stageFail)
	defer r.uiOf().hooks.failAfterCommit.Store(nil)

	a, b := r.screen("A"), r.screen("B")
	for _, at := range []string{"stack change", "stack event", "dimmer", "history", "stage told", "stage published"} {
		// A look put on, and a dimmer set, with the failure armed.
		failing.Store(at)
		n, h := r.a.Stack.Len(), heard.Load()
		put := a.req("put")
		first := r.send("quick_light", put, map[string]any{"place": "porch", "color": "white"})
		if r.a.Stack.Len() != n+1 {
			t.Fatalf("%s: %d looks, was %d", at, r.a.Stack.Len(), n)
		}
		failing.Store(at)
		set := a.req("dim")
		r.send("dimmer.set", set, map[string]any{"zone": "porch", "level": 0.3})
		failing.Store("")
		if heard.Load() < h+2 && at != "stage told" {
			t.Errorf("%s: the other listeners were not told", at)
		}
		b.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.8}).must(t)

		again := r.send("quick_light", a.again(put), map[string]any{"place": "porch", "color": "white"}).must(t)
		if r.a.Stack.Len() != n+1 || (first.status == 200 && again.IDs[0] != first.reply.IDs[0]) {
			t.Errorf("%s: the put-on ran again: %d looks, %+v", at, r.a.Stack.Len(), again)
		}
		r.send("dimmer.set", a.again(set), map[string]any{"zone": "porch", "level": 0.3}).must(t)
		if r.level("porch") != 0.8 {
			t.Errorf("%s: the dimmer change ran again over B's 80%%: %v", at, r.level("porch"))
		}
	}
}

// R10. A changes an existing look in group G and takes it off; the API's
// undo puts it back as A changed it. That touched what A's step covers,
// so undo asks (decision F5a.12: even when the API's change put things
// back as they were); confirmed, A's change of color is taken back and
// the step consumed. B's change of another value after the restore stays;
// B's change of the color is overwritten only on confirmation.
func TestUndoAfterTheAPIPutALookBack(t *testing.T) {
	t.Parallel()
	for _, then := range []string{"", "B brightness", "B color"} {
		r := newRig(t, rigOptions{})
		id := r.push("porch", "#ff0000")
		a, b := r.screen("A"), r.screen("B")
		inG := func(name string, fields map[string]any) {
			req := a.req("")
			req.Group = "G"
			r.send(name, req, fields).must(t)
		}
		inG("look.change", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}})
		var mark struct{ ID string }
		r.do("PUT", r.url+"/api/v1/undo", nil, &mark)
		inG("look.take_off", map[string]any{"look": id})
		r.do("POST", r.url+"/api/v1/undo", map[string]any{"id": mark.ID}, nil)
		switch then {
		case "B brightness":
			b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.8}}).must(t)
		case "B color":
			b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}}).must(t)
		}
		ask := a.do("undo", "", nil)
		ask.refused(t, "needs_confirm")
		if !strings.Contains(ask.err.Text, "API put Solid back on") {
			t.Errorf("then %q: asked %q", then, ask.err.Text)
		}
		if then == "B color" && r.layer(id).Params["color"] != "#0000ff" {
			t.Fatal("a refused undo changed B's color")
		}
		req := a.req("")
		req.Confirm = true
		u := r.send("undo", req, nil).must(t)
		p := r.layer(id).Params
		if p["color"] != "#ff0000" || (then == "B brightness" && p["brightness"] != 0.8) || len(u.IDs) != 1 {
			t.Errorf("then %q: %v, reply %+v", then, p, u)
		}
		a.do("undo", "", nil).refused(t, "nothing_to_undo")
	}
}
