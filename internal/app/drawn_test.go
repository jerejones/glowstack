// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"math"
	"runtime"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// draggedFrames are the hashes of the frames TestADragDrawsWhatItDrewBefore
// draws, computed at 524a3515, before an edit kept a look's geometry was
// tested against one built again rather than against stored frames, and
// recorded again when the fictional site's plan drawing gave way to its
// 3-D scene.
var draggedFrames = []string{
	"23d4e805d36dd6ab434f74a2",
	"7864a4d9af371b2f2d0f1844",
	"d4acda760db3e6f91decab08",
	"f3d196cb38db6610d1154674",
	"bc45c1dff0ea094704d6f12a",
	"b64d91d6eaf0b194c58da460",
	"c9bb735766ce334166d0c194",
	"e3d7a2866d3afc5f67923809",
	"02f02cb8c8cbb1fe246e1cf5",
	"f7c94d2f854fe49dee105250",
	"cfa858906f4d7eb4cff596e4",
}

// frameHash is a frame's channels hashed bit for bit.
func frameHash(px []color.Color) string {
	h := sha256.New()
	var b [4]byte
	for _, p := range px {
		for _, ch := range []float32{p.R, p.G, p.B, p.W, p.A} {
			binary.LittleEndian.PutUint32(b[:], math.Float32bits(ch))
			h.Write(b[:])
		}
	}
	return hex.EncodeToString(h.Sum(nil)[:12])
}

// A drag draws, frame for frame, what it drew before: four looks on the
// small site (a gradient, a chase on a place with a part taken off and
// fading in, a firework and the evening show with its comets on), edited
// as drags edit them (speeds through zero, a cue's speed, values, a
// palette, the direction, offset and travel, the place), then saved and
// started again, then the firework taken off and fading out until it is
// gone, then a look put on fading in. The frames are held to hashes
// stored before, so a change of what the engine draws fails here even
// where a look built again would draw the same.
//
// It also holds a restart to the app that went on without one: once the
// looks an app restores have faded in again (stack.Restore), it draws
// what it would have drawn had it gone on, bit for bit.
func TestADragDrawsWhatItDrewBefore(t *testing.T) {
	t.Parallel()
	c := clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC))
	data := dataDir(t)
	a, on := newFramerOn(t, c, data), newFramer(t, c) // on is never restarted
	push := func(l stack.Layer) string {
		t.Helper()
		var id string
		for _, f := range []*framer{a, on} {
			got, err := f.Stack.Push(journal.API, l)
			if err != nil {
				t.Fatal(err)
			}
			id = got.ID
		}
		return id
	}
	edit := func(id string, fn func(*stack.Layer)) {
		t.Helper()
		for _, f := range []*framer{a, on} {
			if _, err := f.Stack.Edit(journal.API, id, fn); err != nil {
				t.Fatalf("editing %s: %v", id, err)
			}
		}
	}
	set := func(path string, v any) func(*stack.Layer) { return func(l *stack.Layer) { setParam(l, path, v) } }
	var got []string
	fadingIn := false // a's looks fading in again after the restart
	draw := func(after time.Duration) {
		t.Helper()
		c.Advance(after)
		px := a.frame(t, c.Now())
		got = append(got, frameHash(px))
		if other := on.frame(t, c.Now()); fadingIn {
			fadingIn = false
		} else if i := firstDifferent(px, other); i >= 0 {
			t.Fatalf("frame %d: light %d differs from the app that was not started again", len(got)-1, i)
		}
	}

	gradient := push(stack.Layer{Target: "everything", Effect: "gradient", Seed: 2,
		Params: map[string]any{"fade_in": "0s", "speed": "0.3 m/s", "span": "1.5 m"}})
	chaseLook := stack.Layer{Effect: "chase", Seed: 4,
		Params: map[string]any{"fade_in": "2s", "speed": "1 m/s", "tail": "1.5 m", "colors": []any{"#ff4000", "#00a0ff"}, "overlay": true}}
	chaseLook.SetPlace([]string{"shed", "yard", "porch"}, []string{"shed-north"})
	chase := push(chaseLook)
	firework := push(stack.Layer{Target: "everything", Effect: "burst", Seed: 6, Params: map[string]any{"fade_in": "0s", "fade_out": "1s",
		"centers": []any{map[string]any{"x": "6 m", "y": "-4 m", "z": "0 m"}}, "rate": "3 /s", "life": "2.5 s", "speed": "5 m/s", "width": "1 m"}})
	show := push(stack.Layer{Target: "everything", Effect: "evening", Seed: 8, Params: map[string]any{"fade_in": "0s", "opacity": 0.7}})
	draw(time.Second) // 0: the chase fading in, the show at dusk

	c.Advance(8 * time.Second) // the show's comets are on
	edit(chase, set("speed", "0.2 m/s"))
	edit(firework, set("speed", "7 m/s"))
	draw(250 * time.Millisecond) // 1
	edit(chase, set("speed", "0 m/s"))
	edit(show, set("comets.speed", "-1.5 m/s"))
	draw(250 * time.Millisecond) // 2
	edit(chase, set("speed", "-0.8 m/s"))
	edit(show, set("opacity", 0.45))
	edit(gradient, set("brightness", 0.6))
	edit(gradient, set("palette", "Ocean"))
	draw(250 * time.Millisecond) // 3
	edit(chase, func(l *stack.Layer) { l.TakeOffArea("yard") })
	edit(gradient, set("reverse", true))
	edit(gradient, set("offset", "1 m"))
	draw(250 * time.Millisecond) // 4
	edit(chase, func(l *stack.Layer) { l.AddArea("yard") })
	edit(gradient, set("mapping", "east-west"))
	draw(250 * time.Millisecond) // 5

	if err := a.Close(); err != nil { // saves its state
		t.Fatal(err)
	}
	c.Advance(3 * time.Second)
	a = newFramerOn(t, c, data)
	fadingIn = true
	draw(25 * time.Millisecond)   // 6: started again, its looks fading in again
	draw(2500 * time.Millisecond) // 7: and in

	for _, f := range []*framer{a, on} {
		if err := f.Stack.Remove(journal.API, firework); err != nil {
			t.Fatal(err)
		}
	}
	draw(400 * time.Millisecond) // 8: the firework fading out
	draw(time.Second)            // 9: gone
	push(stack.Layer{Target: "porch", Effect: "chase", Seed: 10,
		Params: map[string]any{"fade_in": "1s", "speed": "-0.7 m/s", "tail": "0.5 m", "blend": "add"}})
	draw(500 * time.Millisecond) // 10: a look fading in

	if runtime.GOARCH != "amd64" {
		t.Skip("the stored hashes are amd64's: other architectures may fuse multiply-adds")
	}
	if len(draggedFrames) == 0 {
		for _, h := range got {
			t.Logf("%q,", h)
		}
		t.Fatal("no frames to compare with")
	}
	for i := range got {
		if got[i] != draggedFrames[i] {
			t.Errorf("frame %d differs from before (%s, want %s)", i, got[i], draggedFrames[i])
		}
	}
}
