// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package asynclog

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// heldHandler is a handler whose output is stalled: its first Handle waits
// until released. A second Handle while the first waits is a caller that
// would have waited for the output, and is said at once (second).
type heldHandler struct {
	slog.Handler
	mu      sync.Mutex
	active  int
	entered chan struct{}
	freed   chan struct{}
	second  chan struct{}
	once    sync.Once
}

func (h *heldHandler) Handle(ctx context.Context, r slog.Record) error {
	h.mu.Lock()
	h.active++
	n := h.active
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		h.active--
		h.mu.Unlock()
	}()
	if n > 1 {
		select {
		case h.second <- struct{}{}:
		default:
		}
	}
	h.once.Do(func() {
		close(h.entered)
		<-h.freed
	})
	return h.Handler.Handle(ctx, r)
}

// A writer held, a thousand lines logged: no caller waits, what didn't fit
// in the queue is dropped and counted, and once the writer is released the
// count is said, before the lines after it. (Plant: Handle calling the
// handler itself; the second line's caller then waits on the held output.)
func TestNoCallerWaitsForAStalledLog(t *testing.T) {
	var out bytes.Buffer
	text := slog.NewTextHandler(&out, nil)
	held := &heldHandler{Handler: text, entered: make(chan struct{}), freed: make(chan struct{}), second: make(chan struct{}, 1)}
	var release sync.Once
	free := func() { release.Do(func() { close(held.freed) }) }
	t.Cleanup(free)
	const room = 16
	h := New(held, room, io.Discard)
	t.Cleanup(func() { free(); h.Shutdown(clock.Real{}) })
	log := slog.New(h)

	go log.Info("first")
	<-held.entered // the output is held, on the first line
	logged := make(chan struct{})
	go func() {
		for i := range 1000 {
			log.Info("line", "n", i)
		}
		close(logged)
	}()
	select {
	case <-logged:
	case <-held.second:
		free()
		t.Fatal("a caller waited for the stalled output")
	}
	free()
	h.Flush() // the queue written out: the next line has room
	log.Info("after")
	h.Flush()
	m := regexp.MustCompile(`log lines were dropped: the log's queue was full" dropped=(\d+)`).FindStringSubmatch(out.String())
	if m == nil {
		t.Fatalf("the count of dropped lines was not said:\n%s", out.String())
	}
	if n, _ := strconv.Atoi(m[1]); n != 1000-room {
		t.Errorf("dropped %d, want %d", n, 1000-room)
	}
	if got := out.String(); !regexp.MustCompile(`(?s)msg=first.*dropped=\d+.*msg=line.*msg=after`).MatchString(got) {
		t.Errorf("the count is not said once the writer writes again, before the next line:\n%s", got)
	}
}

// gate is an output a test holds: the first line written through it waits
// until released, and entered says it has come.
type gate struct {
	slog.Handler
	entered, freed chan struct{}
	in, out        sync.Once
}

func newGate(h slog.Handler) *gate {
	return &gate{Handler: h, entered: make(chan struct{}), freed: make(chan struct{})}
}

func (g *gate) Handle(ctx context.Context, r slog.Record) error {
	g.in.Do(func() {
		close(g.entered)
		<-g.freed
	})
	return g.Handler.Handle(ctx, r)
}

func (g *gate) free() { g.out.Do(func() { close(g.freed) }) }

// heldWriter is an output whose first write waits until released.
type heldWriter struct {
	entered, freed chan struct{}
	in, out        sync.Once
	buf            bytes.Buffer
}

func newHeldWriter() *heldWriter {
	return &heldWriter{entered: make(chan struct{}), freed: make(chan struct{})}
}

func (w *heldWriter) Write(p []byte) (int, error) {
	w.in.Do(func() {
		close(w.entered)
		<-w.freed
	})
	return w.buf.Write(p)
}

func (w *heldWriter) free() { w.out.Do(func() { close(w.freed) }) }

// returned waits for done, failing the test if it never comes: a
// watchdog for a test that would otherwise hang on a defect, not a sleep
// that a pass depends on.
func returned(t *testing.T, done <-chan struct{}, what string) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatalf("%s did not return", what)
	}
}

// The line that explains a failed run is written though the queue is full
// when it is logged: kept aside, it comes after everything queued, once
// the output takes lines again (K1 review 2, M2). (Plant: Last as an
// ordinary line; it is dropped.)
func TestTheLastLineIsWrittenWithTheQueueFull(t *testing.T) {
	var out bytes.Buffer
	g := newGate(slog.NewTextHandler(&out, nil))
	t.Cleanup(g.free)
	h := New(g, 1, io.Discard)
	log := slog.New(h)
	log.Info("hold")
	<-g.entered
	log.Info("queued")
	log.Info("dropped")
	h.Last("stopped", "err", "fatal explains crash")
	g.free()
	mc := clock.NewManual(time.Unix(0, 0))
	done := make(chan struct{})
	go func() { h.Shutdown(mc); close(done) }()
	returned(t, done, "Shutdown")
	got := out.String()
	if !strings.Contains(got, "fatal explains crash") {
		t.Fatalf("the last line was lost:\n%s", got)
	}
	if i, j := strings.Index(got, "msg=queued"), strings.Index(got, "fatal explains crash"); j < i {
		t.Errorf("the last line is not last:\n%s", got)
	}
}

