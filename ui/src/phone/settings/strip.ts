// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The strip a try-on's settings screens show under the cool line (the
// design's "every settings sheet opened from a try-on keeps a strip of the
// look, playing with the settings as they are now"): the try-on's own
// frames (the screen's private feed), read at the sentence's lights, a
// handful of dots evenly along them. Pure, so node --test runs it.

import type { RGB } from '../../kit/Ribbon.tsx';

type Ranges = readonly (readonly [number, number])[];

/** offsetOf is where light id is in a frame of ranges (inclusive, in order), or -1 when the frame does not hold it. */
export function offsetOf(id: number, ranges: Ranges): number {
  let at = 0;
  for (const [lo, hi] of ranges) {
    if (id >= lo && id <= hi) return at + (id - lo);
    at += hi - lo + 1;
  }
  return -1;
}

/** lightsOf counts the lights of spans (inclusive ranges of global ids). */
export function lightsOf(spans: Ranges): number {
  let n = 0;
  for (const [lo, hi] of spans) n += hi - lo + 1;
  return n;
}

/** nthLight is the global id of the nth light (from 0) along spans. */
export function nthLight(spans: Ranges, n: number): number {
  for (const [lo, hi] of spans) {
    if (n <= hi - lo) return lo + n;
    n -= hi - lo + 1;
  }
  return -1;
}

/**
 * stripOf is dots colors, evenly along the sentence's lights (spans), as the
 * frame (rgb, over ranges) has them; a light the frame does not hold is
 * dark. Empty when the sentence has no lights.
 */
export function stripOf(rgb: Uint8Array, ranges: Ranges, spans: Ranges, dots: number): RGB[] {
  const total = lightsOf(spans);
  if (total === 0 || dots <= 0) return [];
  const out: RGB[] = [];
  const n = Math.min(dots, total);
  for (let i = 0; i < n; i++) {
    const id = nthLight(spans, Math.floor(((i + 0.5) * total) / n));
    const at = offsetOf(id, ranges);
    const o = at * 3;
    out.push(at >= 0 && o + 2 < rgb.length ? [rgb[o] ?? 0, rgb[o + 1] ?? 0, rgb[o + 2] ?? 0] : [0, 0, 0]);
  }
  return out;
}
