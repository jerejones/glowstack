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
}

export type Tone = 'plain' | 'cool';

export interface RowWords {
  /** The percent at the right of the first line: the house's, or none where it is said in full below. */
  percent: string | null;
  /** The lines under the name, in order: each a run of parts in its tone. */
  lines: { parts: { text: string; tone: Tone }[] }[];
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
  if (pctChanged) {
    lines.push({ parts: [{ text: ROW_WORDS.onHouse(`${v.percent}%`), tone: 'plain' }, { text: ' · ', tone: 'plain' }, { text: ROW_WORDS.waiting(`${w.percent}%`), tone: 'cool' }] });
  }
  lines.push({ parts: [{ text: v.place, tone: 'plain' }] });
  if (placeChanged) lines.push({ parts: [{ text: ROW_WORDS.placeWaiting(w.place), tone: 'cool' }] });
  const spokenPct = pctChanged ? `${ROW_WORDS.onHouse(`${v.percent}%`)}, ${ROW_WORDS.waiting(`${w.percent}%`)}` : `${v.percent}%`;
  const spokenPlace = placeChanged ? `on ${v.place}, ${ROW_WORDS.placeWaiting(w.place)}` : `on ${v.place}`;
  return {
    percent: pctChanged ? null : `${v.percent}%`,
    lines,
    trying: w !== null,
    label: `${name}, ${spokenPct}, ${spokenPlace}${v.sheer ? ', see-through' : ''}`,
  };
}
