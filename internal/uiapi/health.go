// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"

	"github.com/jerejones/glowstack/internal/names"
	"github.com/jerejones/glowstack/internal/uiapi/health"
)

const (
	DefaultLateNeed    = health.DefaultLateNeed
	DefaultLateNeedMin = health.DefaultLateNeedMin
)

func (u *ui) healthTopic() Health {
	g := u.gens.get(u.app)
	return u.health.Topic(g.view, g.site, &u.measured)
}

func (u *ui) powerTopic() Power {
	v := u.app.Current()
	return u.power.Topic(v, u.gens.get(u.app).site, &u.measured, u.health.Sampling())
}

// controllerName is a controller as a person reads it.
func (u *ui) controllerName(id string) string { return names.Run(id) }

// controllerMarkOff is controller.mark_off. It is a note for Glowstack,
// never a power command: it switches nothing and sends nothing.
func controllerMarkOff(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*ControllerMarkOff)
	var ch *ControllerHealth
	h := x.u.healthTopic()
	for i := range h.Controllers {
		if h.Controllers[i].ID == c.Controller {
			ch = &h.Controllers[i]
		}
	}
	if ch == nil {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no controller " + c.Controller + "."}
	}
	ids := []string{c.Controller}
	if ch.Expected == c.Off {
		return CommandReply{IDs: ids, Text: "That is already noted."}, nil
	}
	if c.Off && !ch.CanMark {
		why := "it answers"
		if ch.Working == 0 {
			why = "none of its strips works, so it reads as powered off already"
		}
		return CommandReply{}, &ErrorDetail{Code: "not_offered", Text: "The mark changes nothing for " + ch.Name + ": " + why + "."}
	}
	undo := "Take the mark off " + ch.Name
	if c.Off {
		x.placesText = fmt.Sprintf("%s noted that %s is expected to be off", x.by.Name(), ch.Name)
	} else {
		x.placesText = fmt.Sprintf("%s took the expected-to-be-off note off %s", x.by.Name(), ch.Name)
		undo = "Mark " + ch.Name + " as expected to be off again"
	}
	x.change("mark/"+c.Controller, c.Off, undo)
	return CommandReply{IDs: ids, Text: x.placesText}, nil
}
