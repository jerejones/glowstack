// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"bytes"
	"context"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/output/ddp"
)

// Each change made through the API is one undo step; undo puts the house
// (layers and dimmers) back exactly as it was, and redo makes it again.
func TestUndoRestoresTheStackExactly(t *testing.T) {
	f := newFixture(t, nil)
	f.must(http.StatusConflict, "POST", "/api/v1/undo", nil)
	f.must(http.StatusConflict, "POST", "/api/v1/redo", nil)
	f.push("porch", "#ff0000", map[string]any{"brightness": 0.4})
	f.clock.Advance(time.Second)
	f.push("shed", "#00ff00", map[string]any{"for": "1 h"})
	f.clock.Advance(time.Second)
	before := f.must(http.StatusOK, "GET", "/api/v1/layers", nil)
	levels := f.must(http.StatusOK, "GET", "/api/v1/dimmers", nil)

	// Apply a third look, edit one, remove another and dim the porch.
	f.push("all", "#0000ff", nil)
	first := before["layers"].([]any)[1].(map[string]any)["id"].(string)
	second := before["layers"].([]any)[0].(map[string]any)["id"].(string)
	f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+first, map[string]any{"brightness": 0.9, "target": "shed"})
	f.must(http.StatusNoContent, "DELETE", "/api/v1/layers/"+second, nil)
	f.must(http.StatusOK, "PUT", "/api/v1/dimmers", map[string]any{"zones": map[string]any{"porch": 0.3}})
	changed := f.must(http.StatusOK, "GET", "/api/v1/layers", nil)
	f.clock.Advance(3 * time.Second)

	var out map[string]any
	for range 4 {
		out = f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	}
	if w := out["warnings"].([]any); len(w) != 0 {
		t.Errorf("warnings: %v", w)
	}
	if u := out["undo"].(map[string]any); u["can_undo"] != true || u["can_redo"] != true {
		t.Errorf("undo state after four undos: %v", u)
	}
	if after := f.must(http.StatusOK, "GET", "/api/v1/layers", nil); !reflect.DeepEqual(before, after) {
		t.Errorf("the stack after undo differs from the stack before the changes\nbefore: %v\nafter:  %v", before, after)
	}
	got := f.must(http.StatusOK, "GET", "/api/v1/dimmers", nil)
	if !reflect.DeepEqual(levels["zones"], got["zones"]) || levels["master"] != got["master"] {
		t.Errorf("dimmers after undo: %v, were %v", got, levels)
	}
	for range 3 {
		f.must(http.StatusOK, "POST", "/api/v1/redo", nil)
	}
	if again := f.must(http.StatusOK, "GET", "/api/v1/layers", nil); !reflect.DeepEqual(changed["layers"], again["layers"]) {
		t.Errorf("redo: %v, want %v", again, changed)
	}
	// A new change drops what is left to redo.
	f.push("porch", "#ffffff", nil)
	f.must(http.StatusConflict, "POST", "/api/v1/redo", nil)
}

// Writes with the same drag_id one after another are one undo step.
func TestUndoCollapsesADrag(t *testing.T) {
	f := newFixture(t, nil)
	id := f.push("porch", "#ff0000", nil)
	before := f.must(http.StatusOK, "GET", "/api/v1/layers", nil)
	for _, b := range []float64{0.2, 0.4, 0.6} {
		f.must(http.StatusOK, "PATCH", "/api/v1/layers/"+id, map[string]any{"brightness": b, "drag_id": "d1"})
	}
	for _, m := range []float64{0.2, 0.4} {
		f.must(http.StatusOK, "PUT", "/api/v1/dimmers", map[string]any{"master": m, "drag_id": "d2"})
	}
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	if m := f.must(http.StatusOK, "GET", "/api/v1/dimmers", nil)["master"]; m != 1.0 {
		t.Errorf("master after undoing the drag: %v, want 1", m)
	}
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	if after := f.must(http.StatusOK, "GET", "/api/v1/layers", nil); !reflect.DeepEqual(before, after) {
		t.Errorf("after undoing the drag: %v, want %v", after, before)
	}
}

