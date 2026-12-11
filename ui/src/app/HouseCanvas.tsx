// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The picture of the house's canvas, and its taps and holds: a press
// (kit/pointer.ts) with app/tapHold.ts's adapter, the hold's timer the
// press's own, so a release, a cancel, the window's blur, Escape or the
// stage going away leaves nothing behind to fire. Nothing is captured or
// prevented: the picture turns under the same pointer. What the press was
// is told to the renderer (tell), whose pick listeners hear it.

import type { PointerEvent, RefObject } from 'react';
import type { House } from '../house/house.ts';
import { HOLD_MS } from '../house/pick.ts';
import { usePress } from '../kit/pointer.ts';
import { tapHold, tapHoldAdapter } from './tapHold.ts';

export function HouseCanvas({ canvasRef, className, drawn, label, house }: { canvasRef: RefObject<HTMLCanvasElement | null>; className: string | undefined; drawn: boolean; label: string; house: RefObject<House | null> }) {
  const start = usePress();
  const press = (e: PointerEvent<HTMLCanvasElement>) => {
    const h = house.current;
    if (!h || !e.isPrimary) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    // Shift as the press began: the studio's Shift and a click adds to what is chosen (FX7).
    const shift = e.shiftKey;
    const t = tapHold((hold) => h.tell(x, y, hold, shift));
    start(e, { adapter: tapHoldAdapter, ctx: null, view: t.view })?.timer(t.held, HOLD_MS);
  };
  return <canvas ref={canvasRef} className={className} hidden={!drawn} tabIndex={drawn ? 0 : -1} role="img" aria-label={label} onPointerDown={press} />;
}
