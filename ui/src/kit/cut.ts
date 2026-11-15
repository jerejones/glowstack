// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A button's label longer than its room (WR9). Pure, so it is tested here; kit/Button.tsx measures.

/** The fewest characters a cut label keeps, its two ends together. */
export const CUT_LEAST = 8;

/**
 * middleCut shortens text to `keep` characters, cut in its middle with one "…": its start and its end
 * stay, which is where a step's words and their name are ("Undo: the gap from…to the porch corner").
 * Text no longer than `keep` is returned whole. Never under CUT_LEAST characters.
 */
export function middleCut(text: string, keep: number): string {
  if (text.length <= keep) return text;
  const k = Math.max(CUT_LEAST, Math.floor(keep));
  if (text.length <= k) return text;
  const head = Math.ceil(k / 2);
  return `${text.slice(0, head).trimEnd()}…${text.slice(text.length - (k - head)).trimStart()}`;
}
