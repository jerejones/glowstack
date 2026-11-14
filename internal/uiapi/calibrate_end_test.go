// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
)

// Stop through HTTP never waits on a save's disk write (WP17 review 2, M2):
// with a confirm's write held at the disk (the data gate held, the saving
// screen's command lock and the shared one held by it), Stop from another
// screen and from the saving screen itself each return at once and the
// session is idle; the save then completes and leaves it idle.
func TestStopThroughHTTPNeverWaitsOnASave(t *testing.T) {
	r := newRig(t, rigOptions{live: true})
	phone, desk := r.screen("Phone"), r.screen("Desk")
	for _, who := range []*screen{desk, phone} {
		phone.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
		at, release := make(chan struct{}), make(chan struct{})
		hook := func() {
			close(at)
			<-release
		}
		calibrate.HoldWrites(&hook)
		saved := make(chan answer, 1)
		go func() { saved <- phone.do("cal.confirm", "", map[string]any{}) }()
		select {
		case <-at:
		case <-time.After(10 * time.Second):
			calibrate.HoldWrites(nil)
			t.Fatal("the confirm never reached the disk")
		}
		calibrate.HoldWrites(nil)
		stopped := make(chan answer, 1)
		go func() { stopped <- who.do("cal.stop", "", map[string]any{}) }()
		select {
		case a := <-stopped:
			a.must(t)
			if r.cal().State().Lighting {
				t.Errorf("Stop from %s answered with the session still lighting", who.session.Screen)
			}
		case <-time.After(10 * time.Second): // names a hang; nothing waits on it when the code is right
			close(release)
			<-saved
			t.Fatalf("Stop from %s waited for a save held at the disk", who.session.Screen)
		}
		close(release)
		(<-saved).must(t)
		if r.cal().State().Lighting {
			t.Fatalf("the save finished after %s's Stop relit", who.session.Screen)
		}
	}
}
