// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The row "The show around" (d-show-nested): above the ruler of a show
// opened from inside another, the show directly around it on its own time
// scale, the whole of it across the row's width, said by the two times at
// its ends. The cue the editor was opened from is at full strength and
// says when it plays ("4:00 to 7:00"), with a notch pointing down at the
// timeline; the cues beside it are quiet; nothing in it is dragged.
//
// Where the block is shorter than the inner show, the inner timeline marks
// the moment the show around moves on, and the cues after it are quiet;
// where it is longer, the inner show loops or holds its last frame as its
// own settings say, and the block shows the seams.
//
// A pure function of the show around's cues, its length, the key of the
// cue the editor was opened from (the trail's, trail.ts), the inner show's
// length and the row's width, so node --test runs it as a table
// (around.test.ts). The row is the one the opened cue plays in (inRowOf:
// that row's cues alone), and the inner timeline draws movesOnAt as a
// line, the cues after it quiet (review 2, S5).

import { clockText, fit, PLATE_PAD, spanOf, type Label } from './timeline.ts';

export interface AroundCue {
  key: string;
  name: string;
  at: number;
  /** When it ends as it plays (0 or not past at: to the show's end). */
  end: number;
  /** It is a show inside the show around (its plate says "a show"). */
  isShow: boolean;
}

export interface AroundBlock {
  key: string;
  x: number;
  w: number;
  label: Label;
  /** The cue the editor was opened from: full strength, its times said. */
  opened: boolean;
  isShow: boolean;
}

export interface AroundRow {
  blocks: AroundBlock[];
  /** The two times at the row's ends. */
  start: string;
  end: string;
  /** The opened block's words ("4:00 to 7:00") and where its notch points, or null when the cue is not in the show around (it was taken out). */
  opened: { text: string; notch: number; at: number; length: number } | null;
  /** On the inner timeline: the moment the show around moves on, when the block is shorter than the inner show; else null. */
  movesOnAt: number | null;
  /** In the block, where the inner show starts again (or holds), when the block is longer than the inner show: px from the row's left. */
  seams: number[];
}

/** inRowOf is the show around's cues in the row the opened cue plays in (rowOf: a cue's row, as the timeline's); all of them when that cue is not there (taken out). */
export function inRowOf<C extends { key: string }>(cues: readonly C[], opened: string, rowOf: (c: C) => string): C[] {
  const o = cues.find((c) => c.key === opened);
  if (!o) return [...cues];
  const row = rowOf(o);
  return cues.filter((c) => rowOf(c) === row);
}

/** movesOnOf is the moment, on the inner show's timeline, the show around moves on: the opened block's length when it is shorter than the inner show; else null. span is the show around's as drawn (its end for a cue that runs to it). */
export function movesOnOf(cue: { at: number; end: number } | null, span: number, innerLength: number): number | null {
  if (!cue || innerLength <= 0) return null;
  const length = (cue.end > cue.at ? cue.end : span) - cue.at;
  return length < innerLength - 1e-9 ? length : null;
}

/**
 * aroundRow lays out the row. outerLength 0 is a show around that never
 * ends (its span is spanOf's); innerLength 0 is an inner show that never
 * ends (no moving on, no seams).
 */
export function aroundRow(i: { cues: readonly AroundCue[]; outerLength: number; opened: string; innerLength: number; width: number; measure: (s: string) => number; aShow: string }): AroundRow {
  const span = spanOf(i.outerLength, i.cues.map((c) => ({ key: c.key, name: c.name, at: c.at, end: c.end, fadeIn: 0, fadeOut: 0, place: '' })), []);
  const pps = i.width / Math.max(span, 1e-9);
  const xOf = (t: number) => Math.round(Math.min(Math.max(t, 0), span) * pps);
  let opened: AroundRow['opened'] = null;
  let movesOnAt: number | null = null;
  const seams: number[] = [];
  const blocks = i.cues.map((c) => {
    const end = c.end > c.at ? c.end : span;
    const x = xOf(c.at);
    const w = Math.max(xOf(end) - x, 2);
    const isOpened = c.key === i.opened;
    const words = c.isShow ? `${c.name} ${i.aShow}` : c.name;
    if (isOpened) {
      const length = end - c.at;
      opened = { text: `${clockText(c.at)} to ${clockText(end)}`, notch: x + Math.round(w / 2), at: c.at, length };
      movesOnAt = movesOnOf(c, span, i.innerLength);
      if (i.innerLength > 0 && length > i.innerLength + 1e-9) {
        for (let t = c.at + i.innerLength; t < end - 1e-9; t += i.innerLength) seams.push(xOf(t));
      }
    }
    return { key: c.key, x, w, label: fit(words, w - 2 * PLATE_PAD, i.measure), opened: isOpened, isShow: c.isShow };
  });
  return { blocks, start: clockText(0), end: clockText(span), opened, movesOnAt, seams };
}
