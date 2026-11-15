// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This arrival at Calibrate (FX5b, WR3): whether the house was seen lit
// since the app came to Calibrate's addresses. A stop seen on this arrival
// is told as now ("Stopped. Nothing is lit."); on a later arrival it
// carries its time, so the idle screen never reads an old stop as one just
// made. Leaving Calibrate's addresses (the Workshop, any other page) ends
// the arrival; moving between Calibrate's own does not.

import { useEffect } from 'react';
import { currentLocation, onLocation, useLocation } from '../../app/router.ts';

let seenLit = false;
let litPath = ''; // the address last shown while the house was lit

const inCalibrate = () => currentLocation().parts.slice(0, 2).join('/') === 'workshop/calibrate';

onLocation(() => {
  if (!inCalibrate()) seenLit = false;
});

/** useSeenLit notes, after the render that shows it, that this arrival saw the house lit, and at which address. */
export function useSeenLit(lighting: boolean): void {
  const path = useLocation().path;
  useEffect(() => {
    if (lighting && inCalibrate()) {
      seenLit = true;
      litPath = path;
    }
  }, [lighting, path]);
}

/** stoppedHere: the house was seen lit on this arrival, so a stop since is this arrival's. */
export function stoppedHere(): boolean {
  return seenLit;
}

/**
 * aimedSince: the address aims the start screen at a point (a strip, a corner, an end or a gap) chosen since the
 * house was last seen lit: a tap in progress by strip after the stop. The address a Start kept is not a new aim.
 */
export function aimedSince(q: Readonly<Record<string, string>>): boolean {
  return !!(q.strip || q.corner || q.gap || q.end) && currentLocation().path !== litPath;
}
