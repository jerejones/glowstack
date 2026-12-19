// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/wled"
)

const applyPath = "/api/v1/layers/apply"

func TestApplyRefusalIsAtomic(t *testing.T) {
	f := newFixture(t, nil)
	f.push("porch", "#ff0000", nil)
	f.push("yard", "#0000ff", nil)
	f.must(200, "POST", "/api/v1/undo", nil)
	s := f.app.Stack
	before, version, history := s.Snapshot(), s.Version(), f.app.UndoState()
	entries := f.app.Journal.Entries()
	f.must(400, "POST", applyPath, `{"only":true,"items":[]}`)
	f.must(400, "POST", applyPath, `{"items":[{"edit":"1"}]}`)
	for _, bad := range []string{
		`{"effect":"solid","target":"missing"}`,
		`{"effect":"solid","target":"porch","params":{"color":"wrong"}}`,
		`{"edit":"1","params":{"unknown":2}}`,
		`{"edit":"1","except":["porch"]}`,
		`{"edit":"1","until":"2020-01-01T00:00:00Z"}`,
		`{"edit":"1"},{"edit":"1"}`,
		`{"edit":""}`,
	} {
		f.must(400, "POST", applyPath, `{"only":true,"items":[{"effect":"solid","target":"yard"},`+bad+`]}`)
	}
	f.must(404, "POST", applyPath, `{"only":true,"items":[{"edit":"1","opacity":0.2},{"edit":"3"}]}`)
	if !reflect.DeepEqual(s.Snapshot(), before) || s.Version() != version || f.app.UndoState() != history || !reflect.DeepEqual(f.app.Journal.Entries(), entries) {
		t.Fatal("refusal changed the stack or history")
	}
	if got := f.push("yard", "#0000ff", nil); got != "3" {
		t.Fatalf("next id = %s", got)
	}
}

func TestApplyPlacement(t *testing.T) {
	for _, only := range []bool{false, true} {
		f := newFixture(t, nil)
		s := f.app.Stack
		id := f.push("everything", "#ff0000", nil)
		f.push("porch", "#0000ff", map[string]any{"owner": stack.OwnerSchedule})
		old, _ := s.Get(id)
		_, err := s.Push(journal.API, stack.Layer{ID: "cal", Owner: stack.OwnerCalibration, Ephemeral: true, Effect: "solid", Target: "yard"})
		if err != nil {
			t.Fatal(err)
		}
		v := s.Version()
		var events []stack.Event
		s.OnEvent(func(ev stack.Event) { events = append(events, ev) })
		out := f.must(200, "POST", applyPath, map[string]any{"only": only, "items": []any{
			map[string]any{"edit": id, "brightness": 0.6},
			map[string]any{"effect": "solid", "target": "porch", "params": map[string]any{"color": "#0000ff"}, "fade_in": "0s"},
			map[string]any{"effect": "solid", "target": "porch", "params": map[string]any{"color": "#00ff00"}, "fade_in": "0s"},
		}})
		want := "cal,4,3,2,1"
		if only {
			want = "cal,4,3,1"
		}
		if got := f.ids("/api/v1/layers"); got != want || !slices.Equal(strs(out["ids"]), []string{"1", "3", "4"}) {
			t.Fatalf("only=%t: stack %s reply %v", only, got, out)
		}
		edited, _ := s.Get(id)
		if len(events) != 1 || len(events[0].Was) != len(events[0].Layers) || s.Version() != v+1 || edited.Seed != old.Seed || edited.Created != old.Created || edited.Params["brightness"] != 0.6 {
			t.Fatalf("events %v edited %+v", events, edited)
		}
		f.render(0)
		f.expect(f.porch, "010", "last addition on top")
		f.must(200, "POST", "/api/v1/undo", nil)
		if got := f.ids("/api/v1/layers"); got != "cal,2,1" {
			t.Fatalf("undo: %s", got)
		}
	}
}

