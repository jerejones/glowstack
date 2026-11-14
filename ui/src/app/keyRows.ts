// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's key in rows (HouseStage.tsx). Pure, so node --test runs it.

/**
 * keyBreaks is where the key starts a new row (FX1, D37): up to three on
 * one row; four or more in pairs, three first when the count is odd, so no
 * item is left alone on a line and no row is wider than a phone holds.
 */
export function keyBreaks(n: number): number[] {
  if (n <= 3) return [];
  const out: number[] = [];
  for (let at = n % 2 === 1 ? 3 : 2; at < n; at += 2) out.push(at);
  return out;
}

