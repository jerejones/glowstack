// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The count of what is lit, in the studio's key ("8 of 54 strips lit ·
// 5,179 of 22,322 lights"): measured from the frames the house is drawn
// with, never predicted (decision 20). A light is lit when any of its
// channels is and its strip can light: a strip not wired yet, or one the
// strips topic says gets no output, is drawn in the frame and lights
// nothing. Pure, so node --test runs it (lit.test.ts).

import type { Site, StripState } from '../api/types.gen.ts';
import { count } from '../words.ts';

export interface LitCount {
  /** The strips seen lit in this frame, by id (S1: a chosen place says how many of its strips are dark). */
  litIds: ReadonlySet<string>;
  strips: number;
  ofStrips: number;
  lights: number;
  ofLights: number;
}

/** litCount counts what a frame lights, by the site's strips (in light order). */
export function litCount(rgb: Uint8Array, ranges: readonly (readonly [number, number])[], site: Pick<Site, 'strips' | 'lights'>, states?: readonly StripState[] | null): LitCount {
  const all = (site.strips ?? []).filter((s) => !s.unassigned && s.last >= s.first);
  const state = new Map((states ?? []).map((x) => [x.id, x]));
  const canLight = (s: (typeof all)[number]) => {
    const now = state.get(s.id);
    return (now?.condition ?? s.condition) === 'working' && now?.sending !== false;
  };
  const strips = all.filter(canLight).sort((a, b) => a.first - b.first);
  const litStrip = new Set<number>();
  let lights = 0;
  let at = 0;
  let si = 0;
  for (const [lo, hi] of ranges) {
    for (let p = lo; p <= hi; p++, at += 3) {
      if ((rgb[at] ?? 0) === 0 && (rgb[at + 1] ?? 0) === 0 && (rgb[at + 2] ?? 0) === 0) continue;
      if (si > 0 && (strips[si - 1]?.first ?? 0) > p) si = 0;
      while (si < strips.length && (strips[si]?.last ?? 0) < p) si++;
      if (si < strips.length && (strips[si]?.first ?? Infinity) <= p) {
        litStrip.add(si);
        lights++;
      }
    }
  }
  return { litIds: new Set([...litStrip].map((i) => (strips[i] as (typeof strips)[number]).id)), strips: litStrip.size, ofStrips: all.length, lights, ofLights: site.lights };
}

/**
 * placeDark is a chosen place's one line when its lights are not all showing (S1), in decision 20's words: what was
 * measured lit in the frame, and of the rest how many cannot light (not wired yet, or marked for repair or
 * replacing) and how many are dark. Null when every strip of it is lit, or with no frame to read (unknown: never
 * a value carried from before). first is the first strip it says is dark, for its light path.
 */
export function placeDark(stripIdx: readonly number[], site: Pick<Site, 'strips'>, lit: ReadonlySet<string> | null, states?: readonly StripState[] | null): { words: string; first: string } | null {
  if (!lit) return null;
  const state = new Map((states ?? []).map((x) => [x.id, x]));
  const own = [...new Set(stripIdx)].map((i) => site.strips?.[i]).filter((s): s is NonNullable<typeof s> => !!s && !s.unassigned && s.last >= s.first);
  if (own.length === 0) return null;
  const cant = own.filter((s) => (state.get(s.id)?.condition ?? s.condition) !== 'working');
  const dark = own.filter((s) => !lit.has(s.id) && !cant.includes(s));
  if (cant.length === 0 && dark.length === 0) return null;
  const n = own.length;
  const parts: string[] = [];
  const strips = (k: number) => (k === 1 ? 'strip' : 'strips');
  if (dark.length > 0) {
    const all = dark.length === n;
    parts.push(all ? (n === 1 ? 'its strip is dark' : `all ${count(n)} of its strips are dark`) : `${count(dark.length)} of its ${count(n)} strips ${dark.length === 1 ? 'is' : 'are'} dark`);
  }
  if (cant.length > 0) {
    const all = cant.length === n;
    parts.push(all ? (n === 1 ? "its strip can't light yet" : `all ${count(n)} of its strips can't light yet`) : dark.length > 0 ? `${count(cant.length)} ${strips(cant.length)} can't light yet` : `${count(cant.length)} of its ${count(n)} strips can't light yet`);
  }
  const words = parts.join(', and ');
  return { words: words.charAt(0).toUpperCase() + words.slice(1) + '.', first: (dark[0] ?? cant[0] as (typeof own)[number]).id };
}

/** litWords writes a count the design's way. */
export function litWords(c: Omit<LitCount, 'litIds'>): string {
  return `${count(c.strips)} of ${count(c.ofStrips)} strips lit · ${count(c.lights)} of ${count(c.ofLights)} lights`;
}
