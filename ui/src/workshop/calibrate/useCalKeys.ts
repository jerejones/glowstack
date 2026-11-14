// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The keys of Calibrate's picture at a desk (W8): the dispatcher of the
// page, reading the studio's one table (studio/keys.ts, its 'calibrate'
// row). It acts only while the keyboard is on Calibrate's picture of the
// house; everywhere else a key is the focused control's. While Calibrate
// lights, the arrows move the mark one light (Left and Down toward light
// 1), through the same setting as the pad's one-light buttons; a key held
// repeats on the point it went down on only (kit/heldKey.ts). Ctrl and an
// arrow hand the plain arrow to the picture to turn it.

import { useEffect } from 'react';
import { useCommitted } from '../../kit/committed.ts';
import { createHeldKeys } from '../../kit/heldKey.ts';
import { foreign, storeAttribution } from '../../kit/members.ts';
import { CAL_THINGS } from './cal.ts';
import { keyFor, whereOf } from '../../studio/keys.ts';
import { factsOf, keyOf, passOn } from '../../studio/useKeys.ts';

/** dirOf is an arrow's way along the strip: Left and Down toward light 1, Right and Up toward its end. */
export function dirOf(key: string): 1 | -1 | null {
  if (key === 'ArrowLeft' || key === 'ArrowDown') return -1;
  if (key === 'ArrowRight' || key === 'ArrowUp') return 1;
  return null;
}

export function useCalKeys(on: boolean, lighting: boolean, point: string, nudge: (dir: 1 | -1) => void): void {
  // What the keys read of the render, published at its commit (decision 34): a render abandoned publishes nothing.
  const now = useCommitted({ lighting, point, nudge });
  useEffect(() => {
    if (!on) return;
    const held = createHeldKeys<string>();
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || passOn.has(e)) return;
      const el = document.activeElement;
      if (!(el instanceof HTMLCanvasElement) || whereOf(factsOf(el)) !== 'calibrate') return;
      const key = keyOf(e);
      if (!key) return;
      const k = now();
      const a = keyFor(key, 'calibrate', { waiting: false, canPutOn: false, pending: false, sub: false, chosen: false, holding: false, walking: k.lighting, place: false });
      if (a === 'native') return;
      e.preventDefault();
      e.stopPropagation();
      if (a === 'nudge') {
        const dir = dirOf(e.key);
        if (dir && held.down(e.key, e.repeat, k.point)) k.nudge(dir);
      } else if (a === 'turn') {
        const own = new KeyboardEvent('keydown', { key: e.key, code: e.code, bubbles: true, cancelable: true });
        passOn.add(own);
        el.dispatchEvent(own);
      }
    };
    const up = (e: KeyboardEvent) => held.up(e.key);
    const moved = () => held.moved();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('focusin', moved, true);
    // Another hand's change of the session (its Stop, the lease, a reload: decision 34; review 3, N1) ends a held
    // arrow as the pad's press ends: the next repeat is a new press.
    const off = storeAttribution.onTouched((touched, gap) => {
      if (foreign(touched, gap, CAL_THINGS, storeAttribution.me())) held.moved();
    });
    return () => {
      off();
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('focusin', moved, true);
    };
  }, [on, now]);
}
