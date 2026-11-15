// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import "testing"

// What the stopped session counts (FX5b, WR5): the measurements made while
// that lighting lasted and still held when it ended, worked out from the
// steps the session holds, not counted at the presses: a step undone is
// not in it, nor a skip, nor an answer that records nothing. An Undo made
// after the stop changes what is held, and the count is worked out again.
// On the large fictional site, from its first estimated corner.
func TestTheStoppedSessionCountsWhatIsStillHeld(t *testing.T) {
	t.Parallel()
	type want struct{ saved int }
	cases := []struct {
		name string
		do   func(f *fixture, op Op)
		want want
	}{
		{"one saved", func(f *fixture, op Op) { f.ok(op.Confirm(ConfirmOptions{})) }, want{1}},
		{"one saved and undone", func(f *fixture, op Op) {
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Undo(UndoOptions{}))
		}, want{0}},
		{"two saved, one undone", func(f *fixture, op Op) {
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Undo(UndoOptions{}))
		}, want{1}},
		{"a skip", func(f *fixture, op Op) { f.ok(op.Skip()) }, want{0}},
		{"a saved step, a skip, the skip undone", func(f *fixture, op Op) {
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Skip())
			f.ok(op.Undo(UndoOptions{}))
		}, want{1}},
		{"a light recorded as out and taken back", func(f *fixture, op Op) {
			f.ok(op.Out(false))
			f.ok(op.Undo(UndoOptions{}))
		}, want{0}},
		{"a light recorded as out", func(f *fixture, op Op) { f.ok(op.Out(false)) }, want{1}},
		{"the same corner measured twice", func(f *fixture, op Op) {
			tg := *f.m.State().Target
			f.ok(op.Confirm(ConfirmOptions{}))
			f.ok(op.Select(tg))
			f.ok(op.Confirm(ConfirmOptions{}))
		}, want{1}},
		{"a pass of measure all again, saved as one step and undone", func(f *fixture, op Op) {
			run := f.m.State().Target.Run
			f.ok(op.Pass(run))
			for f.m.State().Pass != nil {
				f.ok(op.Confirm(ConfirmOptions{}))
			}
			f.ok(op.Undo(UndoOptions{}))
		}, want{0}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			f := newLarge(t)
			op := f.m.As(screenA)
			f.ok(op.Start(nil))
			c.do(f, op)
			f.ok(op.Stop())
			st := f.m.State().Stopped
			if st == nil || st.Saved != c.want.saved {
				t.Fatalf("stopped: %+v, want %d kept", st, c.want.saved)
			}
		})
	}
	// An Undo after the stop: worked out again from what is held now.
	t.Run("an undo after the stop", func(t *testing.T) {
		t.Parallel()
		f := newLarge(t)
		op := f.m.As(screenA)
		f.ok(op.Start(nil))
		f.ok(op.Confirm(ConfirmOptions{}))
		f.ok(op.Confirm(ConfirmOptions{}))
		f.ok(op.Stop())
		if st := f.m.State().Stopped; st == nil || st.Saved != 2 {
			t.Fatalf("stopped after two: %+v", st)
		}
		f.ok(op.Undo(UndoOptions{}))
		if st := f.m.State().Stopped; st == nil || st.Saved != 1 {
			t.Fatalf("after an undo made once it was stopped: %+v, want 1 kept", st)
		}
	})
}
