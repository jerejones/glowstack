// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
)

// speedAnchors is a Reanchor that records the change of the raw "speed"
// as an anchor, so the stack's part can be tested without an engine.
func speedAnchors(calls *int) func(was Layer, l *Layer, now time.Time) {
	return func(was Layer, l *Layer, now time.Time) {
		*calls++
		if was.Params["speed"] == l.Params["speed"] {
			return
		}
		a := l.Phase.Clone()
		if a == nil {
			a = clock.Anchors{}
		}
		a["speed"] = a["speed"].Move(1, 2, now.Sub(l.Created).Seconds())
		l.Phase = a
	}
}

func TestAnchorsFollowEditsAndReinstate(t *testing.T) {
	s, c := newStack()
	calls := 0
	s.Reanchor = speedAnchors(&calls)
	l, err := s.Push(journal.API, Layer{Target: "fence", Effect: "chase", Params: map[string]any{"speed": "1 m/s"},
		Phase: clock.Anchors{"speed": {Offset: 9}}})
	if err != nil {
		t.Fatal(err)
	}
	if l.Phase != nil {
		t.Errorf("a pushed layer kept the anchors it came with: %+v", l.Phase)
	}
	snap := s.Snapshot()
	c.Advance(3 * time.Second)
	if _, err := s.Edit(journal.API, l.ID, func(x *Layer) { x.Params["color"] = "#ff0000" }); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Get(l.ID); got.Phase != nil || calls != 1 {
		t.Errorf("an edit of the color: anchors %+v after %d calls", got.Phase, calls)
	}
	edited, err := s.Edit(journal.API, l.ID, func(x *Layer) { x.Params["speed"] = "2 m/s" })
	if err != nil {
		t.Fatal(err)
	}
	if a := edited.Phase["speed"]; a.Change != -1 || a.Offset != -3 {
		t.Errorf("anchor after the edit: %+v", a)
	}
	// A failed edit leaves them, and Reanchor isn't asked.
	s.Validate = func(l *Layer) error {
		if l.Params["speed"] == "bad" {
			return errors.New("bad speed")
		}
		return nil
	}
	before := calls
	if _, err := s.Edit(journal.API, l.ID, func(x *Layer) { x.Params["speed"] = "bad" }); err == nil {
		t.Fatal("the bad edit went through")
	}
	if got, _ := s.Get(l.ID); got.Phase["speed"].Change != -1 || calls != before {
		t.Errorf("a failed edit changed the anchors: %+v (%d calls)", got.Phase, calls-before)
	}
	// Undo to the snapshot changes the speed back from where it is.
	c.Advance(time.Second)
	if w := s.Reinstate(journal.API, snap); len(w) > 0 {
		t.Fatal(w)
	}
	if got, _ := s.Get(l.ID); got.Phase["speed"].Change != -2 || len(got.Phase["speed"].Trail) == 0 {
		t.Errorf("anchors after undo: %+v", got.Phase)
	}
}

func TestAnchorsAreSavedBesideTheLayer(t *testing.T) {
	s, c := newStack()
	calls := 0
	s.Reanchor = speedAnchors(&calls)
	l, err := s.Push(journal.API, Layer{Target: "fence", Effect: "chase", Params: map[string]any{"speed": "1 m/s"}})
	if err != nil {
		t.Fatal(err)
	}
	c.Advance(2 * time.Second)
	if _, err := s.Edit(journal.API, l.ID, func(x *Layer) { x.Params["speed"] = "2 m/s" }); err != nil {
		t.Fatal(err)
	}
	data, err := s.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	var st struct {
		Schema int
		Layers []map[string]json.RawMessage
	}
	if err := json.Unmarshal(data, &st); err != nil {
		t.Fatal(err)
	}
	if st.Schema != 1 || st.Layers[0]["phase"] == nil {
		t.Fatalf("state.json: schema %d, anchors %s", st.Schema, st.Layers[0]["phase"])
	}
	// The layer's own JSON (the API's) has no anchors.
	got, _ := s.Get(l.ID)
	if b, _ := json.Marshal(got); strings.Contains(string(b), "phase") {
		t.Errorf("the layer's JSON has its anchors: %s", b)
	}

	r, _ := newStack()
	if _, err := r.Restore(data); err != nil {
		t.Fatal(err)
	}
	back, _ := r.Get(l.ID)
	if a, want := back.Phase["speed"], got.Phase["speed"]; a.Offset != want.Offset || a.Change != want.Change || len(a.Trail) != 1 {
		t.Errorf("restored anchor %+v, want %+v", a, want)
	}
}

func TestStateWithoutAnchorsLoads(t *testing.T) {
	old := `{"schema": 1, "layers": [{"id": "4", "target": "fence", "effect": "chase",
		"params": {"speed": "1 m/s"}, "seed": 3, "created": "2026-01-01T17:00:00Z", "updated": "2026-01-01T17:30:00Z"}]}`
	s, _ := newStack()
	if w, err := s.Restore([]byte(old)); err != nil || len(w) > 0 {
		t.Fatalf("restore: %v %v", w, err)
	}
	if l, ok := s.Get("4"); !ok || l.Phase != nil {
		t.Errorf("layer %+v", l)
	}
}

// TestDrawnClockAnchors: a stack drawn on another clock (the preview's)
// anchors changes at that clock's time.
func TestDrawnClockAnchors(t *testing.T) {
	s, c := newStack()
	drawn := clock.NewManual(t0.Add(-time.Hour)) // a preview sought back an hour
	s.SetDrawnClock(drawn)
	var got []time.Time
	s.Reanchor = func(_ Layer, _ *Layer, now time.Time) { got = append(got, now) }
	l, err := s.Push(journal.API, Layer{Target: "fence", Effect: "chase", Params: map[string]any{"speed": "1 m/s"}})
	if err != nil {
		t.Fatal(err)
	}
	c.Advance(time.Minute)
	if _, err := s.Edit(journal.API, l.ID, func(x *Layer) { x.Params["speed"] = "2 m/s" }); err != nil {
		t.Fatal(err)
	}
	s.Rebase(func(_ *Layer, now time.Time) bool { got = append(got, now); return false })
	for _, at := range got {
		if !at.Equal(drawn.Now()) {
			t.Errorf("anchored at %s, want the drawn clock's %s", at, drawn.Now())
		}
	}
	if len(got) != 2 {
		t.Errorf("%d anchorings, want 2", len(got))
	}
}
