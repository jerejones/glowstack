// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Picking: which light a tap means. The renderer projects every light it
// draws to the screen and asks for the nearest within a tolerance: 22 px
// on a phone, 8 px at a desk (plan 3.4), so a finger need not land on a
// line one light wide. Pure, so node --test runs it.

/** The tolerances, in CSS pixels. */
export const TOLERANCE_PHONE = 22;
export const TOLERANCE_DESK = 8;

/** A press that moves less than this is a tap or a hold, not a drag. */
export const TAP_SLOP = 6;
/** A press held this long without moving is a hold (press and hold for one light). */
export const HOLD_MS = 500;

/**
 * nearest returns the candidate nearest to (x, y) within tol, or -1. xy
 * holds two screen coordinates per candidate (NaN for one not drawn),
 * depth one value per candidate: of two equally near, the nearer the
 * camera wins, so a strip in front is picked before one seen through the
 * house.
 */
export function nearest(xy: Float32Array, depth: Float32Array, x: number, y: number, tol: number): number {
  let best = -1;
  let bestD = tol * tol;
  let bestZ = Infinity;
  const n = depth.length;
  for (let i = 0; i < n; i++) {
    const dx = xy[i * 2]! - x;
    const dy = xy[i * 2 + 1]! - y;
    const d = dx * dx + dy * dy;
    if (!(d <= tol * tol) || d > bestD + 1) continue; // NaN fails too
    const z = depth[i]!;
    // Within a pixel of the best counts as as near: then depth decides.
    if (d < bestD - 1 || z < bestZ) {
      best = i;
      bestD = Math.min(bestD, d);
      bestZ = z;
    }
  }
  return best;
}

/** press says what a pointer press was, from how far it moved and how long it was held. */
export function press(moved: number, heldMs: number): 'tap' | 'hold' | 'drag' {
  if (moved >= TAP_SLOP) return 'drag';
  return heldMs >= HOLD_MS ? 'hold' : 'tap';
}
