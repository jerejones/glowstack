// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's key in rows (HouseStage.tsx), and the show editor's fixed
// key. Pure, so node --test runs it.

import type { KeyEntry } from '../house/states.ts';

/**
 * keyBreaks is where the phone's key starts a new row (FX1, D37; review 1,
 * S1): rows of three (each item's mark above its words, so three fit a
 * phone's width even inside the try-on's frame), and never a row of one: a
 * count that would leave one ends in two rows of two.
 */
export function keyBreaks(n: number): number[] {
  if (n <= 3) return [];
  const rows: number[] = [];
  let left = n;
  while (left > 0) {
    if (left === 4) {
      rows.push(2, 2);
      break;
    }
    const take = Math.min(3, left);
    rows.push(take);
    left -= take;
  }
  const out: number[] = [];
  let at = 0;
  for (const r of rows.slice(0, -1)) out.push((at += r));
  return out;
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
