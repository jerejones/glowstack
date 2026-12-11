// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"cmp"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
)

// screen is one screen with a session and its socket open, for sending
// commands as the page does.
type screen struct {
	r       *rig
	session SessionReply
	c       *client
	epoch   uint64
	ping    uint64
	seq     uint64
}

func (r *rig) screen(name string) *screen {
	r.t.Helper()
	s := r.session(SessionRequest{Device: "phone", Name: name})
	c := r.dial(s.Session)
	return &screen{r: r, session: s, c: c, epoch: c.first().Epoch}
}

// stamp asks the hub a question and returns the stamp a press made now
// would carry: the pong, and 5 ms since its ping was sent.
func (sc *screen) stamp() *Freshness {
	sc.r.t.Helper()
	sc.ping++
	if err := sc.c.send(PingMessage{Type: "ping", N: sc.ping}); err != nil {
		sc.r.t.Fatal(err)
	}
	p := sc.c.pongFor(sc.ping)
	return &Freshness{N: p.N, At: p.At, Ago: 5}
}

// answer is a command's reply: its status, and the body as one of the two.
type answer struct {
	status int
	reply  CommandReply
	err    ErrorDetail
	raw    []byte
}

// send posts command with fields and the request's own (session, epoch,
// stamp, id, …), as given.
func (r *rig) send(name string, req CommandRequest, fields map[string]any, headers ...string) answer {
	r.t.Helper()
	body := map[string]any{}
	for k, v := range fields {
		body[k] = v
	}
	r.shownMu.Lock()
	if _, ok := body["step"]; name == "undo" && !ok {
		body["step"] = cmp.Or(r.shown[req.Session], "none")
	}
	r.shownMu.Unlock()
	if _, ok := body["expect"]; name == "cal.start" && req.Session != "" && !ok {
		// A screen's Start names the revision it showed (review 3, S1):
		// the session's now, for a test that asks nothing else of it.
		body["expect"] = map[string]any{"rev": r.cal().State().Rev}
	}
	b, _ := json.Marshal(req)
	var common map[string]any
	_ = json.Unmarshal(b, &common)
	for k, v := range common {
		body[k] = v
	}
	raw, _ := json.Marshal(body)
	hr, _ := http.NewRequest("POST", r.url+APIPath+"do/"+name, bytes.NewReader(raw))
	hr.Header.Set("Content-Type", "application/json")
	for i := 0; i+1 < len(headers); i += 2 {
		hr.Header.Set(headers[i], headers[i+1])
	}
	res, err := http.DefaultClient.Do(hr)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	a := answer{status: res.StatusCode}
	a.raw, _ = io.ReadAll(res.Body)
	if a.status == 200 {
		if err := json.Unmarshal(a.raw, &a.reply); err != nil {
			r.t.Fatalf("%s: %v\n%s", name, err, a.raw)
		}
		if req.Session != "" {
			r.shownMu.Lock()
			if r.shown == nil {
				r.shown = map[string]string{}
			}
			r.shown[req.Session] = ""
			if a.reply.UndoStep != nil {
				r.shown[req.Session] = *a.reply.UndoStep
			}
			r.shownMu.Unlock()
		}
	} else {
		var e ErrorReply
		_ = json.Unmarshal(a.raw, &e)
		a.err = e.Error
	}
	return a
}

// do sends a command from this screen, freshly stamped, with an id named
// name ("" for none).
func (sc *screen) do(name, id string, fields map[string]any) answer {
	sc.r.t.Helper()
	return sc.r.send(name, sc.req(id), fields)
}

// req is a fresh request from this screen, with the next seq; a name gives
// it an id as the client makes them, "<seq>-<name>".
func (sc *screen) req(name string) CommandRequest {
	sc.r.t.Helper()
	sc.seq++
	req := CommandRequest{Boot: sc.session.Boot, Session: sc.session.Session, Epoch: sc.epoch, Fresh: sc.stamp(), Seq: sc.seq}
	if name != "" {
		req.ID = strconv.FormatUint(sc.seq, 10) + "-" + name
	}
	return req
}

// again is req sent again by the person ("Try again"): the same id and
// seq, with this socket's epoch and a new stamp.
func (sc *screen) again(req CommandRequest) CommandRequest {
	sc.r.t.Helper()
	req.Epoch, req.Fresh = sc.epoch, sc.stamp()
	return req
}

