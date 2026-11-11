// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The arithmetic of a slider, kept apart so node --test runs it: where a
// value sits along the track, and what part of the track a signed slider
// (speed) fills, from its zero mark to the thumb.

/** fraction is where a value sits between min and max, from 0 to 1, clamped. */
export function fraction(value: number, min: number, max: number): number {
  if (!(max > min) || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/**
 * filled is the part of the track to fill, as two fractions: from the
 * start to the thumb, or, when the slider is signed, from its zero to the
 * thumb on whichever side the thumb is.
 */
export function filled(value: number, min: number, max: number, signed: boolean): { lo: number; hi: number; zero: number } {
  const at = fraction(value, min, max);
  if (!signed) return { lo: 0, hi: at, zero: 0 };
  const zero = fraction(0, min, max);
  return { lo: Math.min(zero, at), hi: Math.max(zero, at), zero };
}

/** snap rounds a value to its step, from min, and keeps it in range. */
export function snap(value: number, min: number, max: number, step: number): number {
  const v = step > 0 ? min + Math.round((value - min) / step) * step : value;
  // a step like 0.1 leaves 0.30000000000000004; keep the step's own decimals
  const places = step > 0 && !Number.isInteger(step) ? (String(step).split('.')[1]?.length ?? 0) : 0;
  return Math.min(max, Math.max(min, Number(v.toFixed(places))));
}

/**
 * valueAt is the value under a point on a slider: x and the input's left
 * edge and width in page pixels, its end padding and its thumb's size. The
 * thumb's center runs from pad + thumb/2 to width − pad − thumb/2, so a
 * point there is the slider's least or most value; beyond, it is clamped.
 */
export function valueAt(x: number, box: { left: number; width: number; pad: number; thumb: number }, min: number, max: number, step: number): number {
  const run = box.width - 2 * box.pad - box.thumb;
  const f = run > 0 ? (x - box.left - box.pad - box.thumb / 2) / run : 0;
  return snap(min + Math.min(1, Math.max(0, f)) * (max - min), min, max, step);
}

/** How far a finger moves before a touch is a drag (sideways) or a scroll (up or down), in px. */
export const SLOP = 8;

/**
 * gesture says what a touch that has moved (dx, dy) from where it started
 * is: still undecided, a sideways drag of the slider, or a scroll of the
 * page, which the slider leaves alone.
 */
export function gesture(dx: number, dy: number): 'pending' | 'drag' | 'scroll' {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < SLOP && ay < SLOP) return 'pending';
  return ax > ay ? 'drag' : 'scroll';
}
