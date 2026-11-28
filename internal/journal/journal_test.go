// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package journal

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/storage"
)

type fakeNow struct{ t time.Time }

func (f *fakeNow) now() time.Time { return f.t }

func newTest(store storage.Store) (*Journal, *fakeNow) {
	clk := &fakeNow{t: time.Date(2026, 3, 1, 20, 0, 0, 0, time.UTC)}
	return New(store, clk.now, time.Hour, func(err error) { panic(err) }), clk
}

func TestRecordFillsSeqAndTime(t *testing.T) {
	j, clk := newTest(nil)
	a := j.Record(Entry{By: CLI, What: PutOn, IDs: []string{"1"}, Text: "x"})
	b := j.Record(Entry{By: API, What: TakeOff})
	if a.Seq != 1 || b.Seq != 2 {
		t.Fatalf("seqs %d %d, want 1 2", a.Seq, b.Seq)
	}
	if !a.At.Equal(clk.t) {
		t.Errorf("at %v, want %v", a.At, clk.t)
	}
	if got := j.Since(1); len(got) != 1 || got[0].Seq != 2 {
		t.Errorf("Since(1) = %+v", got)
	}
	if last, ok := j.Last(); !ok || last.Seq != 2 {
		t.Errorf("Last = %+v", last)
	}
}

func TestBounds(t *testing.T) {
	j, clk := newTest(nil)
	for i := range MaxEntries + 10 {
		j.Record(Entry{By: API, What: Change, Text: strconv.Itoa(i)})
	}
	es := j.Entries()
	if len(es) != MaxEntries {
		t.Fatalf("%d entries, want %d", len(es), MaxEntries)
	}
	if es[0].Seq != 11 {
		t.Errorf("oldest seq %d, want 11", es[0].Seq)
	}
	// A week later only what's newer than seven days stays.
	clk.t = clk.t.Add(MaxAge + time.Minute)
	j.Record(Entry{By: Timer, What: Expire})
	if es := j.Entries(); len(es) != 1 || es[0].What != Expire {
		t.Errorf("after a week: %+v", es)
	}
}

// TestSetMaxEntries: a smaller bound trims the history at once and holds
// from then on; a bound that is not positive panics.
func TestSetMaxEntries(t *testing.T) {
	j, _ := newTest(nil)
	for i := range 5 {
		j.Record(Entry{By: API, What: Change, Text: strconv.Itoa(i)})
	}
	j.SetMaxEntries(3)
	if es := j.Entries(); len(es) != 3 || es[0].Seq != 3 {
		t.Fatalf("after SetMaxEntries(3): %+v", es)
	}
	j.Record(Entry{By: API, What: Change})
	if es := j.Entries(); len(es) != 3 || es[0].Seq != 4 {
		t.Errorf("a record past the bound: %+v", es)
	}
	for _, n := range []int{0, -1} {
		func() {
			defer func() {
				if p, _ := recover().(string); !strings.Contains(p, "must be positive") {
					t.Errorf("SetMaxEntries(%d) did not panic for its bound: %v", n, p)
				}
			}()
			j.SetMaxEntries(n)
		}()
	}
}

func TestSaveAndLoad(t *testing.T) {
	store := &storage.Memory{}
	j, clk := newTest(store)
	j.Record(Entry{By: Screen("s1", "Kitchen tablet"), What: PutOn, IDs: []string{"4"}, Text: "Kitchen tablet put Solid on Porch"})
	j.Record(Entry{By: HomeAutomation, What: Dimmer, IDs: []string{"porch"}, Text: "Home Assistant set Porch to 40%"})
	if err := j.Close(); err != nil {
		t.Fatal(err)
	}
	data, err := store.Read(File)
	if err != nil {
		t.Fatal(err)
	}
	var f file
	if err := json.Unmarshal(data, &f); err != nil || f.Schema != 1 || len(f.Entries) != 2 {
		t.Fatalf("file %s: %v", data, err)
	}

	k := New(store, clk.now, time.Hour, nil)
	if err := k.Load(); err != nil {
		t.Fatal(err)
	}
	es := k.Entries()
	if len(es) != 2 || es[0].By != Screen("s1", "Kitchen tablet") || es[1].By.Kind != KindAutomation {
		t.Fatalf("loaded %+v", es)
	}
	if e := k.Record(Entry{By: API, What: Change}); e.Seq != 3 {
		t.Errorf("seq after load %d, want 3", e.Seq)
	}
}

func TestLoadRejectsOtherSchema(t *testing.T) {
	store := &storage.Memory{}
	_ = store.Write(File, []byte(`{"schema": 2, "entries": []}`))
	j, _ := newTest(store)
	if err := j.Load(); err == nil {
		t.Fatal("schema 2 loaded")
	}
}

func TestOnRecord(t *testing.T) {
	j, _ := newTest(nil)
	var got []Entry
	j.OnRecord(func(e Entry) { got = append(got, e) })
	j.Record(Entry{By: Calibration, What: PutOn})
	if len(got) != 1 || got[0].Seq != 1 {
		t.Fatalf("told %+v", got)
	}
}

