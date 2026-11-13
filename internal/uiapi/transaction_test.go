// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/ctl"
	"github.com/jerejones/glowstack/internal/journal"
)

// The command transaction (decision F5a.11), and each of F5a review 1's
// reproductions as a permanent test.

// holdAt holds every command at a hook point until release is closed, and
// says when the first one got there.
func holdAt(t *testing.T, hook *atomic.Pointer[func(string)]) (reached <-chan struct{}, release func()) {
	t.Helper()
	got, let := make(chan struct{}), make(chan struct{})
	var once sync.Once
	fn := func(string) {
		once.Do(func() { close(got) })
		<-let
	}
	hook.Store(&fn)
	var done sync.Once
	stop := func() { done.Do(func() { hook.Store(nil); close(let) }) }
	t.Cleanup(stop)
	return got, stop
}

// contended is told when a caller next finds the lock it is given held
// and waits for it (Stack.Contended, App.OnContended,
// hooks.commandsContended).
func contended(set func(func())) <-chan struct{} {
	got := make(chan struct{})
	var once sync.Once
	set(func() { once.Do(func() { close(got) }) })
	return got
}

// contendedIn is contended, told only of a caller running fn, a function
// as a stack trace names it ("app.(*App).RenderFrame"). A lock's hook
// doesn't say who waits, and others take the same locks: the hub, a
// socket, a try-on's drawer.
func contendedIn(fn string, set func(func())) <-chan struct{} {
	return contended(func(told func()) {
		set(func() {
			if bytes.Contains(debug.Stack(), []byte(fn)) {
				told()
			}
		})
	})
}

// onlyIf calls fn when ok.
func onlyIf(ok bool, fn func()) {
	if ok {
		fn()
	}
}

// M1. An undo of a look and a dimmer whose deadline passes at the commit
// changes neither, and says so truly; no frame shows it, one drawn while
// the undo is in its transaction or after its refusal. Fresh, it changes
// both.
func TestAnUndoIsOneChange(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{
		{"look.change", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}},
		{"dimmer.set", map[string]any{"zone": "front", "level": 0.5}},
	} {
		req := sc.req("")
		req.Group = "g"
		r.send(c.name, req, c.fields).must(t)
	}
	clk.Advance(10 * time.Second) // the fades over
	green := func(f map[string][]byte) bool {
		b := f["yard"]
		return len(b) >= 480*3 && b[390*3+1] > 0 && b[390*3] == 0
	}
	if !green(r.frame()) {
		t.Fatal("the porch is not sent green")
	}
	u := r.uiOf()
	during := make(chan map[string][]byte, 1)
	skew := func(string) {
		u.clock.skew.Add(commandMaxAge.Milliseconds() + 100)
		// A frame drawn while the undo is in its transaction, on a
		// goroutine of its own as the frame loop's is. The undo goes on
		// only once the frame waits for a lock the undo holds (the
		// dimmers', taken first, or the stack's), or, were it to wait for
		// neither, once it is drawn.
		house := func(fn func()) {
			r.a.OnContended(func(lock string) { onlyIf(lock == "dimmers", fn) })
			r.a.Stack.Contended.Store(&fn)
		}
		waits := contendedIn("app.(*App).RenderFrame", house)
		go func() { clk.Advance(25 * time.Millisecond); during <- r.frame() }()
		select {
		case <-waits:
		case f := <-during:
			during <- f
		}
		r.a.OnContended(nil)
		r.a.Stack.Contended.Store(nil)
	}
	u.hooks.committing.Store(&skew)
	a := sc.do("undo", "", nil)
	u.hooks.committing.Store(nil)
	a.refused(t, "stale")
	if !strings.Contains(a.err.Text, "nothing changed") || r.level("front") != 0.5 || r.layer(id).Params["color"] != "#00ff00" {
		t.Fatalf("a late undo: %s; front %v, color %v", a.raw, r.level("front"), r.layer(id).Params["color"])
	}
	if !green(<-during) {
		t.Error("a frame drawn during the refused undo shows part of it")
	}
	clk.Advance(time.Second)
	if !green(r.frame()) {
		t.Error("a frame after the refused undo shows part of it")
	}
	u.clock.skew.Store(0)
	sc.do("undo", "", nil).must(t)
	if r.level("front") != 1 || r.layer(id).Params["color"] != "#ff0000" {
		t.Errorf("a fresh undo: front %v, color %v", r.level("front"), r.layer(id).Params["color"])
	}
}

