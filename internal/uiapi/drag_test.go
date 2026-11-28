// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
)

// dragHeld is the size of everything a screen's drag passes through on
// the ui's side: its session's command records and applied seqs, its
// undo (steps, items, and the footprints of the items' marks), the marks
// the watch looks at, the hub's topics and recent changes, the
// changes it has yet to publish, who else changed something lately, and
// the socket's pongs.
type dragHeld struct {
	records, ids, applied            int
	steps, items, things, registered int
	topics, mine, changes, entries   int
	others, pongs                    int
}

// heldByDrag reads the sizes, each under its own lock, once the hub has
// published every change recorded (update takes the pending entries).
func heldByDrag(u *ui, s *session) dragHeld {
	u.hub.Update()
	var h dragHeld
	u.commands.Lock()
	u.sessions.mu.Lock()
	h.records, h.ids, h.applied, h.steps = len(s.records), len(s.ids), len(s.applied), len(s.steps)
	u.marks.mu.Lock()
	for _, st := range s.steps {
		h.items += len(st.items)
		for _, it := range st.items {
			h.things += len(it.mark.things)
		}
	}
	h.registered = len(u.marks.all)
	u.marks.mu.Unlock()
	if c := s.conn; c != nil {
		c.pongMu.Lock()
		h.pongs = len(c.pongs)
		c.pongMu.Unlock()
	}
	u.sessions.mu.Unlock()
	u.commands.Unlock()
	hs := u.hub.Stats()
	h.topics, h.mine, h.changes, h.entries = hs.Topics, hs.Mine, hs.Changes, hs.Entries
	u.others.mu.Lock()
	h.others = len(u.others.last)
	u.others.mu.Unlock()
	return h
}

// TestALongDragHoldsNothingPerChange: a screen drags a look's brightness,
// change after change in one group, as a finger on a slider does. Once
// the session remembers as many command ids as it keeps and the hub as
// many changes, 300 more changes leave every structure the drag passes
// through on the ui's side (dragHeld) the size it was: one undo step with
// one item, whose mark's footprint is what the item covers, not one
// entry per change. The app's side is held by the app's and the stack's
// tests (app.TestLongDragHoldsItsMemory).
func TestALongDragHoldsNothingPerChange(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	sc := r.screen("A")
	id := r.push("porch", "#ff0000")
	s := u.sessions.get(sc.session.Session)
	// The session's memory full: as many ids as it keeps, older than the
	// drag's.
	for i := range rememberIDs {
		seq := sc.seq + 1 + uint64(i)
		u.memory.keep(s, strconv.FormatUint(seq, 10)+"-filler", commandRecord{reply: []byte("{}"), digest: "x", seq: seq})
	}
	sc.seq += rememberIDs
	k := 0
	drag := func(n int) {
		t.Helper()
		for range n {
			req := sc.req("drag")
			req.Group = "drag"
			level := 0.3 + 0.5*math.Abs(math.Sin(float64(k)/40))
			k++
			args := &LookChange{Look: id, Settings: map[string]any{"brightness": level}}
			if _, refused := u.do(context.Background(), "look.change", commandTable["look.change"], req, args, fmt.Sprint(level), journal.API, u.clock.ms()); refused != nil {
				t.Fatalf("change %d: %+v", k, *refused)
			}
		}
	}
	drag(hub.KeepChanges + 44)
	before := heldByDrag(u, s)
	drag(300)
	after := heldByDrag(u, s)
	if after != before {
		t.Errorf("300 more changes of one drag: held %+v, before them %+v", after, before)
	}
	if after.steps != 1 || after.items != 1 {
		t.Errorf("the drag is %d steps of %d items, not one of one", after.steps, after.items)
	}
}
