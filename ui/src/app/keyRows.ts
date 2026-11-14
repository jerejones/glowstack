// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's key in rows (HouseStage.tsx). Pure, so node --test runs it.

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
