// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// dimmer.raise (plan 3.2; plan review 2, B3): one press that raises only
// the dimmers at 0% that keep a look dark, each to its last level above
// zero (app.LastLit), else 100%, and says what it set and which other looks
// are on the dimmers it raised (decision 20: where they are, never that
// they will be lit). Its first
// form is for a look on the house; its second for this screen's try-on,
// which a try-on ignores the dimmers to show (decision O2), so it can be
// raised before Put on. Raising a whole-house dimmer at 0% the same way is
// the plan's extension of the owner's decision about zones. It is a change
// of dimmers only: never a power command.

// raise is what raising the dimmers that hide some lights would do.
type raise struct {
	// changes are the dimmers to raise, with their levels now (from).
	changes []app.DimmerChange
	// also are the other looks on the dimmers it raises: a look with a
	// light under one of them (decision 20: where they are; whether one
	// shows is not said here).
	also []stack.Layer
}

// houseView is the house as raiseFor reads it: inside a command's
// transaction (txView), or as it is now, for a reader that changes
// nothing (liveView: the try-on's line, the light path).
type houseView interface {
	Level(zone string) float64
	LastLit(zone string) (float64, bool)
	Looks() []stack.Layer
}

type txView struct{ h *app.House }

func (t txView) Level(zone string) float64           { return t.h.Level(zone) }
func (t txView) LastLit(zone string) (float64, bool) { return t.h.LastLit(zone) }
func (t txView) Looks() []stack.Layer                { return t.h.Stack.List() }

type liveView struct{ a *app.App }

func (l liveView) Level(zone string) float64 {
	b := l.a.Brightness()
	if zone == "" {
		return b.Master
	}
	return b.Zones[zone]
}
func (l liveView) LastLit(zone string) (float64, bool) { return l.a.LastLit(zone) }
func (l liveView) Looks() []stack.Layer                { return l.a.Stack.List() }

// raiseFor is what raising the dimmers at 0% that hide any of lights would
// do, leaving out the looks skip (the ones being raised for), on the house
// as hv has it.
func (u *ui) raiseFor(hv houseView, lights []int32, skip ...string) raise {
	v := u.app.Current()
	master := hv.Level("")
	// Each zone's lights, for the zones at 0%.
	zoneLights := map[string]map[int32]bool{}
	for _, z := range v.Config.Dimmers() {
		if hv.Level(z.ID) != 0 {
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
	// Each to its last level above 0, else full, offered on the grid its
	// words name exactly (offerLevel).
	to := func(zone string) float64 {
		if v, ok := hv.LastLit(zone); ok {
			return offerLevel(v)
		}
		return 1
	}
	if master == 0 && len(lights) > 0 {
		r.changes = append(r.changes, app.DimmerChange{Level: to("")})
	}
	raised := map[string]bool{}
	for _, z := range v.Config.Dimmers() {
		in, dark := zoneLights[z.ID]
		if !dark {
			continue
		}
		for _, p := range lights {
			if in[p] {
				r.changes = append(r.changes, app.DimmerChange{Zone: z.ID, Level: to(z.ID)})
				raised[z.ID] = true
				break
			}
		}
	}
	if len(r.changes) == 0 {
		return r
	}
	// The other looks on the dimmers it raises, by where they are: a look
	// with a light in a zone raised, or any look when the whole house is
	// raised (review 8 of WP2, S1; decision 20). Nothing about whether it
	// would show.
	onRaised := func(p int32) bool {
		if master == 0 {
			return true
		}
		for z := range raised {
			if zoneLights[z][p] {
				return true
			}
		}
		return false
	}
	for _, l := range hv.Looks() {
		if slices.Contains(skip, l.ID) {
			continue
		}
		pix, err := v.Engine.Pixels(&l)
		if err != nil {
			continue
		}
		if slices.ContainsFunc(pix, onRaised) {
			r.also = append(r.also, l)
		}
	}
	return r
}

// dimmerRaise is dimmer.raise.
func dimmerRaise(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*DimmerRaise)
	var lights []int32
	var what string
	var skip []string
	switch {
	case c.Look != "" && c.TryOn:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Raise the dimmers for a look or for this screen's try-on, not both."}
	case c.Version != "" && c.Version != x.h.Version().String():
		// The fix was worked out for a house that has moved since: what it
		// said it would light may not be so (decision 19; review 6 of
		// WP2).
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: "The house changed after this fix was worked out, so no dimmer was raised.",
			Fix: "Ask again, and press the new fix."}
	case c.Look != "":
		l, ok := x.h.Stack.Get(c.Look)
		if !ok {
			return CommandReply{}, &errGone
		}
		pix, err := x.u.app.Current().Engine.Pixels(&l)
		if err != nil {
			return CommandReply{}, x.refused(err)
		}
		lights, what, skip = pix, x.u.app.LookName(l), []string{l.ID}
	case c.TryOn:
		if x.s == nil {
			return CommandReply{}, &ErrorDetail{Code: "needs_session", Text: "A try-on is one screen's own, so raising the dimmers for it needs that screen's session."}
		}
		t := x.s.try.Load()
		if t == nil {
			return CommandReply{}, &errNoTryOn // never had one: no version to name
		}
		st := x.u.synced(x.eng(), t, t.load(), x.h.Stack.List())
		if bad := x.expected(st, c.Expect); bad != nil {
			return CommandReply{}, bad
		}
		pix, edits, name, ok := x.u.tryOnLights(x.eng(), st)
		if !ok {
			return CommandReply{}, &errNoTryOn
		}
		lights, what, skip = pix, name, edits
	default:
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which look to raise the dimmers for, or the try-on."}
	}
	// Chosen and raised in the one transaction: a dimmer someone else
	// moved off 0% a moment ago is not at 0% here, and is left alone.
	r := x.u.raiseFor(txView{x.h}, lights, skip...)
	if len(r.changes) == 0 {
		return CommandReply{}, &ErrorDetail{Code: "nothing_to_raise", Text: "No dimmer at 0% is keeping " + what + " dark."}
	}
	out := CommandReply{Raised: []RaisedDimmer{}, Also: []LookRef{}}
	for _, ch := range r.changes {
		from, err := x.h.SetDimmer(x.by, ch.Zone, ch.Level)
		if err != nil {
			return CommandReply{}, refusal(err, "bad_request", err.Error())
		}
		out.IDs = append(out.IDs, ch.Zone)
		out.Raised = append(out.Raised, RaisedDimmer{Zone: ch.Zone, Name: x.u.dimmerName(ch.Zone), From: from, To: ch.Level})
		x.undo = append(x.undo, undoItem{dimmer: &dimmerItem{zone: ch.Zone, before: from, after: ch.Level}})
	}
	for _, l := range r.also {
		out.Also = append(out.Also, LookRef{ID: l.ID, Name: x.u.app.LookName(l), Place: x.u.app.PlaceName(l)})
	}
	sets, alsoOn, _ := x.u.raiseWords(r)
	out.Text = fmt.Sprintf("%s raised %s.", x.by.Name(), sets)
	if alsoOn != "" {
		// They are on the dimmers raised; whether each shows is for the
		// light path (E3c) to say from what is then sent.
		out.Text += " " + alsoOn
	}
	return out, nil
}

