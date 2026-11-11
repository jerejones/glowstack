// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
)

// dimmer.raise (plan 3.2; plan review 2, B3): one press that raises only
// the dimmers at 0% that keep a look dark, each to its last level above
// zero (app.LastLit), else 100%, and says what else that lights. Its first
// form is for a look on the house; its second for this screen's try-on,
// which a try-on ignores the dimmers to show (decision O2), so it can be
// raised before Put on. Raising a whole-house dimmer at 0% the same way is
// the plan's extension of the owner's decision about zones. It is a change
// of dimmers only: never a power command.

// raise is what raising the dimmers that hide some lights would do.
type raise struct {
	// changes are the dimmers to raise, with their levels now (from).
	changes []app.DimmerChange
	from    []float64
	// also are the other looks on the house it would light: looks with a
	// light that is dark now only because of a dimmer raised.
	also []stack.Layer
}

// raiseFor is what raising the dimmers at 0% that hide any of lights would
// do, leaving out the look skip (the one being raised for). It reads the
// dimmers and the house as they are now.
func (u *ui) raiseFor(lights []int32, skip string) raise {
	v := u.app.Current()
	levels := u.app.Brightness()
	// Each zone's lights, for the zones at 0%.
	zoneLights := map[string]map[int32]bool{}
	for _, z := range v.Config.Zones {
		if levels.Zones[z.ID] != 0 {
			continue
		}
		in := map[int32]bool{}
		if area, ok := v.Layout.Area(z.Area); ok {
			for _, p := range area.Pixels {
				in[p] = true
			}
		}
		zoneLights[z.ID] = in
	}
	var r raise
	to := func(zone string) float64 {
		if v, ok := u.app.LastLit(zone); ok {
			return v
		}
		return 1
	}
	if levels.Master == 0 && len(lights) > 0 {
		r.changes = append(r.changes, app.DimmerChange{Level: to("")})
		r.from = append(r.from, 0)
	}
	raised := map[string]bool{}
	for _, z := range v.Config.Zones {
		in, dark := zoneLights[z.ID]
		if !dark {
			continue
		}
		for _, p := range lights {
			if in[p] {
				r.changes = append(r.changes, app.DimmerChange{Zone: z.ID, Level: to(z.ID)})
				r.from = append(r.from, 0)
				raised[z.ID] = true
				break
			}
		}
	}
	if len(r.changes) == 0 {
		return r
	}
	// A light is dark when the house or any zone holding it is at 0%; the
	// raise lights it when that is so now and not after.
	darkNow := func(p int32) bool {
		if levels.Master == 0 {
			return true
		}
		for _, in := range zoneLights {
			if in[p] {
				return true
			}
		}
		return false
	}
	darkAfter := func(p int32) bool {
		for z, in := range zoneLights {
			if !raised[z] && in[p] {
				return true
			}
		}
		return false
	}
	for _, l := range u.app.Stack.List() {
		if l.ID == skip {
			continue
		}
		pix, err := v.Engine.Pixels(&l)
		if err != nil {
			continue
		}
		for _, p := range pix {
			if darkNow(p) && !darkAfter(p) {
				r.also = append(r.also, l)
				break
			}
		}
	}
	return r
}

// dimmerRaise is dimmer.raise.
func dimmerRaise(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*DimmerRaise)
	var lights []int32
	var what, skip string
	switch {
	case c.Look != "" && c.TryOn:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Raise the dimmers for a look or for this screen's try-on, not both."}
	case c.Look != "":
		l, ok := x.u.app.Stack.Get(c.Look)
		if !ok {
			return CommandReply{}, &errGone
		}
		pix, err := x.u.app.Current().Engine.Pixels(&l)
		if err != nil {
			return CommandReply{}, x.refused(err)
		}
		lights, what, skip = pix, x.u.app.LookName(l), l.ID
	case c.TryOn:
		if x.s == nil {
			return CommandReply{}, &ErrorDetail{Code: "needs_session", Text: "A try-on is one screen's own, so raising the dimmers for it needs that screen's session."}
		}
		pix, name, ok := x.u.tryOnLights(x.s)
		if !ok {
			return CommandReply{}, &ErrorDetail{Code: "no_tryon", Text: "This screen isn't trying anything on."}
		}
		lights, what = pix, name
	default:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which look to raise the dimmers for, or the try-on."}
	}
	r := x.u.raiseFor(lights, skip)
	if len(r.changes) == 0 {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_raise", Text: "No dimmer at 0% is keeping " + what + " dark."}
	}
	from, err := x.u.app.SetDimmers(x.by, r.changes, x.guard)
	if err != nil {
		return CommandReply{}, refusal(err, "bad_request", err.Error())
	}
	out := CommandReply{Raised: []RaisedDimmer{}, Also: []LookRef{}}
	var parts []string
	for i, ch := range r.changes {
		out.IDs = append(out.IDs, ch.Zone)
		out.Raised = append(out.Raised, RaisedDimmer{Zone: ch.Zone, Name: x.u.dimmerName(ch.Zone), From: from[i], To: ch.Level})
		parts = append(parts, x.u.dimmerName(ch.Zone)+" to "+percent(ch.Level))
		if from[i] != ch.Level {
			x.undo = append(x.undo, undoItem{dimmer: &dimmerItem{zone: ch.Zone, before: from[i], after: ch.Level}})
		}
	}
	for _, l := range r.also {
		out.Also = append(out.Also, LookRef{ID: l.ID, Name: x.u.app.LookName(l), Place: x.u.app.PlaceName(l)})
	}
	out.Text = fmt.Sprintf("%s raised %s", x.by.Name(), joinAnd(parts))
	if len(r.also) > 0 {
		var also []string
		for _, l := range out.Also {
			also = append(also, l.Name+" on "+l.Place)
		}
		out.Text += ", which also lights " + joinAnd(also)
	}
	return out, nil
}

// tryOnLights is the lights of the session's try-on and its name, and false
// when it has none. Slice F5b gives a session its try-on; until then no
// session has one.
func (u *ui) tryOnLights(*session) ([]int32, string, bool) { return nil, "", false }
