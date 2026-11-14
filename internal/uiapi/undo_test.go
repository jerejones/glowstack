// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// snapshot is the house as undo must restore it: each look's id, seed,
// owner, place, look and settings, bottom first. When a look changed and
// who changed it are not part of it.
func (r *rig) snapshot() []stack.Layer {
	out := r.a.Stack.Snapshot()
	for i := range out {
		out[i].Updated, out[i].ChangedBy, out[i].ChangedAt, out[i].Revision, out[i].Phase, out[i].ResolvedFades =
			out[i].Created, journal.By{}, out[i].Created, 0, nil, nil
	}
	return out
}

func sameSnapshot(a, b []stack.Layer) bool {
	return slices.EqualFunc(a, b, func(x, y stack.Layer) bool {
		return x.ID == y.ID && len(fieldKeys(x, y)) == 0 && x.Seed == y.Seed && x.Created.Equal(y.Created)
	})
}

// Every command, and undo takes back exactly it: the house is as it was
// before, ids, seeds, owners and order included.
func TestEveryCommandAndItsUndo(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	under := r.push("everything", "#0000ff")
	id := r.push("porch", "#ff0000")
	_ = under
	sc := r.screen("Hall phone")
	for _, c := range []struct {
		name   string
		fields map[string]any
		undo   string
	}{
		{"look.change", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.3, "color": "#00ff00"}}, "Put Solid on Porch back as it was"},
		{"look.change", map[string]any{"look": id, "add": "yard"}, "Put Solid back on Porch"},
		{"look.change", map[string]any{"look": id, "place": map[string]any{"targets": []string{"shed", "yard"}, "except": []string{"shed-north"}}}, "Put Solid back on Porch"},
		{"look.change", map[string]any{"look": id, "place": map[string]any{"targets": []string{}}}, "Put Solid back on Porch"},
		{"look.change", map[string]any{"look": id, "lifetime": map[string]any{"for": "1 h"}}, "Put Solid on Porch back as it was"},
		{"look.take_off", map[string]any{"look": id}, "Put Solid back on Porch"},
		{"look.take_off", map[string]any{"look": under, "place": "porch"}, "Put Solid back on Porch"}, // the part it came off (FX1, D38)
		{"look.take_off", map[string]any{"look": under, "place": "everything"}, "Put Solid back on Everything"},
		{"quick_light", map[string]any{"place": "porch", "color": "white", "for": "10 min"}, "Take White off Porch"},
		{"quick_light", map[string]any{"place": "shed", "color": "dark"}, "Take Dark off Shed"},
		{"dimmer.set", map[string]any{"zone": "porch", "level": 0.25}, "Set Porch back to 100%"},
		{"dimmer.set", map[string]any{"zone": "", "level": 0}, "Set the whole house back to 100%"},
	} {
		before, levels := r.snapshot(), r.a.Brightness()
		a := sc.do(c.name, "", c.fields).must(t)
		if a.Undo == nil || *a.Undo != c.undo {
			t.Errorf("%s %v: undo says %v, want %q", c.name, c.fields, a.Undo, c.undo)
		}
		if sameSnapshot(before, r.snapshot()) && levels.Master == r.a.Brightness().Master && levels.Zones["porch"] == r.a.Brightness().Zones["porch"] {
			t.Errorf("%s %v changed nothing", c.name, c.fields)
		}
		u := sc.do("undo", "", nil).must(t)
		if !strings.HasPrefix(u.Text, "Hall phone undid: "+strings.ToLower(c.undo[:1])) || u.Undo != nil {
			t.Errorf("%s: undo answered %+v", c.name, u)
		}
		if after := r.snapshot(); !sameSnapshot(before, after) {
			t.Errorf("%s %v, then undo:\n got %+v\nwant %+v", c.name, c.fields, after, before)
		}
		if b := r.a.Brightness(); b.Master != levels.Master || b.Zones["porch"] != levels.Zones["porch"] {
			t.Errorf("%s, then undo: dimmers %+v, want %+v", c.name, b, levels)
		}
	}
	sc.do("undo", "", nil).refused(t, "nothing_to_undo")
	r.send("undo", CommandRequest{}, nil).refused(t, "needs_session")
}

