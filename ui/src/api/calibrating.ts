// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether this screen shows Calibrate (WP17), for the socket's watch
// (WatchMessage.calibrating). It is not a command and starts nothing: the
// server holds a session someone lit for as long as a screen shows
// Calibrate, and stops it, by its own doing, when the last one leaves (a
// screen gone to another page, a closed tab, a reload, a lost link). So
// the client keeps no lifetime of its own and sends no cleanup (decision
// 28). A screen holds it while mounted (useCalibrating); pure apart from
// the function it tells, so node --test runs it (calibrating.test.ts).

export interface Holds {
  /** hold says this screen shows Calibrate until the returned function is called (once; a second call does nothing). */
  hold(): () => void;
  /** Whether any part of the screen holds it now. */
  now(): boolean;
}

/** createHolds counts the parts that show Calibrate; changed is told when the answer changes. */
export function createHolds(changed: () => void): Holds {
  let n = 0;
  return {
    hold() {
      n++;
      if (n === 1) changed();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        n--;
        if (n === 0) changed();
      };
    },
    now: () => n > 0,
  };
}
