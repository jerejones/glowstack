// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package wled

import (
	"fmt"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/render"
)

// TestSpeedFromADeviceKeepsThePlace: moving a device's speed slider (sx)
// carries the look on from where it is, as a change from the app does,
// for an effect whose speed is a speed (Chase) and one whose speed is a
// period (Breathe).
func TestSpeedFromADeviceKeepsThePlace(t *testing.T) {
	f := newFixture(t)
	c := f.a.Clock.(*clock.Manual)
	var last []color.Color
	f.a.OnFrame(func(_ clock.Frame, buf *render.Buffer) { last = slices.Clone(buf.Pix) })
	frame := func() []color.Color {
		t.Helper()
		now := c.Now()
		if err := f.a.RenderFrame(clock.Frame{Seq: 1, Time: now, T: clock.Seconds(now)}); err != nil {
			t.Fatal(err)
		}
		return last
	}
	for _, fx := range []int{28, 2} {
		f.post(fmt.Sprintf(`{"on":true,"bri":255,"seg":{"id":0,"on":true,"fx":%d,"sx":90,"col":[[255,160,0],[0,0,0],[0,0,255]]}}`, fx))
		c.Advance(5 * time.Second) // past the fade in
		lit := false
		for _, sx := range []int{250, 10, 128} {
			before := frame()
			lit = lit || slices.ContainsFunc(before, func(c color.Color) bool { return c.R > 0.1 })
			f.post(fmt.Sprintf(`{"seg":{"id":0,"sx":%d}}`, sx))
			after := frame()
			for i := range before {
				if d := math.Abs(float64(before[i].R - after[i].R)); d > 1e-4 {
					t.Fatalf("fx %d: sx %d moved pixel %d from %+v to %+v", fx, sx, i, before[i], after[i])
				}
			}
			c.Advance(700 * time.Millisecond)
		}
		if !lit {
			t.Errorf("fx %d: nothing lit, so the test shows nothing", fx)
		}
		if l := f.layer("front", 0); len(l.Anchors) == 0 {
			t.Errorf("fx %d: the device's change of speed left no anchor: %+v", fx, l)
		}
	}
}