// Fifty changes in one group are one undo step, and one history entry; the
// undo puts back the value from before the first.
func TestAGroupIsOneStep(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	n := len(r.history())
	for i := 1; i <= 50; i++ {
		req := sc.req("")
		req.Group, req.Seq = "drag-1", uint64(i)
		r.send("look.change", req, map[string]any{"look": id, "settings": map[string]any{"brightness": float64(i) / 50}}).must(t)
		req = sc.req("")
		req.Group, req.Seq = "drag-2", uint64(i)
		r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": float64(i) / 100}).must(t)
	}
	// The two drags interleave; each is still one history entry (S1).
	sc2 := r.screen("")
	for i := 1; i <= 50; i++ {
		req := sc2.req("")
		req.Group, req.Seq = "drag-3", uint64(i)
		r.send("dimmer.set", req, map[string]any{"zone": "front", "level": float64(i) / 100}).must(t)
	}
	if h := r.history(); len(h) != n+3 || h[len(h)-1].Text != "Phone 2 set Front to 50%" {
		t.Errorf("%d entries after the drags, want %d; last %+v", len(h), n+3, h[len(h)-1])
	}
	if got := len(r.uiOf().sessions.get(sc2.session.Session).steps); got != 1 {
		t.Errorf("a drag of 50 is %d steps", got)
	}
	if got := len(r.uiOf().sessions.get(sc.session.Session).steps); got != 2 {
		t.Errorf("two drags are %d steps", got)
	}
	sc.do("undo", "", nil).must(t)
	if r.level("porch") != 1 || r.layer(id).Params["brightness"] != 1.0 {
		t.Errorf("after one undo: porch %v, look %v", r.level("porch"), r.layer(id).Params)
	}
	sc.do("undo", "", nil).must(t)
	if _, ok := r.layer(id).Params["brightness"]; ok {
		t.Errorf("after two undos the look still has a brightness: %v", r.layer(id).Params)
	}
}

// Undo is this screen's own: it never touches a look the step did not, and
// another screen's changes are not in it.
func TestUndoIsThisScreensOwn(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	a := r.push("porch", "#ff0000")
	b := r.push("shed", "#00ff00")
	mine, theirs := r.screen("Mine"), r.screen("Theirs")
	mine.do("look.change", "", map[string]any{"look": a, "settings": map[string]any{"brightness": 0.5}}).must(t)
	theirs.do("look.change", "", map[string]any{"look": b, "settings": map[string]any{"brightness": 0.2}}).must(t)
	r.do("PATCH", r.url+"/api/v1/layers/"+b, map[string]any{"params": map[string]any{"color": "#ffffff"}}, nil)
	mine.do("undo", "", nil).must(t) // no question: nobody touched a since
	if _, ok := r.layer(a).Params["brightness"]; ok {
		t.Error("a's change is still there")
	}
	if p := r.layer(b).Params; p["brightness"] != 0.2 || p["color"] != "#ffffff" {
		t.Errorf("undo touched b: %v", p)
	}
	mine.do("undo", "", nil).refused(t, "nothing_to_undo")
}

// When someone else changed what the step touched, undo says so first;
// confirmed, it puts back what this screen changed as it was before. A
// reorder is not a change.
func TestUndoAsksFirst(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	other := r.push("shed", "#00ff00")
	sc := r.screen("")
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	// A reorder (a reinstate that only moves looks stamps nothing).
	snap := r.a.Stack.Snapshot()
	slices.Reverse(snap)
	r.a.Stack.Reinstate(journal.API, snap)
	sc.do("undo", "", nil).must(t)

	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0.4}).must(t)
	_ = r.a.SetZoneBrightness(journal.HomeAutomation, "porch", 0.7)
	ask := sc.do("undo", "", nil)
	ask.refused(t, "needs_confirm")
	if ask.err.Text != "Since your change, Home Assistant set Porch to 70%. Undo puts back what you changed as it was before." ||
		ask.err.Fix != "Set Porch back to 100% anyway?" || r.level("porch") != 0.7 {
		t.Errorf("asked %+v", ask.err)
	}
	req := sc.req("")
	req.Confirm = true
	r.send("undo", req, nil).must(t)
	if r.level("porch") != 1 {
		t.Errorf("porch %v after a confirmed undo", r.level("porch"))
	}

	// Someone else changes another value of the look: undo takes back only
	// this screen's, without asking, and leaves theirs (F5a.12).
	r.do("PATCH", r.url+"/api/v1/layers/"+id, map[string]any{"params": map[string]any{"color": "#ffffff"}}, nil)
	sc.do("undo", "", nil).must(t)
	if l := r.layer(id); l.Params["brightness"] != nil || l.Params["color"] != "#ffffff" {
		t.Errorf("after undo %+v: want no brightness and their white", l.Params)
	}
	// Someone else changes the same value: asked first.
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	r.do("PATCH", r.url+"/api/v1/layers/"+id, map[string]any{"params": map[string]any{"brightness": 0.9}}, nil)
	ask = sc.do("undo", "", nil)
	ask.refused(t, "needs_confirm")
	if !strings.Contains(ask.err.Text, "API changed Solid") || r.layer(id).Params["brightness"] != 0.9 {
		t.Errorf("asked %q", ask.err.Text)
	}
	// Then takes it off: asked, and confirmed, it is left off.
	r.do("DELETE", r.url+"/api/v1/layers/"+id, nil, nil)
	ask = sc.do("undo", "", nil)
	ask.refused(t, "needs_confirm")
	if !strings.Contains(ask.err.Text, "API took Solid off") {
		t.Errorf("asked %q", ask.err.Text)
	}
	req = sc.req("")
	req.Confirm = true
	a := r.send("undo", req, nil).must(t)
	if _, on := r.a.Stack.Get(id); on || !strings.Contains(a.Text, "Solid is no longer on, so it was left off") {
		t.Errorf("confirmed: %q, on %v", a.Text, on)
	}
	if r.layer(other).Params["color"] != "#00ff00" {
		t.Error("the other look changed")
	}
}

