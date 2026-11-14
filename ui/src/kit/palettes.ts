// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A palette's colors and its name as a person reads it (PaletteList's rows,
// a palette setting's row). Pure, so node --test runs it.

import type { Palette } from '../api/types.gen.ts';
import { parseLed, type RGB } from './ledColor.ts';

/** paletteColors gives a palette's colors left to right, for its strip. */
export function paletteColors(p: Pick<Palette, 'stops'>): RGB[] {
  const out = (p.stops ?? []).map((s) => parseLed(s.color)?.rgb).filter((c): c is RGB => !!c);
  return out.length ? out : [[0, 0, 0]];
}

/** The warm white a strip is drawn in when nothing gives it a color (tokens.css --lit-warm). */
const WARM: RGB = [255, 217, 168];

/** Four hues apart, for WLED's random palette (its colors change every few seconds, so no one set is true). */
const RANDOM_HUES: RGB[] = [[255, 42, 31], [255, 225, 79], [61, 220, 90], [42, 85, 255]];

/**
 * paletteShown is a palette as a person reads it (S42, S68): WLED's palettes 1 to 5 take the look's own colors, so
 * their names lose WLED's "* " and say so, and their swatches are drawn from the look's colors (lookColors: its
 * first, second and third), never one stand-in strip for all; Default (0), each pattern's own, says it is not drawn
 * here; every other palette is its name and its stops.
 */
export function paletteShown(p: Pick<Palette, 'name' | 'stops' | 'wled'>, lookColors: readonly RGB[] = []): { name: string; colors: RGB[] } {
  const c = (i: number) => lookColors[i] ?? lookColors[0] ?? null;
  const some = (...xs: (RGB | null)[]) => xs.filter((x): x is RGB => x !== null);
  // Without the look's colors to read, a plain warm swatch: never another palette's strip standing in.
  const own = (colors: RGB[]) => (colors.length ? colors : [WARM]);
  switch (p.wled) {
    case 0:
      // Default is each pattern's own palette (WLED's), which the server does not say (S-F5): named for what it is and
      // drawn plain, never another palette's stops standing in for colors not known here.
      return { name: "Its pattern's own (not drawn here)", colors: [WARM] };
    case 1:
      return { name: 'Random colors, changing', colors: RANDOM_HUES };
    case 2:
      return { name: 'Its first color', colors: own(some(c(0))) };
    case 3:
      return { name: 'Its first two colors', colors: own(some(c(0), c(1))) };
    case 4:
      return { name: 'A blend of its colors', colors: own(some(c(2), c(1), c(0))) };
    case 5:
      return { name: 'Its colors, in blocks', colors: own(some(c(0), c(0), c(1), c(1), c(2), c(2))) };
  }
  return { name: p.name.replace(/^\*\s*/, ''), colors: paletteColors(p) };
}

