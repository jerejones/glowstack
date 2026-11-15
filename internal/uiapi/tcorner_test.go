// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/coder/websocket"
)

// A topic let go and asked for again while the socket's writer is busy is
// sent whole again (T-corner). The page lets go of a Workshop topic when
// its last screen closes, forgetting it (store.drop), and asks for it again
// when the next screen opens: two watches, sent together as one route
// changes to another (Calibrate's progress by strip to its corner). When
// both reach the reader before the writer takes either, the newer replaces
// the older; the writer must still send the topic whole again, or the page
// waits on its loading shape until the topic next changes. Forced: the
// writer is held where it is about to wait, the two watches are queued, it
// is let go, and a ping's pong (sent after any state pending) ends the read.
func TestATopicLetGoAndAskedForAgainIsSentWhole(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	s := r.session(SessionRequest{})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ws, _, err := websocket.Dial(ctx, strings.Replace(r.url, "http", "ws", 1)+APIPath+"ws?session="+s.Session, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	type msg struct {
		Type   string                     `json:"type"`
		N      uint64                     `json:"n"`
		Topics map[string]json.RawMessage `json:"topics"`
	}
	next := func() msg {
		t.Helper()
		for {
			typ, b, err := ws.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if typ != websocket.MessageText {
				continue
			}
			var m msg
			_ = json.Unmarshal(b, &m)
			return m
		}
	}
	write := func(v any) {
		t.Helper()
		b, _ := json.Marshal(v)
		if err := ws.Write(ctx, websocket.MessageText, b); err != nil {
			t.Fatal(err)
		}
	}
	first := next()
	defaults := slices.Sorted(maps.Keys(first.Topics))
	with := append(slices.Clone(defaults), topicCalibration)
	write(WatchMessage{Type: "watch", Topics: with})
	for {
		if m := next(); m.Type == "state" && m.Topics[topicCalibration] != nil {
			break
		}
	}

	// Hold the writer where it is about to wait; queue the two watches; let it go.
	at, release, queued := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var held sync.Once
	hold := func() { held.Do(func() { close(at); <-release }) }
	u.hooks.waiting.Store(&hold)
	t.Cleanup(func() { u.hooks.waiting.Store(nil) })
	var mu sync.Mutex
	n := 0
	count := func() {
		mu.Lock()
		defer mu.Unlock()
		if n++; n == 2 {
			close(queued)
		}
	}
	write(PingMessage{Type: "ping", N: 1}) // wakes the writer, which then comes to wait
	<-at
	u.hooks.watchQueued.Store(&count)
	t.Cleanup(func() { u.hooks.watchQueued.Store(nil) })
	write(WatchMessage{Type: "watch", Topics: defaults}) // the last screen that wanted it closed
	write(WatchMessage{Type: "watch", Topics: with})     // the next one opened
	<-queued
	close(release)

	write(PingMessage{Type: "ping", N: 2})
	sent := false
	for {
		m := next()
		if m.Type == "state" && m.Topics[topicCalibration] != nil {
			sent = true
		}
		if m.Type == "pong" && m.N == 2 {
			break
		}
	}
	if !sent {
		t.Fatal("the topic let go and asked for again was not sent whole again: the page that forgot it waits on its loading shape")
	}
}
