// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
)

// emptyWhenAllTakenOff is a Validate that knows only that the places in
// these tests don't overlap: a set is empty when every target is excepted.
func emptyWhenAllTakenOff(l *Layer) error {
	for _, a := range l.Areas() {
		if !slices.Contains(l.Except, a) {
			return nil
		}
	}
	return fmt.Errorf("test: %w", ErrEmptyPlace)
}

func TestPlaceForms(t *testing.T) {
	for _, c := range []struct {
		targets, except []string
		want            Layer
	}{
		{[]string{"porch"}, nil, Layer{Target: "porch"}},
		{[]string{"porch", "porch"}, []string{}, Layer{Target: "porch"}},
		{[]string{"porch", "yard"}, nil, Layer{Target: "porch", Targets: []string{"porch", "yard"}}},
		{[]string{"shed"}, []string{"shed-north"}, Layer{Target: "shed", Targets: []string{"shed"}, Except: []string{"shed-north"}}},
		{nil, []string{"porch"}, Layer{}},
	} {
		var l Layer
		l.SetPlace(c.targets, c.except)
		if !samePlace(l, c.want) {
			t.Errorf("SetPlace(%q, %q) = %q %q %q, want %q %q %q", c.targets, c.except,
				l.Target, l.Targets, l.Except, c.want.Target, c.want.Targets, c.want.Except)
		}
	}

	// A lone area is stored exactly as before places were sets.
	l := Layer{ID: "1", Effect: "solid"}
	l.SetPlace([]string{"porch"}, nil)
	b, _ := json.Marshal(l)
	if strings.Contains(string(b), "targets") || strings.Contains(string(b), "except") || !strings.Contains(string(b), `"target":"porch"`) {
		t.Errorf("one area: %s", b)
	}
	l.AddArea("yard")
	l.TakeOffArea("yard")
	b, _ = json.Marshal(l)
	if !strings.Contains(string(b), `"target":"porch","targets":["porch","yard"],"except":["yard"]`) {
		t.Errorf("a set: %s", b)
	}
	// Putting back an area taken off takes it out of except.
	l.AddArea("yard")
	if !samePlace(l, Layer{Target: "porch", Targets: []string{"porch", "yard"}}) {
		t.Errorf("after putting yard back: %q %q %q", l.Target, l.Targets, l.Except)
	}
}

func TestEditAddsAPlaceKeepingSeedStartAndOrder(t *testing.T) {
	s, c := newStack()
	s.Validate = emptyWhenAllTakenOff
	evs := record(s)
	below, _ := s.Push(journal.API, Layer{Target: "everything", Effect: "solid"})
	comet, _ := s.Push(journal.API, Layer{Target: "porch", Effect: "comet", Owner: OwnerCLI})
	above, _ := s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	c.Advance(time.Minute)

	phone := journal.By{Kind: journal.KindAPI, Label: "Phone"}
	got, err := s.Edit(phone, comet.ID, func(l *Layer) { l.AddArea("yard") })
	if err != nil {
		t.Fatal(err)
	}
	if got.Seed != comet.Seed || !got.Created.Equal(comet.Created) || got.Owner != OwnerCLI || got.ID != comet.ID {
		t.Errorf("edited %+v, was %+v", got, comet)
	}
	if !samePlace(got, Layer{Target: "porch", Targets: []string{"porch", "yard"}}) {
		t.Errorf("place %q %q %q", got.Target, got.Targets, got.Except)
	}
	if order := liveIDs(s); order != above.ID+","+comet.ID+","+below.ID {
		t.Errorf("order %s", order)
	}
	if fades := s.Frame(c.Now(), nil); fades[1].ID != comet.ID || fades[1].Fade != 1 {
		t.Errorf("the edited look faded in again: %+v", fades[1])
	}
	last := (*evs)[len(*evs)-1]
	if last.What != journal.Change || last.By != phone || len(last.Layers) != 1 || len(last.Layers[0].Targets) != 2 {
		t.Errorf("event %+v", last)
	}
}

