// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package ddp

import (
	"errors"
	"fmt"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/output"
)

// Defaults for Options.
const (
	// DefaultPacketGap spaces the packets of one frame a little, so a
	// controller's small UDP receive queue isn't flooded by a burst.
	DefaultPacketGap = 100 * time.Microsecond
	// DefaultWriteTimeout bounds one packet write.
	DefaultWriteTimeout = 20 * time.Millisecond
	// redialEvery limits how often a failed address lookup is retried.
	redialEvery = 5 * time.Second
)

// Target is one controller to send to.
type Target struct {
	ID     string  // controller id; frames are matched by output.Frame.ID
	Addr   string  // host:port
	MaxFPS float64 // 0 = no cap
}

// Options tunes a Sink. The zero value uses the defaults.
type Options struct {
	PacketGap    time.Duration // < 0 for none
	WriteTimeout time.Duration
	// Clock times each controller's MaxFPS gap between frames: its Now
	// and its timers. The system's when nil; a test's manual clock lets
	// it check the gap without waiting.
	Clock clock.Source
	// Dial opens a controller's connection; net.Dial when nil. A test
	// gives a connection whose writes it decides.
	Dial func(network, addr string) (net.Conn, error)
}

// Stats counts one controller's traffic.
type Stats struct {
	ID        string
	Addr      string
	Frames    uint64 // frames sent
	Packets   uint64
	Bytes     uint64 // data bytes, without headers
	Errors    uint64 // failed lookups and writes
	Coalesced uint64 // frames replaced by a newer one before they were sent
	// Late are sends that took longer than this controller's frame period:
	// the gap its MaxFPS asks between frames, or, with no cap, the time
	// between the two frames it was last given. The controller was fed
	// slower than it can take frames (FX3a, WS2). A frame that merely
	// arrives while another is going out is not late: it is the next one,
	// sent at the controller's own rate, as on any healthy system (WP16
	// counted those, a tenth to two fifths of every frame sent).
	Late      uint64
	LastError string
	ErrorAt   time.Time
}

// Sink sends each controller's frames over UDP from its own goroutine.
// Send only copies the frame and wakes that goroutine, so a slow or
// unreachable controller never holds up rendering or the others. If a
// controller's goroutine is still busy, the newest frame replaces the
// waiting one. Frames for controllers that aren't targets are dropped,
// which is how a subset of controllers is selected.
type Sink struct {
	workers map[string]*worker
	order   []*worker
	stop    chan struct{}
	wg      sync.WaitGroup
	once    sync.Once

	// Taking, when set (tests), is called by a controller's sender each
	// time it wakes, once its MaxFPS gap has passed and just before it
	// takes the waiting frame, with the controller's id. A test holds a
	// sender there, as a busy or unreachable controller would, to send
	// frames while it is held and see them coalesce. Set it before the
	// first Send.
	Taking atomic.Pointer[func(id string)]
	// Sending, when set (tests), is called by a controller's sender with
	// the controller's id after it has taken a frame and before it sends
	// it, so a test can hand it the next frame while one is going out.
	Sending atomic.Pointer[func(id string)]
	// Sent, when set (tests), is called by a controller's sender after
	// each frame it took, with the controller's id and whether every
	// packet of it was written. A frame that was not (a write past its
	// deadline, a failed dial) is gone: the sender does not try it again,
	// and only a later frame reaches the controller.
	// It is called once the frame's send is also counted (Stats.Late
	// included), so a test that moves the sender's clock there knows the
	// send's time is read (FX3a review 1, M1).
	Sent atomic.Pointer[func(id string, ok bool)]
}

// New starts a sender per target.
func New(targets []Target, opts Options) *Sink {
	if opts.PacketGap == 0 {
		opts.PacketGap = DefaultPacketGap
	}
	if opts.WriteTimeout <= 0 {
		opts.WriteTimeout = DefaultWriteTimeout
	}
	c := opts.Clock
	if c == nil {
		c = clock.Real{}
	}
	s := &Sink{workers: map[string]*worker{}, stop: make(chan struct{})}
	for _, t := range targets {
		w := &worker{t: t, opts: opts, wake: make(chan struct{}, 1), stop: s.stop,
			now: c.Now, timers: clock.TimersOf(c), taking: &s.Taking, sending: &s.Sending, sent: &s.Sent}
		w.stats.ID, w.stats.Addr = t.ID, t.Addr
		if t.MaxFPS > 0 {
			w.minGap = time.Duration(float64(time.Second) / t.MaxFPS)
		}
		s.workers[t.ID] = w
		s.order = append(s.order, w)
		s.wg.Go(w.run)
	}
	return s
}

