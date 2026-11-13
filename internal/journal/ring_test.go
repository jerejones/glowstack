// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package journal

import (
	"fmt"
	"slices"
	"testing"
	"time"
)

// seqs is the entries' seqs, in the order given.
func seqs(es []Entry) []uint64 {
	var out []uint64
	for _, e := range es {
		out = append(out, e.Seq)
	}
	return out
}

func span(from, to uint64) []uint64 {
	var out []uint64
	for s := from; s <= to; s++ {
		out = append(out, s)
	}
	return out
}

// A full history writes over its oldest entry, and every way of reading it
// reads the newest bound entries, oldest first, wherever the buffer has
// wrapped to: Entries, After, Since, Backward, Last and what is saved. A
// step's entry moved to the end from across the wrap, and entries aged
// out from a wrapped buffer, keep that order.
func TestTheHistoryWrapsAndReadsInOrder(t *testing.T) {
	j, clk := newTest(nil)
	j.SetMaxEntries(5)
	at := map[uint64]time.Time{}
	record := func(by By) {
		e := j.Record(Entry{By: by, What: Change, IDs: []string{"3"}, Text: "x"})
		at[e.Seq] = e.At
		clk.t = clk.t.Add(time.Second)
	}
	for range 13 { // wraps twice, and some
		record(API)
	}
	want := span(9, 13)
	if got := seqs(j.Entries()); !slices.Equal(got, want) {
		t.Fatalf("entries %v, want %v", got, want)
	}
	if got := seqs(j.Since(10)); !slices.Equal(got, span(11, 13)) {
		t.Errorf("since 10: %v", got)
	}
	if got := seqs(j.After(at[12])); !slices.Equal(got, span(12, 13)) {
		t.Errorf("after 12's time: %v", got)
	}
	var back []uint64
	j.Backward(func(e Entry) bool { back = append(back, e.Seq); return true })
	if slices.Reverse(back); !slices.Equal(back, want) {
		t.Errorf("backward, reversed: %v", back)
	}
	if e, ok := j.Last(); !ok || e.Seq != 13 {
		t.Errorf("last: %+v", e)
	}
	if b, err := j.marshal(); err != nil || !slices.Equal(seqs(decoded(t, b)), want) {
		t.Errorf("saved: %v %s", err, b)
	}
	// A step: its entry, the oldest, moves to the end with a new seq.
	step := By{Kind: KindScreen, Label: "Phone", Session: "s@b", Step: "g"}
	j.SetMaxEntries(5)
	record(step) // 14, the newest; drops 9
	record(API)  // 15
	record(API)  // 16
	record(step) // 17 replaces 14
	if got := seqs(j.Entries()); !slices.Equal(got, []uint64{12, 13, 15, 16, 17}) {
		t.Errorf("after a step's change: %v", got)
	}
	// Aging out from the wrapped buffer drops the oldest first.
	clk.t = at[13].Add(MaxAge).Add(time.Nanosecond)
	if got := seqs(j.Entries()); !slices.Equal(got, []uint64{15, 16, 17}) {
		t.Errorf("after aging: %v", got)
	}
}

func decoded(t *testing.T, b []byte) []Entry {
	t.Helper()
	j, _ := newTest(&storeOf{data: b})
	if err := j.Load(); err != nil {
		t.Fatal(err)
	}
	return j.Entries()
}

// storeOf is a store holding one history.json.
type storeOf struct{ data []byte }

func (s *storeOf) Read(name string) ([]byte, error) {
	if name != File {
		return nil, fmt.Errorf("no %s", name)
	}
	return s.data, nil
}
func (s *storeOf) Write(string, []byte) error { return nil }
