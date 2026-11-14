// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A cue's own light (ShowViewCue.light: colors of its pattern's picture,
// left to right) as the gradient its block is drawn in.

import { cssColor, parseColor } from '../styles/color.ts';

/** cueLight is a cue's own light as a gradient, left to right (ShowViewCue.light). */
export function cueLight(light: readonly string[]): string {
  const cols = light.map((c) => parseColor(c)).filter((c): c is NonNullable<typeof c> => c !== null).map((c) => cssColor(c.r, c.g, c.b));
  if (cols.length === 0) return cssColor(140, 140, 150);
  if (cols.length === 1) return `linear-gradient(90deg, ${cols[0]}, ${cols[0]})`;
  return `linear-gradient(90deg, ${cols.join(', ')})`;
}

