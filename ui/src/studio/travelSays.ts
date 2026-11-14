// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the panel's Travels says of a look's travel, and where Save this
// travel keeps it (S2, S4, S40). Pure, so the words are a table.
//
// A travel moved by hand is the look's own (an inline mapping). Whether
// that is on this screen only or on the house is not the travel's to say:
// it is whether the look shown is this screen's try-on. After Put on, the
// look on the house carries the moved travel, and the panel says so, in
// the neutral color; "this screen only" is said only of a try-on.
//
// Save this travel is offered for a moved travel in both cases. On a
// try-on it names the item, so the look follows the saved travel in the
// same change (travel.save's item). On the house it keeps the travel with
// the house's travels and changes no look: saving touches only the
// library (decision 17), and the look keeps its own copy until a person
// chooses the saved one, which is an edit like any other.

import type { TravelOf } from './handles.ts';

export interface TravelSays {
  /** The token's words: the saved travel's name, "Moved by hand", a deleted travel, or the place's own. */
  name: string;
  /** "Follows" before the name: the token chooses whose saved travel the look follows (S40). Not for a moved one. */
  follows: boolean;
  /** Where a moved travel is, said once under the token: this screen only (cool), or on the house (neutral). */
  where: { words: string; tone: 'screen' | 'plain' } | null;
  /** What Save this travel does: names the try-on's item, keeps it in the library alone, or is not offered. */
  save: 'item' | 'library' | null;
}

export interface TravelWords {
  movedByHand: string;
  movedScreenOnly: string;
  movedOnHouse: string;
  placeOwn: string;
  gone: (id: string) => string;
}

/** travelSays is the panel's Travels for a travel (travelOf) of a look that is, or is not, this screen's try-on. */
export function travelSays(t: Pick<TravelOf, 'saved' | 'moved' | 'gone'>, tried: boolean, w: TravelWords): TravelSays {
  if (t.moved) {
    return {
      name: w.movedByHand,
      follows: false,
      where: tried ? { words: w.movedScreenOnly, tone: 'screen' } : { words: w.movedOnHouse, tone: 'plain' },
      save: tried ? 'item' : 'library',
    };
  }
  if (t.saved) return { name: t.saved.name, follows: true, where: null, save: null };
  if (t.gone) return { name: w.gone(t.gone), follows: true, where: null, save: null };
  return { name: w.placeOwn, follows: true, where: null, save: null };
}
