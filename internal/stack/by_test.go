// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
	"github.com/jerejones/glowstack/internal/units"
)

func record(s *Stack) *[]Event {
	var evs []Event
	s.OnEvent(func(e Event) { evs = append(evs, e) })
	return &evs
}

func liveIDs(s *Stack) string {
	var out []string
	for _, l := range s.List() {
		out = append(out, l.ID)
	}
	return strings.Join(out, ",")
}

func TestEventsSayWhoAndWhat(t *testing.T) {
	s, c := newStack()
	evs := record(s)
	phone := journal.Screen("s1", "Phone")
	a, _ := s.Push(journal.CLI, Layer{Target: "fence", Effect: "solid"})
	c.Advance(time.Second)
	if _, err := s.Edit(phone, a.ID, func(l *Layer) { l.Params["color"] = "#00ff00" }); err != nil {
		t.Fatal(err)
	}
	b, _ := s.Push(journal.API, Layer{Target: "porch", Effect: "solid"})
	if err := s.Remove(journal.HomeAutomation, b.ID); err != nil {
		t.Fatal(err)
	}
	s.Clear(journal.API)

	want := []struct {
		by   journal.By
		what journal.What
		ids  string
	}{
		{journal.CLI, journal.PutOn, "1"},
		{phone, journal.Change, "1"},
		{journal.API, journal.PutOn, "2"},
		{journal.HomeAutomation, journal.TakeOff, "2"},
		{journal.API, journal.TakeOffAll, "1"},
	}
	if len(*evs) != len(want) {
		t.Fatalf("%d events, want %d: %+v", len(*evs), len(want), *evs)
	}
	var lastV uint64
	for i, w := range want {
		e := (*evs)[i]
		var ids []string
		for _, l := range append(e.Layers, e.Off...) {
			ids = append(ids, l.ID)
		}
		if e.By != w.by || e.What != w.what || strings.Join(ids, ",") != w.ids {
			t.Errorf("event %d: %v %s %v, want %v %s %s", i, e.By, e.What, ids, w.by, w.what, w.ids)
		}
		if e.Version <= lastV {
			t.Errorf("event %d: version %d after %d", i, e.Version, lastV)
		}
		lastV = e.Version
	}
	// The layer remembers who changed it last.
	if got := (*evs)[1].Layers[0]; got.ChangedBy != phone || !got.ChangedAt.Equal(t0.Add(time.Second)) {
		t.Errorf("changed by %+v at %v", got.ChangedBy, got.ChangedAt)
	}
	if p := (*evs)[3].Places; len(p) != 1 || p[0] != (Place{Over: "1", Index: 1}) {
		t.Errorf("take-off place %+v", p)
	}
}

func TestLifetimeEndingIsTheTimers(t *testing.T) {
	s, c := newStack()
	evs := record(s)
	_, _ = s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	l, _ := s.Push(journal.CLI, Layer{Target: "porch", Effect: "solid", Lifetime: Lifetime{For: units.Duration(10 * time.Second)}})
	c.Advance(11 * time.Second)
	s.Frame(c.Now(), nil)
	e := (*evs)[len(*evs)-1]
	if e.By != journal.Timer || e.What != journal.Expire || len(e.Off) != 1 || e.Off[0].ID != l.ID || len(e.Layers) != 0 {
		t.Fatalf("expiry event %+v", e)
	}
	if e.Places[0] != (Place{Over: "1", Index: 1}) {
		t.Errorf("place %+v", e.Places[0])
	}
	// The fade-out finishing is not an event.
	n := len(*evs)
	s.Frame(c.Now().Add(time.Minute), nil)
	if len(*evs) != n {
		t.Errorf("fade finishing made an event: %+v", (*evs)[n:])
	}
}

func TestPruneIsTheReloads(t *testing.T) {
	s, _ := newStack()
	evs := record(s)
	_, _ = s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	_, _ = s.Push(journal.API, Layer{Target: "gone", Effect: "solid"})
	s.Prune(journal.Reload, func(l *Layer) error {
		if l.Target == "gone" {
			return errors.New("no area")
		}
		return nil
	})
	e := (*evs)[len(*evs)-1]
	if e.By != journal.Reload || e.What != journal.Drop || len(e.Off) != 1 || e.Off[0].Target != "gone" {
		t.Fatalf("prune event %+v", e)
	}
}

