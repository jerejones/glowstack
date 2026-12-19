// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jerejones/glowstack/internal/frames"
)

// wsClient is a test connection to /api/v1/ws on a listening server.
type wsClient struct {
	t  *testing.T
	f  *fixture
	ws *websocket.Conn
}

func dialWS(t *testing.T, f *fixture) *wsClient {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	srv := f.srv
	done := make(chan struct{})
	go func() { defer close(done); _ = srv.Service()(ctx, f.app) }()
	t.Cleanup(func() { cancel(); <-done })
	return connectWS(t, f)
}

func connectWS(t *testing.T, f *fixture) *wsClient {
	t.Helper()
	ctx := t.Context()
	addr, err := f.srv.ListenAddr(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ws, _, err := websocket.Dial(ctx, "ws://"+addr.String()+"/api/v1/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	ws.SetReadLimit(1 << 24)
	t.Cleanup(func() { ws.CloseNow() })
	return &wsClient{t: t, f: f, ws: ws}
}

func (c *wsClient) send(m map[string]any) {
	c.t.Helper()
	b, _ := json.Marshal(m)
	if err := c.ws.Write(context.Background(), websocket.MessageText, b); err != nil {
		c.t.Fatal(err)
	}
}

// update reads until an update of type typ for which ok is true.
func (c *wsClient) update(typ string, ok func(data map[string]any) bool) map[string]any {
	c.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		k, b, err := c.ws.Read(ctx)
		if err != nil {
			c.t.Fatalf("waiting for %s: %v", typ, err)
		}
		if k != websocket.MessageText {
			continue
		}
		var m struct {
			Type  string          `json:"type"`
			Data  json.RawMessage `json:"data"`
			Error string          `json:"error"`
		}
		if err := json.Unmarshal(b, &m); err != nil {
			c.t.Fatal(err)
		}
		if m.Type == "error" && typ != "error" {
			c.t.Fatalf("waiting for %s: error %s", typ, m.Error)
		}
		if m.Type == typ {
			if m.Type == "error" {
				return map[string]any{"error": m.Error}
			}
			var data map[string]any
			_ = json.Unmarshal(m.Data, &data) // some topics are lists
			if ok == nil || ok(data) {
				return data
			}
		}
	}
}

// frame renders house frames until a binary frame arrives, and returns it.
func (c *wsClient) frame() []byte {
	c.t.Helper()
	got := make(chan []byte, 1)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	go func() {
		for {
			k, b, err := c.ws.Read(ctx)
			if err != nil {
				close(got)
				return
			}
			if k == websocket.MessageBinary {
				got <- b
				return
			}
		}
	}()
	tick := time.NewTicker(20 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case b, ok := <-got:
			if !ok {
				c.t.Fatal("no frame")
			}
			if len(b) < 2 || b[0] != frames.Version {
				c.t.Fatalf("frame header % x", b[:min(len(b), 8)])
			}
			return b
		case <-tick.C:
			c.f.render(50 * time.Millisecond)
		}
	}
}

func TestWSTopicsAndHouseFrames(t *testing.T) {
	f := newFixture(t, nil)
	c := dialWS(t, f)
	for _, topic := range Topics {
		c.update(topic, nil)
	}
	id := f.push("porch", "#ff0000", nil)
	c.update("house", func(d map[string]any) bool {
		ls := d["layers"].([]any)
		return len(ls) == 1 && ls[0].(map[string]any)["id"] == id
	})
	f.must(http.StatusOK, "PUT", "/api/v1/dimmers", map[string]any{"master": 0.5})
	c.update("dimmers", func(d map[string]any) bool { return d["master"] == 0.5 })

	if b := c.frame(); b[1]&frames.FlagOwn != 0 {
		t.Errorf("a house frame is flagged as the viewer's own: % x", b[:4])
	}
	c.send(map[string]any{"type": "ack"})
	c.frame()

	// A message the server doesn't know comes back as an error.
	c.send(map[string]any{"type": "nonsense"})
	if e := c.update("error", nil); e["error"] == "" {
		t.Error("no error for an unknown message")
	}
}

func TestWSPreviewsArePrivate(t *testing.T) {
	f := newFixture(t, nil)
	f.push("porch", "#ff0000", nil)
	c := dialWS(t, f)
	c.update("house", nil)
	c.frame()

	// Try-on: the client's own frames, and the house is unchanged.
	c.send(map[string]any{"type": "preview", "mode": "tryon",
		"layers": []any{map[string]any{"target": "shed", "effect": "solid", "params": map[string]any{"color": "#0000ff"}}}})
	c.send(map[string]any{"type": "ack"})
	if b := c.frame(); b[1]&frames.FlagOwn == 0 {
		t.Errorf("a try-on frame isn't flagged as the viewer's own: % x", b[:4])
	}
	if n := f.app.Stack.Len(); n != 1 {
		t.Errorf("a try-on changed the house: %d layers", n)
	}

	// A show, paused 5 s in.
	c.send(map[string]any{"type": "preview", "mode": "show", "show": "evening", "at": 5, "paused": true})
	c.send(map[string]any{"type": "ack"})
	if b := c.frame(); b[1]&frames.FlagOwn == 0 || b[1]&frames.FlagPaused == 0 {
		t.Errorf("a paused show preview's flags: %#x", b[1])
	}

	// A show that doesn't exist is refused.
	c.send(map[string]any{"type": "preview", "mode": "show", "show": "no-such-show"})
	c.update("error", nil)

	// Back to the house.
	c.send(map[string]any{"type": "preview", "mode": "house"})
	c.send(map[string]any{"type": "ack"})
	if b := c.frame(); b[1]&frames.FlagOwn != 0 {
		t.Errorf("back on the house, flags %#x", b[1])
	}
}

// A rate too small to be a ticker's period is clamped, not a panic.
func TestWSTinyRateIsClamped(t *testing.T) {
	f := newFixture(t, nil)
	c := dialWS(t, f)
	c.update("calibration", nil)
	c.send(map[string]any{"type": "frames", "rate": 1e-20})
	c.send(map[string]any{"type": "nonsense"}) // still served: the error comes back
	c.update("error", nil)
	var cn conn
	for rate, want := range map[float64]float64{1e-20: MinFPS, -3: 0, 0: 0, 10: 10, 1e9: MaxFPS} {
		(&API{}).receive(&cn, fmt.Appendf(nil, `{"type":"frames","rate":%g}`, rate))
		if cn.rate != want {
			t.Errorf("rate %g: %g, want %g", rate, cn.rate, want)
		}
	}
}
