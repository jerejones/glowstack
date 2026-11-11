// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package output

import (
	"slices"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/layout"
)

// Capture is what the stage did to each light in one frame, kept so that
// a caller can work out, off the frame loop, the bytes a light would have
// been sent for another color in that same frame: the white handling of
// its controller, the power limit's scale its class had, and the dither
// error its channels started the frame with. Sent are the bytes the frame
// in fact handed to the sink.
type Capture struct {
	// Seq is the frame's sequence number.
	Seq    uint64
	Layout *layout.Layout
	dither bool
	// Per controller: the first global light, its lights, channels per
	// light, whether white is folded into RGB, and where its channels
	// start in residual and sent.
	ctl      []captureCtl
	ofLight  []int32   // per global light: its controller
	class    []uint16  // per global light: its power class
	scale    []float32 // per class: this frame's scale
	residual []float32 // per wire channel: the dither error before this frame
	sent     []byte    // per wire channel: what was sent
}

type captureCtl struct {
	base, lights, ch, wire int
	fold                   bool
}

// Capturer is a stage that can keep a Capture of a frame. The frame loop
// calls CaptureFrame before Process for a frame it wants kept, on the
// frame goroutine; Captured returns the last one kept, from any goroutine.
type Capturer interface {
	CaptureFrame()
	Captured() *Capture
}

// Valid reports whether c is a capture a stage kept: of a layout, with
// what each of its lights was sent.
func (c *Capture) Valid() bool {
	return c != nil && c.Layout != nil && len(c.ofLight) == len(c.Layout.Pixels) && c.sent != nil
}

// Sent is the bytes light g was sent (Channels of them), or nil for a
// light on no controller.
func (c *Capture) Sent(g int32) []byte {
	k, ok := c.at(g)
	if !ok {
		return nil
	}
	return c.sent[k.off : k.off+k.ch]
}

// lightAt is where a light's channels are.
type lightAt struct {
	off, ch int
	fold    bool
}

func (c *Capture) at(g int32) (lightAt, bool) {
	if g < 0 || int(g) >= len(c.ofLight) || c.ofLight[g] < 0 {
		return lightAt{}, false
	}
	cc := c.ctl[c.ofLight[g]]
	return lightAt{off: cc.wire + (int(g)-cc.base)*cc.ch, ch: cc.ch, fold: cc.fold}, true
}

// Bytes is what light g would have been sent in the captured frame for the
// color px (linear, after the dimmers' gain, as the compositor hands the
// stage): white handling, the power limit's scale, and quantising with the
// dither error the frame started from, exactly as Process does. It writes
// into dst (at least 4 long) and returns the light's channels.
func (c *Capture) Bytes(g int32, px color.Color, dst []byte) []byte {
	return c.bytes(g, px, true, dst)
}

// Unlimited is Bytes without the power limit's scale: what light g would
// have been sent for px had the limit held nothing back. Bytes that are 0
// where Unlimited's are not are the power limit's doing.
func (c *Capture) Unlimited(g int32, px color.Color, dst []byte) []byte {
	return c.bytes(g, px, false, dst)
}

func (c *Capture) bytes(g int32, px color.Color, limited bool, dst []byte) []byte {
	k, ok := c.at(g)
	if !ok {
		return dst[:0]
	}
	r, gr, b, wh := px.R, px.G, px.B, px.W
	if k.fold {
		r, gr, b, wh = r+wh, gr+wh, b+wh, 0
	}
	v := [4]float32{clamp01(r), clamp01(gr), clamp01(b), clamp01(wh)}
	s := float32(1)
	if limited {
		s = c.scale[c.class[g]]
	}
	for x := range k.ch {
		w := v[x] * s
		if c.dither {
			res := c.residual[k.off+x]
			dst[x] = ditherByte(w, &res)
		} else {
			dst[x] = byte8(w)
		}
	}
	return dst[:k.ch]
}

// CaptureFrame implements Capturer: the next Process keeps a Capture.
func (p *Pipeline) CaptureFrame() { p.capNext = true }

// Captured implements Capturer.
func (p *Pipeline) Captured() *Capture {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.captured
}

// startCapture begins a Capture in Process, before the dithering, with
// the residuals the frame starts from; finishCapture completes it with
// the scales and the bytes sent.
func (p *Pipeline) startCapture(seq uint64) *Capture {
	c := &Capture{Seq: seq, Layout: p.l, dither: p.dither, class: p.pixClass,
		residual: slices.Clone(p.residual), ofLight: make([]int32, len(p.l.Pixels))}
	for i := range c.ofLight {
		c.ofLight[i] = -1
	}
	for ci, ct := range p.l.Controllers {
		ch := 3
		if ct.Config.Channels == "rgbw" {
			ch = 4
		}
		c.ctl = append(c.ctl, captureCtl{base: int(ct.Base), lights: ct.Pixels, ch: ch, wire: p.wireBase[ci],
			fold: ch == 3 || ct.Config.White == "auto"})
		for k := range ct.Pixels {
			c.ofLight[int(ct.Base)+k] = int32(ci)
		}
	}
	return c
}

func (p *Pipeline) finishCapture(c *Capture, out []Frame) {
	c.scale = slices.Clone(p.classK)
	c.sent = make([]byte, len(p.wire))
	for _, o := range out {
		copy(c.sent[p.wireBase[o.Controller]:], o.Data)
	}
	p.mu.Lock()
	p.captured = c
	p.mu.Unlock()
}

// Held reports whether the power limit held light g back in the captured
// frame: its scale was below 1.
func (c *Capture) Held(g int32) bool { return c.scale[c.class[g]] < 1 }
