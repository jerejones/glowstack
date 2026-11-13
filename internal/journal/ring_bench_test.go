// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package journal

import (
	"testing"
	"time"
)

// BenchmarkRecordFull is one change recorded into a full history (5,000
// entries): the cost every change pays once the history has filled.
func BenchmarkRecordFull(b *testing.B) {
	t0 := time.Date(2026, 11, 13, 12, 0, 0, 0, time.UTC)
	j := New(nil, func() time.Time { return t0 }, time.Hour, nil)
	for range MaxEntries {
		j.Record(Entry{By: API, What: PutOn, IDs: []string{"1"}, Text: "API put Solid on Porch"})
	}
	b.ReportAllocs()
	for b.Loop() {
		j.Record(Entry{By: API, What: PutOn, IDs: []string{"1"}, Text: "API put Solid on Porch"})
	}
}
