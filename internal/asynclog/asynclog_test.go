// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package asynclog

import (
	"bytes"
	"context"
	"log/slog"
	"regexp"
	"strconv"
	"sync"
	"testing"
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
	h := New(held, room)
	t.Cleanup(h.Close)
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
	m := regexp.MustCompile(`log lines were dropped while the log's output was stalled" dropped=(\d+)`).FindStringSubmatch(out.String())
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
