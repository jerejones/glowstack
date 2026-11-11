// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"bytes"
	"cmp"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
)

// Promise is what a command will do for some looks, worked out by running
// the output path on copies with exactly what it sets (reviews 5 and 6 of
// WP2): on each sample that drew the stack as it is at the house version
// the simulation was made for, with that sample's stack and instant, the
// copy of the output stage as that frame found it, and the dimmers at the
// command's levels. The power limit is worked out afresh. Only Simulated
// and NoPromise make one; the zero value knows nothing.
type Promise struct {
	known bool
	r     Reason
	ver   app.HouseVersion

	sim     *app.Sim
	master  float64
	zones   map[string]float64
	use     Window
	full    []app.SentFrames
	without []map[string]app.SentFrames

	lit, dark []string
	unknown   map[Reason][]string
	reasons   []Reason
	ids       map[string][]string
}

// Simulated works out a promise with sim, made for the house at one
// version: the samples of w that drew now (the stack at that version, top
// first) sent again with the whole house at master and the zones at zones
// (a zone not in it at 100%). With no such sample, or a simulation of
// another version, nothing is known.
func Simulated(sim *app.Sim, w Window, now []stack.Layer, master float64, zones map[string]float64) *Promise {
	if sim == nil {
		return NoPromise(Changed)
	}
	p := NoPromise(Changed)
	p.ver = sim.Version()
	for _, m := range w.Exact(now) {
		if !m.Captured() {
			continue
		}
		st := m.snap.capture.Stage()
		if st == nil {
			continue
		}
		f := sim.Sent(m.snap.active, master, zones, m.snap.frame, st)
		if !f.Valid() || f.Version() != p.ver {
			continue
		}
		p.use = append(p.use, m)
		p.full = append(p.full, f)
		p.without = append(p.without, map[string]app.SentFrames{})
	}
	if len(p.use) == 0 {
		if len(w.valid()) == 0 {
			p.r = NoSample
		}
		return p
	}
	p.known, p.r, p.sim, p.master, p.zones = true, 0, sim, master, zones
	return p
}

// NoPromise is a promise of nothing known, for reason r.
func NoPromise(r Reason) *Promise {
	return &Promise{r: r, unknown: map[Reason][]string{}, ids: map[string][]string{}}
}

// Version is the house version the promise holds at, and false when it
// knows nothing.
func (p *Promise) Version() (app.HouseVersion, bool) { return p.ver, p != nil && p.known }

// Look works out what the command does for the look id, named name, on
// the lights pix it affects: lit when, in some sample sent again, taking
// the look off changes what a light would be sent and what it would be
// sent is lit; otherwise not known for the first reason met (unknown's for
// the light, or an effect that depends on what it drew before), or dark.
func (p *Promise) Look(id, name string, pix []int32, unknown func(int32) Reason) {
	if p.unknown == nil {
		p.unknown, p.ids = map[Reason][]string{}, map[string][]string{}
	}
	if !p.known {
		p.add(id, name, false, cmp.Or(p.r, NoSample))
		return
	}
	var reason Reason
	found := false
	for k, m := range p.use {
		if !slices.ContainsFunc(m.snap.active, func(a stack.Active) bool { return a.ID == id }) {
			continue
		}
		found = true
		full := p.full[k]
		var without *app.SentFrames
		for _, x := range pix {
			if unknown != nil {
				if r := unknown(x); r != 0 {
					reason = cmp.Or(reason, r)
					continue
				}
			}
			if full.DependsOnHistory(x) {
				reason = cmp.Or(reason, History)
				continue
			}
			b := full.Light(x)
			if !nonzero(b) {
				continue
			}
			if without == nil {
				w := p.withoutLook(k, id)
				without = &w
			}
			if !bytes.Equal(b, without.Light(x)) {
				p.add(id, name, true, 0)
				return
			}
		}
	}
	if !found {
		reason = NoSample
	}
	p.add(id, name, false, reason)
}

// withoutLook is sample k sent again with the command's levels and look
// id taken off.
func (p *Promise) withoutLook(k int, id string) app.SentFrames {
	if out, ok := p.without[k][id]; ok {
		return out
	}
	snap := p.use[k].snap
	act := slices.DeleteFunc(slices.Clone(snap.active), func(a stack.Active) bool { return a.ID == id })
	out := p.sim.Sent(act, p.master, p.zones, snap.frame, snap.capture.Stage())
	p.without[k][id] = out
	return out
}

func (p *Promise) add(id, name string, lit bool, r Reason) {
	switch {
	case lit:
		p.lit = append(p.lit, name)
		p.ids["lit"] = append(p.ids["lit"], id)
	case r != 0:
		if _, ok := p.unknown[r]; !ok {
			p.reasons = append(p.reasons, r)
		}
		p.unknown[r] = append(p.unknown[r], name)
		p.ids["unknown"] = append(p.ids["unknown"], id)
	default:
		p.dark = append(p.dark, name)
		p.ids["dark"] = append(p.ids["dark"], id)
	}
}

// IDs is the ids of the looks found lit, dark or unknown (which).
func (p *Promise) IDs(which string) []string {
	if p == nil {
		return nil
	}
	return p.ids[which]
}

// Calls is how many times the promise ran the output path.
func (p *Promise) Calls() int {
	n := len(p.full)
	for _, w := range p.without {
		n += len(w)
	}
	return n
}

// Frame is, for the k-th sample the promise was worked out from, its
// instant and what the lights would be sent there with the command's
// levels; false past the last.
func (p *Promise) Frame(k int) (time.Time, app.SentFrames, bool) {
	if p == nil || k >= len(p.use) {
		return time.Time{}, app.SentFrames{}, false
	}
	return p.use[k].snap.frame.Time, p.full[k], true
}

// Text is the promise as the fix's "also" line. dimmers are the dimmers
// the command turns up, and first is the look asked about.
func (p *Promise) Text(dimmers []string, first string) string {
	if p == nil {
		return "What it lights is not known: " + NoSample.Text()
	}
	var says []string
	switch {
	case len(p.dark) == 0 && len(p.reasons) == 0 && len(p.lit) > 1:
		says = append(says, fmt.Sprintf("Lights everything on %s: %s.", List(dimmers, "dimmers"), plural(len(p.lit), "look", "looks")))
	case len(p.dark) == 0 && len(p.reasons) == 0 && len(p.lit) == 1 && p.lit[0] == first:
		says = append(says, "Lights only "+first+".")
	case len(p.lit) > 0:
		says = append(says, "Lights "+List(p.lit, "looks")+".")
	case len(p.dark) > 0:
		says = append(says, "Lights nothing.")
	case len(p.reasons) == 0:
		return "What it lights is not known: " + cmp.Or(p.r, NoSample).Text()
	default:
		says = append(says, "What it lights is not known.")
	}
	if len(p.dark) > 0 {
		one := len(p.dark) == 1
		says = append(says, capFirst(List(p.dark, "looks"))+map[bool]string{true: " stays", false: " stay"}[one]+
			" dark: the last frames measured, sent again with the dimmers turned up, light none of "+map[bool]string{true: "it", false: "them"}[one]+".")
	}
	for _, r := range p.reasons {
		says = append(says, "Whether "+List(p.unknown[r], "looks")+" will show is not known: "+r.Text())
	}
	return strings.Join(says, " ")
}
