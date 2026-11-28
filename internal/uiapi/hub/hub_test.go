// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package hub

import (
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

func TestRecordMarksScheduleTopic(t *testing.T) {
	ha, screen := journal.HomeAutomation, journal.Screen("s1", "Desk")
	for _, c := range []struct {
		e    journal.Entry
		want bool
	}{
		{journal.Entry{By: journal.ScheduleOf("t1"), What: journal.PutOn}, true},
		{journal.Entry{By: ha, What: journal.PutOn}, true},
		{journal.Entry{By: ha, What: journal.Dimmer}, true},
		{journal.Entry{By: ha, What: journal.Change}, true},
		{journal.Entry{By: ha, What: journal.SaveLook}, false},
		{journal.Entry{By: screen, What: journal.TakeOff}, true},
		{journal.Entry{By: screen, What: journal.TakeOffAll}, true},
		{journal.Entry{By: screen, What: journal.Change}, false},
		{journal.Entry{By: screen, What: journal.Dimmer}, false},
		{journal.Entry{By: screen, What: journal.PutOn}, false},
	} {
		h := &Hub[int]{dirty: map[string]bool{}, wake: make(chan struct{}, 1)}
		h.record(c.e)
		if h.dirty[TopicSchedule] != c.want {
			t.Errorf("%s %s: marked %v, want %v", c.e.By.Kind, c.e.What, h.dirty[TopicSchedule], c.want)
		}
	}
}
