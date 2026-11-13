// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package asynclog puts a bounded queue and one writer goroutine in front
// of a slog.Handler (the text handler on stderr), so that the log's output
// can't stop the program that logs.
//
// The contract:
//
//   - An ordinary line never makes its caller wait for the output or for
//     the output's lock: it is queued, or, with the queue full, dropped
//     and counted; the count is logged, as a warning of its own, once the
//     writer writes again. The record's values are resolved and rendered
//     to their logged form (text and scalars) on the caller before it is
//     queued, as the synchronous handler did, so a line says what was true
//     when it was logged. That runs the values' own methods (LogValue,
//     Error, String, MarshalText) on the caller: the promise is about
//     stderr and the writer's lock, not about what a value's methods do.
//     Enabled, WithAttrs and WithGroup are the inner handler's (the text
//     handler's take no lock that its writes hold).
//   - The line that explains why the program stops (Last, and a panic
//     recovered at main's boundary, Recovered) is not an ordinary line: it
//     is kept aside, never dropped, and written last, after everything
//     queued before it.
//   - Shutdown drains the queue and writes the kept-aside lines, waiting
//     at most ShutdownBound. If the output is still stalled then, it tries
//     to write the kept-aside lines straight to the fallback output (the
//     same stderr, from a goroutine of its own), waits at most DirectBound
//     for that, and returns: the program then exits, whatever stderr is
//     doing. A stderr that never takes another byte can't be written to;
//     the bound is what is promised, not the line.
//
// Nothing is promised when the process is killed (SIGKILL, the kernel's
// out-of-memory killer, power): lines still queued, and a line kept aside,
// are lost with it. A runtime fatal error (a concurrent map write, an out
// of memory) ends the process without running Recovered.
package asynclog

import (
	"context"
	"encoding"
	"fmt"
	"io"
	"log/slog"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// ShutdownBound is how long Shutdown waits for the queue and the
// kept-aside lines to be written: long enough for a working stderr (a
// terminal, a journal, a container's log pipe) to take a full queue many
// times over; short enough that a supervisor stopping Glowstack, or a run
// that failed, is not held by an output nobody reads.
const ShutdownBound = 2 * time.Second

// DirectBound is how long Shutdown then waits for its own try at writing
// the kept-aside lines straight to the fallback output: a moment, since
// the output has already been stalled for ShutdownBound.
const DirectBound = 250 * time.Millisecond

// Handler is the queue in front of a handler. Make one with New; the
// handlers WithAttrs and WithGroup make share its queue and its writer.
type Handler struct {
	inner slog.Handler
	q     *queue
}

// item is one line to write, with the handler (its attributes and
// groups) that writes it.
type item struct {
	h slog.Handler
	r slog.Record
	// flushed, when set, is closed once everything before it is written.
	flushed chan struct{}
}

type queue struct {
	lines   chan item
	dropped atomic.Uint64
	base    slog.Handler // says how many were dropped; writes the last lines
	// fallback is where Shutdown writes the kept-aside lines itself when
	// the writer is stalled.
	fallback io.Writer
	// mu guards closed: Handle reads it (to send, never to wait), Shutdown
	// sets it before closing lines.
	mu     sync.RWMutex
	closed bool
	// last are the kept-aside lines; taken once, by the writer or by
	// Shutdown's own try (takeLast).
	lastMu sync.Mutex
	last   []slog.Record
	taken  bool
	done   chan struct{}
}

// New starts the writer goroutine in front of inner, with room for size
// lines waiting; fallback is the output inner writes to (stderr), for
// Shutdown's own try at the kept-aside lines.
func New(inner slog.Handler, size int, fallback io.Writer) *Handler {
	q := &queue{lines: make(chan item, size), base: inner, fallback: fallback, done: make(chan struct{})}
	go q.write()
	return &Handler{inner: inner, q: q}
}

// write is the one writer: each line in turn, and, before the first line
// written after some were dropped, how many; then, once the queue is
// closed and drained, the kept-aside lines.
func (q *queue) write() {
	defer close(q.done)
	for it := range q.lines {
		q.sayDropped()
		if it.flushed != nil {
			close(it.flushed)
			continue
		}
		_ = it.h.Handle(context.Background(), it.r)
	}
	q.sayDropped()
	for _, r := range q.takeLast() {
		_ = q.base.Handle(context.Background(), r)
	}
}

// sayDropped writes how many lines were dropped since it last did, if any.
func (q *queue) sayDropped() {
	n := q.dropped.Swap(0)
	if n == 0 {
		return
	}
	r := slog.NewRecord(time.Now(), slog.LevelWarn, "log lines were dropped: the log's queue was full", 0)
	r.AddAttrs(slog.Uint64("dropped", n))
	_ = q.base.Handle(context.Background(), r)
}

// takeLast hands the kept-aside lines to the one who writes them: the
// writer, or Shutdown's own try, whichever comes first.
func (q *queue) takeLast() []slog.Record {
	q.lastMu.Lock()
	defer q.lastMu.Unlock()
	if q.taken {
		return nil
	}
	q.taken = true
	return q.last
}

// Enabled implements slog.Handler.
func (h *Handler) Enabled(ctx context.Context, l slog.Level) bool { return h.inner.Enabled(ctx, l) }

// Handle implements slog.Handler: the line, its values rendered, is
// queued, or, with the queue full or the queue shut, dropped and counted.
// It never waits for the output.
func (h *Handler) Handle(_ context.Context, r slog.Record) error {
	it := item{h: h.inner, r: snapshot(r)}
	h.q.mu.RLock()
	defer h.q.mu.RUnlock()
	if h.q.closed {
		h.q.dropped.Add(1)
		return nil
	}
	select {
	case h.q.lines <- it:
	default:
		h.q.dropped.Add(1)
	}
	return nil
}

// snapshot is r with every value resolved and rendered as the text
// handler renders it: text and scalars only, nothing that can change after
// the call.
func snapshot(r slog.Record) slog.Record {
	out := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		out.AddAttrs(frozen(a))
		return true
	})
	return out
}

