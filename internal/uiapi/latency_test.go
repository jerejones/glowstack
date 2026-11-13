// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/binary"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/frames"
)

// A look put on shows in the first or second frame a screen gets that was
// made once it was on (slice F4b: "a push shows within two frames"). The
// house moves, so frames flow; the porch, dark, is given a solid color with
// no fade; each frame carries its time, the server's clock, as the look's
// created time does. That the page draws a frame as it arrives is
// api/feed.test.ts's.
func TestAPushShowsInTheNextFrameOrTheOneAfter(t *testing.T) {
	r := newRig(t, rigOptions{})
	r.clear()
	r.pushLook("shed", "glitter", nil)
	c := r.dial(r.session(SessionRequest{}).Session)
	c.first()
	watchAll(c, frameFPS)
	c.until(5*time.Second, "frames flowing", func() bool { return len(c.frames) >= 10 })

	porch, _ := r.a.Layout.Area("porch")
	p := int(porch.Pixels[len(porch.Pixels)/2])
	at := func(m []byte) []byte { o := frames.HeaderSize + 3*p; return m[o : o+3] }
	// Orange by hue, not by level: the power limit may hold the lights back.
	lit := func(m []byte) bool { px := at(m); return px[0] > 60 && px[1] > px[0]/4 && px[2] < px[0]/4 }
	stamp := func(m []byte) float64 { return math.Float64frombits(binary.LittleEndian.Uint64(m[8:16])) }

	c.mu.Lock()
	before := len(c.frames)
	dark := !slices.ContainsFunc(c.frames, func(f received[[]byte]) bool { return lit(f.msg) })
	c.mu.Unlock()
	if !dark {
		t.Fatal("the porch shows orange before the push")
	}
	id := r.pushLook("porch", "solid", map[string]any{"color": "#ff8000"})
	created := clock.Seconds(r.layer(id).Created)
	c.until(5*time.Second, "the porch lit", func() bool { return lit(c.frames[len(c.frames)-1].msg) })

	c.mu.Lock()
	var since [][]byte
	for _, f := range c.frames[before:] {
		if stamp(f.msg) >= created {
			since = append(since, f.msg)
		}
	}
	c.mu.Unlock()
	first := slices.IndexFunc(since, lit)
	if first < 0 || first > 1 {
		t.Errorf("lit in frame %d of those made once the look was on (want the first or second); %d frames since", first+1, len(since))
	}
}
