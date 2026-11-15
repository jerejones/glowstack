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

// forcedWatches says which topics are sent again after a
// run of watches queued while the socket's writer is held (T-corner). The
// socket first watches the defaults and extra, and is sent calibration;
// that first watch's own queued callback is acknowledged by itself before
// anything else is counted (review 1, M1). Then the writer is held where
// it is about to wait (a ping wakes it there); the watches in queue are
// written (nil for a "topics": null), and the writer is let go only once
// the reader has queued every one of them, so each but the newest was
// replaced before the writer took it. A ping's pong, sent after any state
// pending, ends the read: no wait on a clock.
func forcedWatches(t *testing.T, extra []string, queue func(defaults []string) [][]string) (sent map[string]bool) {
	t.Helper()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	s := r.session(SessionRequest{})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	ws, _, err := websocket.Dial(ctx, strings.Replace(r.url, "http", "ws", 1)+APIPath+"ws?session="+s.Session, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.CloseNow() })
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
	defaults := slices.Sorted(maps.Keys(next().Topics))

	// The first watch, its reader's callback acknowledged by itself (M1).
	firstQueued := make(chan struct{})
	once := func() { close(firstQueued) }
	u.hooks.watchQueued.Store(&once)
	write(WatchMessage{Type: "watch", Topics: append(slices.Clone(defaults), extra...)})
	<-firstQueued
	u.hooks.watchQueued.Store(nil)
	for {
		if m := next(); m.Type == "state" && m.Topics[topicCalibration] != nil {
			break
		}
	}

	// Hold the writer where it is about to wait; queue the watches; let it go once every one is queued.
	at, release, queued := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var held sync.Once
	hold := func() { held.Do(func() { close(at); <-release }) }
	u.hooks.waiting.Store(&hold)
	t.Cleanup(func() { u.hooks.waiting.Store(nil) })
	write(PingMessage{Type: "ping", N: 1}) // wakes the writer, which then comes to wait
	<-at
	lists := queue(defaults)
	var mu sync.Mutex
	n := 0
	count := func() {
		mu.Lock()
		defer mu.Unlock()
		if n++; n == len(lists) {
			close(queued)
		}
	}
	u.hooks.watchQueued.Store(&count)
	t.Cleanup(func() { u.hooks.watchQueued.Store(nil) })
	for _, l := range lists {
		write(WatchMessage{Type: "watch", Topics: l})
	}
	<-queued
	close(release)

	write(PingMessage{Type: "ping", N: 2})
	sent = map[string]bool{}
	for {
		m := next()
		if m.Type == "state" {
			for k := range m.Topics {
				sent[k] = true
			}
		}
		if m.Type == "pong" && m.N == 2 {
			return sent
		}
	}
}

// A topic let go and asked for again while the socket's writer is busy is
// sent whole again (T-corner). The page lets go of a Workshop topic when
// its last screen closes, forgetting it (store.drop), and asks for it again
// when the next screen opens: two watches, sent together as one route
// changes to another (Calibrate's progress by strip to its corner). When
// both reach the reader before the writer takes either, the newer replaces
// the older; the writer must still send the topic whole again, or the page
// waits on its loading shape until the topic next changes. With the
// review's orders (review 1, S1 and S2): let go and asked for twice; another
// topic let go beside it; let go at the last; named in every watch; and a
// newest "topics": null, which keeps the topics; and a topic asked for in
// a replaced watch, then a null, which keeps that list, so it is sent.
func TestATopicLetGoAndAskedForAgainIsSentWhole(t *testing.T) {
	t.Parallel()
	with := func(d []string, ts ...string) []string { return append(slices.Clone(d), ts...) }
	for _, c := range []struct {
		name  string
		extra []string
		queue func(d []string) [][]string
		sent  bool   // calibration is sent again
		also  string // a topic that must be sent too
	}{
		{"let go, then asked for again", []string{topicCalibration}, func(d []string) [][]string {
			return [][]string{d, with(d, topicCalibration)}
		}, true, ""},
		{"let go and asked for again, twice", []string{topicCalibration}, func(d []string) [][]string {
			return [][]string{d, with(d, topicCalibration), d, with(d, topicCalibration)}
		}, true, ""},
		{"asked for, let go with another, asked for again without the other", []string{topicCalibration, topicHealth}, func(d []string) [][]string {
			return [][]string{with(d, topicCalibration, topicHealth), d, with(d, topicCalibration)}
		}, true, ""},
		{"let go at the last: not sent", []string{topicCalibration}, func(d []string) [][]string {
			return [][]string{d, with(d, topicCalibration), d}
		}, false, ""},
		{"named in every watch: not sent again", []string{topicCalibration}, func(d []string) [][]string {
			return [][]string{with(d, topicCalibration), with(d, topicCalibration), with(d, topicCalibration)}
		}, false, ""},
		{"let go, asked for again, then a null that keeps them", []string{topicCalibration}, func(d []string) [][]string {
			return [][]string{d, with(d, topicCalibration), nil}
		}, true, ""},
		{"another topic asked for, then a null that keeps that list", []string{topicCalibration}, func(d []string) [][]string {
			return [][]string{with(d, topicCalibration, topicHealth), nil}
		}, false, topicHealth},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got := forcedWatches(t, c.extra, c.queue)
			if got[topicCalibration] != c.sent {
				if c.sent {
					t.Fatal("the topic let go and asked for again was not sent whole again: the page that forgot it waits on its loading shape")
				}
				t.Fatal("the topic was sent again, though no watch left it out, or the newest leaves it out")
			}
			if c.also != "" && !got[c.also] {
				t.Fatalf("%s, asked for in a replaced watch and kept by the newest null, was not sent", c.also)
			}
		})
	}
}
