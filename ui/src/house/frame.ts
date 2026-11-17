// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Frames into the house's colors. A frame is RGB for the lights of the
// subscribed ranges, in order (api/frames.ts); the house keeps one RGB
// triple per light of the site, and a frame that changes nothing is not
// drawn again. Pure, so node --test runs it and measures it.

import { NO_STRIP } from './geometry.ts';

/** A light whose brightest channel is below this is drawn as off. */
export const LIT_MIN = 8;

/** Range is an inclusive range of global light ids. */
export type Range = readonly [number, number];

/** count is how many lights the ranges hold. */
export function count(ranges: readonly Range[]): number {
  let n = 0;
  for (const [lo, hi] of ranges) n += hi - lo + 1;
  return n;
}

/**
 * applyFrame copies a frame's RGB into colors (3 bytes a light of the
 * site, by global id) and says whether any byte changed. A frame whose
 * length does not match its ranges, or a range outside the site, is
 * refused (false, colors untouched): it was made for another layout.
 */
export function applyFrame(colors: Uint8Array, rgb: Uint8Array, ranges: readonly Range[]): boolean {
  if (rgb.length !== count(ranges) * 3) return false;
  for (const [lo, hi] of ranges) if (lo < 0 || hi < lo || (hi + 1) * 3 > colors.length) return false;
  let changed = false;
  let src = 0;
  for (const [lo, hi] of ranges) {
    const end = (hi + 1) * 3;
    let dst = lo * 3;
    if (!changed) {
      // Compare until the first difference, then just copy.
      while (dst < end && colors[dst] === rgb[src]) {
        dst++;
        src++;
      }
      if (dst < end) changed = true;
    }
    if (dst < end) {
      colors.set(rgb.subarray(src, src + (end - dst)), dst);
      src += end - dst;
    }
  }
  return changed;
}

/**
 * litStrips marks each strip with any light lit in colors (1) or none
 * (0): the difference between the states Lit and Off.
 */
export function litStrips(colors: Uint8Array, strip: Uint16Array, strips: number, out = new Uint8Array(strips)): Uint8Array {
  out.fill(0);
  for (let i = 0; i < strip.length; i++) {
    const s = strip[i]!;
    if (s === NO_STRIP || s >= strips || out[s]) continue;
    const o = i * 3;
    if (colors[o]! >= LIT_MIN || colors[o + 1]! >= LIT_MIN || colors[o + 2]! >= LIT_MIN) out[s] = 1;
  }
  return out;
}

/** How long a strip that has just gone dark keeps its quiet line hidden, in ms (the old view's LINGER). */
export const LINGER_MS = 2000;

/**
 * quietStrips says which strips draw their quiet line (FX13: the picture shows what the house will show; a light dark
 * where a look is on draws nothing, and a strip with nothing lit keeps a quiet line so it is still seen and chosen):
 * out[s] 1 for a strip with nothing lit that has been dark LINGER_MS at least (one never lit, at once), else 0, so a
 * look that breathes to black does not flash the line in. darkAt holds each strip's time it went dark (NaN while lit;
 * -Infinity for never lit) and is kept from call to call. It returns the soonest time a strip still lingering turns
 * quiet, or null.
 */
export function quietStrips(lit: Uint8Array, darkAt: Float64Array, now: number, out: Uint8Array): number | null {
  let next: number | null = null;
  for (let s = 0; s < lit.length; s++) {
    if (lit[s]) {
      darkAt.set([NaN], s);
      out[s] = 0;
      continue;
    }
    if (Number.isNaN(darkAt[s]!)) darkAt.set([now], s);
    const at = darkAt[s]! + LINGER_MS;
    if (now >= at) out[s] = 1;
    else {
      out[s] = 0;
      next = next === null ? at : Math.min(next, at);
    }
  }
  return next;
}

/** A strip's ink in a Workshop view: its color (0 to 255 each), dimmed or not; null draws it as having no answer. */
export interface Ink {
  rgb: readonly [number, number, number];
  dim: boolean;
}

/** How much a dimmed ink keeps: the strips of a controller not chosen. */
export const DIM = 0.3;

/** inkOf is a strip's ink as it is drawn: its color, dimmed when asked, or null. */
export function inkOf(ink: Ink | null | undefined): [number, number, number] | null {
  if (!ink) return null;
  const k = ink.dim ? DIM : 1;
  return [Math.round(ink.rgb[0] * k), Math.round(ink.rgb[1] * k), Math.round(ink.rgb[2] * k)];
}

const NONE = [0, 0, 0] as const;

/**
 * inkColors paints every light in its strip's ink (a Workshop view: no
 * frame is drawn, the view's answer is). A light on no strip, or on a strip
 * with no ink, is 0: drawn as off. Strips are by index in the site.
 */
export function inkColors(colors: Uint8Array, strip: Uint16Array, inks: readonly (Ink | null)[]): void {
  const drawn = inks.map(inkOf);
  for (let i = 0; i < strip.length; i++) {
    const s = strip[i]!;
    const c = s === NO_STRIP ? null : (drawn[s] ?? null);
    colors.set(c ?? NONE, i * 3);
  }
}
