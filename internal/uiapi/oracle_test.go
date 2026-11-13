// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"strings"
	"testing"
)

// R15. The log's oracle can fail: with the model's judgement switched off,
// each broken undo is caught by the oracle alone (reviews 9 and 10). Each
// sequence passes with the real undo, and fails with the mutation.
func TestTheLogOracleCatchesBrokenUndos(t *testing.T) {
	t.Parallel()
	w := newModelWorld(t)
	w.noModel = true
	real := w.r.uiOf().commandTable["undo"]
	t.Cleanup(func() { w.r.uiOf().commandTable["undo"] = real; w.r.uiOf().hooks.putBackByPosition.Store(false) })
	for _, c := range []struct {
		name   string
		break_ func()
		seqs   [][]mop
	}{
		{"an undo that never asks", func() {
			c := real
			c.run = func(x *run, a any) (CommandReply, *ErrorDetail) { x.confirm = true; return undoRun(x, a) }
			w.r.uiOf().commandTable["undo"] = c
		}, [][]mop{
			{"A dim", "B dim", "A undo"},
			{"A color L1", "B color L1", "A undo"},
			{"A quick", "B bright Q", "A undo"},               // takes off a look holding B's value
			{"API mark", "A off L1", "API restore", "A undo"}, // review 11's ninth: nothing left to change
		}},
		{"an undo that overwrites another screen's value", func() {
			c := real
			c.run = func(x *run, a any) (CommandReply, *ErrorDetail) {
				out, err := undoRun(x, a)
				if err == nil {
					for _, l := range x.h.Stack.List() {
						if _, ok := l.Params["brightness"]; ok {
							_ = x.setValues(l, map[string]any{"settings/brightness": absent{}})
						}
					}
				}
				return out, err
			}
			w.r.uiOf().commandTable["undo"] = c
		}, [][]mop{
			{"A color L1", "B bright L1", "A undo"},
		}},
		{"R14's order", func() { w.r.uiOf().hooks.putBackByPosition.Store(true) }, [][]mop{
			{"A off L1 @g", "A off L2 @g", "A undo"},
		}},
		// Review 10's three escapes.
		{"a take-off's inverse that puts the look back holding the wrong color", after(w.r.uiOf().commandTable, func(x *run, out CommandReply) {
			for _, id := range out.IDs {
				if l, ok := x.h.Stack.Get(id); ok {
					_ = x.setValues(l, map[string]any{"settings/color": "#abcdef"})
				}
			}
		}), [][]mop{
			{"A off L1", "A undo"},
		}},
		{"an undo that takes off a look its step never touched", after(w.r.uiOf().commandTable, func(x *run, out CommandReply) {
			for _, l := range x.h.Stack.List() {
				if !slices.Contains(out.IDs, l.ID) {
					_, _ = x.h.Stack.Remove(x.by, l.ID)
					return
				}
			}
		}), [][]mop{
			{"A color L1", "A undo"},
		}},
		{"a confirmed undo that reverses the order", func() { w.r.uiOf().hooks.putBackByPosition.Store(true) }, [][]mop{
			{"A off L1 @g", "A off L2 @g", "A undo!"},
		}},
	} {
		for _, seq := range c.seqs {
			if f, _ := w.run(seq, false); f != "" {
				t.Fatalf("%s: %s with the real undo: %s", c.name, describe(seq), f)
			}
		}
		c.break_()
		for _, seq := range c.seqs {
			f, _ := w.run(seq, false) // the model is off: any failure is the oracle's
			if f == "" || strings.HasPrefix(f, "at the end") {
				t.Errorf("%s: %s: the oracle alone did not catch it (%q)", c.name, describe(seq), f)
			} else {
				t.Logf("%s: %s: %s", c.name, describe(seq), f)
			}
		}
		w.r.uiOf().commandTable["undo"] = real
		w.r.uiOf().hooks.putBackByPosition.Store(false)
	}
}

// after is a broken undo: the real one, then fn in the same transaction.
func after(table map[string]command, fn func(x *run, out CommandReply)) func() {
	return func() {
		c := table["undo"]
		real := c.run
		c.run = func(x *run, a any) (CommandReply, *ErrorDetail) {
			out, err := real(x, a)
			if err == nil {
				fn(x, out)
			}
			return out, err
		}
		table["undo"] = c
	}
}
