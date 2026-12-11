// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package ddp_test

import (
	"bytes"
	"context"
	"encoding/hex"
	"fmt"
	"math/rand/v2"
	"net"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/output/ddp"
)

func collect(t *testing.T, frame []byte, channels int, seq byte) [][]byte {
	t.Helper()
	var pkts [][]byte
	err := ddp.Packets(frame, channels, seq, nil, func(p []byte) error {
		pkts = append(pkts, bytes.Clone(p))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return pkts
}

func TestPacketGolden(t *testing.T) {
	// Two RGB pixels in one packet: version 1 + push, seq 3, RGB type,
	// display id 1, offset 0, length 6.
	pkts := collect(t, []byte{1, 2, 3, 4, 5, 6}, 3, 3)
	if len(pkts) != 1 {
		t.Fatalf("%d packets", len(pkts))
	}
	if got, want := hex.EncodeToString(pkts[0]), "41030b0100000000000"+"6010203040506"; got != want {
		t.Errorf("rgb packet\n got %s\nwant %s", got, want)
	}

	// 361 RGBW pixels: 1440 bytes, then 4 with push at offset 1440.
	frame := make([]byte, 361*4)
	for i := range frame {
		frame[i] = byte(i)
	}
	pkts = collect(t, frame, 4, 15)
	if len(pkts) != 2 {
		t.Fatalf("%d packets", len(pkts))
	}
	if got, want := hex.EncodeToString(pkts[0][:10]), "400f1b01000000000"+"5a0"; got != want {
		t.Errorf("first header %s, want %s", got, want)
	}
	if len(pkts[0]) != 10+1440 || !bytes.Equal(pkts[0][10:], frame[:1440]) {
		t.Error("first packet data")
	}
	if got, want := hex.EncodeToString(pkts[1]), "410f1b01000005a00004"+hex.EncodeToString(frame[1440:]); got != want {
		t.Errorf("second packet\n got %s\nwant %s", got, want)
	}

	// 480 RGB pixels fit one packet exactly.
	if n := len(collect(t, make([]byte, 480*3), 3, 1)); n != 1 {
		t.Errorf("480 rgb px: %d packets", n)
	}
	if n := len(collect(t, nil, 3, 1)); n != 0 {
		t.Errorf("empty frame: %d packets", n)
	}
}

func TestParse(t *testing.T) {
	p := ddp.AppendPacket(nil, ddp.FlagVer1|ddp.FlagPush, 7, ddp.TypeRGBW, 8, []byte{9, 8, 7, 6})
	h, data, err := ddp.Parse(p)
	if err != nil || !h.Push() || h.Seq != 7 || h.Channels() != 4 || h.Offset != 8 || !bytes.Equal(data, []byte{9, 8, 7, 6}) {
		t.Errorf("%+v %v %v", h, data, err)
	}
	// Timecode: data starts 4 bytes later.
	tc := append(append([]byte{ddp.FlagVer1 | ddp.FlagTime, 1, ddp.TypeRGB, 1, 0, 0, 0, 0, 0, 3}, 0, 0, 0, 0), 1, 2, 3)
	if _, data, err := ddp.Parse(tc); err != nil || !bytes.Equal(data, []byte{1, 2, 3}) {
		t.Errorf("timecode: %v %v", data, err)
	}
	if _, _, err := ddp.Parse(p[:12]); err == nil {
		t.Error("truncated packet accepted")
	}
	if _, _, err := ddp.Parse(p[:5]); err != ddp.ErrShort {
		t.Error("short")
	}
	if ddp.NextSeq(15) != 1 || ddp.NextSeq(0) != 1 || ddp.NextSeq(4) != 5 {
		t.Error("seq")
	}
}

// fake starts a fake device on a free loopback port.
func fake(t *testing.T, ctx context.Context, cfg fakewled.Config) (*fakewled.Device, string) {
	t.Helper()
	d, err := fakewled.New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go d.ServeUDP(ctx, pc)
	return d, pc.LocalAddr().String()
}

// waitFor waits until d shows want. Before WLED has seen a push it shows
// every packet, so "a frame was shown" isn't enough.
func waitFor(t *testing.T, d *fakewled.Device, want []byte) fakewled.Stats {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		w := d.Shown()
		got, st := d.Frame()
		if bytes.Equal(got, want) {
			return st
		}
		select {
		case <-w:
		case <-time.After(time.Until(deadline)):
			t.Fatalf("%s: frame not shown (rejected %d)", d.Config().Name, st.Rejected)
		}
	}
}

// eventually polls get until it reports true, and returns what it got
// then. It fails the test if that takes 10 s.
func eventually[T any](t *testing.T, get func() (T, bool)) T {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		v, ok := get()
		if ok {
			return v
		}
		if time.Now().After(deadline) {
			t.Fatalf("still %+v after 10 s", v)
		}
		time.Sleep(time.Millisecond)
	}
}