// conflict.settle: "mine" puts this screen's change back over another's,
// as a step Undo takes back; "theirs" keeps the other and takes the look out
// of this screen's undo.
func TestConflictSettle(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	r.do("PATCH", r.url+"/api/v1/layers/"+id, map[string]any{"params": map[string]any{"color": "#ffffff"}}, nil)
	shown := sc.conflictShown(0, id).Version
	a := sc.do("conflict.settle", "", map[string]any{"look": id, "keep": "mine", "expect": shown}).must(t)
	if r.layer(id).Params["color"] != "#00ff00" || *a.Undo != "Put Solid on Porch back as it was" {
		t.Errorf("mine: %v, %+v", r.layer(id).Params, a)
	}
	sc.do("undo", "", nil).must(t)
	if r.layer(id).Params["color"] != "#ffffff" {
		t.Errorf("undoing mine: %v", r.layer(id).Params)
	}
	r.do("PATCH", r.url+"/api/v1/layers/"+id, map[string]any{"params": map[string]any{"color": "#0000ff"}}, nil)
	shown = sc.conflictShown(0, id).Version
	sc.do("conflict.settle", "", map[string]any{"look": id, "keep": "theirs", "expect": shown}).must(t)
	sc.do("undo", "", nil).refused(t, "nothing_to_undo")
	if r.layer(id).Params["color"] != "#0000ff" {
		t.Errorf("theirs: %v", r.layer(id).Params)
	}
	sc.do("conflict.settle", "", map[string]any{"look": id, "keep": "mine", "expect": shown}).refused(t, "nothing_to_settle")
	sc.do("conflict.settle", "", map[string]any{"look": id, "keep": "both", "expect": shown}).refused(t, "bad_request")
}

// After each house command on a WLED device's look, and each undo, the
// device's state is what the owner rule says: its segment is on while the
// look is its own, and its brightness is the zone's dimmer.
func TestTheOwnerRuleThroughUndo(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{wled: true})
	var l struct{ ID string }
	r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "shed", "effect": "solid", "owner": stack.WLEDOwner("front", 1),
		"params": map[string]any{"color": "#ff0000"}}, &l)
	sc := r.screen("")
	owned := stack.WLEDOwner("front", 1)
	for _, c := range []struct {
		name   string
		fields map[string]any
		owner  string // after the command; "" for off the house
	}{
		{"look.change", map[string]any{"look": l.ID, "settings": map[string]any{"brightness": 0.5}}, owned},
		{"look.change", map[string]any{"look": l.ID, "add": "porch"}, stack.OwnerScreen},
		{"look.change", map[string]any{"look": l.ID, "place": map[string]any{"targets": []string{"yard"}}}, stack.OwnerScreen},
		{"look.take_off", map[string]any{"look": l.ID, "place": "shed-north"}, stack.OwnerScreen},
		{"look.take_off", map[string]any{"look": l.ID}, ""},
	} {
		sc.do(c.name, "", c.fields).must(t)
		owner := ""
		if got, ok := r.a.Stack.Get(l.ID); ok {
			owner = got.Owner
		}
		if owner != c.owner || r.segmentOn("front", 1) != (c.owner == owned) {
			t.Errorf("%s %v: owner %q, segment on %v", c.name, c.fields, owner, r.segmentOn("front", 1))
		}
		sc.do("undo", "", nil).must(t)
		if got := r.layer(l.ID); got.Owner != owned || !r.segmentOn("front", 1) {
			t.Errorf("%s, then undo: owner %q, segment on %v", c.name, got.Owner, r.segmentOn("front", 1))
		}
	}
	// The zone's dimmer is the device's brightness.
	sc.do("dimmer.set", "", map[string]any{"zone": "front", "level": 0.5}).must(t)
	if bri := r.deviceBri("front"); bri < 126 || bri > 129 {
		t.Errorf("bri %d at 50%%", bri)
	}
	sc.do("undo", "", nil).must(t)
	if bri := r.deviceBri("front"); bri != 255 {
		t.Errorf("bri %d after undo", bri)
	}
}

