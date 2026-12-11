// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package journal

import (
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

var t0 = time.Date(2026, 3, 1, 20, 0, 0, 0, time.UTC)

func newTest() *Journal { return New(func() time.Time { return t0 }) }

func seqs(es []Entry) []uint64 {
	var out []uint64
	for _, e := range es {
		out = append(out, e.Seq)
	}
	return out
}

func TestRecordFillsSeqAndTime(t *testing.T) {
	j := newTest()
	a := j.Record(Entry{By: CLI, What: PutOn, IDs: []string{"1"}, Text: "x"})
	b := j.Record(Entry{By: API, What: TakeOff})
	if a.Seq != 1 || b.Seq != 2 || !a.At.Equal(t0) {
		t.Fatalf("recorded %+v %+v", a, b)
	}
	if last, ok := j.Last(); !ok || last.Seq != 2 {
		t.Errorf("Last = %+v", last)
	}
}

// A full history writes over its oldest entry and reads the newest bound
// entries, oldest first, wherever the buffer has wrapped to.
func TestBounds(t *testing.T) {
	j := newTest()
	for i := range MaxEntries + 10 {
		j.Record(Entry{By: API, What: Change, Text: strconv.Itoa(i)})
	}
	if es := j.Entries(); len(es) != MaxEntries || es[0].Seq != 11 {
		t.Fatalf("%d entries from %d, want %d from 11", len(es), es[0].Seq, MaxEntries)
	}
	j.SetMaxEntries(5)
	for range 13 { // wraps twice, and some
		j.Record(Entry{By: API, What: Change})
	}
	if got, want := seqs(j.Entries()), []uint64{5019, 5020, 5021, 5022, 5023}; !slices.Equal(got, want) {
		t.Errorf("entries %v, want %v", got, want)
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

// A listener hears every entry; one that panics is reported and does not
// stop the others.
func TestOnRecord(t *testing.T) {
	j := newTest()
	var got []Entry
	var panicked any
	j.ListenerPanicked = func(p any) { panicked = p }
	j.OnRecord(func(Entry) { panic("boom") })
	j.OnRecord(func(e Entry) { got = append(got, e) })
	j.Record(Entry{By: Calibration, What: PutOn})
	if len(got) != 1 || got[0].Seq != 1 || panicked != "boom" {
		t.Fatalf("told %+v, panicked %v", got, panicked)
	}
}

func TestBy(t *testing.T) {
	if !(By{}).IsZero() || API.IsZero() {
		t.Error("IsZero")
	}
	if API.Name() != "API" || (By{Kind: KindTimer}).Name() != "timer" {
		t.Error("Name")
	}
}

func TestRecordClonesMutableFields(t *testing.T) {
	j := newTest()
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
