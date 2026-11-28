// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// WP12 review 8: a reload marks every retained places item of every
// screen, whatever it changed, nothing included. Two screens each name,
// move and group; A also takes a look off. A reload of the same files
// marks every places item of both, as "the config was reloaded", and
// leaves the look's item alone. Each screen's undo then asks.
func TestAReloadMarksEveryPlacesItem(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	r.a.Stack.SetFades(stack.Fades{})
	a, b := r.screen("A"), r.screen("B")
	look := r.push("shed", "#ff0000")
	a.do("look.take_off", "", map[string]any{"look": look}).must(t)
	a.do("place.rename", "", map[string]any{"place": "porch", "name": "Front porch"}).must(t)
	a.do("place.move", "", map[string]any{"place": "everything", "before": "porch"}).must(t)
	a.do("place.group", "", map[string]any{"name": "Entrance", "places": []string{"shed", "porch"}}).must(t)
	b.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(t)
	b.do("place.move", "", map[string]any{"place": "yard", "before": "shed"}).must(t)
	b.do("place.group", "", map[string]any{"name": "Way out", "places": []string{"yard", "porch"}}).must(t)

	marked := func() (places, set, looks, lookSet int) {
		u := r.uiOf()
		u.commands.Lock()
		defer u.commands.Unlock()
		u.marks.mu.Lock()
		defer u.marks.mu.Unlock()
		for _, sc := range []*screen{a, b} {
			for _, st := range u.sessions.get(sc.session.Session).steps {
				for _, it := range st.items {
					switch {
					case it.value != nil:
						places++
						if it.mark.set {
							set++
						}
					case it.mark != nil:
						looks++
						if it.mark.set {
							lookSet++
						}
					}
				}
			}
		}
		return
	}
	if places, set, looks, _ := marked(); places < 6 || set > 1 || looks != 1 { // B's group touches the groups' order, which A's making covers
		t.Fatalf("before the reload: %d places items, %d marked; %d look items", places, set, looks)
	}
	if _, err := r.a.Reload(); err != nil { // nothing changed
		t.Fatal(err)
	}
	if places, set, _, lookSet := marked(); set != places || lookSet != 0 {
		t.Errorf("after the reload: %d of %d places items marked, %d look items", set, places, lookSet)
	}
	for who, sc := range map[string]*screen{"A": a, "B": b} {
		ask := sc.do("undo", "", nil)
		ask.refused(t, "needs_confirm")
		if !strings.Contains(ask.err.Text, "the config was reloaded") {
			t.Errorf("%s was asked %q", who, ask.err.Text)
		}
	}
}

// What a reload marks: a place's, a group's, an order's or a controller
// mark's item, whoever's; never a look's or a dimmer's.
func TestAReloadMarksOnlyPlacesThings(t *testing.T) {
	t.Parallel()
	m := &marks{all: map[*itemMark]bool{}}
	add := func(things ...string) *itemMark {
		mk := &itemMark{owner: journal.Reload, things: things}
		m.all[mk] = true
		return mk
	}
	want := []*itemMark{add("name:porch", "group:porch/name"), add("group:group:x", "group:group:x/*", "order:group"),
		add("order:zone"), add("order:place/porch"), add("mark:awning")}
	not := []*itemMark{add("look:L1", "look:L1/settings"), add("dimmer:porch")}
	m.reloaded(touch{by: journal.Reload, what: "reloaded"})
	for _, mk := range want {
		if !mk.set {
			t.Errorf("%v not marked", mk.things)
		}
	}
	for _, mk := range not {
		if mk.set {
			t.Errorf("%v marked", mk.things)
		}
	}
}

// Review 8, M1: a reload of the config removes places an app group holds.
// A's undo of making the group asks, leaving places.yaml and the step as
// they were; confirmed, it is done. The group keeps one place of its two,
// or none and is no longer shown.
func TestReloadThatChangesAGroupMarksIt(t *testing.T) {
	t.Parallel()
	for _, gone := range []bool{false, true} {
		cfg := t.TempDir()
		copyTree(t, "../../examples/fictional-large/config", cfg)
		path := filepath.Join(cfg, "areas.yaml")
		original, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		extra := "  - id: extra-a\n    include: [{ run: shed-eave-south, from: shed-eave-south-mid, to: shed-se }]\n" +
			"  - id: extra-b\n    include: [{ run: tower-leg-ne, from: tower-leg-ne-mid }]\n"
		edited := strings.Replace(string(original), "\nzones:", "\n"+extra+"\nzones:", 1)
		if edited == string(original) {
			t.Fatal("no zones: in areas.yaml")
		}
		if err := os.WriteFile(path, []byte(edited), 0o644); err != nil {
			t.Fatal(err)
		}
		r := newRig(t, rigOptions{manual: true, site: "fictional-large", config: cfg})
		a := r.screen("A")
		second := "tower"
		if gone {
			second = "extra-b"
		}
		id := a.do("place.group", "", map[string]any{"name": "Extra", "places": []string{"extra-a", second}}).must(t).IDs[0]
		if err := os.WriteFile(path, original, 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
		shown := false
		for _, g := range r.site().Groups {
			shown = shown || g.ID == id
		}
		if shown == gone {
			t.Fatalf("gone %v: the group is shown: %v", gone, shown)
		}
		file, _ := os.ReadFile(r.placesFile())
		a.do("undo", "", nil).refused(t, "needs_confirm")
		if now, _ := os.ReadFile(r.placesFile()); !bytes.Equal(now, file) || r.a.Current().Config.Places.Group(id) == nil {
			t.Fatalf("gone %v: the refused undo changed places.yaml", gone)
		}
		req := a.req("")
		req.Confirm = true
		r.send("undo", req, nil).must(t)
		if r.a.Current().Config.Places.Group(id) != nil {
			t.Errorf("gone %v: the confirmed undo left the group", gone)
		}
	}
}

// A try-on (WP1) names a group as look.change does: as its places (E7.4).
// It starts on a group made here and adds one; a name that is no place is
// still refused.
func TestATryOnTakesAGroupAsItsPlaces(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("A")
	gid := sc.do("place.group", "", map[string]any{"name": "Entrance", "places": []string{"shed", "porch"}}).must(t).IDs[0]
	on := func(ids ...string) map[string]any { return map[string]any{"targets": ids, "except": []string{}} }
	start := sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": on(gid)}).must(t)
	sc.do("tryon.change", "", map[string]any{"item": start.Item, "place": on("yard")}).must(t)
	sc.do("tryon.change", "", map[string]any{"item": start.Item, "add": gid}).must(t)
	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": on("no-such")}).refused(t, "not_found")
}