func TestApplyOnlyKeepsDimmersAndFades(t *testing.T) {
	f := newFixture(t, nil)
	f.must(200, "PUT", "/api/v1/dimmers", `{"master":0.75,"zones":{"porch":0.5}}`)
	f.push("porch", "#ff0000", map[string]any{"fade_out": "2s"})
	f.render(0)
	before := f.pix[f.porch].R
	f.must(200, "POST", applyPath, `{"only":true,"items":[{"effect":"solid","target":"shed","fade_in":"2s","params":{"color":"#00ff00"}}]}`)
	f.render(time.Second)
	if got := f.pix[f.porch].R; got <= 0 || got >= before {
		t.Fatalf("outgoing red %v, started at %v", got, before)
	}
	green := f.pix[f.shed].G
	f.render(time.Second)
	f.expect(f.porch, "000", "fade completed")
	if green <= 0 || green >= f.pix[f.shed].G {
		t.Fatalf("incoming green %v, ended at %v", green, f.pix[f.shed].G)
	}
	levels := f.must(200, "GET", "/api/v1/dimmers", nil)
	if levels["master"] != 0.75 || levels["zones"].(map[string]any)["porch"] != 0.5 {
		t.Fatalf("dimmers changed: %v", levels)
	}
}

// Library PUTs reply with a list, unlike the object replies fixture.must reads.
func (f *fixture) putLibrary(path, body string) {
	f.t.Helper()
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, httptest.NewRequest("PUT", Prefix+path, strings.NewReader(body)))
	if rec.Code != 200 {
		f.t.Fatalf("PUT %s: %d %s", path, rec.Code, rec.Body)
	}
}

func TestApplyConcurrentWriters(t *testing.T) {
	f := newFixture(t, nil)
	f.putLibrary("location", `{"latitude":30,"longitude":-81,"time_zone":"UTC"}`)
	f.putLibrary("schedule/evening", `{"look":"slow-crawl","place":"yard","start":{"at":"18:01"},"end":{"for":"1 h"},"days":["thu"],"on":true}`)
	f.clock.Advance(time.Minute)
	devices := wled.New(wled.Options{Bind: "127.0.0.1:0"})
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- devices.Service()(ctx, f.app) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()
	if err := devices.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	addr := "http://" + devices.Addrs()["porch"].String() + "/json/state"
	s := f.app.Stack
	s.OnChange(func() {
		if n := len(s.ByOwner(stack.OwnerAPI)); n%2 != 0 {
			t.Errorf("partial pair published: %d", n)
		}
	})
	var wg sync.WaitGroup
	start := make(chan struct{})
	wg.Go(func() {
		<-start
		f.app.Schedule.Tick(f.clock.Now())
	})
	wg.Go(func() {
		<-start
		if _, err := f.app.Reload(); err != nil {
			t.Error(err)
		}
	})
	wg.Go(func() {
		<-start
		resp, err := http.Post(addr, "application/json", strings.NewReader(`{"seg":[{"id":0,"on":true}]}`))
		if err != nil {
			t.Error(err)
			return
		}
		resp.Body.Close()
		if resp.StatusCode != 200 {
			t.Errorf("WLED: %s", resp.Status)
		}
	})
	const pair = `"items":[{"target":"shed","effect":"solid"},{"target":"shed","preset":"slow-crawl"}]`
	close(start)
	for range 8 {
		f.must(200, "POST", applyPath, `{"only":false,`+pair+`}`)
	}
	wg.Wait()
	if len(s.ByOwner(stack.OwnerSchedule)) != 1 || len(s.ByOwner(stack.WLEDOwner("porch", 0))) != 1 || len(s.ByOwner(stack.OwnerAPI)) != 16 {
		t.Fatalf("lost concurrent writes: %v", s.List())
	}
	f.must(200, "POST", applyPath, `{"only":true,`+pair+`}`)
	if s.Len() != 2 {
		t.Fatalf("Only left other layers: %v", s.List())
	}
}