// must fails the test unless the answer is a 200.
func (a answer) must(t *testing.T) CommandReply {
	t.Helper()
	if a.status != 200 {
		t.Fatalf("%d %+v", a.status, a.err)
	}
	return a.reply
}

// refused fails the test unless the answer is a refusal with code.
func (a answer) refused(t *testing.T, code string) {
	t.Helper()
	if a.status == 200 || a.err.Code != code {
		t.Fatalf("%d %s, want %s", a.status, a.raw, code)
	}
}

func (r *rig) level(zone string) float64 {
	b := r.a.Brightness()
	if zone == "" {
		return b.Master
	}
	return b.Zones[zone]
}

func (r *rig) history() []journal.Entry { return r.a.Journal.Entries() }

// A command goes through the gate, takes effect once, and answers a
// repeat of its id with its first reply. Its reply's v is one the hub
// has published, and it says what Undo would take back.
func TestACommandTakesEffectOnce(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("Hall phone")
	req := sc.req("c1")
	a := r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": 0.4}).must(t)
	if r.level("porch") != 0.4 {
		t.Fatalf("porch at %v", r.level("porch"))
	}
	if a.V == 0 || a.V > r.uiOf().hub.Version() || a.Undo == nil || *a.Undo != "Set Porch back to 100%" {
		t.Errorf("reply %+v", a)
	}
	if a.Text != "Hall phone set Porch to 40%" || len(a.IDs) != 1 || a.IDs[0] != "porch" {
		t.Errorf("reply %+v", a)
	}
	n := len(r.history())
	// The same id again, even with a stale stamp and after someone else
	// changed the dimmer, answers as before and does nothing.
	_ = r.a.SetZoneBrightness(journal.API, "porch", 0.7)
	again := r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": 0.4})
	if again.status != 200 || again.reply.V != a.V || r.level("porch") != 0.7 || len(r.history()) != n+1 {
		t.Errorf("repeat: %d %s, porch %v", again.status, again.raw, r.level("porch"))
	}
	// The history names the screen in public, never by its session id.
	last := r.history()[n-1]
	if last.By.Session == sc.session.Session || last.By.Session == "" || r.uiOf().sessions.source(last.By).Screen != sc.session.Screen {
		t.Errorf("recorded as %+v", last.By)
	}
}

// The plan's case: a command is held on its way while the socket drops and
// a new one opens; released, it is refused and changes nothing. The same
// id sent again under the new epoch, with a new stamp, takes effect once.
func TestAHeldCommandIsRefusedAndCanBeTriedAgain(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	held := sc.req("put-1") // pressed now; not delivered yet
	sc.c.ws.CloseNow()
	sc.c = r.dial(sc.session.Session)
	sc.epoch = sc.c.first().Epoch
	if sc.epoch != held.Epoch+1 {
		t.Fatalf("epoch %d after %d", sc.epoch, held.Epoch)
	}
	n := len(r.history())
	r.send("dimmer.set", held, map[string]any{"zone": "porch", "level": 0.3}).refused(t, "stale")
	if r.level("porch") != 1 || len(r.history()) != n {
		t.Fatalf("a stale command changed something: porch %v", r.level("porch"))
	}
	// "Try again": the same id, the new epoch, a new stamp.
	retry := sc.again(held)
	first := r.send("dimmer.set", retry, map[string]any{"zone": "porch", "level": 0.3}).must(t)
	if r.level("porch") != 0.3 || len(r.history()) != n+1 {
		t.Fatalf("try again: porch %v", r.level("porch"))
	}
	if again := r.send("dimmer.set", sc.again(held), map[string]any{"zone": "porch", "level": 0.3}).must(t); again.V != first.V || len(r.history()) != n+1 {
		t.Errorf("a third send did more: %+v", again)
	}
}