func (r *rig) deviceBri(zone string) int {
	r.t.Helper()
	var st struct {
		Bri int `json:"bri"`
	}
	r.do("GET", "http://"+r.wled[zone]+"/json/state", nil, &st)
	return st.Bri
}

// Every command and its undo against fake controllers: frames reach them.
// Their requests are checked too, but nothing here could send one: the
// rig gives the sink only their UDP addresses, and the one request
// Glowstack makes of a controller is the health monitor's GET (held by
// output/health's tests and TestHealthWhenAControllerStopsAnswering's).
func TestEveryCommandSendsOnlyFrames(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{fakes: true, wled: true})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{
		{"look.change", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.3}}},
		{"look.take_off", map[string]any{"look": id, "place": "porch"}},
		{"look.take_off", map[string]any{"look": id}},
		{"quick_light", map[string]any{"place": "porch", "color": "dark"}},
		{"dimmer.set", map[string]any{"zone": "", "level": 0}},
		{"dimmer.set", map[string]any{"zone": "porch", "level": 0}},
	} {
		sc.do(c.name, "", c.fields).must(t)
		sc.do("undo", "", nil).must(t)
	}
	// The undos above leave what they took off fading out, and the frame
	// loop drops each when its fade ends, which moves the house's version
	// (stack.FrameVersion). Put on below names the try-on's version as the
	// test reads it: wait for a frame with nothing fading out first, so no
	// fade ends between that reading and Put on. Waited on frames, not on
	// time.
	settled := make(chan struct{}, 1)
	r.a.OnFrame(func(clock.Frame, *render.Buffer) {
		for _, l := range r.a.Observed().Active {
			if l.Removing {
				return
			}
		}
		select {
		case settled <- struct{}{}:
		default:
		}
	})
	select {
	case <-settled:
	case <-time.After(10 * time.Second):
		t.Fatal("what the undos took off never finished fading out")
	}
	// The try-on's and the library's commands too.
	try := sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	sc.do("tryon.change", "", map[string]any{"item": try.Item, "settings": map[string]any{"brightness": 0.5}}).must(t)
	sc.do("tryon.add", "", map[string]any{"edit": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	sc.do("dimmer.raise", "", sc.withTry(map[string]any{"tryon": true})).refused(t, "nothing_to_raise")
	sc.do("looks.save", "", map[string]any{"item": try.Item, "name": "Safety check"}).must(t)
	sc.do("tryon.put_on", "", sc.withTry(nil)).must(t)
	sc.do("undo", "", nil).must(t)
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{
		{"looks.rename", map[string]any{"look": "warm-white", "name": "Warm"}},
		{"looks.restore", map[string]any{"look": "warm-white"}},
		{"looks.duplicate", map[string]any{"look": "warm-white"}},
		{"looks.favorite", map[string]any{"look": "warm-white", "favorite": true}},
		{"looks.delete", map[string]any{"look": "safety-check"}},
	} {
		sc.do(c.name, "", c.fields).must(t)
	}
	shown(t, r.fakes["yard"], "the porch lit after it all", func(b []byte) bool { return len(b) >= 480*3 && b[390*3] > 0 })
	for name, d := range r.fakes {
		for _, q := range d.Requests() {
			if q.Method != http.MethodGet || q.PowerOff() {
				t.Errorf("%s was sent %s %s %s", name, q.Method, q.Path, q.Body)
			}
		}
	}
}
