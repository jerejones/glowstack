// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// outputPath is the lights: the looks of the house stack (active, top
// first) resolved and composed with the dimmers' gains the compositor
// holds, then put through the output stage, every transformation and the
// power limit, into frames. RenderFrame runs it for every frame sent, with
// observe between the composition and the stage. There is no other way a
// frame's bytes are made.
func outputPath(f clock.Frame, eng *engine.Engine, ms *layout.Mappings, active []stack.Active, layers []*render.Layer,
	comp *render.Compositor, buf *render.Buffer, stage output.Stage, frames []output.Frame, observe func()) []*render.Layer {
	layers = eng.ResolveWith(ms, active, layers[:0])
	comp.Render(f, layers, buf)
	if observe != nil {
		observe()
	}
	stage.Process(f, buf, frames)
	return layers
}