// Admitted, a command must still be done by its deadline: held after the
// gate (as a slow server would) until the deadline passes, it changes
// nothing, says so, and is not remembered.
func TestACommandPastItsDeadlineChangesNothing(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	u := r.uiOf()
	entered, release := make(chan struct{}), make(chan struct{})
	hold := func(string) { entered <- struct{}{}; <-release }
	r.uiOf().hooks.admitted.Store(&hold)
	defer r.uiOf().hooks.admitted.Store(nil)
	req := sc.req("late-1")
	done := make(chan answer)
	go func() { done <- r.send("dimmer.set", req, map[string]any{"zone": "", "level": 0.2}) }()
	<-entered
	r.uiOf().hooks.admitted.Store(nil)
	u.clock.skew.Add(commandMaxAge.Milliseconds() + 100)
	close(release)
	(<-done).refused(t, "stale")
	if r.level("") != 1 {
		t.Fatalf("the house at %v after a late command", r.level(""))
	}
	// Not remembered: the same id, freshly stamped, does it.
	u.clock.skew.Add(-commandMaxAge.Milliseconds() - 100)
	r.send("dimmer.set", sc.again(req), map[string]any{"zone": "", "level": 0.2}).must(t)
	if r.level("") != 0.2 {
		t.Errorf("the house at %v", r.level(""))
	}
}

// F3b.10's figures, not the constant's: a command reaching the hub more
// than 4 s after the pong it was stamped with is refused as stale, and
// one within 4 s is done. (The other tests move the clock by
// commandMaxAge itself, so a deadline changed in the code would move
// them with it; ui/e2e's commands test was the only one that held 4 s.)
// The server's clock stands still throughout, so the only time that
// passes is what the test adds: a stalled scheduler moves nothing.
func TestTheHubsDeadlineIsFourSecondsFromThePong(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	u := r.uiOf()
	u.clock.freeze()
	defer u.clock.thaw()
	at := func(ms int64, name string, level float64) answer {
		t.Helper()
		req := sc.req(name)
		u.clock.skew.Add(ms)
		defer u.clock.skew.Add(-ms)
		return r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": level})
	}
	at(4001, "late-4s", 0.3).refused(t, "stale")
	if r.level("porch") != 1 {
		t.Fatalf("a command 4.001 s after its pong changed the porch to %v", r.level("porch"))
	}
	at(4100, "later-4s", 0.3).refused(t, "stale")
	at(4000, "at-4s", 0.3).must(t)
	if r.level("porch") != 0.3 {
		t.Fatalf("a command 4 s after its pong: the porch at %v", r.level("porch"))
	}
	at(3900, "in-time-4s", 0.4).must(t)
	if r.level("porch") != 0.4 {
		t.Fatalf("a command 3.9 s after its pong: the porch at %v", r.level("porch"))
	}
}

// Every way a command can be refused before it runs.
func TestCommandRefusals(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	fields := map[string]any{"zone": "porch", "level": 0.5}
	r.send("nothing.here", sc.req("x"), nil).refused(t, "not_found")
	r.send("dimmer.set", sc.req("x"), map[string]any{"zone": "porch", "level": 0.5, "colour": 1}).refused(t, "bad_request")
	r.send("dimmer.set", sc.req("x"), map[string]any{"zone": "porch", "level": 2}).refused(t, "bad_request")
	r.send("dimmer.set", sc.req("x"), map[string]any{"zone": "nowhere", "level": 0.5}).refused(t, "not_found")
	req := sc.req("x")
	req.Session = "not-a-session"
	r.send("dimmer.set", req, fields).refused(t, "no_session")
	req = sc.req("x")
	req.Fresh = nil
	r.send("dimmer.set", req, fields).refused(t, "stale")
	req = sc.req("x")
	req.Fresh.Ago = 3000
	r.send("dimmer.set", req, fields).refused(t, "stale")
	req = sc.req("x")
	req.Fresh.At++
	r.send("dimmer.set", req, fields).refused(t, "stale")
	req = sc.req("x")
	req.Epoch++
	r.send("dimmer.set", req, fields).refused(t, "stale")
	if r.level("porch") != 1 || len(r.history()) != 0 {
		t.Errorf("a refused command changed something")
	}
	sc.do("dimmer.set", "x", fields).must(t)
}

