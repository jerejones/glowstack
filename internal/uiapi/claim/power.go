// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"fmt"

	"github.com/jerejones/glowstack/internal/app"
)

// Power is a claim of what the power limit did to some lights: how many
// it made black, and how many it held back at all (their class's scale
// below 1). Only MeasuredPower and UnknownPower make one; the zero value
// knows nothing.
type Power struct {
	known           bool
	r               Reason
	black, held, of int
}

// MeasuredPower reads it from the samples of use drawn at the house
// version ver: held back is the newest captured sample's scale for each
// light; made black is a light no sample sent lit and some sample shows
// the limit alone made black. Without a captured sample at ver it is not
// known.
func MeasuredPower(use Window, ver app.HouseVersion, lights []int32) Power {
	if len(use.valid()) == 0 {
		return UnknownPower(NoSample, len(lights))
	}
	if use = use.At(ver); len(use) == 0 {
		return UnknownPower(Changed, len(lights))
	}
	var newest *Sample
	for _, m := range use {
		if m.Captured() {
			newest = m
			break
		}
	}
	if newest == nil {
		return UnknownPower(NoSample, len(lights))
	}
	out := Power{known: true, of: len(lights)}
	c := newest.snap.capture
	for _, p := range lights {
		if c.Sent(p) != nil && c.Held(p) {
			out.held++
		}
		sent, limited := false, false
		for _, m := range use {
			if int(p) < len(m.litPost) && p >= 0 {
				sent = sent || m.litPost[p]
				limited = limited || m.powerDark[p]
			}
		}
		if limited && !sent {
			out.black++
		}
	}
	return out
}

// UnknownPower is the claim that what the limit did to n lights is not
// known, for reason r.
func UnknownPower(r Reason, n int) Power { return Power{r: r, of: n} }

// Known reports whether there is a record to say what the limit did.
func (p Power) Known() bool { return p.known }

// Black reports whether the record has the limit making some light black.
func (p Power) Black() bool { return p.known && p.black > 0 }

// The power step's words follow the measured counts (review 8 of WP2,
// M3): "no light through" only when the limit has every one of the lights
// at 0% (black == of); "N of these M" when it has some (0 < black < of);
// otherwise how many it holds back (held 0, some, all). They never say
// more than the counts.

// Text is the power step's sentence.
func (p Power) Text() string {
	switch {
	case !p.known:
		r := p.r
		if r == 0 {
			r = NoSample
		}
		return "Whether the power limit is holding these lights back is not known: " + r.Text()
	case DegreeOf(p.black, p.of) == All:
		return "The power limit lets no light through to these lights."
	case DegreeOf(p.black, p.of) == Part:
		return fmt.Sprintf("The power limit has %s of these %s lights at 0%%.", Count(p.black), Count(p.of))
	case DegreeOf(p.held, p.of) == None:
		return "The power limit isn't holding these lights back."
	case DegreeOf(p.held, p.of) == All:
		return "The power limit is holding these lights back."
	default:
		return fmt.Sprintf("The power limit is holding back %s of these %s lights.", Count(p.held), Count(p.of))
	}
}

// Title is the power step's title; empty unless the limit made lights
// black.
func (p Power) Title() string {
	switch {
	case !p.Black():
		return ""
	case DegreeOf(p.black, p.of) == All:
		return "Power: the limit lets no light through"
	}
	return fmt.Sprintf("Power: the limit has %s of %s lights at 0%%", Count(p.black), Count(p.of))
}

// Short is the amber line's words for it; empty unless the limit made
// lights black.
func (p Power) Short() string {
	switch {
	case !p.Black():
		return ""
	case DegreeOf(p.black, p.of) == All:
		return "the power limit lets no light through"
	}
	return fmt.Sprintf("the power limit has %s of %s lights at 0%%", Count(p.black), Count(p.of))
}
