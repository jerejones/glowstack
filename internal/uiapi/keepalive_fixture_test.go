// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
)

// countingTimers counts the keep-alive tickers armed on a manual clock.
type countingTimers struct {
	*clock.Manual
	pings atomic.Int32
}

func (c *countingTimers) Every(d time.Duration) clock.Every {
	if d == pingEvery {
		c.pings.Add(1)
	}
	return c.Manual.Every(d)
}

// A manual rig's sockets run no keep-alive on the clock the test moves
// in steps, unless the test asks for one (WP19 review 2, M3): a step
// past a ping's deadline would otherwise end a socket whose pong is still
// on the network, and a test of something else fail on correct code
// (TestAFailedSaveNeverReachesTheLights and TestFrames did). A test that
// asks for it gets it.
func TestAManualRigsSocketsHaveNoKeepAliveUnlessAsked(t *testing.T) {
	t.Parallel()
	for _, asked := range []bool{false, true} {
		clk := clock.NewManual(time.Unix(1_790_000_000, 0))
		r := newRig(t, rigOptions{manual: true, clock: clk, keepAlive: asked})
		ct := &countingTimers{Manual: clk}
		r.uiOf().timers = ct
		r.screen("A")
		want := int32(0)
		if asked {
			want = 1
		}
		if n := ct.pings.Load(); n != want {
			t.Errorf("keep-alive asked for %v: %d keep-alive tickers armed, want %d", asked, n, want)
		}
	}
}