func TestPutBack(t *testing.T) {
	s, c := newStack()
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	b, _ := s.Push(journal.HomeAutomation, Layer{Owner: WLEDOwner("porch", 0), Target: "porch", Effect: "solid",
		Lifetime: Lifetime{For: units.Duration(time.Hour)}})
	_, _ = s.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	place, ok := s.PlaceOf(b.ID)
	if !ok || place != (Place{Over: a.ID, Index: 1}) {
		t.Fatalf("place %+v %v", place, ok)
	}
	_ = s.Remove(journal.API, b.ID)
	c.Advance(time.Second) // still fading out
	phone := journal.Screen("s1", "Phone")
	back, err := s.PutBack(phone, b, place)
	if err != nil {
		t.Fatal(err)
	}
	if got := liveIDs(s); got != "3,2,1" {
		t.Errorf("order %s, want 3,2,1", got)
	}
	if back.Seed != b.Seed || back.Owner != b.Owner || !back.Created.Equal(b.Created) || back.ChangedBy != phone {
		t.Errorf("put back %+v", back)
	}
	// Only one entry with that id, even though the old one was fading.
	if n := len(s.Frame(c.Now(), nil)); n != 3 {
		t.Errorf("%d layers rendered, want 3", n)
	}
	if _, err := s.PutBack(phone, b, place); err == nil {
		t.Error("putting back a live layer worked")
	}

	// By its key: below 3, whose key is larger, whatever the place says.
	_ = s.Remove(journal.API, b.ID)
	_ = s.Remove(journal.API, a.ID)
	if _, err := s.PutBack(phone, b, Place{}); err != nil {
		t.Fatal(err)
	}
	if got := liveIDs(s); got != "3,2" {
		t.Errorf("order %s, want 3,2 (by key)", got)
	}
	// A layer with no key goes where its place says. The layer below is
	// gone: Index places it.
	_ = s.Remove(journal.API, b.ID)
	b.Key = Key{}
	if _, err := s.PutBack(phone, b, Place{Over: a.ID, Index: 1}); err != nil {
		t.Fatal(err)
	}
	if got := liveIDs(s); got != "2,3" {
		t.Errorf("order %s, want 2,3 (on top of the one remaining)", got)
	}
	// At the bottom.
	_ = s.Remove(journal.API, b.ID)
	b.Key = Key{}
	if _, err := s.PutBack(phone, b, Place{}); err != nil {
		t.Fatal(err)
	}
	if got := liveIDs(s); got != "3,2" {
		t.Errorf("order %s, want 3,2", got)
	}
	// A new push doesn't reuse a put-back id.
	if l, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"}); l.ID != "4" {
		t.Errorf("next id %s", l.ID)
	}
}

func TestPutBackStaysUnderCalibration(t *testing.T) {
	s, _ := newStack()
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	_, _ = s.Push(journal.Calibration, Layer{ID: "cal1", Owner: OwnerCalibration, Target: "fence", Effect: "solid", Ephemeral: true})
	_ = s.Remove(journal.API, a.ID)
	if _, err := s.PutBack(journal.API, a, Place{Over: "x", Index: 5}); err != nil {
		t.Fatal(err)
	}
	if got := liveIDs(s); got != "cal1,1" {
		t.Errorf("order %s, want cal1,1", got)
	}
}

func TestStateKeepsWhoChangedBesideTheLayer(t *testing.T) {
	s, _ := newStack()
	phone := journal.Screen("s1", "Phone")
	_, _ = s.Push(phone, Layer{Target: "fence", Effect: "solid"})
	st := &storage.Memory{}
	if err := s.Save(st); err != nil {
		t.Fatal(err)
	}
	data, _ := st.Read(StateFile)

	// The file still has schema 1 and the layer's own fields; who changed
	// it sits beside them.
	var raw struct {
		Schema int              `json:"schema"`
		Layers []map[string]any `json:"layers"`
	}
	if err := json.Unmarshal(data, &raw); err != nil || raw.Schema != 1 {
		t.Fatalf("%s %v", data, err)
	}
	keys := func(m map[string]any) []string {
		var k []string
		for x := range m {
			k = append(k, x)
		}
		slices.Sort(k)
		return k
	}
	want := []string{"changed_at", "changed_by", "created", "effect", "id", "seed", "target", "updated"}
	if got := keys(raw.Layers[0]); !slices.Equal(got, want) {
		t.Errorf("state.json layer keys %v, want %v", got, want)
	}
	// A layer read the way the old program reads it (into Layer) loses
	// nothing it knew about.
	var old struct {
		Layers []Layer `json:"layers"`
	}
	if err := json.Unmarshal(data, &old); err != nil || old.Layers[0].Target != "fence" {
		t.Fatalf("old read: %+v %v", old, err)
	}
	// The layer's own JSON (what /api/v1 embeds) has no new fields.
	lj, _ := json.Marshal(s.List()[0])
	if strings.Contains(string(lj), "changed") {
		t.Errorf("layer JSON grew: %s", lj)
	}

	r, _ := newStack()
	if _, err := r.Load(st); err != nil {
		t.Fatal(err)
	}
	if got := r.List()[0]; got.ChangedBy != phone {
		t.Errorf("restored changed by %+v", got.ChangedBy)
	}
	// A state.json from before (no changed_by) loads with nobody named.
	r2, _ := newStack()
	if _, err := r2.Restore([]byte(`{"schema":1,"layers":[{"id":"7","target":"fence","effect":"solid","seed":3,"created":"2026-01-01T17:00:00Z","updated":"2026-01-01T17:00:00Z"}]}`)); err != nil {
		t.Fatal(err)
	}
	if got := r2.List()[0]; !got.ChangedBy.IsZero() || got.Seed != 3 {
		t.Errorf("old state: %+v", got)
	}
}

