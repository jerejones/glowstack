// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The count of what is lit, in the studio's key ("3 of 11 strips lit ·
// 2,345 of 12,345 lights"): measured from the frames the house is drawn
// with, never predicted (decision 20). A light is lit when any of its
// channels is and its strip can light: a strip not wired yet, or one the
// strips topic says gets no output, is drawn in the frame and lights
// nothing. Pure, so node --test runs it (lit.test.ts).

import type { Site, StripState } from '../api/types.gen.ts';
import { count } from '../words.ts';

export interface LitCount {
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
  return { strips: litStrip.size, ofStrips: all.length, lights, ofLights: site.lights };
}

/** litWords writes a count the design's way. */
export function litWords(c: LitCount): string {
  return `${count(c.strips)} of ${count(c.ofStrips)} strips lit · ${count(c.lights)} of ${count(c.ofLights)} lights`;
}
