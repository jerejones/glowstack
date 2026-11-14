// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A chip row's sideways scrolling (Chip.tsx's ChipRow), with no DOM:
// which ends have more, and how far an arrow moves the row. Pure, so
// chipRow.test.ts runs it on plain numbers.

/** The row as the browser has it: how far it is scrolled, the width shown, and the whole width of its chips. */
export interface RowBox {
  at: number;
  shown: number;
  whole: number;
}

/** moreOf says at which ends the row has more than it shows (a pixel of slack for rounding). */
export function moreOf(r: RowBox): { left: boolean; right: boolean } {
  return { left: r.at > 1, right: r.at + r.shown < r.whole - 1 };
}

/** stepOf is how far an arrow scrolls the row toward dir: most of a row, so the cut chip stays in view. */
export function stepOf(shown: number, dir: 1 | -1): number {
  return dir * shown * 0.8;
}

/**
 * startFor is where a row scrolls to show its chosen chip (FX1, D26): at
 * the start of a chip, never mid-word, the first chip whose start leaves
 * the chosen one whole and clear of the fades, so the row shows as much as
 * it can before it. A row scrolled from its start fades at its left edge
 * too (ChipRow's --fade-l): the chosen chip then starts past that fade, so
 * its words are never under it (FX1b: a chosen place's name, dark on its
 * light rung, read on the faded edge). chips are each chip's start and end
 * in the row's own coordinates (as offsetLeft gives them); shown the row's
 * width; fade the fade at its right edge, left the one at its left.
 */
export function startFor(chips: readonly { start: number; end: number }[], chosen: number, shown: number, fade: number, left = 44): number {
  const c = chips[chosen];
  if (!c) return 0;
  if (c.end <= shown - fade) return 0;
  for (let j = 1; j < chosen; j++) {
    const s = (chips[j] as { start: number }).start;
    if (c.start - s >= left && c.end - s <= shown - fade) return s;
  }
  // No chip's start leaves room for both fades: the chosen one starts just past the left fade, what is before it in
  // the fade (the cut chip at the edge, as the row's design has it).
  return Math.max(0, c.start - left);
}
