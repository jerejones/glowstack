// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
)

// SetDimmers sets every dimmer it is given, or none: a level out of range,
// an unknown zone or a guard that refuses leaves every dimmer as it was and
// tells nobody.
func TestSetDimmersIsAllOrNone(t *testing.T) {
	t.Parallel()
	a := newFramer(t, clock.NewManual(levelsT0))
	var told []BrightnessEvent
	a.OnBrightness(func(ev BrightnessEvent) { told = append(told, ev) })
	zone := a.Current().Config.Dimmers()[0].ID
	late := errors.New("too late")
	for _, bad := range []struct {
		changes []DimmerChange
		guard   func() error
	}{
		{[]DimmerChange{{Zone: zone, Level: 0.5}, {Level: 2}}, nil},
		{[]DimmerChange{{Zone: zone, Level: 0.5}, {Zone: "nowhere", Level: 0.5}}, nil},
		{[]DimmerChange{{Zone: zone, Level: 0.5}, {Level: 0.5}}, func() error { return late }},
	} {
		if _, err := a.SetDimmers(journal.API, bad.changes, bad.guard); err == nil {
			t.Errorf("%v: no error", bad.changes)
		}
	}
	if b := a.Brightness(); b.Master != 1 || b.Zones[zone] != 1 || len(told) != 0 {
		t.Fatalf("after refused sets: %+v, told %v", b, told)
	}
	if from, err := a.SetDimmers(journal.API, []DimmerChange{{Zone: zone, Level: 0.5}, {Level: 0.25}}, func() error { return nil }); err != nil || from[0] != 1 || from[1] != 1 {
		t.Fatal(from, err)
	}
	if b := a.Brightness(); b.Master != 0.25 || b.Zones[zone] != 0.5 || len(told) != 2 {
		t.Errorf("after the set: %+v, told %v", b, told)
	}
}

// A dimmer remembers the level it had before it was set to 0, across a
// restart, so raising it goes back there.
func TestLastLitSurvivesARestart(t *testing.T) {
	t.Parallel()
	data := dataDir(t)
	a := newFramerOn(t, clock.NewManual(levelsT0), data)
	zone := a.Current().Config.Dimmers()[0].ID
	if _, ok := a.LastLit(zone); ok {
		t.Fatal("a zone never at 0 has a last level")
	}
	for _, v := range []float64{0.6, 0, 0, 0.3} { // 0.3 is not taken: it was never set to 0 from it
		if err := a.SetZoneBrightness(journal.API, zone, v); err != nil {
			t.Fatal(err)
		}
	}
	_ = a.SetMaster(journal.API, 0.8)
	_ = a.SetMaster(journal.API, 0)
	if v, ok := a.LastLit(zone); !ok || v != 0.6 {
		t.Errorf("zone's last level %v %v, want 0.6", v, ok)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	b, err := New(Options{ConfigDir: exampleConfig, DataDir: data, Clock: clock.NewManual(levelsT0), Sink: &recorder{}, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if v, ok := b.LastLit(zone); !ok || v != 0.6 {
		t.Errorf("after a restart, the zone's last level %v %v, want 0.6", v, ok)
	}
	if v, ok := b.LastLit(""); !ok || v != 0.8 {
		t.Errorf("after a restart, the house's last level %v %v, want 0.8", v, ok)
	}
}

var levelsT0 = time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)

// The frame statistics keep the longest frame of each five-second window
// and of the one before: a new window starts with the first frame past
// the old one's five seconds.
func TestStatsKeepTheLongestFrameOfEachWindow(t *testing.T) {
	t.Parallel()
	var s stats
	t0 := time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)
	frame := func(at, took time.Duration) { s.record(t0.Add(at), t0.Add(at+took)) }
	frame(0, 10*time.Millisecond)
	frame(time.Second, 30*time.Millisecond)
	frame(2*time.Second, 20*time.Millisecond)
	if s.max != 30*time.Millisecond || s.prev != 0 {
		t.Fatalf("in the first window: longest %v, the window before %v", s.max, s.prev)
	}
	frame(statsWindow+time.Second, 5*time.Millisecond)
	if s.max != 5*time.Millisecond || s.prev != 30*time.Millisecond {
		t.Errorf("in the second window: longest %v, the window before %v; want 5ms and 30ms", s.max, s.prev)
	}
	if s.frames != 4 || s.interval <= 0 || s.frameTime <= 0 {
		t.Errorf("%d frames, interval %v, frame time %v", s.frames, s.interval, s.frameTime)
	}
}