// M2. Two requests with one id, the first held inside its transaction
// until the second has arrived: one runs, both get its reply.
func TestOneIDRunsOnceThroughItsCommit(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	req := sc.req("ql-1")
	reached, release := holdAt(t, &r.uiOf().hooks.committing)
	first := make(chan answer)
	go func() { first <- r.send("quick_light", req, map[string]any{"place": "porch", "color": "white"}) }()
	<-reached
	waits := contended(func(fn func()) { r.uiOf().hooks.commandsContended.Store(&fn) })
	second := make(chan answer)
	go func() { second <- r.send("quick_light", req, map[string]any{"place": "porch", "color": "white"}) }()
	<-waits // the second waits for the command lock, the first in its transaction
	r.uiOf().hooks.commandsContended.Store(nil)
	release()
	a, b := (<-first).must(t), (<-second).must(t)
	if a.IDs[0] != b.IDs[0] || a.V != b.V || r.a.Stack.Len() != 1 {
		t.Errorf("first %+v, second %+v, %d looks on", a, b, r.a.Stack.Len())
	}
}

// M3, in sequence. A drags a look's brightness; B changes its color; A's
// drag goes on; A's undo takes back only the brightness, and asks nothing.
func TestUndoKeepsAnotherHandsValue(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	a := r.screen("A")
	drag := func(level float64) {
		req := a.req("")
		req.Group, a.seq = "drag", a.seq+1
		req.Seq = a.seq
		r.send("look.change", req, map[string]any{"look": id, "settings": map[string]any{"brightness": level}}).must(t)
	}
	drag(0.5)
	b := r.screen("B")
	b.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#0000ff"}}).must(t)
	drag(0.3)
	a.do("undo", "", nil).must(t)
	if p := r.layer(id).Params; p["color"] != "#0000ff" || p["brightness"] != nil {
		t.Errorf("after A's undo %v: B's blue kept, A's brightness gone", p)
	}
}

// M3, at the same time. Another hand's change made while an undo is being
// judged waits for the undo's transaction and lands after it: it is not
// erased.
func TestAWriterDuringAnUndoComesAfterIt(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	sc.do("look.change", "", map[string]any{"look": id, "settings": map[string]any{"color": "#00ff00"}}).must(t)
	done := make(chan struct{})
	other := func(string) {
		waits := contended(func(fn func()) { r.a.Stack.Contended.Store(&fn) })
		go func() {
			r.do("PATCH", r.url+"/api/v1/layers/"+id, map[string]any{"params": map[string]any{"color": "#0000ff"}}, nil)
			close(done)
		}()
		<-waits // the PATCH waits for the stack's lock
		r.a.Stack.Contended.Store(nil)
	}
	r.uiOf().hooks.committing.Store(&other)
	sc.do("undo", "", nil).must(t)
	r.uiOf().hooks.committing.Store(nil)
	<-done
	if c := r.layer(id).Params["color"]; c != "#0000ff" {
		t.Errorf("color %v: the other hand's blue, made after the undo, was lost", c)
	}
}

