// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package journal

import (
	"fmt"
	"testing"
	"time"
)

// TestAFullHistoryKeepsItsSize: once the history is full, a long drag
// with no step (an API client's, one entry a change) and one with a step
// (a screen's, one entry in all) leave it as it was: as many entries as
// it keeps, in an array that no longer grows, and its listeners. What
// TestBounds holds for its length, this holds for its capacity, so an
// array that only ever grew while its length stayed put would fail it.
func TestAFullHistoryKeepsItsSize(t *testing.T) {
	t.Parallel()
	j, clk := newTest(nil)
	j.OnRecord(func(Entry) {})
	screen := By{Kind: KindScreen, Label: "Phone 1", Session: "s1@b", Step: "g1"}
	k := 0
	drag := func(n int) {
		for range n {
			by := API
			if k%2 == 1 {
				by = screen
			}
			j.Record(Entry{By: by, What: Change, IDs: []string{"3"}, Text: fmt.Sprintf("set the speed to %.4f m/s", float64(k)/7)})
			k++
			clk.t = clk.t.Add(time.Second / 120)
		}
	}
	held := func() [3]int {
		j.mu.Lock()
		defer j.mu.Unlock()
		return [3]int{j.entries.len(), len(j.entries.buf), len(j.onRecord)}
	}
	drag(2*MaxEntries + 10)
	before := held()
	drag(2 * MaxEntries)
	if after := held(); after != before {
		t.Errorf("entries, capacity and listeners: %v after 10,000 more changes, %v before", after, before)
	}
	if before[0] != MaxEntries {
		t.Errorf("%d entries, want %d", before[0], MaxEntries)
	}
}