func TestRoundTrip(t *testing.T) {
	ctx := t.Context()
	shed, shedAddr := fake(t, ctx, fakewled.Config{Name: "shed", Pixels: 1000, Channels: "rgbw"})
	yard, yardAddr := fake(t, ctx, fakewled.Config{Name: "yard", Pixels: 700, Channels: "rgb"})
	s := ddp.New([]ddp.Target{{ID: "shed", Addr: shedAddr}, {ID: "yard", Addr: yardAddr}}, ddp.Options{})
	defer s.Close()

	rng := rand.New(rand.NewPCG(1, 2))
	for range 5 {
		frames := []output.Frame{
			{ID: "shed", Channels: 4, Data: make([]byte, 1000*4)},
			{ID: "yard", Channels: 3, Data: make([]byte, 700*3)},
			{ID: "porch", Channels: 3, Data: make([]byte, 30)}, // not a target: dropped
		}
		for k := range frames {
			for j := range frames[k].Data {
				frames[k].Data[j] = byte(rng.Uint32())
			}
			if err := s.Send(&frames[k]); err != nil {
				t.Fatal(err)
			}
		}
		for k, d := range []*fakewled.Device{shed, yard} {
			if st := waitFor(t, d, frames[k].Data); st.Rejected != 0 {
				t.Errorf("%s rejected %d packets", frames[k].ID, st.Rejected)
			}
		}
	}
	// The device shows a frame once its last packet has arrived, which
	// can be before the sender has counted it. Close waits for the senders
	// to finish what they're sending, so the counts are final.
	s.Close()
	st := s.Stats()
	if st[0].Frames != 5 || st[0].Packets != 15 || st[0].Bytes != 5*4000 || st[0].Errors != 0 {
		t.Errorf("shed stats %+v", st[0])
	}
	if st[1].Packets != 10 {
		t.Errorf("yard stats %+v", st[1])
	}
}

func TestSequenceSkipAcceptsManyPackets(t *testing.T) {
	// With WLED's out-of-sequence check on, frames of many packets must
	// still all be accepted.
	ctx := t.Context()
	live := fakewled.GoodLive
	live.SkipOutOfSeq = true
	d, addr := fake(t, ctx, fakewled.Config{Name: "big", Pixels: 3000, Channels: "rgbw", Live: &live})
	s := ddp.New([]ddp.Target{{ID: "big", Addr: addr}}, ddp.Options{})
	defer s.Close()
	for i := range 20 {
		f := output.Frame{ID: "big", Channels: 4, Data: bytes.Repeat([]byte{byte(i)}, 3000*4)}
		s.Send(&f)
		waitFor(t, d, f.Data)
	}
}

// holder holds controllers' senders (Sink.Taking) the first time each
// is about to take a frame, until free.
type holder struct {
	held    map[string]chan struct{} // closed once that sender is held
	release chan struct{}
	once    sync.Once
}

// hold holds the senders of ids on s. The test's cleanup frees them, so
// a sink closed by a cleanup registered before is not left waiting.
func hold(t *testing.T, s *ddp.Sink, ids ...string) *holder {
	h := &holder{held: map[string]chan struct{}{}, release: make(chan struct{})}
	for _, id := range ids {
		h.held[id] = make(chan struct{})
	}
	var mu sync.Mutex
	taken := map[string]bool{}
	f := func(id string) {
		mu.Lock()
		c, ok := h.held[id]
		first := !taken[id]
		taken[id] = true
		mu.Unlock()
		if ok && first {
			close(c)
			<-h.release
		}
	}
	s.Taking.Store(&f)
	t.Cleanup(h.free)
	return h
}

func (h *holder) free() { h.once.Do(func() { close(h.release) }) }

