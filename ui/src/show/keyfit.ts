// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How much of the rehearsal's key goes on its one line (FX4b review 1,
// S1; TB6, TB32): the entries in their order, the commonest first, then
// the note on how often the pictures update. What does not fit goes
// behind one control at the line's end; the note gives way before any
// entry, and an entry gives way from the end.

export type KeyFit = {
  /** How many entries are drawn on the line, from the first. */
  shown: number;
  /** Whether the note is drawn on the line. */
  note: boolean;
  /** Whether the control for the rest is drawn (anything not drawn is behind it). */
  more: boolean;
};

/**
 * keyFit says what fits in `room` px: `entries` are each entry's width, `gap` the space between two things on the
 * line, `note` the note's width and `more` the control's. All of it, or the entries with the control, or as many
 * entries as fit beside the control: never fewer than none, the control alone.
 */
export function keyFit(entries: readonly number[], room: number, gap: number, note: number, more: number): KeyFit {
  const k = entries.length;
  const upTo = (n: number) => entries.slice(0, n).reduce((a, w) => a + w, 0) + gap * Math.max(0, n - 1);
  const all = upTo(k);
  if (all + (k ? gap : 0) + note <= room) return { shown: k, note: true, more: false };
  for (let n = k; n > 0; n--) if (upTo(n) + gap + more <= room) return { shown: n, note: false, more: true };
  return { shown: 0, note: false, more: true };
}

/** wholeKey is the room the whole key's entries take on a line: with the control, whether it goes beside the transport. */
export function wholeKey(entries: readonly number[], gap: number): number {
  return entries.reduce((a, w) => a + w, 0) + gap * Math.max(0, entries.length - 1);
}