// With the output stalled, Shutdown returns at its bound, having tried
// the last line straight to the fallback output: written there when that
// takes it; and with the fallback stalled too, it returns DirectBound
// later all the same (K1 review 2, M2). (Plant: Shutdown waiting for the
// writer without a bound.)
func TestShutdownReturnsAtItsBoundWithTheOutputStalled(t *testing.T) {
	for _, stalledFallback := range []bool{false, true} {
		g := newGate(slog.NewTextHandler(io.Discard, nil))
		fallback := newHeldWriter()
		if !stalledFallback {
			fallback.free()
		}
		t.Cleanup(func() { g.free(); fallback.free() })
		h := New(g, 4, fallback)
		slog.New(h).Info("hold")
		<-g.entered
		h.Last("stopped", "err", "fatal explains crash")
		mc := clock.NewManual(time.Unix(0, 0))
		timers := armed{mc, make(chan struct{}, 2)}
		done := make(chan struct{})
		go func() { h.Shutdown(timers); close(done) }()
		returned(t, timers.c, "Shutdown, to arm its bound,")
		mc.Advance(ShutdownBound)
		if stalledFallback {
			<-fallback.entered // it tried
			mc.BlockUntil(1)
			mc.Advance(DirectBound)
			returned(t, done, "Shutdown with the fallback stalled")
			continue
		}
		returned(t, done, "Shutdown")
		if got := fallback.buf.String(); !strings.Contains(got, "fatal explains crash") {
			t.Errorf("the last line wasn't tried on the fallback: %q", got)
		}
	}
}

// armed is a manual clock's timers that say when one is armed.
type armed struct {
	*clock.Manual
	c chan struct{}
}

func (a armed) AfterFunc(d time.Duration, f func()) clock.Timer {
	t := a.Manual.AfterFunc(d, f)
	a.c <- struct{}{}
	return t
}

// A panic recovered at main's boundary is the last line, written after the
// queue though the queue was full, and Recovered says there was one.
func TestAPanicAtMainsBoundaryIsTheLastLine(t *testing.T) {
	var out bytes.Buffer
	g := newGate(slog.NewTextHandler(&out, nil))
	t.Cleanup(g.free)
	h := New(g, 1, io.Discard)
	log := slog.New(h)
	log.Info("hold")
	<-g.entered
	log.Info("queued")
	log.Info("dropped")
	mc := clock.NewManual(time.Unix(0, 0))
	recovered := make(chan bool, 1)
	go func() {
		defer func() { recovered <- h.Recovered(recover(), mc) }()
		panic("the house fell over")
	}()
	mc.BlockUntil(1) // Shutdown is waiting on the output
	g.free()
	select {
	case ok := <-recovered:
		if !ok {
			t.Fatal("Recovered said there was no panic")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Recovered did not return")
	}
	got := out.String()
	if !strings.Contains(got, "the house fell over") || strings.Index(got, "the house fell over") < strings.Index(got, "msg=queued") {
		t.Fatalf("the panic is not the last line:\n%s", got)
	}
}

type mutable struct{ p *string }

func (v mutable) LogValue() slog.Value { return slog.StringValue(*v.p) }

type box struct{ V string }

// A line says what was true when it was logged: a LogValuer, a mutable
// value and a derived handler's line, changed after the call returned and
// before the queued line is written, are written as they were at the call
// (K1 review 2, S1; the review's at-call/after-call probe). (Plant: the
// record queued as it came; the changed values are written.)
func TestALineSaysWhatWasTrueAtTheCall(t *testing.T) {
	var out bytes.Buffer
	g := newGate(slog.NewTextHandler(&out, nil))
	t.Cleanup(g.free)
	h := New(g, 8, io.Discard)
	log := slog.New(h)
	log.Info("hold")
	<-g.entered
	value, b := "at-call", &box{V: "at-call"}
	log.Info("value", "v", mutable{&value}, "box", b)
	log.With("k", "w").WithGroup("g").Info("derived", "box", b)
	value, b.V = "after-call", "after-call"
	g.free()
	h.Flush()
	if got := out.String(); strings.Contains(got, "after-call") || strings.Count(got, "at-call") != 3 {
		t.Errorf("a value was written as it was after the call:\n%s", got)
	}
}