// sendAll sends fs in turn and reports how many Sends returned an error.
// It fails the test if they have not all returned within 10 s: with a
// sender held, a Send that waits for it never would.
func sendAll(t *testing.T, s *ddp.Sink, fs []output.Frame) (errs int) {
	t.Helper()
	done := make(chan int, 1)
	go func() {
		n := 0
		for i := range fs {
			if s.Send(&fs[i]) != nil {
				n++
			}
		}
		done <- n
	}()
	select {
	case n := <-done:
		return n
	case <-time.After(10 * time.Second):
		t.Fatalf("%d Sends had not returned after 10 s, their sender held", len(fs))
		return 0
	}
}

// solid is a frame for id of n RGB pixels, every byte v.
func solid(id string, n int, v byte) output.Frame {
	return output.Frame{ID: id, Channels: 3, Data: bytes.Repeat([]byte{v}, 3*n)}
}

// TestCoalescing: while a controller's sender is busy (held, here, as it
// is about to take the first frame), Send returns at once, and each frame
// replaces the one waiting; once free, the sender sends the newest.
func TestCoalescing(t *testing.T) {
	ctx := t.Context()
	d, addr := fake(t, ctx, fakewled.Config{Name: "slow", Pixels: 10})
	s := ddp.New([]ddp.Target{{ID: "slow", Addr: addr}}, ddp.Options{})
	t.Cleanup(func() { _ = s.Close() })
	h := hold(t, s, "slow")
	var fs []output.Frame
	for i := range 50 {
		fs = append(fs, solid("slow", 10, byte(i)))
	}
	sendAll(t, s, fs[:1])
	<-h.held["slow"]
	sendAll(t, s, fs[1:])
	h.free()
	waitFor(t, d, fs[49].Data)
	s.Close() // the last frame is counted once its sender has finished
	if st := s.Stats()[0]; st.Frames != 1 || st.Coalesced != 49 {
		t.Errorf("50 frames sent while the sender was held: want 1 sent and 49 coalesced, got %+v", st)
	}
}

// TestMaxFPS: at max_fps 20, a frame sent less than 50 ms after the last
// waits out the rest of the gap; one sent after it goes at once. It runs
// in a synctest bubble on a scripted connection, so the gap is the
// bubble's fake time.
func TestMaxFPS(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		conn := &scriptedConn{}
		dial := func(string, string) (net.Conn, error) { return conn, nil }
		const gap = 50 * time.Millisecond
		s := ddp.New([]ddp.Target{{ID: "slow", Addr: "192.0.2.1:4048", MaxFPS: 20}}, ddp.Options{Dial: dial})
		defer s.Close()
		written := func() int {
			synctest.Wait()
			conn.mu.Lock()
			defer conn.mu.Unlock()
			return len(conn.pkts)
		}
		first := solid("slow", 10, 1)
		s.Send(&first)
		if n := written(); n != 1 {
			t.Fatalf("first frame: %d packets written, want 1", n)
		}
		next := solid("slow", 10, 2)
		s.Send(&next)
		if n := written(); n != 1 {
			t.Fatal("the next frame was sent without waiting for the gap")
		}
		time.Sleep(gap - time.Nanosecond)
		if n := written(); n != 1 {
			t.Fatalf("the gap ended before %v", gap)
		}
		time.Sleep(time.Nanosecond)
		if n := written(); n != 2 {
			t.Fatalf("the gap passed: %d packets written, want 2", n)
		}
		time.Sleep(gap)
		last := solid("slow", 10, 3)
		s.Send(&last)
		if n := written(); n != 3 {
			t.Fatalf("a frame sent after the gap waited: %d packets written, want 3", n)
		}
	})
}

