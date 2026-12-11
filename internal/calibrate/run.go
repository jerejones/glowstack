// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"context"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/render"
)

// Run keeps the session's layers in step every half second (Keep) until
// ctx ends, then ends the session. Only one Run works at a time: a second
// returns at once.
func (m *Manager) Run(ctx context.Context) error {
	if !m.running.CompareAndSwap(false, true) {
		return nil
	}
	defer m.running.Store(false)
	t := time.NewTicker(500 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			m.As(Call{By: journal.API}).End()
			return nil
		case <-t.C:
			if err := m.Keep(); err != nil {
				m.app.Log.Warn("calibration", "err", err)
			}
		}
	}
}

// Register adds the calibration effect to r. Do it with the other effects
// (app.Options.Effects), before the frame loop starts.
func Register(r *render.Registry) error { return r.Register(Effect()) }

// Wide is c's call in the command line's mode: any target (dead lights,
// the band view), and a confirm stays on its target unless asked to move
// on. Screens use As.
func (m *Manager) Wide(c Call) Op {
	c.wide = true
	return m.As(c)
}
