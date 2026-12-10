// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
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

// A change to the house is its stack and its dimmers together: refused at
// the commit, neither changes; committed, both do, and a writer who came
// during it waits and goes after.
func TestAChangeIsTheStackAndTheDimmersTogether(t *testing.T) {
	t.Parallel()
	a := newFramer(t, clock.NewManual(levelsT0))
	zone := a.Current().Config.Dimmers()[0].ID
	late := errors.New("too late")
	stage := func(h *House) error {
		if _, err := h.Stack.Push(journal.API, stack.Layer{Target: a.Current().Config.Dimmers()[0].Area, Effect: "solid"}); err != nil {
			return err
		}
		_, err := h.SetDimmer(journal.API, zone, 0.3)
		return err
	}
	if _, err := a.Change(func() error { return late }, stage); !errors.Is(err, late) {
		t.Fatalf("refused: %v", err)
	}
	if a.Stack.Len() != 0 || a.Brightness().Zones[zone] != 1 {
		t.Fatal("a refused change changed something")
	}
	other := make(chan struct{})
	notify, err := a.Change(func() error { return nil }, func(h *House) error {
		go func() { _ = a.SetZoneBrightness(journal.HomeAutomation, zone, 0.9); close(other) }()
		select {
		case <-other:
			t.Error("another writer got in during the change")
		case <-time.After(50 * time.Millisecond):
		}
		return stage(h)
	})
	if err != nil {
		t.Fatal(err)
	}
	notify()
	<-other
	if a.Stack.Len() != 1 || a.Brightness().Zones[zone] != 0.9 {
		t.Errorf("after: %d looks, zone %v; want 1 and the later writer's 0.9", a.Stack.Len(), a.Brightness().Zones[zone])
	}
}

// Every way a dimmer is set reaches the watch, with the dimmers' lock
// held: SetMaster, SetZoneBrightness, SetDimmers and a Change. Setting a
// dimmer to the level it has is not a change.
func TestEveryDimmerChangeIsWatched(t *testing.T) {
	t.Parallel()
	a := newFramer(t, clock.NewManual(levelsT0))
	zone := a.Current().Config.Dimmers()[0].ID
	var seen []string
	a.WatchDimmers(func(ev BrightnessEvent) {
		if a.levels.stateMu.TryLock() {
			a.levels.stateMu.Unlock()
			t.Error("watched without the lock held")
		}
		seen = append(seen, ev.Zone)
	})
	_ = a.SetMaster(journal.API, 0.5)
	_ = a.SetZoneBrightness(journal.API, zone, 0.5)
	_, _ = a.SetDimmers(journal.API, []DimmerChange{{Zone: zone, Level: 0.2}, {Level: 0.2}}, nil)
	notify, _ := a.Change(nil, func(h *House) error { _, err := h.SetDimmer(journal.API, zone, 0.9); return err })
	notify()
	_ = a.SetZoneBrightness(journal.API, zone, 0.9) // no change
	if got := strings.Join(seen, ","); got != ","+zone+","+zone+",,"+zone {
		t.Errorf("watched %q", got)
	}
}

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

// A caller that finds the dimmers or the library locked tells the hook
// which, before it waits; with the hook taken away, nothing is told.
func TestContentionIsToldWhichLock(t *testing.T) {
	t.Parallel()
	a := newFramer(t, nil)
	told := make(chan string, 4)
	a.OnContended(func(lock string) { told <- lock })
	for _, c := range []struct {
		lock      string
		hold, let func()
		wait      func()
	}{
		{"dimmers", a.levels.lock, a.levels.stateMu.Unlock, func() { _ = a.Brightness() }},
		{"library", a.lockData, a.dataMu.Unlock, func() { a.lockData(); a.dataMu.Unlock() }},
	} {
		c.hold()
		done := make(chan struct{})
		go func() { c.wait(); close(done) }()
		if got := <-told; got != c.lock {
			t.Errorf("waiting for the %s, the hook was told %q", c.lock, got)
		}
		c.let()
		<-done
	}
	a.OnContended(nil)
	a.levels.lock()
	done := make(chan struct{})
	go func() { _ = a.Brightness(); close(done) }()
	a.levels.stateMu.Unlock()
	<-done
	select {
	case l := <-told:
		t.Errorf("told %q with no hook", l)
	default:
	}
}
