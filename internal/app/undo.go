// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"maps"
	"slices"
	"sync"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// UndoDepth is how many steps the house's undo keeps.
const UndoDepth = 20

// ErrNothingToUndo is Undo with no step to go back to.
var ErrNothingToUndo = errors.New("nothing to undo")

// ErrNothingToRedo is Redo with no undone step.
var ErrNothingToRedo = errors.New("nothing to redo")

// UndoState says whether Undo and Redo have a step, and the label of the
// step Undo would take back.
type UndoState struct {
	CanUndo bool   `json:"can_undo"`
	CanRedo bool   `json:"can_redo"`
	Label   string `json:"label,omitempty"`
}

// houseState is the house as one undo step keeps it: its saved layers,
// bottom first, and its dimmers (zones not at 1).
type houseState struct {
	label  string
	layers []stack.Layer
	master float64
	zones  map[string]float64
}

// undoHistory is the house's undo and redo steps, newest last, guarded by
// levels.stateMu. mu serializes the undoable changes and Undo and Redo,
// so no two capture the same house and none lands halfway through
// another; it is taken before every other lock.
type undoHistory struct {
	mu         sync.Mutex
	undo, redo []houseState
	// drag is the drag_id of the step on top of undo while its drag goes
	// on: a write with the same id adds no step.
	drag  string
	watch []func(UndoState)
}

// captureLocked is the house as it is now, with stateMu held (the stack's
// lock is taken after it, the order Change takes them in).
func (a *App) captureLocked(label string) houseState {
	return houseState{label: label, layers: a.Stack.Snapshot(), master: a.levels.master, zones: maps.Clone(a.levels.zones)}
}

func (u *undoHistory) state() UndoState {
	s := UndoState{CanUndo: len(u.undo) > 0, CanRedo: len(u.redo) > 0}
	if s.CanUndo {
		s.Label = u.undo[len(u.undo)-1].label
	}
	return s
}

// Undoable runs change, a change of the house's layers or dimmers, as
// one undo step: the house as it was before it. Changes with the same
// non-empty dragID one after another are one step: the house as it was
// before the first. A change that fails adds no step and keeps the
// others. A new step clears the redo steps. Only UndoDepth steps are kept.
func (a *App) Undoable(dragID, label string, change func() error) error {
	u := &a.undo
	u.mu.Lock()
	defer u.mu.Unlock()
	a.levels.stateMu.Lock()
	same := dragID != "" && dragID == u.drag && len(u.undo) > 0
	var step houseState
	if !same {
		step = a.captureLocked(label)
	}
	a.levels.stateMu.Unlock()
	if err := change(); err != nil || same {
		return err
	}
	a.levels.stateMu.Lock()
	u.undo = append(u.undo, step)
	if len(u.undo) > UndoDepth {
		u.undo = slices.Delete(u.undo, 0, len(u.undo)-UndoDepth)
	}
	u.redo, u.drag = nil, dragID
	a.undoDone()()
	return nil
}

// Undo puts the house back as it was before the last change Undoable kept,
// as by. It returns warnings for layers that no longer fit the config.
func (a *App) Undo(by journal.By) ([]string, error) { return a.step(by, true) }

// Redo makes again the last change Undo took back, as by.
func (a *App) Redo(by journal.By) ([]string, error) { return a.step(by, false) }

func (a *App) step(by journal.By, back bool) ([]string, error) {
	u := &a.undo
	u.mu.Lock()
	defer u.mu.Unlock()
	a.levels.stateMu.Lock()
	from, to := &u.undo, &u.redo
	if !back {
		from, to = to, from
	}
	if len(*from) == 0 {
		a.levels.stateMu.Unlock()
		if back {
			return nil, ErrNothingToUndo
		}
		return nil, ErrNothingToRedo
	}
	target := (*from)[len(*from)-1]
	*from = (*from)[:len(*from)-1]
	*to = append(*to, a.captureLocked(target.label))
	u.drag = ""
	// The dimmers go back with stateMu still held; then the layers.
	cfg := a.Current().Config
	evs := []*BrightnessEvent{}
	if _, ev := a.setLevelLocked(by, "", target.master); ev != nil {
		evs = append(evs, ev)
	}
	for _, z := range cfg.Dimmers() {
		v, ok := target.zones[z.ID]
		if !ok {
			v = 1
		}
		if _, ev := a.setLevelLocked(by, z.ID, v); ev != nil {
			evs = append(evs, ev)
		}
	}
	st := u.state()
	fns := slices.Clone(u.watch)
	a.levelsSet(evs...)
	warnings := a.Stack.Reinstate(by, target.layers)
	a.saver.Trigger()
	for _, fn := range fns {
		a.tell(func() { fn(st) })
	}
	return warnings, nil
}

// undoDone unlocks stateMu and returns what tells the watchers of the
// undo state.
func (a *App) undoDone() func() {
	st := a.undo.state()
	fns := slices.Clone(a.undo.watch)
	a.levels.stateMu.Unlock()
	return func() {
		for _, fn := range fns {
			a.tell(func() { fn(st) })
		}
	}
}

// UndoState is whether Undo and Redo have a step now.
func (a *App) UndoState() UndoState {
	a.levels.stateMu.Lock()
	defer a.levels.stateMu.Unlock()
	return a.undo.state()
}

// OnUndo has fn told the undo state after every change of it.
func (a *App) OnUndo(fn func(UndoState)) {
	a.levels.stateMu.Lock()
	a.undo.watch = append(a.undo.watch, fn)
	a.levels.stateMu.Unlock()
}
