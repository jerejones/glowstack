// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

export type Range = readonly [number, number];

/** norm sorts and merges ranges (inclusive, of whole lights). */
export function norm(rs: readonly Range[]): Range[] {
  const s = [...rs].filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** minus is the lights of a not in b. */
export function minus(a: readonly Range[], b: readonly Range[]): [number, number][] {
  const cut = norm(b);
  const out: [number, number][] = [];
  for (const [lo, hi] of norm(a)) {
    let at = lo;
    for (const [c0, c1] of cut) {
      if (c1 < at || c0 > hi) continue;
      if (c0 > at) out.push([at, c0 - 1]);
      at = Math.max(at, c1 + 1);
      if (at > hi) break;
    }
    if (at <= hi) out.push([at, hi]);
  }
  return out;
}
