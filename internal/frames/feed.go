// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package frames

import (
	"sync"
	"time"
)

// Feed holds the newest frame of each of its streams ("house", a
// preview, a session's try-on) and wakes the viewers' writers when one is
// published. The streams share one frame number, so a viewer that
// switches streams always sees a new number. Viewers never queue frames:
// each takes the newest when it is ready for one.
type Feed struct {
	mu     sync.Mutex
	seq    uint32
	latest map[string]*Frame
	ready  chan struct{} // closed and replaced when a frame is published
}

// NewFeed returns an empty feed.
func NewFeed() *Feed {
	return &Feed{latest: map[string]*Frame{}, ready: make(chan struct{})}
}

// Publish numbers fr and makes it the newest frame of stream, drops the
// newest frame of each stream in drop (a preview that has ended, say), and
// wakes the writers. fr must not be changed afterwards.
func (f *Feed) Publish(stream string, fr *Frame, drop ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.seq++
	fr.Seq = f.seq
	f.latest[stream] = fr
	for _, d := range drop {
		delete(f.latest, d)
	}
	close(f.ready)
	f.ready = make(chan struct{})
}

// Drop forgets the newest frame of each stream (a try-on no longer drawn),
// so a viewer of it falls back to the next stream it names.
func (f *Feed) Drop(streams ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, s := range streams {
		delete(f.latest, s)
	}
}

// Latest returns the newest frame of the first of streams that has one
// (nil if none has), and a channel closed when any stream publishes next.
func (f *Feed) Latest(streams ...string) (*Frame, <-chan struct{}) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, s := range streams {
		if fr := f.latest[s]; fr != nil {
			return fr, f.ready
		}
	}
	return nil, f.ready
}

// Pacer decides when one viewer gets its next frame: the newest frame,
// once it is new to the viewer and the viewer's interval since the last
// one has passed. A slow viewer skips frames instead of queueing them.
type Pacer struct {
	last uint32    // the number of the last frame sent
	next time.Time // the earliest the next one may go
}

// Due reports whether fr should be sent now. When fr is new to the viewer
// but early, wait is how long until it is due; when it is not new (or nil),
// both are zero and the viewer waits for the feed.
func (p *Pacer) Due(fr *Frame, now time.Time) (send bool, wait time.Duration) {
	if fr == nil || fr.Seq == p.last {
		return false, 0
	}
	if now.Before(p.next) {
		return false, p.next.Sub(now)
	}
	return true, 0
}

// Sent records that fr went at now, to a viewer that wants fps frames a
// second.
func (p *Pacer) Sent(fr *Frame, now time.Time, fps float64) {
	p.last = fr.Seq
	p.next = now.Add(time.Duration(float64(time.Second)/fps) - time.Millisecond)
}

// Resend makes the current frame new again, for a viewer whose
// subscription changed shape.
func (p *Pacer) Resend() { p.last = 0 }
