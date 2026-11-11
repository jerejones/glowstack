// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"math"

	"github.com/jerejones/glowstack/internal/app"
)

// The house's commands (plan 3.2, "Commands", the house family). Each one
// says in its undo items how to take it back; undo.go applies them.

// dimmerSet is dimmer.set.
func dimmerSet(x *run, a any) (CommandReply, *ErrorDetail) {
	d := a.(*DimmerSet)
	if math.IsNaN(d.Level) || d.Level < 0 || d.Level > 1 {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A dimmer's level is 0 to 1, not %v.", d.Level)}
	}
	if d.Zone != "" && !x.u.hasZone(d.Zone) {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no zone " + d.Zone + "."}
	}
	ids := []string{d.Zone}
	if !x.inOrder("dimmer/" + d.Zone) {
		return CommandReply{Skipped: true, IDs: ids, Text: "A later change to " + x.u.dimmerName(d.Zone) + " was already made."}, nil
	}
	from, err := x.u.app.SetDimmers(x.by, []app.DimmerChange{{Zone: d.Zone, Level: d.Level}}, x.guard)
	if err != nil {
		return CommandReply{}, refusal(err, "bad_request", err.Error())
	}
	if from[0] != d.Level {
		x.undo = append(x.undo, undoItem{dimmer: &dimmerItem{zone: d.Zone, before: from[0], after: d.Level}})
	}
	return CommandReply{IDs: ids, Text: fmt.Sprintf("%s set %s to %s", x.by.Name(), x.u.dimmerName(d.Zone), percent(d.Level))}, nil
}

// hasZone reports whether the config has the zone id.
func (u *ui) hasZone(id string) bool {
	for _, z := range u.app.Current().Config.Zones {
		if z.ID == id {
			return true
		}
	}
	return false
}