// M4. A drag and undos at once, from one screen: run under -race, every
// answer is a reply or a refusal, and the screen's undo is left whole.
func TestADragAndUndosAtOnce(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	// The requests are stamped one by one (one socket), then sent at once.
	drags, undos := make([]CommandRequest, 60), make([]CommandRequest, 60)
	for i := range drags {
		drags[i] = sc.req("")
		drags[i].Group, drags[i].Seq = "drag", uint64(i+1)
		undos[i] = sc.req("")
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	statuses := map[int]int{}
	for i := range drags {
		wg.Add(2)
		go func() {
			defer wg.Done()
			a := r.send("dimmer.set", drags[i], map[string]any{"zone": "porch", "level": float64(i+1) / 100})
			mu.Lock()
			statuses[a.status]++
			mu.Unlock()
		}()
		go func() {
			defer wg.Done()
			a := r.send("undo", undos[i], nil)
			mu.Lock()
			statuses[a.status]++
			mu.Unlock()
		}()
	}
	wg.Wait()
	if statuses[200]+statuses[409] != 120 {
		t.Errorf("statuses %v", statuses)
	}
	// Whatever interleaving, undo as many times as needed ends at the
	// first level, 100%.
	for range 70 {
		if a := sc.do("undo", "", nil); a.status != 200 {
			break
		}
	}
	if r.level("porch") != 1 {
		t.Errorf("porch %v after undoing everything", r.level("porch"))
	}
}

// M5. The order is checked at the write: seq 1 held in its transaction,
// seq 2 arrives meanwhile; the newest ends on the dimmer. A newer value
// that is refused does not hold back an older one that is fine.
func TestOrderIsCheckedAtTheWrite(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	one, two := sc.req(""), sc.req("")
	one.Seq, two.Seq = 1, 2
	reached, release := holdAt(t, &r.uiOf().hooks.committing)
	first := make(chan answer)
	go func() { first <- r.send("dimmer.set", one, map[string]any{"zone": "porch", "level": 0.2}) }()
	<-reached
	waits := contended(func(fn func()) { r.uiOf().hooks.commandsContended.Store(&fn) })
	second := make(chan answer)
	go func() { second <- r.send("dimmer.set", two, map[string]any{"zone": "porch", "level": 0.8}) }()
	<-waits // seq 2 waits for the command lock, seq 1 in its transaction
	r.uiOf().hooks.commandsContended.Store(nil)
	release()
	(<-first).must(t)
	(<-second).must(t)
	if r.level("porch") != 0.8 {
		t.Errorf("porch %v, want the newest, 0.8", r.level("porch"))
	}
	bad, ok := sc.req(""), sc.req("")
	bad.Seq, ok.Seq = 9, 8
	r.send("dimmer.set", bad, map[string]any{"zone": "porch", "level": 2}).refused(t, "bad_request")
	if a := r.send("dimmer.set", ok, map[string]any{"zone": "porch", "level": 0.4}).must(t); a.Skipped || r.level("porch") != 0.4 {
		t.Errorf("an older value after a refused newer one: %+v, porch %v", a, r.level("porch"))
	}
}

// M6. Raising chooses and raises in one transaction: a dimmer someone set
// to 25% before the raise is not touched; one they set during it is set
// after it, and keeps their value.
func TestRaiseLeavesADimmerSomeoneMoved(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0))})
	id := r.push("porch", "#ff0000")
	_ = r.a.SetZoneBrightness(journal.API, "porch", 0)
	sc := r.screen("")
	_ = r.a.SetZoneBrightness(journal.HomeAutomation, "porch", 0.25)
	sc.do("dimmer.raise", "", map[string]any{"look": id}).refused(t, "nothing_to_raise")
	_ = r.a.SetZoneBrightness(journal.API, "porch", 0)
	done := make(chan struct{})
	during := func(string) {
		waits := contended(func(fn func()) { r.a.OnContended(func(lock string) { onlyIf(lock == "dimmers", fn) }) })
		go func() { _ = r.a.SetZoneBrightness(journal.HomeAutomation, "porch", 0.25); close(done) }()
		<-waits // it waits for the dimmers' lock
		r.a.OnContended(nil)
	}
	r.uiOf().hooks.committing.Store(&during)
	a := sc.do("dimmer.raise", "", map[string]any{"look": id}).must(t)
	r.uiOf().hooks.committing.Store(nil)
	<-done
	if a.Raised[0].From != 0 || r.level("porch") != 0.25 {
		t.Errorf("raised %+v, porch %v: want from 0, then their 25%%", a.Raised, r.level("porch"))
	}
}

// M7. A screen that reconnects (a reload resumes its session; the client
// keeps its seq with the session) is never skipped for a seq it already
// passed: the new socket's command takes effect.
func TestAResumedScreenIsNotSkipped(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	req := sc.req("")
	req.Seq = 40
	r.send("dimmer.set", req, map[string]any{"zone": "", "level": 0.6}).must(t)
	sc.c.ws.CloseNow()
	again := r.session(SessionRequest{Device: "phone", Resume: sc.session.Session})
	if !again.Resumed {
		t.Fatal("not resumed")
	}
	sc.c = r.dial(sc.session.Session)
	sc.epoch = sc.c.first().Epoch
	req = sc.req("")
	req.Seq = 41
	if a := r.send("dimmer.set", req, map[string]any{"zone": "", "level": 0}).must(t); a.Skipped || r.level("") != 0 {
		t.Errorf("after the reload: %+v, house %v", a, r.level(""))
	}
}

// S3. Undo says what it takes back, all of it.
func TestUndoSaysEverythingItTakesBack(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	for _, c := range []struct {
		name   string
		fields map[string]any
	}{
		{"dimmer.set", map[string]any{"zone": "front", "level": 0.5}},
		{"dimmer.set", map[string]any{"zone": "porch", "level": 0.5}},
		{"look.change", map[string]any{"look": id, "add": "yard"}},
	} {
		req := sc.req("")
		req.Group = "g"
		a := r.send(c.name, req, c.fields).must(t)
		if c.name == "look.change" && *a.Undo != "Set Everything back to 100%, set Porch back to 100% and put Solid back on Porch" {
			t.Errorf("undo says %q", *a.Undo)
		}
	}
}

