// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"sync"
	"testing"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

func undoApp(t *testing.T) *framer {
	t.Helper()
	return newFramer(t, clock.NewManual(levelsT0))
}

func pushSolid(t *testing.T, a *framer, id string) {
	t.Helper()
	if err := a.Undoable("", "add "+id, func() error {
		_, err := a.Stack.Push(journal.API, stack.Layer{ID: id, Target: "everything", Effect: "solid"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

func layerIDs(a *framer) []string {
	var ids []string
	for _, l := range a.Stack.List() {
		ids = append(ids, l.ID)
	}
	return ids
}

func TestUndoRedo(t *testing.T) {
	t.Parallel()
	a := undoApp(t)
	if s := a.UndoState(); s.CanUndo || s.CanRedo {
		t.Fatalf("fresh: %+v", s)
	}
	if _, err := a.Undo(journal.API); !errors.Is(err, ErrNothingToUndo) {
		t.Fatalf("undo on nothing: %v", err)
	}
	pushSolid(t, a, "a")
	pushSolid(t, a, "b")
	if s := a.UndoState(); !s.CanUndo || s.CanRedo || s.Label != "add b" {
		t.Fatalf("after two: %+v", s)
	}
	if _, err := a.Undo(journal.API); err != nil {
		t.Fatal(err)
	}
	if ids := layerIDs(a); len(ids) != 1 || ids[0] != "a" {
		t.Fatalf("after undo: %v", ids)
	}
	if s := a.UndoState(); !s.CanUndo || !s.CanRedo {
		t.Fatalf("after undo: %+v", s)
	}
	if _, err := a.Redo(journal.API); err != nil {
		t.Fatal(err)
	}
	if ids := layerIDs(a); len(ids) != 2 {
		t.Fatalf("after redo: %v", ids)
	}
	if _, err := a.Redo(journal.API); !errors.Is(err, ErrNothingToRedo) {
		t.Fatalf("second redo: %v", err)
	}
	// A new change after an undo clears the redo step.
	if _, err := a.Undo(journal.API); err != nil {
		t.Fatal(err)
	}
	pushSolid(t, a, "c")
	if s := a.UndoState(); s.CanRedo {
		t.Fatalf("a new change kept the redo step: %+v", s)
	}
}

func TestUndoKeepsTwentySteps(t *testing.T) {
	t.Parallel()
	a := undoApp(t)
	for i := range UndoDepth + 5 {
		if err := setMaster(a, "", float64(i+1)/100); err != nil {
			t.Fatal(err)
		}
	}
	n := 0
	for {
		if _, err := a.Undo(journal.API); err != nil {
			break
		}
		n++
	}
	if n != UndoDepth {
		t.Fatalf("undid %d steps, want %d", n, UndoDepth)
	}
	// The oldest kept step is the house before the 6th change.
	if got := a.Brightness().Master; got != 0.05 {
		t.Fatalf("master after undoing everything: %v, want 0.05", got)
	}
}

func TestUndoDragIsOneStep(t *testing.T) {
	t.Parallel()
	a := undoApp(t)
	for _, v := range []float64{0.9, 0.7, 0.5, 0.3} {
		if err := setMaster(a, "drag-1", v); err != nil {
			t.Fatal(err)
		}
	}
	// A new drag is a new step.
	for _, v := range []float64{0.2, 0.1} {
		if err := setMaster(a, "drag-2", v); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.Undo(journal.API); err != nil {
		t.Fatal(err)
	}
	if got := a.Brightness().Master; got != 0.3 {
		t.Fatalf("after one undo: %v, want 0.3", got)
	}
	if _, err := a.Undo(journal.API); err != nil {
		t.Fatal(err)
	}
	if got := a.Brightness().Master; got != 1 {
		t.Fatalf("after two undos: %v, want 1", got)
	}
	if a.UndoState().CanUndo {
		t.Fatal("a third step")
	}
	// The same drag id after an undo starts a new step.
	_ = setMaster(a, "drag-1", 0.4)
	_ = setMaster(a, "drag-1", 0.6)
	if _, err := a.Undo(journal.API); err != nil || a.Brightness().Master != 1 {
		t.Fatalf("undo of a restarted drag: %v %v", a.Brightness().Master, err)
	}
}

func TestUndoStackAndDimmersTogether(t *testing.T) {
	t.Parallel()
	a := undoApp(t)
	zone := a.Current().Config.Dimmers()[0].ID
	pushSolid(t, a, "a")
	if err := a.Undoable("", "dim "+zone, func() error { return a.SetZoneBrightness(journal.API, zone, 0.25) }); err != nil {
		t.Fatal(err)
	}
	pushSolid(t, a, "b")
	var told []UndoState
	a.OnUndo(func(s UndoState) { told = append(told, s) })
	for range 2 {
		if _, err := a.Undo(journal.API); err != nil {
			t.Fatal(err)
		}
	}
	if ids := layerIDs(a); len(ids) != 1 || ids[0] != "a" {
		t.Fatalf("layers: %v", ids)
	}
	if got := a.Brightness().Zones[zone]; got != 1 {
		t.Fatalf("zone %s: %v, want 1", zone, got)
	}
	if len(told) != 2 {
		t.Fatalf("told %d times", len(told))
	}
	if _, err := a.Redo(journal.API); err != nil {
		t.Fatal(err)
	}
	if got := a.Brightness().Zones[zone]; got != 0.25 || len(layerIDs(a)) != 1 {
		t.Fatalf("after redo: zone %v, layers %v", got, layerIDs(a))
	}
}

// setMaster sets the whole-house dimmer as one undoable change.
func setMaster(a *framer, dragID string, v float64) error {
	return a.Undoable(dragID, "dim", func() error { return a.SetMaster(journal.API, v) })
}

// A change that fails adds no step, and at the cap evicts none.
func TestUndoableFailedChangeKeepsSteps(t *testing.T) {
	t.Parallel()
	a := undoApp(t)
	for i := range UndoDepth {
		if err := setMaster(a, "", float64(i+1)/100); err != nil {
			t.Fatal(err)
		}
	}
	bad := errors.New("refused")
	if err := a.Undoable("", "failed", func() error { return bad }); !errors.Is(err, bad) {
		t.Fatalf("failed change: %v", err)
	}
	if s := a.UndoState(); s.Label != "dim" {
		t.Fatalf("after a failed change: %+v", s)
	}
	n := 0
	for {
		if _, err := a.Undo(journal.API); err != nil {
			break
		}
		n++
	}
	if n != UndoDepth {
		t.Fatalf("undid %d steps, want %d", n, UndoDepth)
	}
	if got := a.Brightness().Master; got != 1 {
		t.Fatalf("master after undoing everything: %v, want 1", got)
	}
}

// Concurrent changes never capture the same house, and concurrent redos
// never land halfway through one another: each step is one change.
func TestUndoableConcurrent(t *testing.T) {
	t.Parallel()
	a := undoApp(t)
	const n = UndoDepth / 2
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			if err := a.Undoable("", "add", func() error {
				_, err := a.Stack.Push(journal.API, stack.Layer{ID: fmt.Sprintf("l%d", i), Target: "everything", Effect: "solid"})
				return err
			}); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	for want := n - 1; want >= 0; want-- {
		if _, err := a.Undo(journal.API); err != nil {
			t.Fatal(err)
		}
		if got := len(layerIDs(a)); got != want {
			t.Fatalf("after an undo: %d layers, want %d", got, want)
		}
	}
	for range n {
		wg.Go(func() {
			if _, err := a.Redo(journal.API); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if got := len(layerIDs(a)); got != n {
		t.Fatalf("after %d redos: %d layers", n, got)
	}
}