// raiseWords says what the raise r sets ("Porch to 40% and the whole
// house to 100%") and, for each dimmer it raises, which other looks are on
// it ("Also on Porch: Hearth glow and Quiet blue."; a look named once,
// under the first dimmer it is on, with its place where that is not the
// dimmer's), with those looks: a fact about where they are, never a claim
// that they will be lit (decision 20).
func (u *ui) raiseWords(r raise) (sets, alsoOn string, refs []LookRef) {
	refs = []LookRef{}
	g := u.gens.get(u.app)
	eng := u.app.Current().Engine
	pix := make([][]int32, len(r.also))
	for i := range r.also {
		pix[i], _ = eng.Pixels(&r.also[i])
	}
	var parts, says []string
	listed := map[string]bool{}
	for _, ch := range r.changes {
		parts = append(parts, u.dimmerName(ch.Zone)+" to "+levelWords(ch.Level))
		var on []string
		for i, l := range r.also {
			if ch.Zone != "" && !site.Overlaps(pix[i], g.lights.zoneLights[ch.Zone]) {
				continue
			}
			if listed[l.ID] {
				continue // named under the first dimmer it is on
			}
			listed[l.ID] = true
			name, place := u.app.LookName(l), u.app.PlaceName(l)
			refs = append(refs, LookRef{ID: l.ID, Name: name, Place: place})
			if place != u.dimmerName(ch.Zone) {
				name += " on " + place
			}
			on = append(on, name)
		}
		if len(on) > 0 {
			says = append(says, "Also on "+u.dimmerName(ch.Zone)+": "+joinAnd(on)+".")
		}
	}
	return joinAnd(parts), strings.Join(says, " "), refs
}

// A level in words, and the levels a raise offers (review 9 of WP2, M2).
// Words name a level to a tenth of a percent: a whole percent reads "40%",
// another "39.6%". A positive level that would read 0.0% reads "under
// 0.1%", and a level under full that would read 100.0% reads "over
// 99.9%": a level above 0 never reads 0%, and one below full never reads
// 100%. On the grid of tenths every level reads differently, and its words
// read back as it (levelOf). A raise offers only levels on that grid
// (offerLevel), so what it says is what it sets. levelWords is the one
// formatter of a level: every sentence, reply and fix uses it
// (percentText).

// levelWords is level v in words.
func levelWords(v float64) string {
	t := math.Round(v * 1000) // tenths of a percent
	switch {
	case v <= 0:
		return "0%"
	case v >= 1:
		return "100%"
	case t <= 0:
		return "under 0.1%"
	case t >= 1000:
		return "over 99.9%"
	case int(t)%10 == 0:
		return strconv.Itoa(int(t)/10) + "%"
	}
	return strconv.Itoa(int(t)/10) + "." + strconv.Itoa(int(t)%10) + "%"
}

// levelOf is the level words name, and false for words that name none
// exactly ("under 0.1%", "over 99.9%").
func levelOf(words string) (float64, bool) {
	n, ok := strings.CutSuffix(words, "%")
	if !ok {
		return 0, false
	}
	f, err := strconv.ParseFloat(n, 64)
	if err != nil {
		return 0, false
	}
	return math.Round(f*10) / 1000, true
}

// offerLevel is the level a raise sets for a dimmer last at v: v on the
// grid of tenths of a percent, never 0 for a positive v, never full for one
// below full.
func offerLevel(v float64) float64 {
	t := math.Round(v * 1000)
	switch {
	case v >= 1:
		return 1
	case v > 0 && t < 1:
		t = 1
	case v < 1 && t > 999:
		t = 999
	}
	return t / 1000
}
