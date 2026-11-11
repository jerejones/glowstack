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
	ver    HouseVersion // the version the copies were made for
	of     []int32      // per light: its frame, or -1
	base   []int32      // per frame: the global id its controller starts at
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

// Version is the house version the frames were worked out for.
func (s SentFrames) Version() HouseVersion { return s.ver }

// Sim is the copies the output path is run on for one promise: an engine,
// a compositor and a buffer of its own, for the house at one version. It
// keeps the looks it resolved only while it lives, so nothing of it
// outlives the snapshot it was made for (review 6 of WP2, S1). Its calls
// are serialized; it never touches the frame loop's.
type Sim struct {
	a      *App
	view   View
	ver    HouseVersion
	mu     sync.Mutex
	eng    *engine.Engine
	comp   *render.Compositor
	buf    *render.Buffer
	layers []*render.Layer
}

// NewSim returns copies for the house at version ver, or nil when the
// config is no longer the one ver names.
func (a *App) NewSim(ver HouseVersion) *Sim {
	v := a.Current()
	if v.Gen != ver.Gen {
		return nil
	}
	s := &Sim{a: a, view: v, ver: ver, eng: engine.New(v.Config, v.Layout, v.Mappings, a.Effects, v.Palettes),
		comp: render.NewCompositor(len(v.Layout.Pixels)), buf: render.NewBuffer(len(v.Layout.Pixels))}
	s.eng.Keep = true
	return s
}

// Sent runs the output path (outputPath, as the frame loop does) on the
// copies: the looks active (top first) at frame f, the whole-house level
// master and the zones' levels zones (a zone not in it at 100%), through
// stage, a copy of the output stage as it stood before a frame
// (output.Capture.Stage). It returns what the lights would be sent,
// stamped with the version the Sim was made for. It changes nothing.
func (s *Sim) Sent(active []stack.Active, master float64, zones map[string]float64, f clock.Frame, stage output.Stage) SentFrames {
	v := s.view
	s.mu.Lock()
	defer s.mu.Unlock()
	s.comp.Master, s.comp.Gain = float32(master), zoneGains(v.Config, v.Layout, zones, nil)
	frames := output.Frames(v.Layout)
	s.layers = outputPath(f, s.eng, active, s.layers, s.comp, s.buf, stage, frames, nil)
	out := SentFrames{frames: frames, ver: s.ver, history: make([]bool, len(v.Layout.Pixels))}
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

// Version is the house version the Sim was made for.
func (s *Sim) Version() HouseVersion { return s.ver }
