// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package describe

import "github.com/jerejones/glowstack/internal/render"

// How a look combines with what is under it, as Adjust's See-through list
// names it (the build's decisions, section 3).
const (
	// SeeOff covers what is underneath ("Off").
	SeeOff = "off"
	// SeeMixes lets what is underneath show through ("Mixes with it").
	SeeMixes = "mixes"
	// SeeAdds adds its light ("Adds its light").
	SeeAdds = "adds"
	// SeeBrighter keeps the brighter of the two ("Keeps the brighter").
	SeeBrighter = "brighter"
	// SeeTints tints what is underneath ("Tints it").
	SeeTints = "tints"
)

// SeeThrough is a look's See-through reading.
type SeeThrough struct {
	// Mode is SeeOff, SeeMixes, SeeAdds, SeeBrighter or SeeTints.
	Mode string
	// Amount is how strongly the look is applied, 0 to 1: the slider "This
	// look" (the engine's opacity).
	Amount float64
	// Gaps is whether the look leaves some lights transparent
	// (render.Def.LeavesGaps), with these settings.
	Gaps bool
}

// Covers reports whether the look hides everything under it on every
// light it is on: See-through Off. This is what coverage counts.
func (s SeeThrough) Covers() bool { return s.Mode == SeeOff }

// ReadSeeThrough reads a look's See-through (decision E2.1):
//
//   - replace at full strength is Off;
//   - over at full strength is Off when the look leaves no gaps, and
//     "Mixes with it" when it does;
//   - over below full strength mixes;
//   - replace below full strength mixes too: the engine draws it as the
//     look's color blended with what is under it by the amount
//     (render.Blend), so what is under it shows. The interface never
//     writes it; a look can arrive that way from elsewhere;
//   - add, max and multiply are the other three rows.
func ReadSeeThrough(def *render.Def, v *render.Values, c render.Common) SeeThrough {
	s := SeeThrough{Amount: float64(c.Opacity)}
	if def != nil {
		s.Gaps = def.LeavesGaps(v)
	}
	full := c.Opacity >= 1
	switch c.Blend {
	case render.BlendReplace:
		s.Mode = SeeMixes
		if full {
			s.Mode = SeeOff
		}
	case render.BlendAdd:
		s.Mode = SeeAdds
	case render.BlendMax:
		s.Mode = SeeBrighter
	case render.BlendMultiply:
		s.Mode = SeeTints
	default: // over
		s.Mode = SeeMixes
		if full && !s.Gaps {
			s.Mode = SeeOff
		}
	}
	return s
}
