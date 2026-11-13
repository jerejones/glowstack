// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
)

// A timed look's end is the schedule's when the layer ends at the moment
// the schedule set (slice E8): one event per source in the same frame, the
// mark kept across a restart, and a lifetime someone changed since ending
// as the timer's.
func TestATimedLooksEndIsTheSchedules(t *testing.T) {
	s, c := newStack()
	evs := record(s)
	end := c.Now().Add(10 * time.Second)
	timed, _ := s.Push(journal.ScheduleOf("t1"), Layer{Target: "porch", Effect: "solid", Lifetime: Lifetime{Until: end}, Timed: &Timed{Entry: "t1", Ends: end}})
	plain, _ := s.Push(journal.CLI, Layer{Target: "fence", Effect: "solid", Lifetime: Lifetime{Until: end}})
	changed, _ := s.Push(journal.ScheduleOf("t2"), Layer{Target: "yard", Effect: "solid", Lifetime: Lifetime{Until: end}, Timed: &Timed{Entry: "t2", Ends: end}})
	if _, err := s.Edit(journal.API, changed.ID, func(l *Layer) { l.Lifetime.Until = end.Add(-time.Second) }); err != nil {
		t.Fatal(err)
	}
	// Saved and read back: the mark survives a restart.
	st := &storage.Memory{}
	if err := s.Save(st); err != nil {
		t.Fatal(err)
	}
	s2, c2 := newStack()
	c2.Set(c.Now())
	if w, err := s2.Load(st); err != nil || len(w) > 0 {
		t.Fatal(err, w)
	}
	if l, _ := s2.Get(timed.ID); l.Timed == nil || l.Timed.Entry != "t1" || !l.Timed.Ends.Equal(end) {
		t.Fatalf("after a restart: %+v", l.Timed)
	}
	n := len(*evs)
	c.Set(end)
	s.Frame(c.Now(), nil)
	got := (*evs)[n:]
	if len(got) != 2 {
		t.Fatalf("%d events, want the timer's and t1's: %+v", len(got), got)
	}
	for _, e := range got {
		if e.What != journal.Expire {
			t.Errorf("%+v", e)
		}
		switch e.By {
		case journal.ScheduleOf("t1"):
			if len(e.Off) != 1 || e.Off[0].ID != timed.ID {
				t.Errorf("t1's end took off %+v", e.Off)
			}
		case journal.Timer:
			if len(e.Off) != 2 || e.Off[0].ID != plain.ID || e.Off[1].ID != changed.ID {
				t.Errorf("the timer took off %+v", e.Off)
			}
		default:
			t.Errorf("an end by %+v", e.By)
		}
	}
	if got[0].Version+1 != got[1].Version {
		t.Errorf("versions %d, %d", got[0].Version, got[1].Version)
	}
}
