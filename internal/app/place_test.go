// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// framer is an App whose frames a test can read.
type framer struct {
	*App
	last []color.Color
}

func newFramer(t *testing.T, c clock.Source) *framer {
	t.Helper()
	return newFramerOn(t, c, dataDir(t))
}

// newFramerOn is newFramer on the data folder data.
func newFramerOn(t *testing.T, c clock.Source, data string) *framer {
	t.Helper()
	a, err := New(Options{ConfigDir: exampleConfig, DataDir: data, Clock: c, Sink: &recorder{}, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	f := &framer{App: a}
	a.OnFrame(func(_ clock.Frame, buf *render.Buffer) { f.last = slices.Clone(buf.Pix) })
	return f
}

// frame renders the frame at at and returns its pixels.
func (f *framer) frame(t *testing.T, at time.Time) []color.Color {
	t.Helper()
	if err := f.RenderFrame(clock.Frame{Seq: 1, Time: at, T: clock.Seconds(at)}); err != nil {
		t.Fatal(err)
	}
	return f.last
}

// lower is the look underneath: a moving gradient over everything, with a
// fixed seed, so two apps draw it alike.
var lower = stack.Layer{ID: "1", Target: "everything", Effect: "gradient", Seed: 5,
	Params: map[string]any{"span": "2 m", "speed": "0.3 m/s", "fade_in": "0s"}}

func TestTakingALookOffOnePlaceShowsWhatIsUnderneath(t *testing.T) {
	t.Parallel()
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	if _, err := a.Stack.Push(journal.API, lower); err != nil {
		t.Fatal(err)
	}
	comet := stack.Layer{Effect: "solid", Params: map[string]any{"color": "#ff0000", "fade_in": "0s", "fade_out": "0s"}}
	comet.SetPlace([]string{"shed", "yard", "porch"}, nil)
	comet, err := a.Stack.Push(journal.API, comet)
	if err != nil {
		t.Fatal(err)
	}
	// The lower look alone, in an app of its own, at the same moments.
	b := newFramer(t, c)
	if _, err := b.Stack.Push(journal.API, lower); err != nil {
		t.Fatal(err)
	}
	lay := a.Current().Layout
	in := func(area string) []int32 {
		ar, _ := lay.Area(area)
		return ar.Pixels
	}
	red := color.Color{R: 1, A: 1}
	check := func(at time.Time, on, off []string) {
		t.Helper()
		got, alone := a.frame(t, at), b.frame(t, at)
		for _, area := range on {
			for _, p := range in(area) {
				if got[p] != red && !lay.Pixels[p].Dead {
					t.Fatalf("%s pixel %d is %v, want the look on it", area, p, got[p])
				}
			}
		}
		for _, area := range off {
			for _, p := range in(area) {
				if got[p] != alone[p] {
					t.Fatalf("%s pixel %d is %v; the look underneath shows %v there", area, p, got[p], alone[p])
				}
			}
		}
	}
	check(c.Now(), []string{"shed", "yard", "porch"}, nil)

	// Take it off the porch: still on the other two, and the porch shows
	// exactly what the lower look shows by itself.
	c.Advance(700 * time.Millisecond)
	got, err := a.Stack.Edit(journal.API, comet.ID, func(l *stack.Layer) { l.TakeOffArea("porch") })
	if err != nil {
		t.Fatal(err)
	}
	if got.Seed != comet.Seed || !got.Created.Equal(comet.Created) || a.Stack.List()[0].ID != comet.ID {
		t.Errorf("the edit moved or reseeded the look: %+v", got)
	}
	check(c.Now(), []string{"shed", "yard"}, []string{"porch"})
	c.Advance(time.Second)
	check(c.Now(), []string{"shed", "yard"}, []string{"porch"})
	if n := a.Stack.Len(); n != 2 {
		t.Errorf("%d layers: taking a part off pushed something", n)
	}

	// Taking off the other two leaves nothing: the look is taken off.
	a.Stack.Edit(journal.API, comet.ID, func(l *stack.Layer) { l.TakeOffArea("yard") })
	check(c.Now(), []string{"shed"}, []string{"porch", "yard"})
	_, err = a.Stack.Edit(journal.API, comet.ID, func(l *stack.Layer) { l.TakeOffArea("shed") })
	if !errors.Is(err, stack.ErrTakenOff) || a.Stack.Len() != 1 {
		t.Fatalf("taking off its last place: %v, %d layers", err, a.Stack.Len())
	}
	check(c.Now(), nil, []string{"everything"})
	if e, _ := a.Journal.Last(); e.What != journal.TakeOff || e.Text != "API took Solid off Shed" {
		t.Errorf("history: %+v", e)
	}
}

// A change of place alone is journaled as what it did.
func TestChangeOfPlaceIsSaidAsSuch(t *testing.T) {
	t.Parallel()
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	a := newFramer(t, c)
	l := stack.Layer{Effect: "solid"}
	l.SetPlace([]string{"shed", "yard", "porch"}, nil)
	l, err := a.Stack.Push(journal.API, l)
	if err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		edit func(*stack.Layer)
		want string
	}{
		{func(l *stack.Layer) { l.TakeOffArea("porch") }, "API took Solid off Porch"},
		{func(l *stack.Layer) { l.TakeOffArea("shed-north") }, "API took Solid off Shed north"},
		{func(l *stack.Layer) { l.AddArea("porch") }, "API put Solid on Porch as well"},
		{func(l *stack.Layer) { l.AddArea("shed-north") }, "API put Solid on Shed north as well"},
		{func(l *stack.Layer) { l.SetTarget("yard") }, "API took Solid off Shed and Porch"},
		{func(l *stack.Layer) { l.SetTarget("shed") }, "API put Solid on Shed and took it off Yard"},
		{func(l *stack.Layer) { l.Params["color"] = "#00ff00" }, "API changed Solid on Shed"},
		{func(l *stack.Layer) { l.Params["color"] = "#0000ff"; l.AddArea("porch") }, "API changed Solid on Shed and Porch"},
	} {
		if _, err := a.Stack.Edit(journal.API, l.ID, step.edit); err != nil {
			t.Fatal(err)
		}
		if e, _ := a.Journal.Last(); e.Text != step.want {
			t.Errorf("got %q, want %q", e.Text, step.want)
		}
	}
}
