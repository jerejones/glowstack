// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"sync/atomic"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/frames"
)

// streamHouse is the house's stream. A screen's own frames are another
// (tryStream, tryfeed.go); one that asks for "mine" with nothing of its
// own drawn gets the house's, not marked as its own.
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

// latest is the newest frame of the first of streams that has one, and a
// channel closed at the next frame of any stream.
func (f *feed) latest(streams ...string) (*frames.Frame, <-chan struct{}) {
	return f.frames.Latest(streams...)
}
