// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpserver

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// lines is a slog handler that hands each record's message and path on.
type lines chan [2]string

func (l lines) Enabled(context.Context, slog.Level) bool { return true }
func (l lines) Handle(_ context.Context, r slog.Record) error {
	path := ""
	r.Attrs(func(a slog.Attr) bool {
		if a.Key == "path" {
			path = a.Value.String()
		}
		return true
	})
	l <- [2]string{r.Message, path}
	return nil
}
func (l lines) WithAttrs([]slog.Attr) slog.Handler { return l }
func (l lines) WithGroup(string) slog.Handler      { return l }

// TestUnansweredIsLogged: a request held past UnansweredAfter is logged
// as the server's and unanswered while it is held, then as answered late
// once its handler returns (T-site: what tells a server that never
// answered from a browser that never sent the request). A websocket's
// upgrade, however long it lasts, says nothing.
func TestUnansweredIsLogged(t *testing.T) {
	was := UnansweredAfter
	UnansweredAfter = time.Millisecond
	t.Cleanup(func() { UnansweredAfter = was })
	got := make(lines, 8)
	gate := make(chan struct{})
	s := New("")
	s.log = slog.New(got)
	entered := make(chan struct{})
	s.HandleFunc("GET /held", func(http.ResponseWriter, *http.Request) { <-gate })
	s.HandleFunc("GET /up", func(http.ResponseWriter, *http.Request) { close(entered); <-gate })
	h := s.Handler()
	next := func(what string) [2]string {
		select {
		case l := <-got:
			return l
		case <-time.After(10 * time.Second):
			t.Fatalf("%s: nothing logged within 10 s", what)
			return [2]string{}
		}
	}

	// An upgrade, in its handler before the held request starts and held until after it: it logs nothing, so the
	// lines are the held request's alone (were it logged, its two lines are written before upDone closes).
	up := httptest.NewRequest("GET", "/up", nil)
	up.Header.Set("Upgrade", "websocket")
	upDone := make(chan struct{})
	go func() { h.ServeHTTP(httptest.NewRecorder(), up); close(upDone) }()
	<-entered

	done := make(chan struct{})
	go func() {
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/held?gen=4", nil))
		close(done)
	}()
	if l := next("while held"); l != [2]string{"http request unanswered", "/held?gen=4"} {
		t.Fatalf("while held: %v, want the held request logged as unanswered", l)
	}
	close(gate)
	<-done
	<-upDone
	if l := next("once answered"); l != [2]string{"http request answered late", "/held?gen=4"} {
		t.Fatalf("once answered: %v, want it logged as answered late", l)
	}
	select {
	case l := <-got:
		t.Fatalf("logged %v as well; the upgrade says nothing", l)
	default:
	}
}

func TestSessionQueryRedactedInUnansweredLog(t *testing.T) {
	was := UnansweredAfter
	UnansweredAfter = time.Millisecond
	t.Cleanup(func() { UnansweredAfter = was })
	got := make(lines, 4)
	gate := make(chan struct{})
	s := New("")
	s.log = slog.New(got)
	s.HandleFunc("GET /ws", func(http.ResponseWriter, *http.Request) { <-gate })
	h := s.Handler()
	done := make(chan struct{})
	go func() {
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/ws?session=secret-token&gen=2", nil))
		close(done)
	}()
	l := <-got
	close(gate)
	<-done
	if l[1] != "/ws?gen=2&session=REDACTED" {
		t.Fatalf("logged path = %q, want session redacted", l[1])
	}
}

func TestCrossOriginPostRejected(t *testing.T) {
	s := New("")
	s.HandleFunc("POST /mutate", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	h := s.Handler()

	// Cross-site browser POST is blocked.
	req := httptest.NewRequest("POST", "http://glowstack.local/mutate", nil)
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site POST: status %d, want 403", rec.Code)
	}

	// Same-origin browser POST succeeds.
	same := httptest.NewRequest("POST", "http://glowstack.local/mutate", nil)
	same.Header.Set("Sec-Fetch-Site", "same-origin")
	same.Header.Set("Origin", "http://glowstack.local")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, same)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("same-origin POST: status %d, want 204", rec.Code)
	}

	// Non-browser client (no Origin / Sec-Fetch-Site) succeeds.
	cli := httptest.NewRequest("POST", "http://glowstack.local/mutate", nil)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, cli)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("non-browser POST: status %d, want 204", rec.Code)
	}
}
