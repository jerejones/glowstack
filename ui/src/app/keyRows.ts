// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's key in rows (HouseStage.tsx), and the show editor's fixed
// key. Pure, so node --test runs it.

import type { KeyEntry } from '../house/states.ts';

/** How many subpixels a row may run over its room and still fit (a measured width is fractional). */
const SLACK = 0.5;

/**
 * keyBreaks is where the key starts a new row (FX1c, PT2; the design's "The key is one line beneath it"). Each entry is
 * whole (its mark beside its words, never broken inside itself), so the rows come from the entries' own widths: the
 * fewest rows that fit `room`, with `gap` between entries in a row; of those, none with one entry alone when any such
 * split fits (FX1 review 1, S1), and the most even (its longest row the shortest; on a tie, the earlier rows fuller). With the two or three entries most
 * screens have, that is one line. An entry wider than the room has a row of its own.
 */
export function keyBreaks(widths: readonly number[], room: number, gap: number): number[] {
  const n = widths.length;
  if (n <= 1) return [];
  const span = (a: number, b: number) => widths.slice(a, b).reduce((s, w) => s + w, 0) + gap * (b - a - 1);
  for (const lone of [false, true]) {
    for (let rows = 1; rows <= n; rows++) {
      let best: { at: number[]; widest: number } | null = null;
      // Every way to cut n entries into `rows` runs, in order: at most C(6, 3) = 20 for the longest key.
      const cut = (from: number, left: number, at: number[]) => {
        if (left === 1) {
          const ends = [0, ...at, n];
          const lens = ends.slice(1).map((e, i) => e - (ends[i] as number));
          if (!lone && rows > 1 && lens.some((l) => l === 1)) return;
          const spans = ends.slice(1).map((e, i) => span(ends[i] as number, e));
          if (spans.some((w, i) => w > room + SLACK && lens[i] !== 1)) return;
          const widest = Math.max(...spans);
          if (!best || widest <= best.widest + SLACK) best = { at: [...at], widest }; // on a tie, the fuller first rows, as text wraps
          return;
        }
        for (let k = from + 1; k <= n - left + 1; k++) cut(k, left - 1, [...at, k]);
      };
      cut(0, rows, []);
      if (best) return (best as { at: number[] }).at;
    }
  }
  return widths.slice(1).map((_, i) => i + 1);
}

/** The marks a site's own conditions draw, which no show playing changes: said after a fixed key's items, in this order. */
export const CONDITIONS: readonly KeyEntry[] = ['repair', 'replace', 'unanswered'];

/**
 * fixedKey is a key whose items do not come and go while a show plays (FX4, T28): the fixed items always, in fixed
 * places, then the site's own conditions that either picture draws (they do not change with what is lit).
 */
export function fixedKey(fixed: readonly KeyEntry[], seen: readonly KeyEntry[]): KeyEntry[] {
  return [...fixed, ...CONDITIONS.filter((c) => !fixed.includes(c) && seen.includes(c))];
}