// frozen is a with its value in its logged form.
func frozen(a slog.Attr) slog.Attr {
	v := a.Value.Resolve()
	switch v.Kind() {
	case slog.KindGroup:
		attrs := v.Group()
		in := make([]any, len(attrs))
		for i, g := range attrs {
			in[i] = frozen(g)
		}
		return slog.Group(a.Key, in...)
	case slog.KindAny:
		switch x := v.Any().(type) {
		case encoding.TextMarshaler:
			if b, err := x.MarshalText(); err == nil {
				return slog.String(a.Key, string(b))
			}
		case error:
			return slog.String(a.Key, x.Error())
		case []byte:
			return slog.String(a.Key, string(x))
		}
		return slog.String(a.Key, fmt.Sprintf("%+v", v.Any()))
	}
	return slog.Attr{Key: a.Key, Value: v}
}

// WithAttrs implements slog.Handler.
func (h *Handler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &Handler{inner: h.inner.WithAttrs(attrs), q: h.q}
}

// WithGroup implements slog.Handler.
func (h *Handler) WithGroup(name string) slog.Handler {
	return &Handler{inner: h.inner.WithGroup(name), q: h.q}
}

// Last keeps the line that explains why the program stops (msg, at
// error level, with args as slog takes them) aside: never dropped, and
// written after everything queued before Shutdown.
func (h *Handler) Last(msg string, args ...any) {
	r := slog.NewRecord(time.Now(), slog.LevelError, msg, 0)
	r.Add(args...)
	r = snapshot(r)
	h.q.lastMu.Lock()
	defer h.q.lastMu.Unlock()
	h.q.last = append(h.q.last, r)
}

// Recovered, deferred at main's boundary as
//
//	defer func() { if logs.Recovered(recover(), clock.Real{}) { os.Exit(2) } }()
//
// keeps a recovered panic, with its stack, aside as the last line, shuts
// the log down on timers, and reports whether there was one. Only a panic
// on main's own goroutine reaches it: one on another goroutine ends the
// process at once, as Go does.
func (h *Handler) Recovered(p any, timers clock.Timers) bool {
	if p == nil {
		return false
	}
	h.Last("panic", "panic", fmt.Sprint(p), "stack", string(debug.Stack()))
	h.Shutdown(timers)
	return true
}

// Flush waits until every line queued before it is written. It is for
// tests and quiet moments: it waits on the output, is not bounded, and
// must not be called once Shutdown has been.
func (h *Handler) Flush() {
	done := make(chan struct{})
	h.q.lines <- item{flushed: done}
	<-done
}

// Shutdown ends the log: the queue is drained and the kept-aside lines
// written, waiting at most ShutdownBound on timers; past it, it tries to
// write the kept-aside lines straight to the fallback output for at most
// DirectBound, and returns. Lines logged after it are dropped. Calling it
// again returns at once.
func (h *Handler) Shutdown(timers clock.Timers) {
	q := h.q
	q.mu.Lock()
	again := q.closed
	if !again {
		q.closed = true
		close(q.lines)
	}
	q.mu.Unlock()
	if again {
		return
	}
	if wait(timers, ShutdownBound, q.done) {
		return
	}
	// Stalled: the kept-aside lines, straight to the output, once.
	direct := make(chan struct{})
	go func() {
		defer close(direct)
		lines := q.takeLast()
		if len(lines) == 0 {
			return
		}
		out := slog.NewTextHandler(q.fallback, nil)
		for _, r := range lines {
			_ = out.Handle(context.Background(), r)
		}
	}()
	wait(timers, DirectBound, direct)
}

// wait waits for done, or for d on timers; it reports whether done came.
func wait(timers clock.Timers, d time.Duration, done <-chan struct{}) bool {
	expired := make(chan struct{})
	t := timers.AfterFunc(d, func() { close(expired) })
	defer t.Stop()
	select {
	case <-done:
		return true
	case <-expired:
		return false
	}
}