func TestTakingOffEveryPlaceTakesTheLookOff(t *testing.T) {
	s, c := newStack()
	s.Validate = emptyWhenAllTakenOff
	evs := record(s)
	s.Push(journal.API, Layer{Target: "everything", Effect: "solid"})
	l, _ := s.Push(journal.API, Layer{Target: "porch", Effect: "comet"})
	s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	if _, err := s.Edit(journal.API, l.ID, func(l *Layer) { l.SetPlace([]string{"porch", "yard", "fence"}, nil) }); err != nil {
		t.Fatal(err)
	}
	for _, area := range []string{"fence", "porch"} {
		got, err := s.Edit(journal.API, l.ID, func(l *Layer) { l.TakeOffArea(area) })
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Contains(got.Except, area) || len(got.Targets) != 3 {
			t.Errorf("after taking off %s: %q less %q", area, got.Targets, got.Except)
		}
	}
	c.Advance(time.Second)
	got, err := s.Edit(journal.CLI, l.ID, func(l *Layer) { l.TakeOffArea("yard") })
	if !errors.Is(err, ErrTakenOff) {
		t.Fatalf("taking off the last place: %v", err)
	}
	if !slices.Equal(got.Except, []string{"fence", "porch"}) {
		t.Errorf("Edit returned %q less %q, want the layer as it was", got.Targets, got.Except)
	}
	if _, ok := s.Get(l.ID); ok || liveIDs(s) != "3,1" {
		t.Errorf("still on: %s", liveIDs(s))
	}
	last := (*evs)[len(*evs)-1]
	if last.What != journal.TakeOff || last.By != journal.CLI || len(last.Off) != 1 || last.Off[0].ID != l.ID {
		t.Errorf("event %+v", last)
	}

	// A place with no area at all is empty too.
	l, _ = s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
	if _, err := s.Edit(journal.API, l.ID, func(l *Layer) { l.SetPlace(nil, nil) }); !errors.Is(err, ErrTakenOff) {
		t.Errorf("no area: %v", err)
	}
	// Pushing an empty place is refused, not a take-off.
	if _, err := s.Push(journal.API, Layer{Targets: []string{"porch"}, Except: []string{"porch"}, Effect: "solid"}); err == nil || errors.Is(err, ErrTakenOff) {
		t.Errorf("pushed an empty place: %v", err)
	}
}

func TestPlaceMustKeepItsForm(t *testing.T) {
	s, _ := newStack()
	l, _ := s.Push(journal.API, Layer{Target: "porch", Targets: []string{"porch", "yard"}, Effect: "solid"})
	// Setting Target alone on a set is a mistake, not a new place.
	if _, err := s.Edit(journal.API, l.ID, func(l *Layer) { l.Target = "shed" }); err == nil || !strings.Contains(err.Error(), "SetTarget") {
		t.Errorf("edit: %v", err)
	}
	if got, _ := s.Get(l.ID); got.Target != "porch" || len(got.Targets) != 2 {
		t.Errorf("a refused edit changed the place: %+v", got)
	}
	// SetTarget replaces the whole set.
	got, err := s.Edit(journal.API, l.ID, func(l *Layer) { l.SetTarget("shed") })
	if err != nil || got.Target != "shed" || got.Targets != nil || got.Except != nil {
		t.Errorf("SetTarget: %+v %v", got, err)
	}
	// A lone Target with Except, or Targets without Target, is put in form.
	a, err := s.Push(journal.API, Layer{Target: "shed", Except: []string{"shed-north"}, Effect: "solid"})
	if err != nil || !samePlace(a, Layer{Target: "shed", Targets: []string{"shed"}, Except: []string{"shed-north"}}) {
		t.Errorf("target with except: %+v %v", a, err)
	}
	b, err := s.Push(journal.API, Layer{Targets: []string{"yard"}, Effect: "solid"})
	if err != nil || !samePlace(b, Layer{Target: "yard"}) {
		t.Errorf("targets alone: %+v %v", b, err)
	}
}

func TestStateBeforePlacesLoadsUnchanged(t *testing.T) {
	// state.json as written before places: one target per layer.
	old := `{
  "schema": 1,
  "layers": [
    {"id": "1", "owner": "api", "target": "everything", "effect": "solid", "params": {"color": "#0000ff"},
     "seed": 11, "created": "2026-01-01T17:00:00Z", "updated": "2026-01-01T17:00:00Z"},
    {"id": "4", "owner": "wled-device:porch/0", "target": "porch", "preset": "warm", "params": {"opacity": 0.5},
     "lifetime": {"for": "7200 s"}, "seed": 13, "created": "2026-01-01T17:30:00Z", "updated": "2026-01-01T17:45:00Z"}
  ]
}`
	s, _ := newStack()
	if w, err := s.Restore([]byte(old)); err != nil || len(w) != 0 {
		t.Fatalf("restore: %v %v", w, err)
	}
	for _, l := range s.List() {
		if l.Targets != nil || l.Except != nil {
			t.Errorf("layer %s gained a set: %q %q", l.ID, l.Targets, l.Except)
		}
	}
	saved, err := s.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	var a, b any
	_ = json.Unmarshal([]byte(old), &a)
	_ = json.Unmarshal(saved, &b)
	if !reflect.DeepEqual(a, b) {
		t.Errorf("saved again differently\nold: %s\nnew: %s", old, saved)
	}
}

