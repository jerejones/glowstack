// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a desk's view is pointing at (DeskViews): a strip, and which of the
// page's pointers points at it. Each house picture is one (its side), and
// each strip's name in a list two (the pointer over it, and the keyboard
// on it). Each says when it points at a strip and when it stops; a stop
// lets go only of its own pointing (T-main). The pointer going straight
// from a house onto a name is told in that order by the browser: React
// makes the name's pointer enter from the house's pointerout, and the
// house's own pointerleave comes after it; were "the house points at
// nothing" taken whole, it would let go of the name the pointer now rests
// on, and no card would show.

export interface Pointing {
  strip: number;
  by: string;
}

/** pointTo is what is pointed at once the pointer `by` points at strip (or, null, at nothing). */
export function pointTo(was: Pointing | null, by: string, strip: number | null): Pointing | null {
  if (strip !== null) return was !== null && was.by === by && was.strip === strip ? was : { strip, by };
  return was !== null && was.by === by ? null : was;
}
