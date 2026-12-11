// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A finger on a slider's track (Slider.tsx, BrightnessStrip.tsx). Nothing is
// sent until it has moved 8 px: then mostly up or down is the page's scroll
// and the touch is dropped, mostly sideways is a drag (a step each move, its
// end on lift). Lifted before 8 px it is a tap: the value under it. A cancel
// (the browser took the touch for a scroll) abandons a drag and sends
// nothing otherwise. Pure, so node --test runs it.

import type { Feed } from './useDragValue.ts';

const SLOP = 8;

export interface TouchTrack {
  /** False when another finger is already held on the track. */
  down(id: number, x: number, y: number): boolean;
  /** True on the move that starts a drag: the caller captures the pointer then. */
  move(id: number, x: number, y: number): boolean;
  up(id: number, x: number): void;
  cancel(id: number): void;
}

export function touchTrack(at: (x: number) => number, feed: () => Feed<number> | undefined, current?: () => number): TouchTrack {
  let t: { id: number; x: number; y: number; dragging: boolean } | null = null;
  return {
    down(id, x, y) {
      if (t !== null) return false;
      t = { id, x, y, dragging: false };
      return true;
    },
    move(id, x, y) {
      if (t?.id !== id) return false;
      const starts = !t.dragging;
      if (starts) {
        const dx = x - t.x;
        const dy = y - t.y;
        if (Math.hypot(dx, dy) < SLOP) return false;
        if (Math.abs(dy) > Math.abs(dx)) {
          t = null;
          return false;
        }
        t.dragging = true;
      }
      feed()?.change(at(x));
      return starts;
    },
    up(id, x) {
      if (t?.id !== id) return;
      const dragging = t.dragging;
      t = null;
      const v = at(x);
      if (dragging || !current || v !== current()) feed()?.commit(v);
    },
    cancel(id) {
      if (t?.id !== id) return;
      const dragging = t.dragging;
      t = null;
      if (dragging) feed()?.cancel?.();
    },
  };
}

/** valueAt is the value at clientX `x` on a track from `left`, `width` wide: clamped, on a step. */
export function valueAt(x: number, left: number, width: number, min: number, max: number, step: number): number {
  const f = width > 0 ? Math.min(1, Math.max(0, (x - left) / width)) : 0;
  const v = Math.min(max, min + Math.round((f * (max - min)) / step) * step);
  return Number(v.toFixed(10));
}
