// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The keys of Calibrate's picture at a desk (W8): the dispatcher of the
// page, reading the studio's one table (studio/keys.ts, its 'calibrate'
// row). It acts only while the keyboard is on Calibrate's picture of the
// house; everywhere else a key is the focused control's. While Calibrate
// lights, the arrows move the mark one light (Left and Down toward light
// 1), through the same setting as the pad's one-light buttons; a key held
// repeats on the point it went down on only. Ctrl and an
// arrow hand the plain arrow to the picture to turn it.

import { useEffect } from 'react';
import { useLatest } from '../../kit/useLatest.ts';
import { keyFor, whereOf } from '../../app/keys.ts';
import { factsOf, keyOf, passOn, turnHouse } from '../../app/deskKeys.ts';

/** dirOf is an arrow's way along the strip: Left and Down toward light 1, Right and Up toward its end. */
export function dirOf(key: string): 1 | -1 | null {
  if (key === 'ArrowLeft' || key === 'ArrowDown') return -1;
  if (key === 'ArrowRight' || key === 'ArrowUp') return 1;
  return null;
}

export function useCalKeys(on: boolean, lighting: boolean, point: string, nudge: (dir: 1 | -1) => void): void {
  // What the keys read of the render, published at its commit (decision 34): a render abandoned publishes nothing.
  const now = useLatest({ lighting, point, nudge });
  useEffect(() => {
    if (!on) return;
    // The point a held arrow went down on: its repeats move the mark there only.
    let downOn: string | null = null;
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || passOn.has(e)) return;
      const el = document.activeElement;
      if (!(el instanceof HTMLCanvasElement) || whereOf(factsOf(el)) !== 'calibrate') return;
      const key = keyOf(e);
      if (!key) return;
      const k = now();
      const a = keyFor(key, 'calibrate', { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false, walking: k.lighting, place: false });
      if (a === 'native') return;
      e.preventDefault();
      e.stopPropagation();
      if (a === 'nudge') {
        const dir = dirOf(e.key);
        if (!dir) return;
        if (!e.repeat) downOn = k.point;
        else if (downOn !== k.point) return;
        k.nudge(dir);
      } else if (a === 'turn') {
        turnHouse(el, e);
      }
    };
    const up = () => {
      downOn = null;
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
    };
  }, [on, now]);
}
