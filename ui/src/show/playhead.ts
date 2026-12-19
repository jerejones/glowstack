// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

/** actAt is the index of the act a moment is in (the last that started at or before it), or -1 before the first. */
export function actAt(acts: readonly { at: number }[], t: number): number {
  let i = -1;
  acts.forEach((a, n) => {
    if (a.at <= t + 1e-9) i = n;
  });
  return i;
}

/**
 * playheadKey is where a slider's own keys take the playhead (FX4b, TB35): Home to the start, End to the end; Page
 * Up and Page Down to the act before and after where it is, where the show has acts, and otherwise a larger step (a
 * tenth of the show, at least ten seconds). Null for any other key. now and length in seconds; acts by their starts.
 */
export function playheadKey(key: string, now: number, length: number, acts: readonly { at: number }[]): number | null {
  const big = Math.max(10, length / 10);
  const starts = [...acts.map((a) => a.at)].sort((a, b) => a - b);
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return length;
    case 'PageDown': {
      if (!starts.length) return Math.min(length, now + big);
      return starts.find((t) => t > now + 0.05) ?? length;
    }
    case 'PageUp': {
      if (!starts.length) return Math.max(0, now - big);
      return [...starts].reverse().find((t) => t < now - 0.05) ?? 0;
    }
    default:
      return null;
  }
}
