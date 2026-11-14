// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"maps"
	"testing"
)

// shownConflict is the conflict as the client reads it from the mine topic
// it was sent: its fields by their wire names.
type shownConflict struct {
	Look    string `json:"look"`
	Version string `json:"version"`
}

// conflictShown is the conflict this screen was last sent for the look,
// once its state is at least v, as the client reads it.
func (sc *screen) conflictShown(v uint64, look string) shownConflict {
	sc.r.t.Helper()
	m := sc.mineAt(v, "the conflict shown", func(m *Mine) bool { return m.Conflict != nil && m.Conflict.Look == look })
	var c shownConflict
	b, _ := json.Marshal(m.Conflict)
	_ = json.Unmarshal(b, &c)
	return c
}

// WP6 review 1, R2 (decision 19): conflict.settle names the conflict the
// screen showed. Screen A changes a look, another screen changes it back,
// and A is shown the conflict. Before A's press arrives, A's same step
// changes another value of the look and the other screen changes that back
// too. The press that names the conflict as shown is refused as changed,
// for either choice, and nothing changes: not the look, not A's undo. The
// conflict as it is now is then settled by naming it.
func TestConflictSettleNamesTheConflictShown(t *testing.T) {
	for _, keep := range []string{"mine", "theirs"} {
		t.Run(keep, func(t *testing.T) {
			r := newRig(t, rigOptions{})
			id := r.push("porch", "#ff0000")
			a, b := r.screen("Phone A"), r.screen("Phone B")
			set := func(sc *screen, group string, settings map[string]any) uint64 {
				return r.send("look.change", sc.reqGroup("", group), map[string]any{"look": id, "settings": settings}).must(t).V
			}
			set(a, "visit", map[string]any{"brightness": 0.51})
			v := set(b, "", map[string]any{"brightness": 0.5})
			shown := a.conflictShown(v, id).Version

			// The same visit goes on, and the other screen changes that back too.
			set(a, "visit", map[string]any{"color": "#00ff00"})
			v = set(b, "", map[string]any{"color": "#ff0000"})
			now := a.conflictShown(v, id).Version
			if now == shown && now != "" {
				t.Fatal("extending the step left the conflict's version as it was")
			}
			before := maps.Clone(r.layer(id).Params)
			version := r.a.Stack.Version()
			a.do("conflict.settle", "", map[string]any{"look": id, "keep": keep, "expect": shown}).refused(t, "changed")
			if !maps.Equal(r.layer(id).Params, before) || r.a.Stack.Version() != version {
				t.Fatalf("a refused settle changed the look: %v, was %v", r.layer(id).Params, before)
			}
			a.do("conflict.settle", "", map[string]any{"look": id, "keep": keep}).refused(t, "bad_request")
			a.mineAt(v, "A's undo kept, and its conflict", func(m *Mine) bool { return m.Undo != nil && m.Conflict != nil })
			if c := a.conflictShown(v, id); c.Version != now {
				t.Fatalf("after the refusals the conflict is %+v", c)
			}
			// The conflict as it is now.
			a.do("conflict.settle", "", map[string]any{"look": id, "keep": keep, "expect": now}).must(t)
			got := r.layer(id).Params
			switch keep {
			case "mine":
				if got["brightness"] != 0.51 || got["color"] != "#00ff00" {
					t.Errorf("mine: %v", got)
				}
			case "theirs":
				if got["brightness"] != 0.5 || got["color"] != "#ff0000" {
					t.Errorf("theirs: %v", got)
				}
			}
		})
	}
}