func TestUnreachableDoesNotBlock(t *testing.T) {
	// A loopback port nobody listens on: writes fail with "connection
	// refused" (or silently); and an address that cannot be looked up.
	// While their senders are held, as a write or a lookup that takes
	// its time holds them, Send returns at once. Once they run, the bad
	// address's error is counted and reported by the next Send.
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := pc.LocalAddr().String()
	pc.Close()
	s := ddp.New([]ddp.Target{{ID: "gone", Addr: addr}, {ID: "bad", Addr: "not a host:port:x"}}, ddp.Options{})
	t.Cleanup(func() { _ = s.Close() })
	h := hold(t, s, "gone", "bad")
	sendAll(t, s, []output.Frame{solid("gone", 1000, 0), solid("bad", 1000, 0)})
	<-h.held["gone"]
	<-h.held["bad"]
	var fs []output.Frame
	for i := range 100 {
		fs = append(fs, solid("gone", 1000, byte(i)), solid("bad", 1000, byte(i)))
	}
	if n := sendAll(t, s, fs); n != 0 {
		t.Errorf("%d Sends reported an error before any was sent", n)
	}
	h.free()
	st := eventually(t, func() (ddp.Stats, bool) { st := s.Stats()[1]; return st, st.Errors > 0 })
	if !strings.Contains(st.LastError, "address") {
		t.Errorf("bad address not counted: %+v", st)
	}
	if f := solid("bad", 1000, 0); s.Send(&f) == nil { // the error is reported by the next Send
		t.Error("Send did not report the error")
	}
}

// TestLateFrames: a controller's late frames are sends that
// outlasted its frame period (its MaxFPS gap here, 25 ms). On the sender's
// manual clock, the first frame's send is where the test acts (Sending):
// the next frame is given during it, and the clock is moved by how long
// the send "takes". A frame that arrives during a send that takes 2 ms is
// the next frame, sent on time: none late. A
// send that takes 60 ms overran its period: one late. The sender is held
// once the first send is counted (Sent, which is called after the count)
// while the clock is moved past the gap, so nothing the test does lands
// inside a send it measures. Nothing waits on the clock: the test moves it.
func TestLateFrames(t *testing.T) {
	for _, tc := range []struct {
		name string
		took time.Duration
		late uint64
	}{{"a frame arriving during a quick send is on time", 2 * time.Millisecond, 0}, {"a send longer than the frame period is late", 60 * time.Millisecond, 1}} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			d, addr := fake(t, ctx, fakewled.Config{Name: "slow", Pixels: 10})
			clk := clock.NewManual(time.Unix(1_790_000_000, 0))
			s := ddp.New([]ddp.Target{{ID: "slow", Addr: addr, MaxFPS: 40}}, ddp.Options{Clock: clk})
			t.Cleanup(func() { _ = s.Close() })
			first, second := solid("slow", 10, 1), solid("slow", 10, 2)
			var once, sentOnce sync.Once
			f := func(id string) {
				once.Do(func() {
					s.Send(&second) // the next frame, given while the first is going out
					clk.Advance(tc.took)
				})
			}
			counted, moved := make(chan struct{}), make(chan struct{})
			g := func(id string, ok bool) {
				sentOnce.Do(func() {
					close(counted) // the first send's time is read and counted
					<-moved        // and the sender waits here while the clock moves
				})
			}
			s.Sending.Store(&f)
			s.Sent.Store(&g)
			sendAll(t, s, []output.Frame{first})
			select {
			case <-counted:
			case <-ctx.Done():
				t.Fatal("the first send was never counted")
			}
			waitFor(t, d, first.Data)          // sent, and the second not yet: the sender is held
			clk.Advance(30 * time.Millisecond) // past the controller's gap, so the second frame goes at once
			close(moved)
			waitFor(t, d, second.Data)
			s.Close() // every frame counted once its sender has finished
			st := s.Stats()[0]
			if st.Frames != 2 || st.Late != tc.late {
				t.Errorf("want 2 sent, %d late; got %+v", tc.late, st)
			}
		})
	}
}

