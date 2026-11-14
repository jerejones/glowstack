// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"testing"
	"time"
)

// Leaving ends the light by the server's doing (WP17): a session lit from
// a screen showing Calibrate is held by the screens showing it
// (WatchMessage.Calibrating), and stops when the last of them leaves it or
// its socket ends, with nothing sent by the client. One screen leaving
// while another still shows Calibrate stops nothing. A screen that shows
// another page (the Wiring view's calibration figures) holds nothing.
func TestTheLastCalibrateScreenLeavingStopsTheLight(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	stopped := make(chan struct{}, 4)
	r.cal().OnChange(func() {
		if !r.cal().State().Lighting {
			select {
			case stopped <- struct{}{}:
			default:
			}
		}
	})
	showing := func(sc *screen, on bool) {
		t.Helper()
		n := len(sc.c.watch)
		if err := sc.c.send(WatchMessage{Type: "watch", Topics: []string{topicCalibration}, Calibrating: on}); err != nil {
			t.Fatal(err)
		}
		sc.c.until(5*time.Second, "the watch's answer", func() bool { return len(sc.c.watch) > n })
	}
	lit := func(by *screen) {
		t.Helper()
		by.do("cal.aim", "", map[string]any{"target": eaveMid}).must(t)
		by.do("cal.start", "", map[string]any{}).must(t)
		if !r.cal().State().Lighting {
			t.Fatal("started, yet not lighting")
		}
		for len(stopped) > 0 {
			<-stopped
		}
	}
	gone := func(what string) {
		t.Helper()
		select {
		case <-stopped:
		case <-time.After(10 * time.Second): // names a hang; the stop is told at once when the code is right
			t.Fatalf("%s, yet the session still lights", what)
		}
		if r.cal().State().Lighting {
			t.Fatalf("%s, yet the session still lights", what)
		}
	}

	phone, desk, wiring := r.screen("Phone"), r.screen("Desk"), r.screen("Wiring")
	showing(wiring, false) // the calibration topic only: holds nothing
	showing(phone, true)
	showing(desk, true)
	lit(phone)
	showing(phone, false)
	if !r.cal().State().Lighting {
		t.Fatal("the phone left while the desk still shows Calibrate, and the session stopped")
	}
	showing(desk, false)
	gone("the last screen left Calibrate")

	// A closed tab (the socket ends) is a leave too.
	showing(phone, true)
	lit(phone)
	phone.c.cancel()
	gone("the last screen's socket ended")
}