// Undoing the only look restores an empty stack, and a layer that stayed
// live through the change does not fade in again.
func TestUndoToEmptyAndWithoutABlink(t *testing.T) {
	f := newFixture(t, nil)
	f.push("porch", "#ff0000", nil)
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	if n := len(f.must(http.StatusOK, "GET", "/api/v1/layers", nil)["layers"].([]any)); n != 0 {
		t.Fatalf("%d layers after undoing to an empty stack", n)
	}
	f.render(time.Second)
	f.expect(f.porch, "000", "the porch after undoing the only look")

	// A layer with a slow fade-in, well past it; undo must not restart the fade.
	f.must(http.StatusCreated, "POST", "/api/v1/layers", map[string]any{"target": "porch", "effect": "solid",
		"params": map[string]any{"color": "#ff0000"}, "fade_in": "10 s", "fade_out": "0s"})
	f.render(20 * time.Second)
	f.expect(f.porch, "100", "the porch, faded in")
	f.push("shed", "#00ff00", nil)
	f.render(time.Second)
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	f.render(100 * time.Millisecond)
	f.expect(f.porch, "100", "the porch right after undo: it never left, so it does not fade in again")
	f.expect(f.shed, "000", "the shed after undo")
}

// served starts a fake controller: DDP on a free loopback UDP port, and its
// HTTP side (which keeps a log of every request) on a test server.
func served(t *testing.T, ctx context.Context, cfg fakewled.Config) (*fakewled.Device, string) {
	t.Helper()
	d, err := fakewled.New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go d.ServeUDP(ctx, pc)
	srv := httptest.NewServer(d.Handler())
	t.Cleanup(srv.Close)
	return d, pc.LocalAddr().String()
}

// shows waits until d shows a frame for which ok is true and returns it.
func shows(t *testing.T, d *fakewled.Device, what string, ok func([]byte) bool) []byte {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		w := d.Shown()
		got, _ := d.Frame()
		if ok(got) {
			return got
		}
		select {
		case <-w:
		case <-time.After(time.Until(deadline)):
			t.Fatalf("%s: %s: frame not shown", d.Config().Name, what)
		}
	}
}

// lastSent is a sink that keeps the last frame it was given for each
// controller, and passes it on.
type lastSent struct {
	output.Sink
	mu   sync.Mutex
	last map[string][]byte
}

func (s *lastSent) Send(f *output.Frame) error {
	s.mu.Lock()
	s.last[f.ID] = append(s.last[f.ID][:0], f.Data...)
	s.mu.Unlock()
	return s.Sink.Send(f)
}

func (s *lastSent) frame(id string) []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return bytes.Clone(s.last[id])
}

