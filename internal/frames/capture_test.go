// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package frames

import (
	"log/slog"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
)

func TestCaptureHouse(t *testing.T) {
	a, err := app.New(app.Options{ConfigDir: "../../examples/fictional/config", Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	want := false
	var got []*Frame
	CaptureHouse(a, 20, func() bool { return want }, func(fr *Frame) { got = append(got, fr) })

	t0 := time.Unix(1_700_000_000, 0)
	render := func(ms int) {
		t.Helper()
		at := t0.Add(time.Duration(ms) * time.Millisecond)
		if err := a.RenderFrame(clock.Frame{Time: at, T: clock.Seconds(at)}); err != nil {
			t.Fatal(err)
		}
	}
	render(0)
	if len(got) != 0 {
		t.Fatalf("captured %d frames nobody wanted", len(got))
	}
	want = true
	// A 40 fps loop: every other frame at 20 fps.
	for ms := 25; ms <= 500; ms += 25 {
		render(ms)
	}
	if len(got) < 9 || len(got) > 11 {
		t.Errorf("captured %d frames in half a second at 20 fps, want about 10", len(got))
	}
	fr := got[len(got)-1]
	if fr.Preview || len(fr.RGB) != 3*len(a.Current().Layout.Pixels) || fr.Gen != a.Current().Gen {
		t.Errorf("frame: preview %v, %d bytes for %d lights, gen %d", fr.Preview, len(fr.RGB), len(a.Current().Layout.Pixels), fr.Gen)
	}
}