func TestSetsArePersistedAndReinstated(t *testing.T) {
	s, c := newStack()
	s.Validate = emptyWhenAllTakenOff
	s.Push(journal.API, Layer{Target: "everything", Effect: "solid"})
	two, _ := s.Push(journal.API, Layer{Targets: []string{"porch", "yard"}, Effect: "comet"})
	part, _ := s.Push(journal.API, Layer{Targets: []string{"shed"}, Except: []string{"shed-north"}, Effect: "solid"})
	st := &storage.Memory{}
	if err := s.Save(st); err != nil {
		t.Fatal(err)
	}
	data, _ := st.Read(StateFile)
	if !strings.Contains(string(data), `"target": "porch",
      "targets": [
        "porch",
        "yard"
      ],`) {
		t.Errorf("state.json:\n%s", data)
	}
	r, _ := newStack()
	if w, err := r.Load(st); err != nil || len(w) != 0 {
		t.Fatal(w, err)
	}
	for _, want := range []Layer{two, part} {
		if got, _ := r.Get(want.ID); !samePlace(got, want) {
			t.Errorf("restored %+v, want %+v", got, want)
		}
	}

	// Undo's snapshot holds the whole set; a change of place alone is a
	// change, and putting it back is stamped.
	snap := s.Snapshot()
	c.Advance(time.Second)
	phone := journal.By{Kind: journal.KindAPI, Label: "Phone"}
	s.Edit(phone, two.ID, func(l *Layer) { l.TakeOffArea("yard") })
	s.Reinstate(journal.API, snap)
	got, _ := s.Get(two.ID)
	if !samePlace(got, two) || got.ChangedBy != journal.API {
		t.Errorf("reinstated %+v by %v", got, got.ChangedBy)
	}
	if p, _ := s.Get(part.ID); p.ChangedBy != journal.API || !p.ChangedAt.Equal(t0) {
		t.Errorf("an untouched set was stamped: %v %v", p.ChangedBy, p.ChangedAt)
	}
}

// Taking a look off its first place moves Target to a place it is still
// on, so old readers and the default travel go by a place it lights.
func TestTakingOffTheFirstPlaceMovesTarget(t *testing.T) {
	var l Layer
	l.SetPlace([]string{"porch", "yard", "shed"}, nil)
	l.TakeOffArea("porch")
	if !samePlace(l, Layer{Target: "yard", Targets: []string{"yard", "shed", "porch"}, Except: []string{"porch"}}) {
		t.Errorf("off the porch: %q %q %q", l.Target, l.Targets, l.Except)
	}
	l.TakeOffArea("yard")
	if l.Target != "shed" || !slices.Equal(l.Targets, []string{"shed", "yard", "porch"}) {
		t.Errorf("off the yard too: %q %q", l.Target, l.Targets)
	}
	// Putting one back brings it out of except; it doesn't jump the queue.
	l.AddArea("porch")
	if !samePlace(l, Layer{Target: "shed", Targets: []string{"shed", "porch", "yard"}, Except: []string{"yard"}}) {
		t.Errorf("porch back: %q %q %q", l.Target, l.Targets, l.Except)
	}
	// A part that isn't one of the targets moves nothing.
	l.SetPlace([]string{"shed", "porch"}, []string{"shed-north"})
	if l.Target != "shed" {
		t.Errorf("part of the first place taken off: %q", l.Target)
	}
	// Through Edit, with the stack's check, it's the same.
	s, _ := newStack()
	s.Validate = emptyWhenAllTakenOff
	p, _ := s.Push(journal.API, Layer{Targets: []string{"porch", "yard"}, Effect: "solid"})
	got, err := s.Edit(journal.API, p.ID, func(l *Layer) { l.TakeOffArea("porch") })
	if err != nil || got.Target != "yard" {
		t.Errorf("edit: %q %v", got.Target, err)
	}
}

// An edit's event carries the layer as it was.
func TestEditEventCarriesWhatItWas(t *testing.T) {
	s, _ := newStack()
	evs := record(s)
	l, _ := s.Push(journal.API, Layer{Targets: []string{"porch", "yard"}, Effect: "solid"})
	s.Edit(journal.API, l.ID, func(l *Layer) { l.TakeOffArea("yard") })
	ev := (*evs)[len(*evs)-1]
	if len(ev.Was) != 1 || len(ev.Was[0].Except) != 0 || !slices.Equal(ev.Layers[0].Except, []string{"yard"}) {
		t.Errorf("event %+v", ev)
	}
	if (*evs)[0].Was != nil {
		t.Errorf("a push has a Was: %+v", (*evs)[0])
	}
}

func TestEditCheckedRefusalKeepsLayer(t *testing.T) {
	s, _ := newStack()
	l, err := s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
	if err != nil {
		t.Fatal(err)
	}
	v := s.Version()
	_, err = s.EditChecked(journal.API, l.ID, func(next *Layer) error {
		next.TakeOffArea("porch")
		return ErrEmptyPlace
	})
	if got, ok := s.Get(l.ID); !errors.Is(err, ErrEmptyPlace) || !ok || !SamePlace(got, l) || s.Version() != v {
		t.Fatalf("refused edit: %v, layer %+v", err, got)
	}
}