// Undo is a restore of a look stack, never a power command: against fake
// controllers, an apply and its undo send frames and nothing else, the
// lights go back to exactly what they showed, and no controller is ever
// asked to turn off.
func TestUndoNeverSendsAPowerCommand(t *testing.T) {
	ctx := t.Context()
	shed, shedAddr := served(t, ctx, fakewled.Config{Name: "shed", Pixels: 604, Channels: "rgbw"})
	yard, yardAddr := served(t, ctx, fakewled.Config{Name: "yard", Pixels: 480, Channels: "rgb"})
	mc := clock.NewManual(t0)
	sent := &lastSent{last: map[string][]byte{}}
	a, err := app.New(app.Options{
		ConfigDir: copyDir(t, exampleDir+"/config"), Clock: mc, Log: slog.New(slog.DiscardHandler), Effects: RegisterEffects,
		NewSink: func(a *app.App) (output.Sink, error) {
			sent.Sink = ddp.New([]ddp.Target{{ID: "shed", Addr: shedAddr}, {ID: "yard", Addr: yardAddr}}, ddp.Options{})
			return sent, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	srv := httpserver.New("", Mount)
	if err := srv.Mount(a); err != nil {
		t.Fatal(err)
	}
	f := &fixture{t: t, app: a, clock: mc, h: srv.Handler()}
	frame := func() {
		t.Helper()
		mc.Advance(100 * time.Millisecond)
		if err := a.RenderFrame(a.Ticker.Next()); err != nil {
			t.Fatal(err)
		}
	}
	lit := func(b []byte) bool { return bytes.ContainsFunc(b, func(r rune) bool { return r != 0 }) }
	// The porch rail is the yard controller's pixels from 390. The power
	// limiter may scale a level down, so a color is its channel alone.
	red := func(b []byte) bool { return len(b) >= 480*3 && b[390*3] > 0 && b[390*3+1] == 0 && b[390*3+2] == 0 }
	blue := func(b []byte) bool { return len(b) >= 480*3 && b[390*3] == 0 && b[390*3+2] > 0 }

	// same compares two shown frames. The output stage dithers the last bit
	// from frame to frame, so a level may differ by one.
	same := func(x, y []byte) bool {
		if len(x) != len(y) {
			return false
		}
		for i := range x {
			if d := int(x[i]) - int(y[i]); d < -1 || d > 1 {
				return false
			}
		}
		return true
	}

	// Two looks on the lights.
	f.push("porch", "#ff0000", nil)
	f.push("shed", "#00ff00", nil)
	// The power limiter eases its scale over a few frames: let it settle,
	// and wait for each controller to show the last frame it was sent (the
	// sink sends the newest it has, so it is never passed over).
	settle := func() {
		t.Helper()
		for range 40 {
			frame()
		}
		for _, d := range []*fakewled.Device{shed, yard} {
			last := sent.frame(d.Config().Name)
			shows(t, d, "the last frame sent", func(b []byte) bool { return bytes.Equal(b, last) })
		}
	}
	settle()
	yardBefore := append([]byte(nil), shows(t, yard, "the porch in red", red)...)
	shedBefore := append([]byte(nil), shows(t, shed, "the shed lit", lit)...)
	before := f.must(http.StatusOK, "GET", "/api/v1/layers", nil)

	// Apply a third over everything, then undo it.
	f.push("all", "#0000ff", nil)
	frame()
	shows(t, yard, "the porch in blue", blue)
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	settle()
	if got := shows(t, yard, "the porch in red again", red); !same(got, yardBefore) {
		t.Error("yard: the frame after undo differs from the frame before the apply")
	}
	if got := shows(t, shed, "the shed as before", func(b []byte) bool { return same(b, shedBefore) }); !same(got, shedBefore) {
		t.Error("shed: the frame after undo differs from the frame before the apply")
	}
	if after := f.must(http.StatusOK, "GET", "/api/v1/layers", nil); !reflect.DeepEqual(before, after) {
		t.Errorf("stack after undo: %v, want %v", after, before)
	}

	// Undo to an empty stack: dark frames, still no power command.
	f.must(http.StatusOK, "DELETE", "/api/v1/layers", nil)
	frame()
	f.push("porch", "#ff0000", nil)
	frame()
	f.must(http.StatusOK, "POST", "/api/v1/undo", nil)
	frame()
	shows(t, yard, "dark after undoing to an empty stack", func(b []byte) bool { return len(b) > 0 && !lit(b) })

	for _, d := range []*fakewled.Device{shed, yard} {
		for _, r := range d.Requests() {
			if r.PowerOff() {
				t.Errorf("%s was sent a power-off: %s %s %s", d.Config().Name, r.Method, r.Path, r.Body)
			}
			if r.Method != http.MethodGet {
				t.Errorf("%s was sent %s %s: an apply and its undo send frames only", d.Config().Name, r.Method, r.Path)
			}
		}
	}
	// The log itself works: a power-off sent to a fake is seen as one.
	rec := httptest.NewRecorder()
	yard.Handler().ServeHTTP(rec, httptest.NewRequest("POST", "/json/state", bytes.NewReader([]byte(`{"on":false}`))))
	reqs := yard.Requests()
	if n := len(reqs); n == 0 || !reqs[n-1].PowerOff() {
		t.Fatalf("the fake did not record a power-off sent to it: %v", reqs)
	}
	if (fakewled.Request{Method: "POST", Path: "/json/state", Body: `{"on":true,"bri":128}`}).PowerOff() {
		t.Error("turning on is not a power-off")
	}
}
