// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package health

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

// T-power review 1, M1: only a newer answered check replaces the figures kept.
func TestAnOlderReadingNeverReplacesNewerKeptFigures(t *testing.T) {
	m := &Model{fps: map[string]float64{}, last: map[string]*wire.LastFigures{}, seen: map[string]time.Time{}}
	yes, no := true, false
	a, b := time.Unix(1_790_000_000, 0), time.Unix(1_790_000_060, 0)
	reading := func(up bool, at time.Time) output.ControllerHealth {
		r := up
		return output.ControllerHealth{Reachable: &r, LastSeen: &at}
	}
	figures := func(ma float64) *wire.ControllerDraw { return &wire.ControllerDraw{Known: true, DrawnMA: ma} }
	m.keepLast("awning", reading(yes, b), figures(900))
	m.keepLast("awning", reading(yes, a), figures(400))
	m.keepLast("awning", reading(no, b), figures(0))
	if got := m.last["awning"]; got == nil || !got.At.Equal(b) || got.Power.DrawnMA != 900 {
		t.Fatalf("kept figures: %+v, want B (900 mA at %v)", got, b)
	}
}

// FX3a review 1, M5: a controller's hour is aged by each minute's start.
func TestAControllersHourAgesByTheMinute(t *testing.T) {
	t0 := time.Unix(1_790_000_000, 0).Truncate(time.Minute)
	var f frameHour
	f.add(t0, 100, 4000)
	for k := 1; k <= 61; k++ {
		at := t0.Add(time.Duration(k) * time.Minute)
		f.add(at, 0, 2400)
		f.prune(at)
		late, sent := f.total(at)
		want := uint64(0)
		if k <= HealthHour {
			want = 100
		}
		if late != want {
			t.Errorf("%d minutes on: %d late, want %d", k, late, want)
		}
		wantSent := 4000 + uint64(k)*2400
		if k > HealthHour {
			wantSent = (HealthHour + 1) * 2400
		}
		if sent != wantSent {
			t.Errorf("%d minutes on: %d sent, want %d", k, sent, wantSent)
		}
	}
	var g frameHour
	g.add(t0, 100, 4000)
	later := t0.Add(2 * time.Hour)
	if late, sent := g.total(later); late != 0 || sent != 0 {
		t.Errorf("two hours on, before any sample: %d late of %d, want none", late, sent)
	}
	g.add(later, 0, 0)
	g.prune(later)
	if late, sent := g.total(later); late != 0 || sent != 0 || len(g.done) != 0 {
		t.Errorf("two hours on: %d late of %d (%d minutes kept), want none", late, sent, len(g.done))
	}
}