func TestReinstateStampsOnlyWhatItChanges(t *testing.T) {
	s, c := newStack()
	evs := record(s)
	phone := journal.Screen("s1", "Phone")
	untouched, _ := s.Push(phone, Layer{Target: "fence", Effect: "solid"})
	edited, _ := s.Push(phone, Layer{Target: "shed", Effect: "solid", Params: map[string]any{"color": "#ff0000"}})
	gone, _ := s.Push(phone, Layer{Target: "yard", Effect: "solid"})
	snap := s.Snapshot()
	c.Advance(time.Second)
	_, _ = s.Edit(journal.HomeAutomation, edited.ID, func(l *Layer) { l.Params["color"] = "#00ff00" })
	_ = s.Remove(journal.API, gone.ID)
	added, _ := s.Push(journal.API, Layer{Target: "porch", Preset: "warm"})
	c.Advance(time.Second)
	s.Reinstate(journal.CLI, snap)

	byID := map[string]Layer{}
	for _, l := range s.List() {
		byID[l.ID] = l
	}
	if l := byID[untouched.ID]; l.ChangedBy != phone || !l.ChangedAt.Equal(t0) {
		t.Errorf("untouched layer stamped %+v at %v", l.ChangedBy, l.ChangedAt)
	}
	for _, id := range []string{edited.ID, gone.ID} {
		if l := byID[id]; l.ChangedBy != journal.CLI || !l.ChangedAt.Equal(t0.Add(2*time.Second)) {
			t.Errorf("layer %s stamped %+v at %v, want the command line now", id, l.ChangedBy, l.ChangedAt)
		}
	}
	if byID[edited.ID].Params["color"] != "#ff0000" {
		t.Errorf("edit not undone: %v", byID[edited.ID].Params)
	}
	e := (*evs)[len(*evs)-1]
	var on []string
	for _, l := range e.Layers {
		on = append(on, l.ID)
	}
	if e.By != journal.CLI || e.What != journal.Reinstate || strings.Join(on, ",") != edited.ID+","+gone.ID {
		t.Errorf("reinstate event put back/changed %v: %+v", on, e)
	}
	if len(e.Off) != 1 || e.Off[0].ID != added.ID || e.Places[0] != (Place{Over: edited.ID, Index: 2}) {
		t.Errorf("reinstate event took off %+v at %+v", e.Off, e.Places)
	}
}

func TestRestoreDropsAreStarts(t *testing.T) {
	s, _ := newStack()
	s.Validate = func(l *Layer) error {
		if l.Target == "gone" {
			return errors.New("no area")
		}
		return nil
	}
	evs := record(s)
	_, err := s.Restore([]byte(`{"schema":1,"layers":[
		{"id":"1","target":"fence","effect":"solid","seed":3,"created":"2026-01-01T17:00:00Z","updated":"2026-01-01T17:00:00Z"},
		{"id":"2","target":"gone","effect":"solid","seed":3,"created":"2026-01-01T17:00:00Z","updated":"2026-01-01T17:00:00Z"},
		{"id":"3","target":"porch","effect":"solid","seed":3,"lifetime":{"for":"60 s"},"created":"2026-01-01T17:00:00Z","updated":"2026-01-01T17:00:00Z"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(*evs) != 3 {
		t.Fatalf("%d events: %+v", len(*evs), *evs)
	}
	restore, expire, drop := (*evs)[0], (*evs)[1], (*evs)[2]
	if restore.What != journal.Restore || len(restore.Layers) != 1 {
		t.Errorf("restore %+v", restore)
	}
	if expire.By != journal.Start || expire.What != journal.Expire || len(expire.Off) != 1 || expire.Off[0].ID != "3" ||
		expire.Places[0] != (Place{Over: "1", Index: 1}) {
		t.Errorf("expire %+v", expire)
	}
	if drop.By != journal.Start || drop.What != journal.Drop || len(drop.Off) != 1 || drop.Off[0].ID != "2" {
		t.Errorf("drop %+v", drop)
	}
}

func TestFreezeSaysWho(t *testing.T) {
	s, _ := newStack()
	evs := record(s)
	_, _ = s.Push(journal.API, Layer{Target: "porch", Preset: "warm"})
	s.FreezePreset(journal.Reload, "warm", "Warm", func(*Layer) (string, map[string]any, error) {
		return "solid", map[string]any{}, nil
	})
	if e := (*evs)[len(*evs)-1]; e.By != journal.Reload || e.What != journal.Change {
		t.Errorf("freeze %+v", e)
	}
}