// Without a session a command is the API's, or the command line's for
// glowctl; it has no undo, its id is still remembered, and it reaches
// every screen like any change.
func TestACommandWithoutASession(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	watcher := r.screen("")
	a := r.send("dimmer.set", CommandRequest{ID: "script-1"}, map[string]any{"zone": "porch", "level": 0.5}, "User-Agent", "glowctl/1").must(t)
	if a.Undo != nil || a.Text != "Command line set Porch to 50%" {
		t.Errorf("reply %+v", a)
	}
	if again := r.send("dimmer.set", CommandRequest{ID: "script-1"}, map[string]any{"zone": "porch", "level": 0.5}); again.status != 200 || string(again.raw) != string(mustRaw(t, r, a)) {
		t.Errorf("a repeated id: %d %s", again.status, again.raw)
	}
	// The same id for something else is refused, and changes nothing.
	r.send("dimmer.set", CommandRequest{ID: "script-1"}, map[string]any{"zone": "porch", "level": 0.9}).refused(t, "id_reused")
	if r.level("porch") != 0.5 {
		t.Errorf("porch %v after a reused id", r.level("porch"))
	}
	r.send("dimmer.set", CommandRequest{}, map[string]any{"zone": "porch", "level": 0.6}).must(t)
	if h := r.history(); len(h) != 2 || h[0].By != journal.CLI || h[1].By != journal.API {
		t.Errorf("history %+v", h)
	}
	watcher.c.until("the change on the screen", func() bool {
		d, _ := last(watcher.c, func(t Topics) *Dimmers { return t.Dimmers })
		return d != nil && len(d.Zones) > 1 && d.Zones[1].Level == 0.6
	})
}

// Values set out of order end at the newest: a command with a lower seq
// than one already applied to the same dimmer is answered and skipped.
func TestOutOfOrderValuesEndAtTheNewest(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	older := sc.req("a") // pressed first, arrives second
	newer := sc.req("b")
	r.send("dimmer.set", newer, map[string]any{"zone": "porch", "level": 0.6}).must(t)
	if a := r.send("dimmer.set", older, map[string]any{"zone": "porch", "level": 0.2}).must(t); !a.Skipped {
		t.Errorf("the older value was not skipped: %+v", a)
	}
	if r.level("porch") != 0.6 {
		t.Errorf("porch at %v, want the newest, 0.6", r.level("porch"))
	}
	// Another dimmer keeps its own order.
	other := older
	other.ID, other.Fresh = "", sc.stamp()
	r.send("dimmer.set", other, map[string]any{"zone": "front", "level": 0.2}).must(t)
	if r.level("front") != 0.2 {
		t.Errorf("front at %v", r.level("front"))
	}
}

// Two requests with one id at once: one runs, the other waits for the
// command lock and gets its reply; the change is made once.
func TestOneIDRunsOnce(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	req := sc.req("same")
	var wg sync.WaitGroup
	statuses := make([]int, 8)
	for i := range statuses {
		wg.Add(1)
		go func() {
			defer wg.Done()
			statuses[i] = r.send("dimmer.set", req, map[string]any{"zone": "porch", "level": 0.25}).status
		}()
	}
	wg.Wait()
	if n := len(r.history()); n != 1 {
		t.Errorf("%d changes recorded, want 1 (statuses %v)", n, statuses)
	}
}

// mustRaw is a reply as the server encodes it, to compare a repeat with.
func mustRaw(t *testing.T, r *rig, a CommandReply) []byte {
	t.Helper()
	b, _ := json.Marshal(a)
	return append(b, '\n')
}

func TestWriteRefusalStatusCodes(t *testing.T) {
	t.Parallel()
	cases := []struct {
		code string
		want int
	}{
		{"no_session", http.StatusNotFound},
		{"not_found", http.StatusNotFound},
		{"bad_request", http.StatusBadRequest},
		{"needs_session", http.StatusBadRequest},
		{"bad_name", http.StatusBadRequest},
		{"doesnt_fit", http.StatusUnprocessableEntity},
		{"failed", http.StatusInternalServerError},
		{"not_saved", http.StatusInternalServerError},
		{"unconfirmed", http.StatusServiceUnavailable},
		{"pending", http.StatusServiceUnavailable},
		{"stale", http.StatusConflict},
		{"descriptions_changed", http.StatusConflict},
	}
	for _, tc := range cases {
		rec := httptest.NewRecorder()
		writeRefusal(rec, ErrorDetail{Code: tc.code, Text: "test"})
		if rec.Code != tc.want {
			t.Errorf("writeRefusal(%q): status %d, want %d", tc.code, rec.Code, tc.want)
		}
	}
}

// bookmark keeps the live stack, and the function it returns puts it back
// as the command line or a script would (journal.API), the way the old
// API's undo point did.
func (r *rig) bookmark() func() {
	layers := r.a.Stack.Snapshot()
	return func() { r.a.Stack.Reinstate(journal.API, layers) }
}
