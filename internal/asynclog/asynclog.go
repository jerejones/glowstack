// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package asynclog puts a bounded queue and one writer goroutine in front
// of a slog.Handler, so that logging never makes its caller wait for the
// log's output (a stderr nobody reads, a full pipe, a slow disk). A line
// logged on the frame loop, or with a lock held, can then never stop a
// frame. When the queue is full a line is dropped and counted; the count
// is said, as a warning of its own, once the writer is writing again.
// Flush waits until everything queued is written: call it at shutdown and
// before a fatal exit.
package asynclog

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"
)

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
	base    slog.Handler // says how many were dropped
	once    sync.Once
	done    chan struct{}
}

// New starts the writer goroutine in front of inner, with room for size
// lines waiting.
func New(inner slog.Handler, size int) *Handler {
	q := &queue{lines: make(chan item, size), base: inner, done: make(chan struct{})}
	go q.write()
	return &Handler{inner: inner, q: q}
}

// write is the one writer: each line in turn, and, before the first line
// written after some were dropped, how many.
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
}

// sayDropped writes how many lines were dropped since it last did, if any.
func (q *queue) sayDropped() {
	n := q.dropped.Swap(0)
	if n == 0 {
		return
	}
	r := slog.NewRecord(time.Now(), slog.LevelWarn, "log lines were dropped while the log's output was stalled", 0)
	r.AddAttrs(slog.Uint64("dropped", n))
	_ = q.base.Handle(context.Background(), r)
}

// Enabled implements slog.Handler.
func (h *Handler) Enabled(ctx context.Context, l slog.Level) bool { return h.inner.Enabled(ctx, l) }

// Handle implements slog.Handler: the line is queued, or, with the queue
// full, dropped and counted. It never waits for the output.
func (h *Handler) Handle(_ context.Context, r slog.Record) error {
	select {
	case h.q.lines <- item{h: h.inner, r: r.Clone()}:
	default:
		h.q.dropped.Add(1)
	}
	return nil
}

// WithAttrs implements slog.Handler.
func (h *Handler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &Handler{inner: h.inner.WithAttrs(attrs), q: h.q}
}

// WithGroup implements slog.Handler.
func (h *Handler) WithGroup(name string) slog.Handler {
	return &Handler{inner: h.inner.WithGroup(name), q: h.q}
}

// Flush waits until every line queued before it is written, and a count
// of lines dropped before it said. It waits for room in the queue to ask.
func (h *Handler) Flush() {
	done := make(chan struct{})
	h.q.lines <- item{flushed: done}
	<-done
}

// Close flushes and stops the writer; nothing may be logged after it.
func (h *Handler) Close() {
	h.q.once.Do(func() {
		close(h.q.lines)
		<-h.q.done
	})
}
