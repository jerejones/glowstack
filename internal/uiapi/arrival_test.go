// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/stack"
)

// slowBody is a request body whose first read takes "too long": it moves
// the hub's clock on past a command's 4 s before giving its bytes.
type slowBody struct {
	r     io.Reader
	delay func()
	done  bool
}

func (b *slowBody) Read(p []byte) (int, error) {
	if !b.done {
		b.done = true
		b.delay()
	}
	return b.r.Read(p)
}

// Never late, for a command with no session: its arrival is read once, as
// the handler starts, and is what the final guard judges. A delay at each
// point where the command can wait, in turn, past its 4 s, makes it
// refused, and nothing changes.
func TestADelayAnywhereIsLate(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	u := r.uiOf()
	past := func() { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
	body := `{"place":"porch","color":"white"}`

	// While waiting on a lock: the request goes in, waits, the time passes,
	// the lock is let go.
	n := 0
	waitOn := func(name string, lock, unlock func()) {
		t.Helper()
		lock()
		done := make(chan answer)
		n++
		req := CommandRequest{ID: "late-" + strconv.Itoa(n)}
		arrived := make(chan struct{})
		signal := func(int64) { close(arrived) }
		r.uiOf().hooks.arrivedAt.Store(&signal)
		go func() { done <- r.send("quick_light", req, map[string]any{"place": "porch", "color": "white"}) }()
		<-arrived // its arrival is read; the lock held, it waits behind it
		r.uiOf().hooks.arrivedAt.Store(nil)
		past()
		unlock()
		if a := <-done; a.status == 200 || a.err.Code != "stale" {
			t.Errorf("%s: %d %s, want stale", name, a.status, a.raw)
		}
	}
	waitOn("the command lock", u.commands.Lock, u.commands.Unlock)
	waitOn("the sessions' lock (an id is looked up)", u.sessions.mu.Lock, u.sessions.mu.Unlock)
	release := make(chan struct{})
	waitOn("the stack's lock", func() {
		r.push("shed", "#ff0000") // a look for the rebase to hold
		locked := make(chan struct{})
		go r.a.Stack.Rebase(func(*stack.Layer, time.Time) bool { close(locked); <-release; return false })
		<-locked
	}, func() { close(release) })
	let := make(chan struct{})
	waitOn("the house's locks (the dimmers' and the stack's)", func() {
		held := make(chan struct{})
		go func() {
			notify, _ := r.a.Change(nil, func(*app.House) error { close(held); <-let; return nil })
			notify()
		}()
		<-held
	}, func() { close(let) })

	// While reading the body.
	req := httptest.NewRequest("POST", APIPath+"do/quick_light", &slowBody{r: strings.NewReader(body), delay: past})
	req.SetPathValue("command", "quick_light")
	w := httptest.NewRecorder()
	u.doHandler(w, req)
	if w.Code == http.StatusOK || !strings.Contains(w.Body.String(), `"stale"`) {
		t.Errorf("a slow body: %d %s, want stale", w.Code, w.Body)
	}
	for _, l := range r.a.Stack.List() {
		if l.Name == "White" {
			t.Errorf("a late command was done: %+v", l)
		}
	}
}
