// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// layer is a look on the house stack now.
func (r *rig) layer(id string) stack.Layer {
	r.t.Helper()
	l, ok := r.a.Stack.Get(id)
	if !ok {
		r.t.Fatalf("look %s is not on", id)
	}
	return l
}

func TestLookChange(t *testing.T) {
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc := r.screen("Hall phone")
	a := sc.do("look.change", "c1", map[string]any{"look": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	if l := r.layer(id); l.Params["brightness"] != 0.5 || l.Owner != stack.OwnerAPI || l.ChangedBy.Label != "Hall phone" {
		t.Errorf("after brightness: %+v", l)
	}
	if a.Text != "Hall phone changed Solid on Porch" || *a.Undo != "Put Solid on Porch back as it was" {
		t.Errorf("reply %+v, undo %q", a, *a.Undo)
	}
	// A null removes a setting.
	sc.do("look.change", "c2", map[string]any{"look": id, "settings": map[string]any{"brightness": nil}}).must(t)
	if _, ok := r.layer(id).Params["brightness"]; ok {
		t.Error("a null setting was kept")
	}
	// How long counts from now.
	before := r.a.Clock.Now()
	sc.do("look.change", "c3", map[string]any{"look": id, "lifetime": map[string]any{"for": "10 min"}}).must(t)
	if u := r.layer(id).Lifetime.Until; u.Sub(before) < 10*time.Minute || u.Sub(before) > 11*time.Minute {
		t.Errorf("until %v, from %v", u, before)
	}
	sc.do("look.change", "c4", map[string]any{"look": id, "lifetime": map[string]any{}}).must(t)
	if lt := r.layer(id).Lifetime; !lt.Until.IsZero() || lt.For != 0 {
		t.Errorf("stays on: %+v", lt)
	}
	// A place added.
	a = sc.do("look.change", "c5", map[string]any{"look": id, "add": "yard"}).must(t)
	if l := r.layer(id); !slices.Equal(l.Targets, []string{"porch", "yard"}) || a.Text != "Hall phone put Solid on Yard as well" {
		t.Errorf("added: %+v, %q", l, a.Text)
	}
	// Refusals change nothing.
	v := r.a.Stack.Version()
	sc.do("look.change", "c6", map[string]any{"look": id, "add": "nowhere"}).refused(t, "not_found")
	sc.do("look.change", "c7", map[string]any{"look": id, "settings": map[string]any{"brightness": "very"}}).refused(t, "bad_request")
	sc.do("look.change", "c8", map[string]any{"look": id}).refused(t, "bad_request")
	sc.do("look.change", "c9", map[string]any{"look": "999", "settings": map[string]any{"brightness": 1}}).refused(t, "not_found")
	if r.a.Stack.Version() != v {
		t.Error("a refused change changed the stack")
	}
}

// Each value keeps its own order: an older brightness is skipped, and a
// color sent with the same older seq still goes on.
func TestOutOfOrderLookChanges(t *testing.T) {
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	for _, c := range []struct {
		seq      uint64
		settings map[string]any
	}{
		{6, map[string]any{"brightness": 0.6}},
		{5, map[string]any{"brightness": 0.2}},
		{5, map[string]any{"color": "#00ff00"}},
		{4, map[string]any{"brightness": 0.1, "color": "#0000ff"}},
	} {
		req := sc.req("")
		req.Seq = c.seq
		r.send("look.change", req, map[string]any{"look": id, "settings": c.settings}).must(t)
	}
	if p := r.layer(id).Params; p["brightness"] != 0.6 || p["color"] != "#00ff00" {
		t.Errorf("params %v: want the newest of each", p)
	}
}

// "Take it off, just here" uses except, so what is underneath shows; the
// look's target then names a place it still lights, even when its first
// place went dark under a bigger place taken off (decision E0.9).
func TestTakeOffJustHere(t *testing.T) {
	r := newRig(t, rigOptions{})
	under := r.push("everything", "#0000ff")
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	sc.do("look.change", "", map[string]any{"look": id, "place": map[string]any{"targets": []string{"porch", "yard"}}}).must(t)
	a := sc.do("look.take_off", "", map[string]any{"look": id, "place": "porch"}).must(t)
	if l := r.layer(id); l.Target != "yard" || !slices.Equal(l.Except, []string{"porch"}) || !strings.Contains(a.Text, "took Solid off Porch") {
		t.Errorf("off the porch: %+v, %q", l, a.Text)
	}
	if r.layer(under).Except != nil {
		t.Error("the look underneath was touched")
	}
	sc.do("look.take_off", "", map[string]any{"look": id, "place": "shed"}).refused(t, "not_here")
	sc.do("look.take_off", "", map[string]any{"look": id, "place": "nowhere"}).refused(t, "not_found")

	// The first place covered by another area taken off: the shed's north
	// face, under the shed.
	sc.do("look.change", "", map[string]any{"look": id, "place": map[string]any{"targets": []string{"shed-north", "porch"}}}).must(t)
	sc.do("look.take_off", "", map[string]any{"look": id, "place": "shed"}).must(t)
	if l := r.layer(id); l.Target != "porch" || !slices.Equal(l.Targets, []string{"porch", "shed-north"}) {
		t.Errorf("a dark first place stayed first: %+v", l)
	}
	// Off its last place, the look is off.
	a = sc.do("look.take_off", "", map[string]any{"look": id, "place": "porch"}).must(t)
	if _, ok := r.a.Stack.Get(id); ok || a.Text != "Phone 1 took Solid off Porch and Shed north, except Shed" {
		t.Errorf("still on after its last place: %q", a.Text)
	}
	// Off everywhere.
	sc.do("look.take_off", "", map[string]any{"look": under}).must(t)
	if r.a.Stack.Len() != 0 {
		t.Error("not off")
	}
	sc.do("look.take_off", "", map[string]any{"look": under}).refused(t, "not_found")
}

// A place inside one the look was taken off would light nothing (except
// always wins): it is refused, and says which place to put it back on.
func TestAddingAPlaceInsideOneTakenOff(t *testing.T) {
	r := newRig(t, rigOptions{})
	id := r.push("everything", "#ff0000")
	sc := r.screen("")
	sc.do("look.take_off", "", map[string]any{"look": id, "place": "shed"}).must(t)
	v := r.a.Stack.Version()
	no := sc.do("look.change", "", map[string]any{"look": id, "add": "shed-north"})
	no.refused(t, "lights_nothing")
	if no.err.Fix != "Put it back on Shed instead." || r.a.Stack.Version() != v {
		t.Errorf("refusal %+v", no.err)
	}
	sc.do("look.change", "", map[string]any{"look": id, "place": map[string]any{"targets": []string{"everything", "shed-north"}, "except": []string{"shed"}}}).refused(t, "lights_nothing")
	sc.do("look.change", "", map[string]any{"look": id, "add": "shed"}).must(t)
	if l := r.layer(id); l.Target != "everything" || l.IsSet() {
		t.Errorf("back on the shed: %+v", l)
	}
}

func TestQuickLight(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	a := sc.do("quick_light", "", map[string]any{"place": "porch", "color": "white", "for": "10 min"}).must(t)
	l := r.layer(a.IDs[0])
	if l.Name != "White" || l.Owner != stack.OwnerScreen || l.Params["color"] != "#ffffff" || time.Duration(l.Lifetime.For) != 10*time.Minute {
		t.Errorf("white: %+v", l)
	}
	if a.Text != "Hall phone put White on Porch" || *a.Undo != "Take White off Porch" {
		t.Errorf("reply %+v", a)
	}
	a = sc.do("quick_light", "", map[string]any{"place": "shed", "color": "dark"}).must(t)
	if l := r.layer(a.IDs[0]); l.Name != "Dark" || l.Params["color"] != "#000000" || l.Lifetime != (stack.Lifetime{}) {
		t.Errorf("dark: %+v", l)
	}
	sc.do("quick_light", "", map[string]any{"place": "porch", "color": "red"}).refused(t, "bad_request")
	sc.do("quick_light", "", map[string]any{"place": "nowhere", "color": "white"}).refused(t, "not_found")
	sc.do("quick_light", "", map[string]any{"place": "porch", "color": "white", "for": "soon"}).refused(t, "bad_request")
}

// The owner rule: a WLED device's look keeps its owner when its settings
// change; a change of its place hands it to the screen, and the device's
// segment reads off.
func TestTheOwnerRule(t *testing.T) {
	r := newRig(t, rigOptions{wled: true})
	var l struct{ ID string }
	r.do("POST", r.url+"/api/v1/layers", map[string]any{"target": "shed", "effect": "solid", "owner": stack.WLEDOwner("front", 1),
		"params": map[string]any{"color": "#ff0000"}}, &l)
	sc := r.screen("")
	if !r.segmentOn("front", 1) {
		t.Fatal("the device's segment is off with its look on")
	}
	sc.do("look.change", "", map[string]any{"look": l.ID, "settings": map[string]any{"brightness": 0.5}}).must(t)
	if r.layer(l.ID).Owner != stack.WLEDOwner("front", 1) || !r.segmentOn("front", 1) {
		t.Errorf("a change of brightness took the look from its device")
	}
	sc.do("look.change", "", map[string]any{"look": l.ID, "add": "porch"}).must(t)
	if r.layer(l.ID).Owner != stack.OwnerScreen || r.segmentOn("front", 1) {
		t.Errorf("a change of place left the look with its device: owner %q", r.layer(l.ID).Owner)
	}
}

// segmentOn reads a WLED device's segment's "on" through its JSON API.
func (r *rig) segmentOn(zone string, seg int) bool {
	r.t.Helper()
	var st struct {
		Seg []struct {
			ID int  `json:"id"`
			On bool `json:"on"`
		} `json:"seg"`
	}
	r.do("GET", "http://"+r.wled[zone]+"/json/state", nil, &st)
	for _, s := range st.Seg {
		if s.ID == seg {
			return s.On
		}
	}
	r.t.Fatalf("no segment %d on %s", seg, zone)
	return false
}

// A change never reaches the lights late. A command is admitted, then
// waits for the stack's lock, which is held past its deadline; let go, the
// change is refused, and no frame the fake controllers show ever had it.
// A fresh command afterwards goes through. Nothing but frames reaches the
// fakes.
func TestALateChangeNeverReachesTheLights(t *testing.T) {
	r := newRig(t, rigOptions{fakes: true})
	id := r.push("porch", "#ff0000")
	yard := r.fakes["yard"]
	// The porch rail is the yard controller's lights from 390; the power
	// limit may scale a level, so a color is its channel alone.
	porch := func(b []byte) (red, green, blue bool) {
		if len(b) < 480*3 {
			return
		}
		p := b[390*3 : 390*3+3]
		return p[0] > 0 && p[1] == 0 && p[2] == 0, p[1] > 0 && p[0] == 0 && p[2] == 0, p[2] > 0 && p[0] == 0 && p[1] == 0
	}
	shown(t, yard, "the porch in red", func(b []byte) bool { red, _, _ := porch(b); return red })
	var sawBlue atomic.Bool
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-yard.Shown():
				f, _ := yard.Frame()
				if _, _, blue := porch(f); blue {
					sawBlue.Store(true)
				}
			}
		}
	}()

	sc := r.screen("")
	u := r.uiOf()
	// Hold the stack's lock: a rebase holds it while it visits each look.
	locked, release := make(chan struct{}), make(chan struct{})
	go r.a.Stack.Rebase(func(*stack.Layer, time.Time) bool { close(locked); <-release; return false })
	<-locked
	through := make(chan struct{})
	hold := func(string) { close(through) }
	admitted.Store(&hold)
	defer admitted.Store(nil)
	done := make(chan answer)
	go func() {
		done <- sc.do("look.change", "blue", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}})
	}()
	<-through
	admitted.Store(nil)
	time.Sleep(100 * time.Millisecond) // it is waiting for the lock now
	u.clock.skew.Add(commandMaxAge.Milliseconds() + 100)
	close(release)
	(<-done).refused(t, "stale")
	if c := r.layer(id).Params["color"]; c != "#ff0000" {
		t.Fatalf("color %v after a late change", c)
	}

	sc.do("look.change", "green", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	shown(t, yard, "the porch in green", func(b []byte) bool { _, green, _ := porch(b); return green })
	if sawBlue.Load() {
		t.Error("the fakes showed the late change")
	}
	for name, d := range r.fakes {
		for _, q := range d.Requests() {
			if q.Method != http.MethodGet || q.PowerOff() {
				t.Errorf("%s was sent %s %s %s", name, q.Method, q.Path, q.Body)
			}
		}
	}
}

