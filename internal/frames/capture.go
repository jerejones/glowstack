// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package frames

import (
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/render"
)

// HouseCapture captures the house's own frames from the app's frame loop:
// what the outputs are sent, after the dimmers. It captures at most FPS
// frames a second, and only while someone wants them, so a house nobody
// is watching costs nothing. The live map and the new UI's socket each
// have one, with their own rule for who wants frames.
type HouseCapture struct {
	app     *app.App
	period  time.Duration
	wanted  func() bool
	publish func(*Frame)
	last    time.Time // frame goroutine only
}

// CaptureHouse starts capturing a's house frames, at most fps a second,
// while wanted reports true. Each frame is passed to publish on the frame
// loop's goroutine, so publish must be quick and must not change the frame.
func CaptureHouse(a *app.App, fps float64, wanted func() bool, publish func(*Frame)) *HouseCapture {
	c := &HouseCapture{app: a, period: time.Duration(float64(time.Second) / fps), wanted: wanted, publish: publish}
	a.OnFrame(c.onFrame)
	return c
}

func (c *HouseCapture) onFrame(f clock.Frame, buf *render.Buffer) {
	if !c.wanted() {
		return
	}
	// A frame loop faster than fps sends every other frame or so; allow an
	// eighth of a period's jitter so a 40 fps loop gives a steady 20.
	if d := f.Time.Sub(c.last); d >= 0 && d < c.period-c.period/8 {
		return
	}
	c.last = f.Time
	o := c.app.Observed()
	c.publish(Capture(f, o.View, buf, o.Compositor, false))
}