func TestByIs(t *testing.T) {
	if !Screen("a", "Phone").Is(Screen("a", "Renamed")) {
		t.Error("same session, other name: not the same screen")
	}
	if Screen("a", "Phone").Is(Screen("b", "Phone")) {
		t.Error("two sessions are the same screen")
	}
	if CLI.Is(API) || !CLI.Is(CLI) {
		t.Error("CLI vs API")
	}
	for _, k := range Kinds {
		if !(By{Kind: k}).Valid() {
			t.Errorf("%s not valid", k)
		}
	}
	if (By{Kind: "nobody"}).Valid() || !(By{}).IsZero() {
		t.Error("Valid/IsZero")
	}
	if API.Name() != "API" || (By{Kind: KindTimer}).Name() != "timer" {
		t.Error("Name")
	}
}

// TestFlush: Flush writes what was recorded at once, without waiting for
// the save interval (an hour here), and the journal goes on recording.
func TestFlush(t *testing.T) {
	store := &storage.Memory{}
	j, _ := newTest(store)
	j.Record(Entry{By: API, What: Change, IDs: []string{"1"}, Text: "changed"})
	if err := j.Flush(); err != nil {
		t.Fatal(err)
	}
	data, err := store.Read(File)
	if err != nil {
		t.Fatal(err)
	}
	var f file
	if err := json.Unmarshal(data, &f); err != nil || len(f.Entries) != 1 {
		t.Fatalf("file %s: %v", data, err)
	}
	if e := j.Record(Entry{By: API, What: Change}); e.Seq != 2 {
		t.Errorf("seq after flush %d, want 2", e.Seq)
	}
	if err := (&Journal{}).Flush(); err != nil {
		t.Errorf("a journal with no store: %v", err)
	}
}

// A step's changes to the same thing are one entry, the last, even with
// other changes between; a listener still hears each. Another step,
// another kind of change or other things are entries of their own, and
// changes with no step are never merged.
func TestAStepIsOneEntry(t *testing.T) {
	j, _ := newTest(nil)
	heard := 0
	j.OnRecord(func(Entry) { heard++ })
	drag := By{Kind: KindScreen, Label: "Phone 1", Session: "s1@b", Step: "g1"}
	for i := range 50 {
		j.Record(Entry{By: drag, What: Dimmer, IDs: []string{"porch"}, Text: "Phone 1 set Porch to " + strconv.Itoa(i) + "%"})
	}
	if es := j.Entries(); len(es) != 1 || es[0].Text != "Phone 1 set Porch to 49%" || es[0].Seq != 50 || heard != 50 {
		t.Fatalf("one drag: %+v, heard %d", es, heard)
	}
	j.Record(Entry{By: drag, What: Dimmer, IDs: []string{"shed"}, Text: "other zone"})
	j.Record(Entry{By: drag, What: Change, IDs: []string{"shed"}, Text: "other kind"})
	j.Record(Entry{By: API, What: Change, IDs: []string{"shed"}, Text: "another source"})
	j.Record(Entry{By: drag, What: Change, IDs: []string{"shed"}, Text: "after another source"}) // replaces "other kind"
	next := drag
	next.Step = "g2"
	j.Record(Entry{By: next, What: Change, IDs: []string{"shed"}, Text: "another step"})
	j.Record(Entry{By: API, What: Change, IDs: []string{"shed"}, Text: "no step"})
	j.Record(Entry{By: API, What: Change, IDs: []string{"shed"}, Text: "no step again"})
	if n := len(j.Entries()); n != 7 {
		t.Errorf("%d entries, want 7: %+v", n, j.Entries())
	}
	if es := j.Entries(); es[3].Text != "after another source" || es[2].Text != "another source" {
		t.Errorf("the drag's entry did not move to the end of its kind: %+v", es)
	}
	if !drag.Is(next) {
		t.Error("two steps of one screen are not the same source")
	}
}

// After is the recent end of the history.
func TestAfter(t *testing.T) {
	j, clk := newTest(nil)
	j.Record(Entry{By: API, What: Change, Text: "old"})
	clk.t = clk.t.Add(time.Hour)
	j.Record(Entry{By: API, What: Change, Text: "new"})
	if got := j.After(clk.t.Add(-time.Minute)); len(got) != 1 || got[0].Text != "new" {
		t.Errorf("After = %+v", got)
	}
	if got := j.After(clk.t.Add(time.Minute)); len(got) != 0 {
		t.Errorf("After the newest = %+v", got)
	}
}

func TestRecordClonesMutableFields(t *testing.T) {
	j, _ := newTest(nil)
	looks := []string{"Aurora"}
	lvl := 0.5
	j.Record(Entry{By: API, What: Dimmer, Looks: looks, Level: &lvl, Text: "set"})
	looks[0] = "Mutated"
	lvl = 0.99
	got := j.Entries()
	if len(got) != 1 || got[0].Looks[0] != "Aurora" || got[0].Level == nil || *got[0].Level != 0.5 {
		t.Fatalf("caller mutation leaked into stored journal entry: %+v", got)
	}
}
