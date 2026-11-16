// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The picture of the house's canvas, and its taps and holds (WP9 review 2,
// M2). A tap or a hold is a press of the kit's one owner (decision 29):
// claimed here with house/tapHold.ts's adapter, and the hold's timer is the
// press's own (useGated's timer), so a release, a cancel, the window's
// blur, Escape or the stage going away leaves nothing behind to fire; a
// hold is told once, and its release nothing more. Nothing is captured or
// prevented: the picture turns under the same pointer (house.ts's orbit, a
// view). What the press was is told to the renderer (tell), whose pick
// listeners hear it as before: the studio's (a click chooses a place, a
// hold opens the light's card), a travel's route (a tap is its alone,
// HouseStage's onTap), the phone's place screen.

import type { PointerEvent, RefObject } from 'react';
import type { House } from '../house/house.ts';
import { HOLD_MS } from '../house/pick.ts';
import { tapHold, tapHoldAdapter } from '../house/tapHold.ts';
import { Guarded, useGated } from '../kit/control.tsx';

export function HouseCanvas({ canvasRef, className, drawn, label, house }: { canvasRef: RefObject<HTMLCanvasElement | null>; className: string | undefined; drawn: boolean; label: string; house: RefObject<House | null> }) {
  const gate = useGated({});
  const press = (e: PointerEvent<HTMLCanvasElement>) => {
    const h = house.current;
    if (!h || !e.isPrimary) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    // Shift as the press began: the studio's Shift and a click adds to what is chosen (FX7).
    const shift = e.shiftKey;
    const t = tapHold((hold) => h.tell(x, y, hold, shift));
    if (gate.claim(e, { adapter: tapHoldAdapter, ctx: null, view: t.view })) gate.timer(t.held, HOLD_MS);
  };
  return (
    <Guarded guard={gate.guard}>
      <canvas ref={canvasRef} className={className} hidden={!drawn} tabIndex={drawn ? 0 : -1} role="img" aria-label={label} onPointerDown={press} />
    </Guarded>
  );
}
