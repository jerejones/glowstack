// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a desk's view is pointing at (DeskViews): every pointer that is
// pointing now, each with its strip. Each house picture is one (its side),
// and each strip's name in a list two (the pointer over it, and the
// keyboard on it). The card shows the strip of the one that began pointing
// last; one that stops takes away only itself, and the card shows what is
// left (T-main; review 1, M2: a hover let go of a name that still had the
// keyboard).
//
// Why a stop must take away only itself: the pointer going straight from a
// house onto a name is told in that order by the browser. React makes the
// name's pointer enter from the house's pointerout, and the house's own
// pointerleave comes after it; were "the house points at nothing" taken
// whole, it would let go of the name the pointer now rests on.

export interface Pointing {
  strip: number;
  by: string;
}

/** pointTo is every pointer pointing now, the newest last, once the pointer `by` points at strip (or, null, stops). */
export function pointTo(was: readonly Pointing[], by: string, strip: number | null): readonly Pointing[] {
  const last = was.at(-1);
  if (strip !== null && last?.by === by && last.strip === strip) return was;
  const others = was.filter((p) => p.by !== by);
  if (strip === null) return others.length === was.length ? was : others;
  return [...others, { strip, by }];
}

/** pointedAt is the strip the card shows: the newest pointer's, or null with none pointing. */
export function pointedAt(now: readonly Pointing[]): number | null {
  return now.at(-1)?.strip ?? null;
}
