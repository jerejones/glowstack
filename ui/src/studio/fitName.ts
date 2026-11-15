// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A name fitted to a room by cutting its middle (FX2d: Take off's label in the foot; SC4's rule for the top bar's
// labels): whole words are taken out from the middle, the cut shown as "…", so the start and the end of the name stay;
// a cut falls inside a word only when one word alone is longer than the room. Pure: fitName.test.ts.

/** cutMiddle is the name, or the longest middle-cut form of it that fits (fits measures a form at the label's size). */
export function cutMiddle(name: string, fits: (text: string) => boolean): string {
  if (fits(name)) return name;
  const words = name.split(' ');
  // Whole words out of the middle, one at a time, alternating which side of the cut gives one.
  for (let keep = words.length - 1; keep >= 2; keep--) {
    const head = Math.ceil(keep / 2);
    const text = `${words.slice(0, head).join(' ')} … ${words.slice(words.length - (keep - head)).join(' ')}`;
    if (fits(text)) return text;
  }
  // Two words do not fit: the first word and the cut, then letters of it, as a last resort.
  if (words.length > 1 && fits(`${words[0]} …`)) return `${words[0]} …`;
  for (let n = name.length - 1; n > 0; n--) {
    const text = `${name.slice(0, n)}…`;
    if (fits(text)) return text;
  }
  return '…';
}
