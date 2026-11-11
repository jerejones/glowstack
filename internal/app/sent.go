// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"sync"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// outputPath is the lights: the looks of the house stack (active, top
// first) resolved and composed with the dimmers' gains the compositor
// holds, then put through the output stage, every transformation and the
// power limit, into frames. RenderFrame runs it for every frame sent, with
// observe between the composition and the stage; Sent runs it on copies.
// There is no other way a frame's bytes are made.
func outputPath(f clock.Frame, eng *engine.Engine, active []stack.Active, layers []*render.Layer,
	comp *render.Compositor, buf *render.Buffer, stage output.Stage, frames []output.Frame, observe func()) []*render.Layer {
	layers = eng.Resolve(active, layers[:0])
	comp.Render(f, layers, buf)
	if observe != nil {
		observe()
	}
	stage.Process(f, buf, frames)
	return layers
}

// SentFrames is what Sent returned: the frames the output path would send,
// per controller. Only Sent makes one.
type SentFrames struct {
	frames []output.Frame
	of     []int32 // per light: its frame, or -1
	base   []int32 // per frame: the global id its controller starts at
	// history is, per light, whether a look with an effect that keeps
	// state from frame to frame (render.Def.Stateful) is drawn on it.
	history []bool
}

// DependsOnHistory reports whether what light g is sent depends on what
// an effect drew before, which a copy started afresh does not have: a
// look whose effect keeps state (Sparkle's sparkles, say) is on it. What
// Sent says of such a light is not what the frame loop would send.
func (s SentFrames) DependsOnHistory(g int32) bool {
	return g >= 0 && int(g) < len(s.history) && s.history[g]
}

// Light is the bytes light g would be sent, or nil for a light on no
// controller.
func (s SentFrames) Light(g int32) []byte {
	if g < 0 || int(g) >= len(s.of) || s.of[g] < 0 {
		return nil
	}
	f := &s.frames[s.of[g]]
	k := int(g-s.base[s.of[g]]) * f.Channels
	return f.Data[k : k+f.Channels]
}

// Valid reports whether s came from Sent.
func (s SentFrames) Valid() bool { return s.frames != nil }

// sim is the copies Sent works on, so it never touches the frame loop's:
// an engine, a compositor and a buffer of its own, per generation.
type sim struct {
	mu     sync.Mutex
	gen    uint64
	eng    *engine.Engine
	comp   *render.Compositor
	buf    *render.Buffer
	layers []*render.Layer
}

// Sent runs the output path (outputPath, as the frame loop does) on
// copies: the looks active (top first) at frame f, the whole-house level
// master and the zone levels zones (each zone not in zones at its level
// now), through stage, a copy of the output stage's state as it stood
// before a frame (output.Capture.Stage). It returns what the lights would
// be sent. It changes nothing; calls are serialized.
func (a *App) Sent(active []stack.Active, master float64, zones map[string]float64, f clock.Frame, stage output.Stage) SentFrames {
	v := a.Current()
	s := &a.sim
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.eng == nil || s.gen != v.Gen {
		s.gen = v.Gen
		s.eng = engine.New(v.Config, v.Layout, v.Mappings, a.Effects, v.Palettes)
		s.eng.Keep = true
		s.comp = render.NewCompositor(len(v.Layout.Pixels))
		s.buf = render.NewBuffer(len(v.Layout.Pixels))
	}
	s.comp.Master, s.comp.Gain = a.GainsFor(master, zones)
	frames := output.Frames(v.Layout)
	s.layers = outputPath(f, s.eng, active, s.layers, s.comp, s.buf, stage, frames, nil)
	out := SentFrames{frames: frames, history: make([]bool, len(v.Layout.Pixels))}
	for _, L := range s.layers {
		if L.Def.Stateful && L.Geometry != nil {
			for _, p := range L.Geometry.Pixels {
				out.history[p] = true
			}
		}
	}
	out.of = make([]int32, len(v.Layout.Pixels))
	for i := range out.of {
		out.of[i] = -1
	}
	for i, fr := range frames {
		c := v.Layout.Controllers[fr.Controller]
		out.base = append(out.base, c.Base)
		for k := range c.Pixels {
			out.of[int(c.Base)+k] = int32(i)
		}
	}
	return out
}
