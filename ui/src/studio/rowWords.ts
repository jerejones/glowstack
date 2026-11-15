// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a look's row in the stack says (FX2b, SB4). A look that is on is
// drawn in its own row; an edit of it waiting on this screen is tried in
// place, in that row (the design's "in place"). So that nobody reads a
// value not yet sent as the house's (decision 20), a value that is waiting
// is never shown alone: the value on the house is said in the ordinary
// color and the value waiting in the cool color, each with its word, and
// the cool color is on the value that will change and on nothing else.
// Pure, so node --test runs it (rowWords.test.ts).

export interface RowValues {
  /** The look's brightness and place as the house has them. */
  percent: number;
  place: string;
  /** What an edit of it waiting on this screen will make them, or null for none. */
  waiting: { percent: number; place: string } | null;
  /** Seen through: said last in its spoken name. */
  sheer?: boolean;
  /**
   * The chosen row (its controls under the hand): its brightness is always its own line ("100% on the house"), so a
   * value waiting adds no line above its strip, which stays where the hand is (FX2b review 1, M2).
   */
  chosen?: boolean;
}

export type Tone = 'plain' | 'cool';

export interface RowWords {
  /** The percent at the right of the first line: the house's, or none where it is said in full below. */
  percent: string | null;
  /** The lines under the name, in order: each a run of parts in its tone. */
  lines: {
    parts: {
      text: string;
      tone: Tone;
      /** Room held, drawn but not seen (the chosen row's waiting value, before one waits). */
      held?: true;
      /** Drawn in a box as wide as these words and the part's own, wrapping as one: the widest value it can take. */
      room?: string;
    }[];
  }[];
  /** Whether the row is marked as a try-on (an edit waits). */
  trying: boolean;
  /** The row's spoken name. */
  label: string;
}

export const ROW_WORDS = {
  onHouse: (v: string) => `${v} on the house`,
  waiting: (v: string) => `${v} waiting`,
  placeWaiting: (p: string) => `Waiting: ${p}`,
};

/** rowWords is what a row says of a look, its brightness and its place, and of an edit of it waiting. */
export function rowWords(name: string, v: RowValues): RowWords {
  const w = v.waiting;
  const pctChanged = w !== null && w.percent !== v.percent;
  const placeChanged = w !== null && w.place !== v.place;
  const lines: RowWords['lines'] = [];
  if (v.chosen) {
    // The chosen row: the value on the house, and beside it the value waiting, or the room of the widest one held
    // (drawn, not seen), so a first change adds no line and wraps none above the strip at any text size (review 1,
    // M2), and takes no line of its own from a window at the house's floor.
    lines.push({
      parts: [
        { text: ROW_WORDS.onHouse(`${v.percent}%`), tone: 'plain' },
        ...(pctChanged
          ? [{ text: ' · ', tone: 'plain' as const }, { text: ROW_WORDS.waiting(`${w.percent}%`), tone: 'cool' as const, room: ROW_WORDS.waiting('100%') }]
          : [{ text: ' · ', tone: 'plain' as const, held: true as const }, { text: ROW_WORDS.waiting('100%'), tone: 'cool' as const, held: true as const, room: ROW_WORDS.waiting('100%') }]),
      ],
    });
  } else if (pctChanged) {
    lines.push({ parts: [{ text: ROW_WORDS.onHouse(`${v.percent}%`), tone: 'plain' }, { text: ' · ', tone: 'plain' }, { text: ROW_WORDS.waiting(`${w.percent}%`), tone: 'cool' }] });
  }
  lines.push({ parts: [{ text: v.place, tone: 'plain' }] });
  // A place waiting is a line of its own, except on the chosen row (FX2b-room, read 3): there a bar's end moved must move
  // nothing, and no room can be held for a place's name, which can take any length; the row is marked, its bar shows the
  // new extent, the panel's sentence names the place waiting, and the row's spoken name says it.
  if (placeChanged && !v.chosen) lines.push({ parts: [{ text: ROW_WORDS.placeWaiting(w.place), tone: 'cool' }] });
  const spokenPct = pctChanged ? `${ROW_WORDS.onHouse(`${v.percent}%`)}, ${ROW_WORDS.waiting(`${w.percent}%`)}` : `${v.percent}%`;
  const spokenPlace = placeChanged ? `on ${v.place}, ${ROW_WORDS.placeWaiting(w.place)}` : `on ${v.place}`;
  return {
    percent: pctChanged || v.chosen ? null : `${v.percent}%`,
    lines,
    trying: w !== null,
    label: `${name}, ${spokenPct}, ${spokenPlace}${v.sheer ? ', see-through' : ''}`,
  };
}