// Section 11: a command made for an earlier start of the server is
// refused before its id is looked at, from a screen and without one;
// within a boot an id too old to have a record is refused as expired, and
// an id reused for another command is refused.
func TestACommandFromBeforeARestartNeverRuns(t *testing.T) {
	t.Parallel()
	data := t.TempDir()
	copyTree(t, "../../examples/fictional/data", data)
	r := newRig(t, rigOptions{data: data})
	sc := r.screen("")
	old := sc.req("ql-1")
	r.send("quick_light", old, map[string]any{"place": "porch", "color": "white"}).must(t)
	anon := CommandRequest{Boot: sc.session.Boot, ID: "script-1"}
	r.send("quick_light", anon, map[string]any{"place": "shed", "color": "white"}).must(t)
	glowctl := func(url string, args ...string) (int, string) {
		var out, errb bytes.Buffer
		code := ctl.Main(append([]string{"--server", url, "do"}, args...), &out, &errb)
		return code, out.String() + errb.String()
	}
	if code, out := glowctl(r.url, "--id", "cli-1", "quick_light", "place=yard", "color=dark"); code != 0 || !strings.Contains(out, "Command line put Dark on Yard") {
		t.Fatalf("glowctl do: %d %s", code, out)
	}
	if code, _ := glowctl(r.url, "--id", "cli-1", "quick_light", "place=yard", "color=dark"); code != 0 || r.a.Stack.Len() != 3 {
		t.Errorf("glowctl do again: %d, %d looks", code, r.a.Stack.Len())
	}
	r.stop()

	r2 := newRig(t, rigOptions{data: data})
	n := r2.a.Stack.Len()
	r2.send("quick_light", old, map[string]any{"place": "porch", "color": "white"}).refused(t, "restarted")
	r2.send("quick_light", anon, map[string]any{"place": "shed", "color": "white"}).refused(t, "restarted")
	if code, out := glowctl(r2.url, "--boot", sc.session.Boot, "--id", "cli-1", "quick_light", "place=yard", "color=dark"); code == 0 || !strings.Contains(out, "(restarted)") {
		t.Errorf("glowctl with the old boot: %d %s", code, out)
	}
	// A drag's next step from before the restart lands nowhere.
	late := old
	late.ID, late.Seq = "6-drag", 6
	r2.send("dimmer.set", late, map[string]any{"zone": "", "level": 0.1}).refused(t, "restarted")
	if r2.a.Stack.Len() != n || r2.level("") != 1 {
		t.Errorf("after the refusals: %d looks (was %d), house %v", r2.a.Stack.Len(), n, r2.level(""))
	}
	// A screen there before the restart has no undo here.
	sc2 := r2.screen("")
	sc2.do("undo", "", nil).refused(t, "nothing_to_undo")

	// Within this boot: expired, and reused.
	u := r2.uiOf()
	s := u.sessions.get(sc2.session.Session)
	for i := 1; i <= rememberIDs+1; i++ {
		u.memory.keep(s, strconv.Itoa(i)+"-old", commandRecord{reply: []byte("{}"), digest: "x", seq: uint64(i)})
	}
	for _, c := range []struct {
		seq  uint64
		code string
	}{{1, "expired"}, {9, "id_reused"}} {
		req := sc2.req("")
		req.ID, req.Seq = strconv.FormatUint(c.seq, 10)+"-old", c.seq
		r2.send("dimmer.set", req, map[string]any{"zone": "", "level": 0.5}).refused(t, c.code)
	}
	for i := 1; i <= rememberIDs+1; i++ {
		u.memory.keep(u.sessions.anon, "anon-"+strconv.Itoa(i), commandRecord{reply: []byte("{}"), digest: "x"})
	}
	r2.send("dimmer.set", CommandRequest{Boot: sc2.session.Boot, ID: "anon-1"}, map[string]any{"zone": "", "level": 0.5}).refused(t, "expired")
	missing := sc2.req("")
	missing.Boot = ""
	r2.send("dimmer.set", missing, map[string]any{"zone": "", "level": 0.5}).refused(t, "bad_request")
	if r2.level("") != 1 {
		t.Errorf("house %v", r2.level(""))
	}
}
