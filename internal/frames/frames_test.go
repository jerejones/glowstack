// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package frames

import (
	"bytes"
	"encoding/binary"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/units"
)

func TestDisplayEncoding(t *testing.T) {
	// Authored colors show as authored.
	for _, v := range []uint8{0, 32, 64, 128, 200, 255} {
		if got := Display(color.Linear(units.Color{R: v}).R); got != v {
			t.Errorf("Display(%d) = %d", v, got)
		}
	}
	if Display(float32(math.NaN())) != 0 || Display(-1) != 0 || Display(7) != 255 {
		t.Error("out of range values")
	}
}

func TestDisplayRGBWTellsWarmWhiteFromRGBWhite(t *testing.T) {
	for _, tc := range []struct {
		name string
		in   units.Color
		want [3]byte
	}{
		{"RGB white", units.Color{R: 255, G: 255, B: 255}, [3]byte{255, 255, 255}},
		{"warm white", units.Color{W: 255}, [3]byte{255, 196, 128}},
		{"dim warm white", units.Color{W: 128}, [3]byte{128, 98, 64}},
		{"RGB plus warm white", units.Color{R: 100, G: 40, W: 128}, [3]byte{228, 138, 64}},
		{"RGB unchanged", units.Color{R: 18, G: 52, B: 86}, [3]byte{18, 52, 86}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := DisplayRGBW(color.Linear(tc.in)); got != tc.want {
				t.Fatalf("DisplayRGBW = %v, want %v", got, tc.want)
			}
		})
	}
}

// TestEncode pins the message byte for byte: the live map's page and the
// new UI both read it.
func TestEncode(t *testing.T) {
	s := &Frame{Seq: 7, T: 1767290400.25, Preview: true, Paused: true, RGB: make([]byte, 3*10)}
	for i := range s.RGB {
		s.RGB[i] = byte(i)
	}
	all := Encode(nil, s, []Range{{0, 9}})
	want := []byte{1, 3, 0, 0, 7, 0, 0, 0}
	want = binary.LittleEndian.AppendUint64(want, math.Float64bits(1767290400.25))
	want = append(want, s.RGB...)
	if !bytes.Equal(all, want) {
		t.Fatalf("message\n got % x\nwant % x", all, want)
	}
	if HeaderSize != 16 || Version != 1 || FlagOwn != 1 || FlagPaused != 2 {
		t.Errorf("constants changed: header %d, version %d, flags %d %d", HeaderSize, Version, FlagOwn, FlagPaused)
	}
	sub := Encode(nil, &Frame{Seq: 1, RGB: s.RGB}, []Range{{1, 2}, {8, 8}})
	if sub[1] != 0 || !bytes.Equal(sub[HeaderSize:], []byte{3, 4, 5, 6, 7, 8, 24, 25, 26}) {
		t.Errorf("subset flags %d payload %v", sub[1], sub[HeaderSize:])
	}
	// Appends, reusing dst.
	buf := make([]byte, 0, 64)
	if got := Encode(buf, s, []Range{{0, 0}}); len(got) != HeaderSize+3 || &got[0] != &buf[:1][0] {
		t.Errorf("did not append into dst")
	}
}

func TestRanges(t *testing.T) {
	if rs := Ranges([]int32{1, 2, 3, 7, 9, 10}); !slices.Equal(rs, []Range{{1, 3}, {7, 7}, {9, 10}}) {
		t.Errorf("Ranges %v", rs)
	}
	if rs := Ranges(nil); rs != nil {
		t.Errorf("Ranges(nil) = %v", rs)
	}
	if n := Count([]Range{{1, 3}, {7, 7}, {9, 10}}); n != 6 {
		t.Errorf("Count = %d", n)
	}
}

func TestAreaRanges(t *testing.T) {
	cfg, err := config.Load("../../examples/fictional/config", "../../examples/fictional/data")
	if err != nil {
		t.Fatal(err)
	}
	l, err := layout.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	all, unknown := AreaRanges(l, nil)
	if len(all) != 1 || all[0] != (Range{0, int32(len(l.Pixels) - 1)}) || unknown != nil {
		t.Errorf("everything: %v %v", all, unknown)
	}
	rs, unknown := AreaRanges(l, []string{"porch", "nowhere", "porch", "shed"})
	if !slices.Equal(unknown, []string{"nowhere"}) {
		t.Errorf("unknown %v", unknown)
	}
	porch, _ := l.Area("porch")
	shed, _ := l.Area("shed")
	if Count(rs) != len(porch.Pixels)+len(shed.Pixels) {
		t.Errorf("%d pixels in %v; porch %d, shed %d", Count(rs), rs, len(porch.Pixels), len(shed.Pixels))
	}
}

