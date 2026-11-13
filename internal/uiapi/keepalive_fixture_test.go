// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jerejones/glowstack/internal/clock"
)

// countingTimers counts the keep-alive tickers armed on a manual clock.
type countingTimers struct {
	*clock.Manual
	pings atomic.Int32
}

func (c *countingTimers) Every(d time.Duration) clock.Every {
	if d == pingEvery {
		c.pings.Add(1)
	}
	return c.Manual.Every(d)
}

// A manual rig's sockets run no keep-alive on the clock the test moves
// in steps, unless the test asks for one (WP19 review 2, M3): a step
// past a ping's deadline would otherwise end a socket whose pong is still
// on the network, and a test of something else fail on correct code
// (TestAFailedSaveNeverReachesTheLights and TestFrames did). A test that
// asks for it gets it.
func TestAManualRigsSocketsHaveNoKeepAliveUnlessAsked(t *testing.T) {
	t.Parallel()
	for _, asked := range []bool{false, true} {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		r := newRig(t, rigOptions{manual: true, clock: clk, keepAlive: asked})
		ct := &countingTimers{Manual: clk}
		r.uiOf().timers = ct
		r.screen("A")
		want := int32(0)
		if asked {
			want = 1
		}
		if n := ct.pings.Load(); n != want {
			t.Errorf("keep-alive asked for %v: %d keep-alive tickers armed, want %d", asked, n, want)
		}
	}
}

// stoppingTimers hands out the keep-alive tickers on a manual clock and
// says when each is armed and when each is stopped.
type stoppingTimers struct {
	*clock.Manual
	armed   chan struct{}
	stopped chan struct{}
}

type stoppingEvery struct {
	clock.Every
	stopped chan struct{}
	once    sync.Once
}

func (e *stoppingEvery) Stop() {
	e.Every.Stop()
	e.once.Do(func() { e.stopped <- struct{}{} })
}

func (s *stoppingTimers) Every(d time.Duration) clock.Every {
	e := s.Manual.Every(d)
	if d != pingEvery {
		return e
	}
	s.armed <- struct{}{}
	return &stoppingEvery{Every: e, stopped: s.stopped}
}

// within waits for ch, or fails the test with what.
func within[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(5 * time.Second):
		t.Fatalf("%s: never", what)
	}
	var zero T
	return zero
}

// The socket's keep-alive, on the clock the test moves (asked for with
// rigOptions.keepAlive; WP19 review 3, S1). Each tick sends a ping: a
// peer that answers keeps its socket, and its ticker stops when the
// socket closes; a peer that never answers is closed once the ping's
// deadline passes, and its ticker stops. Every step waits on the
// keep-alive saying what it did (hooks.pinging, hooks.pinged), never on
// time: the clock is moved only once the ping it would expire is sent.
func TestTheKeepAliveClosesOnlyASocketThatDoesntAnswer(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk, keepAlive: true})
	u := r.uiOf()
	st := &stoppingTimers{Manual: clk, armed: make(chan struct{}, 2), stopped: make(chan struct{}, 2)}
	u.timers = st
	pinging, pinged := make(chan struct{}, 4), make(chan error, 4)
	hp := func() { pinging <- struct{}{} }
	hd := func(err error) { pinged <- err }
	u.hooks.pinging.Store(&hp)
	u.hooks.pinged.Store(&hd)

	// A screen that answers: its client reads, and so answers pings.
	a := r.screen("A")
	within(t, st.armed, "A's keep-alive armed")
	clk.Advance(pingEvery)
	within(t, pinging, "A pinged")
	if err := within(t, pinged, "A's ping answered"); err != nil {
		t.Fatalf("A's ping wasn't answered: %v", err)
	}
	clk.Advance(pingWait) // past the deadline the answered ping had
	a.do("undo", "", nil) // the socket still carries commands (its stamp is a ping of its own)
	if err := a.c.isClosed(); err != nil {
		t.Fatalf("A's socket closed though it answered: %v", err)
	}
	a.c.cancel()
	within(t, st.stopped, "A's keep-alive ticker stopped when its socket closed")
	// A's keep-alive is done (its ticker is stopped as it returns): what
	// it said of a further tick is A's, and is let go.
	for len(pinging) > 0 {
		<-pinging
	}
	for len(pinged) > 0 {
		<-pinged // a ping in flight as A closed ends with an error, rightly
	}

	// A peer that never answers: it never reads, so it never sends a pong.
	s := r.session(SessionRequest{Device: "phone", Name: "Silent"})
	ws, _, err := websocket.Dial(context.Background(), strings.Replace(r.url, "http", "ws", 1)+APIPath+"ws?session="+s.Session, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.CloseNow() })
	within(t, st.armed, "the silent socket's keep-alive armed")
	clk.Advance(pingEvery)
	within(t, pinging, "the silent socket pinged")
	clk.Advance(pingWait) // its deadline passes with no pong
	if err := within(t, pinged, "the silent socket's ping ended"); err == nil {
		t.Fatal("a ping nobody answered came back answered")
	}
	within(t, st.stopped, "the silent socket's keep-alive ticker stopped when it was closed")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// What the server sent before closing it is read, then its end.
	for {
		_, _, err := ws.Read(ctx)
		if err == nil {
			continue
		}
		if errors.Is(err, context.DeadlineExceeded) {
			t.Fatal("the silent socket wasn't closed by the server")
		}
		break
	}
}
