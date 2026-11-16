// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Frames into the house's colors. A frame is RGB for the lights of the
// subscribed ranges, in order (api/frames.ts); the house keeps one RGB
// triple per light of the site, and a frame that changes nothing is not
// drawn again. Pure, so node --test runs it and measures it.

import { NEXT, NO_STRIP, PREV } from './geometry.ts';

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

/**
 * loneGaps writes, for each lit light, how many dark lights stand between it and the nearest lit light along its strip,
 * the fewer of the two sides (0 where a neighbor is lit; 255 where none is lit as far as 254 lights or the strip's end),
 * and 0 for a dark light (FX9 review 1: a lone lit light is still seen far off, LIGHTS_VERTEX's aLone, but only one with
 * dark lights about it, so lit and dark lights in turn mix as they are). near is neighbors()'s: which lights before and
 * after are along the strip.
 */
export function loneGaps(colors: Uint8Array, near: Uint8Array, out: Uint8Array): void {
  const n = out.length;
  const on = (i: number) => colors[i * 3]! >= LIT_MIN || colors[i * 3 + 1]! >= LIT_MIN || colors[i * 3 + 2]! >= LIT_MIN;
  // Forward: the dark lights just before each light.
  let run = 255;
  for (let i = 0; i < n; i++) {
    if (!(near[i]! & PREV)) run = 255;
    out[i] = run;
    run = on(i) ? 0 : Math.min(255, run + 1);
  }
  // Back: the fewer of the two, for the lit lights.
  run = 255;
  for (let i = n - 1; i >= 0; i--) {
    if (!(near[i]! & NEXT)) run = 255;
    const lit = on(i);
    out[i] = lit ? Math.min(out[i]!, run) : 0;
    run = lit ? 0 : Math.min(255, run + 1);
  }
}

/**
 * runsBack writes, for each light, two bytes: which of the eight lights before it along its strip are as it is, lit or
 * off (bit j-1 for the light j before; none past a break in the strip), and how many lights before it are so without a
 * break, at most 255 (FX9 review 2, R2-M3: a light's blend counts only what the lights before it in its pass covered,
 * LIGHTS_VERTEX's aBack, not a dark stretch between). near is neighbors()'s.
 */
export function runsBack(colors: Uint8Array, near: Uint8Array, out: Uint8Array): void {
  const n = out.length >> 1;
  const on = (i: number) => colors[i * 3]! >= LIT_MIN || colors[i * 3 + 1]! >= LIT_MIN || colors[i * 3 + 2]! >= LIT_MIN;
  let had = 0; // how many lights before are along the strip, at most 8
  let mask = 0;
  let run = 0;
  let was = false;
  for (let i = 0; i < n; i++) {
    const now = on(i);
    if (!(near[i]! & PREV) || i === 0) {
      had = 0;
      mask = 0;
      run = 0;
    } else {
      const same = now === was;
      // The bits were the light before's (as it is); as this one is, they stand or turn over, one further back each.
      mask = (((same ? mask : ~mask) << 1) | (same ? 1 : 0)) & ((1 << Math.min(8, had + 1)) - 1);
      had = Math.min(8, had + 1);
      run = same ? Math.min(255, run + 1) : 0;
    }
    out[i * 2] = mask;
    out[i * 2 + 1] = run;
    was = now;
  }
}