// TestWhatASlowSendDoesNotCount: a slow send times
// the send alone, from its start. A worker held 150 ms after a frame was
// handed to it and before it takes it (Taking), or frames given 150 ms
// apart to an uncapped controller (the drawing slowed), are delays the
// controller sees, and no slow send: what Health says of none (that it
// does not mean no stutter) rests on this. Nothing waits on the clock.
func TestWhatASlowSendDoesNotCount(t *testing.T) {
	t.Run("a worker held before its send", func(t *testing.T) {
		ctx := t.Context()
		d, addr := fake(t, ctx, fakewled.Config{Name: "held", Pixels: 10})
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		s := ddp.New([]ddp.Target{{ID: "held", Addr: addr, MaxFPS: 40}}, ddp.Options{Clock: clk})
		t.Cleanup(func() { _ = s.Close() })
		var once sync.Once
		f := func(id string) { once.Do(func() { clk.Advance(150 * time.Millisecond) }) }
		s.Taking.Store(&f)
		fr := solid("held", 10, 1)
		sendAll(t, s, []output.Frame{fr})
		waitFor(t, d, fr.Data)
		s.Close()
		if st := s.Stats()[0]; st.Frames != 1 || st.Late != 0 {
			t.Errorf("want 1 sent, none slow; got %+v", st)
		}
	})
	t.Run("frames given slowly to an uncapped controller", func(t *testing.T) {
		ctx := t.Context()
		d, addr := fake(t, ctx, fakewled.Config{Name: "fed", Pixels: 10})
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		s := ddp.New([]ddp.Target{{ID: "fed", Addr: addr}}, ddp.Options{Clock: clk})
		t.Cleanup(func() { _ = s.Close() })
		for i := range 3 {
			fr := solid("fed", 10, byte(i+1))
			sendAll(t, s, []output.Frame{fr})
			waitFor(t, d, fr.Data)
			clk.Advance(150 * time.Millisecond)
		}
		s.Close()
		if st := s.Stats()[0]; st.Frames != 3 || st.Late != 0 {
			t.Errorf("want 3 sent, none slow; got %+v", st)
		}
	})
}

// scriptedConn is a controller's connection whose writes the test
// decides: it records each packet written, or fails each write with err.
// The sender uses only Write, SetWriteDeadline and Close.
type scriptedConn struct {
	net.Conn
	err  error
	mu   sync.Mutex
	pkts [][]byte
}

func (c *scriptedConn) Write(b []byte) (int, error) {
	if c.err != nil {
		return 0, c.err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.pkts = append(c.pkts, slices.Clone(b))
	return len(b), nil
}

func (c *scriptedConn) SetWriteDeadline(time.Time) error { return nil }
func (c *scriptedConn) Close() error                     { return nil }

// TestSentSaysWhetherAFrameWentOut: the sender reports each frame it took,
// and whether all of it was written. One that was not is gone: a test
// that waits for a controller to show every frame waits on this
// (T-hang). The writes are the test's (Options.Dial), so a write past its
// deadline is a chosen one, not one the machine's load decides; the bad
// address's dial is the real one, failing at once without a lookup.
func TestSentSaysWhetherAFrameWentOut(t *testing.T) {
	good, late := &scriptedConn{}, &scriptedConn{err: os.ErrDeadlineExceeded}
	conns := map[string]*scriptedConn{"192.0.2.1:4048": good, "192.0.2.2:4048": late}
	dial := func(network, addr string) (net.Conn, error) {
		if c, ok := conns[addr]; ok {
			return c, nil
		}
		return net.Dial(network, addr)
	}
	s := ddp.New([]ddp.Target{{ID: "good", Addr: "192.0.2.1:4048"}, {ID: "late", Addr: "192.0.2.2:4048"}, {ID: "bad", Addr: "127.0.0.1"}},
		ddp.Options{Dial: dial})
	t.Cleanup(func() { _ = s.Close() })
	got := make(chan string, 3)
	f := func(id string, ok bool) { got <- fmt.Sprintf("%s %v", id, ok) }
	s.Sent.Store(&f)
	frames := []output.Frame{solid("good", 10, 7), solid("late", 10, 7), solid("bad", 10, 7)}
	sendAll(t, s, frames)
	// A deadline for a stuck sender, not a measure of its speed.
	stuck := time.After(time.Minute)
	var seen []string
	for range frames {
		select {
		case r := <-got:
			seen = append(seen, r)
		case <-stuck:
			t.Fatalf("a minute on, the senders reported %v; stats %+v", seen, s.Stats())
		}
	}
	slices.Sort(seen)
	if want := []string{"bad false", "good true", "late false"}; !slices.Equal(seen, want) {
		t.Errorf("sent %v, want %v", seen, want)
	}
	// What the good target was written is the frame, whole.
	var data []byte
	for _, p := range good.pkts {
		_, d, err := ddp.Parse(p)
		if err != nil {
			t.Fatal(err)
		}
		data = append(data, d...)
	}
	if !bytes.Equal(data, frames[0].Data) {
		t.Errorf("good was written %x, want %x", data, frames[0].Data)
	}
	if st := s.Stats(); st[1].Errors != 1 || st[1].Frames != 0 || st[2].Errors != 1 {
		t.Errorf("stats %+v: want one error each for late and bad, and no frame counted for late", st)
	}
}