// Send implements output.Sink. It never blocks on the network. It returns
// the latest send error for f's controller, once, if there's been one
// since the last Send.
func (s *Sink) Send(f *output.Frame) error {
	w := s.workers[f.ID]
	if w == nil {
		return nil
	}
	w.mu.Lock()
	if w.pending {
		w.stats.Coalesced++
	}
	if now := w.now(); !w.given.IsZero() {
		w.period = now.Sub(w.given)
		w.given = now
	} else {
		w.given = now
	}
	w.next = append(w.next[:0], f.Data...)
	w.channels = f.Channels
	w.pending = true
	err := w.unreported
	w.unreported = nil
	w.mu.Unlock()
	select {
	case w.wake <- struct{}{}:
	default:
	}
	if err != nil {
		return fmt.Errorf("controller %s: %w", f.ID, err)
	}
	return nil
}

// Stats returns a snapshot per target, in target order.
func (s *Sink) Stats() []Stats {
	out := make([]Stats, len(s.order))
	for i, w := range s.order {
		w.mu.Lock()
		out[i] = w.stats
		w.mu.Unlock()
	}
	return out
}

// Close implements output.Sink: it stops the senders (a frame being sent
// is finished) and closes their sockets.
func (s *Sink) Close() error {
	s.once.Do(func() { close(s.stop) })
	s.wg.Wait()
	var errs []error
	for _, w := range s.order {
		if w.conn != nil {
			errs = append(errs, w.conn.Close())
		}
	}
	return errors.Join(errs...)
}

type worker struct {
	t      Target
	opts   Options
	minGap time.Duration
	wake   chan struct{}
	stop   chan struct{}
	// now and timers are Options.Clock's, for the MaxFPS gap.
	now     func() time.Time
	timers  clock.Timers
	taking  *atomic.Pointer[func(id string)]
	sending *atomic.Pointer[func(id string)]
	sent    *atomic.Pointer[func(id string, ok bool)]

	mu         sync.Mutex
	next       []byte // waiting frame
	channels   int
	pending    bool
	given      time.Time     // when Send last gave a frame
	period     time.Duration // the time between the last two frames given
	unreported error
	stats      Stats

	// Owned by run.
	conn     net.Conn
	lastDial time.Time
	cur      []byte
	pkt      []byte
	seq      byte
}

func (w *worker) run() {
	var last time.Time
	for {
		select {
		case <-w.stop:
			return
		case <-w.wake:
		}
		if w.minGap > 0 {
			if d := w.minGap - w.now().Sub(last); d > 0 {
				gap := make(chan struct{})
				t := w.timers.AfterFunc(d, func() { close(gap) })
				select {
				case <-w.stop:
					t.Stop()
					return
				case <-gap:
				}
			}
		}
		if f := w.taking.Load(); f != nil {
			(*f)(w.t.ID)
		}
		w.mu.Lock()
		if !w.pending {
			w.mu.Unlock()
			continue
		}
		w.cur, w.next = w.next, w.cur
		ch := w.channels
		w.pending = false
		w.mu.Unlock()
		last = w.now()
		if f := w.sending.Load(); f != nil {
			(*f)(w.t.ID)
		}
		ok := w.send(w.cur, ch)
		// Late when the send outlasted the controller's frame period (Stats.Late); counted only, nothing sent changes.
		took := w.now().Sub(last)
		w.mu.Lock()
		period := w.minGap
		if period == 0 {
			period = w.period
		}
		if period > 0 && took > period {
			w.stats.Late++
		}
		w.mu.Unlock()
		// After the count (FX3a review 1, M1): a test held here has the send's time read.
		if f := w.sent.Load(); f != nil {
			(*f)(w.t.ID, ok)
		}
	}
}

// send writes one frame's packets, and reports whether all of them were
// written.
func (w *worker) send(frame []byte, channels int) bool {
	if w.conn == nil {
		if time.Since(w.lastDial) < redialEvery && !w.lastDial.IsZero() {
			return false
		}
		w.lastDial = time.Now()
		dial := w.opts.Dial
		if dial == nil {
			dial = net.Dial
		}
		c, err := dial("udp", w.t.Addr)
		if err != nil {
			w.fail(err)
			return false
		}
		w.conn = c
	}
	w.seq = NextSeq(w.seq)
	var packets, bytes uint64
	first := true
	err := Packets(frame, channels, w.seq, w.pkt, func(pkt []byte) error {
		if !first && w.opts.PacketGap > 0 {
			time.Sleep(w.opts.PacketGap)
		}
		first = false
		w.pkt = pkt
		_ = w.conn.SetWriteDeadline(time.Now().Add(w.opts.WriteTimeout))
		if _, err := w.conn.Write(pkt); err != nil {
			return err
		}
		packets++
		bytes += uint64(len(pkt) - HeaderLen)
		return nil
	})
	w.mu.Lock()
	w.stats.Packets += packets
	w.stats.Bytes += bytes
	if err == nil {
		w.stats.Frames++
	}
	w.mu.Unlock()
	if err != nil {
		w.fail(err)
	}
	return err == nil
}

func (w *worker) fail(err error) {
	w.mu.Lock()
	w.stats.Errors++
	w.stats.LastError, w.stats.ErrorAt = err.Error(), time.Now()
	w.unreported = err
	w.mu.Unlock()
}
