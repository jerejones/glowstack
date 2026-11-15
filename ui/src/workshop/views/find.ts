// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Finding a strip by its name on the phone's views (FX5a, WR12): a field
// above the list finds strips by any part of their name, and choosing one
// does what a tap on that strip on the house does. Strips that share a name
// are found, and told apart, by their numbers ("Hoop 3"), as the cards
// number them (stripName).

import type { Site } from '../../api/types.gen.ts';
import { stripName } from './wiring.ts';

/** FIND_MOST is how many matches the field lists at once: the first ones in the house's order. */
export const FIND_MOST = 6;

/** A strip the field found: its index in the site document and its name as the cards give it. */
export interface Found {
  strip: number;
  name: string;
}

/**
 * findStrips is the strips whose name, numbered as the cards number it, holds every word typed, in any case, in the
 * house's order, at most FIND_MOST of them; and how many matched in all. Nothing typed finds nothing.
 */
export function findStrips(site: Pick<Site, 'strips'>, typed: string): { found: Found[]; all: number } {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { found: [], all: 0 };
  const found: Found[] = [];
  let all = 0;
  (site.strips ?? []).forEach((_, k) => {
    const name = stripName(site as Site, k);
    const low = name.toLowerCase();
    if (!words.every((w) => low.includes(w))) return;
    all++;
    if (found.length < FIND_MOST) found.push({ strip: k, name });
  });
  return { found, all };
}

/** FIND = the field's words: its name, and what it says when nothing or more than it lists matched. */
export const FIND = {
  label: 'Find a strip',
  none: (typed: string) => `No strip is named “${typed.trim()}”.`,
  more: (shown: number, all: number) => `The first ${shown} of ${all}: type more of the name.`,
} as const;