// shown waits until d shows a frame for which ok holds.
func shown(t *testing.T, d *fakewled.Device, what string, ok func([]byte) bool) {
	t.Helper()
	deadline := time.After(10 * time.Second)
	for {
		w := d.Shown()
		if f, _ := d.Frame(); ok(f) {
			return
		}
		select {
		case <-w:
		case <-deadline:
			t.Fatalf("%s: never shown", what)
		}
	}
}

// A look's values are what it plays with: its saved look's settings, with
// its own over them, so a screen editing its settings can show them.
func TestHouseLookValues(t *testing.T) {
	r := newRig(t, rigOptions{})
	l := stack.Layer{Preset: "slow-crawl", Params: map[string]any{"speed": "0 m/s"}}
	l.SetPlace([]string{"porch"}, nil)
	if _, err := r.a.Stack.Push(journal.API, l); err != nil {
		t.Fatal(err)
	}
	h := r.uiOf().house()
	if len(h.Looks) != 1 {
		t.Fatalf("%d looks", len(h.Looks))
	}
	got := h.Looks[0]
	if got.Pattern != "bands" || got.Values["speed"] != "0 m/s" || got.Values["bands"] == nil {
		t.Errorf("values %+v of %s", got.Values, got.Pattern)
	}
	if _, ok := got.Settings["bands"]; ok {
		t.Error("its own settings took its saved look's")
	}
}
