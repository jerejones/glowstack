// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/frames"
)

// streamHouse is the feed's one stream until try-ons have their own
// (slice F5b): a screen that asks for "mine" gets the house's frames, not
// marked as its own.
const streamHouse = "house"

// feed is the house's frames for the screens: captured from the frame
// loop only while some socket wants frames.
type feed struct {
	frames   *frames.Feed
	watchers atomic.Int32 // sockets subscribed at more than 0 fps
}

func newFeed(a *app.App) *feed {
	f := &feed{frames: frames.NewFeed()}
	frames.CaptureHouse(a, frameFPS, func() bool { return f.watchers.Load() > 0 },
		func(fr *frames.Frame) { f.frames.Publish(streamHouse, fr) })
	return f
}

// wantChange counts a socket whose frame rate went from old to now.
func (f *feed) wantChange(old, now float64) {
	switch {
	case old <= 0 && now > 0:
		f.watchers.Add(1)
	case old > 0 && now <= 0:
		f.watchers.Add(-1)
	}
}

// latest is the newest house frame and a channel closed at the next.
func (f *feed) latest() (*frames.Frame, <-chan struct{}) { return f.frames.Latest(streamHouse) }