func TestPowerEstimateUsesAutoWhiteWireChannels(t *testing.T) {
	cfg := &config.Controller{Channels: "rgbw", White: "auto", Power: &config.Power{LedMA: config.LedMA{R: 10, G: 10, B: 10, W: 20, Idle: 1}}}
	l := &layout.Layout{Controllers: []layout.Controller{{ID: "shed", Pixels: 1, Config: cfg}}}
	b := render.NewBuffer(1)
	b.Pix[0] = color.Color{W: 1, A: 1}
	// Auto mode folds authored W into RGB (30 mA) and conservatively counts
	// WLED's derived W channel (up to max(R, G, B) = 20 mA) plus idle (1 mA),
	// rather than explicit mode's 20 mA W + 1 mA idle.
	if got := EstimatePower(l, b)[0].MA; got != 51 {
		t.Errorf("auto-white estimate = %v mA, want 51", got)
	}
	cfg.White = "explicit"
	if got := EstimatePower(l, b)[0].MA; got != 21 {
		t.Errorf("explicit-white estimate = %v mA, want 21", got)
	}
}

func TestFeed(t *testing.T) {
	f := NewFeed()
	if fr, _ := f.Latest("house"); fr != nil {
		t.Fatalf("empty feed has %+v", fr)
	}
	_, ready := f.Latest("house")
	house := &Frame{}
	f.Publish("house", house)
	select {
	case <-ready:
	default:
		t.Fatal("publishing did not wake the writers")
	}
	preview := &Frame{Preview: true}
	f.Publish("preview", preview)
	if house.Seq != 1 || preview.Seq != 2 {
		t.Errorf("numbers %d %d: the streams share one", house.Seq, preview.Seq)
	}
	if fr, _ := f.Latest("preview", "house"); fr != preview {
		t.Errorf("first stream with a frame: got %+v", fr)
	}
	if fr, _ := f.Latest("try-on", "house"); fr != house {
		t.Errorf("fallback: got %+v", fr)
	}
	// Dropping a stream as another publishes.
	next := &Frame{}
	f.Publish("house", next, "preview")
	if fr, _ := f.Latest("preview", "house"); fr != next || next.Seq != 3 {
		t.Errorf("after the drop: got %+v", fr)
	}
}

func TestPacer(t *testing.T) {
	var p Pacer
	now := time.Unix(1000, 0)
	if send, wait := p.Due(nil, now); send || wait != 0 {
		t.Errorf("nil frame: %v %v", send, wait)
	}
	a := &Frame{Seq: 1}
	if send, _ := p.Due(a, now); !send {
		t.Fatal("first frame not due")
	}
	p.Sent(a, now, 10)
	if send, wait := p.Due(a, now.Add(time.Second)); send || wait != 0 {
		t.Errorf("same frame again: %v %v", send, wait)
	}
	b := &Frame{Seq: 2}
	// At 10 fps the next is due 99 ms later (a millisecond early, so a
	// frame loop at exactly that rate never misses one).
	if send, wait := p.Due(b, now.Add(50*time.Millisecond)); send || wait != 49*time.Millisecond {
		t.Errorf("early: %v %v", send, wait)
	}
	if send, _ := p.Due(b, now.Add(99*time.Millisecond)); !send {
		t.Error("not due at the interval")
	}
	// A slow viewer skips: whatever is newest when it is due.
	c := &Frame{Seq: 3}
	if send, _ := p.Due(c, now.Add(500*time.Millisecond)); !send {
		t.Error("newest not due")
	}
	p.Sent(c, now.Add(500*time.Millisecond), 10)
	p.Resend()
	if send, _ := p.Due(c, now.Add(600*time.Millisecond)); !send {
		t.Error("Resend did not make the frame new")
	}
}
