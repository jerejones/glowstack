// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/fakewled"
)

func TestSkip(t *testing.T) {
	cfgs := []fakewled.Config{{Name: "a"}, {Name: "b"}, {Name: "c"}}
	got, err := without(cfgs, names(" a, c,"))
	if err != nil || len(got) != 1 || got[0].Name != "b" {
		t.Fatalf("without a, c: %v %v", got, err)
	}
	if _, err := without([]fakewled.Config{{Name: "a"}}, names("x")); err == nil {
		t.Error("skipping an unknown fake isn't an error")
	}
	if err := known(cfgs, names("b,z")); err == nil {
		t.Error("an unknown stoppable fake isn't an error")
	}
}

// A stopped fake stops answering, and answers again when started.
func TestStopAndStart(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close()
	d, err := fakewled.New(fakewled.Config{Name: "t", Listen: addr, Pixels: 10})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	f := newFleet(ctx, slog.New(slog.DiscardHandler))
	defer func() { cancel(); f.wg.Wait() }()

	client := &http.Client{Timeout: time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	answers := func() bool {
		resp, err := client.Get("http://" + addr + "/json/info")
		if err != nil {
			return false
		}
		resp.Body.Close()
		return resp.StatusCode == http.StatusOK
	}
	eventually := func(want bool) {
		t.Helper()
		for range 100 {
			if answers() == want {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("answers: want %v", want)
	}

	f.start(d)
	eventually(true)
	f.stop("t")
	if answers() {
		t.Fatal("a stopped fake answers")
	}
	f.start(d)
	f.start(d) // already running: no second listener
	eventually(true)
	if f.ctx.Err() != nil {
		t.Fatal("starting a running fake failed the fleet")
	}
}
