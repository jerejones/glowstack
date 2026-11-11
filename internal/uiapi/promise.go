// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"cmp"
	"slices"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
)

// A command's promise is worked out by running the output path on a copy
// with exactly what the command sets (review 5 of WP2, M1): App.Sent, on
// each sample of the window, with the sample's stack and instant, the
// copy of the output stage as that frame found it (its power limit's
// smoothing and its dither error), and the dimmers at the levels the
// command leaves, every other dimmer as it is. The power limit is worked
// out afresh for the new demand, so a raise the limit swallows promises
// nothing. Nothing of the old frame's conversion is reused.
//
// It is computed only when a fix is shown (a /why reply) and costs one
// Sent per sample for the stack as it is, and one more per sample for
// each look named whose lights the first lit (BenchmarkPromise).

// promiseSims is the frames of the window sent again with what a command
// sets, worked out once per fix.
type promiseSims struct {
	app    *app.App
	master float64
	zones  map[string]float64
	use    []*measureSample
	full   []app.SentFrames // per sample in use
	// without is, per sample, the same with one look taken off, by id.
	without []map[string]app.SentFrames
}

func newPromiseSims(a *app.App, use []*measureSample, master float64, zones map[string]float64) *promiseSims {
	s := &promiseSims{app: a, master: master, zones: zones}
	for _, m := range use {
		if m.snap.capture == nil {
			continue
		}
		st := m.snap.capture.Stage()
		if st == nil {
			continue
		}
		s.use = append(s.use, m)
		s.full = append(s.full, a.Sent(m.snap.active, master, zones, m.snap.frame, st))
		s.without = append(s.without, map[string]app.SentFrames{})
	}
	return s
}

// withoutLook is sample k sent again with the command's levels and look
// id taken off.
func (s *promiseSims) withoutLook(k int, id string) app.SentFrames {
	if out, ok := s.without[k][id]; ok {
		return out
	}
	snap := s.use[k].snap
	act := slices.DeleteFunc(slices.Clone(snap.active), func(a stack.Active) bool { return a.ID == id })
	out := s.app.Sent(act, s.master, s.zones, snap.frame, snap.capture.Stage())
	s.without[k][id] = out
	return out
}

// lights says what the command does for a look on lights pix (those the
// raise affects): lit when, in some sample sent again, removing the look
// changes what a light is sent and what it is sent is lit; otherwise not
// known for the first reason met (its strip's, or an effect that depends
// on what it drew before), or dark.
func (s *promiseSims) lights(id string, pix []int32, reasonOf func(p int32) claim.Reason) (claim.Evidence, bool, claim.Reason) {
	if len(s.use) == 0 {
		return claim.Unknown(claim.NoSample), false, 0
	}
	var reason claim.Reason
	found := false
	for k, m := range s.use {
		if !slices.ContainsFunc(m.snap.active, func(a stack.Active) bool { return a.ID == id }) {
			continue
		}
		found = true
		full := s.full[k]
		var without *app.SentFrames
		for _, p := range pix {
			if r := reasonOf(p); r != 0 {
				reason = cmp.Or(reason, r)
				continue
			}
			if full.DependsOnHistory(p) {
				reason = cmp.Or(reason, claim.History)
				continue
			}
			b := full.Light(p)
			if !nonzero(b) {
				continue
			}
			if without == nil {
				w := s.withoutLook(k, id)
				without = &w
			}
			if !bytes.Equal(b, without.Light(p)) {
				return claim.Simulated(full), true, 0
			}
		}
	}
	if !found {
		return claim.Unknown(claim.NoSample), false, 0
	}
	return claim.Simulated(s.full[0]), false, reason
}
