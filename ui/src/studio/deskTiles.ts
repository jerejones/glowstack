// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's travel tiles (D6; review 3, S2): at a desk a tile is how a
// travel is aimed on the house, so it chooses one that can be: of the
// travels its pictogram stands for, one with a handle (Travel.path; the
// plan's own order shares the Sweep tile and cannot be aimed), the look's
// own first, then the house's default, then the first; only when the kind
// has none that can be aimed, the phone's choice (phone/adjust.ts,
// travelTiles, unchanged). Pure.

import type { Travel } from '../api/types.gen.ts';
import { TRAVEL_ICON, travelTiles, type Tile } from '../phone/adjust.ts';

export function deskTiles(travels: readonly Travel[], current: string, house: string): Tile[] {
  return travelTiles(travels, current, house).map((tile) => {
    const aimable = travels.filter((t) => TRAVEL_ICON[t.kind] === tile.icon && t.path);
    const pick = aimable.find((t) => t.id === current) ?? aimable.find((t) => t.id === house) ?? aimable[0];
    return pick ? { ...tile, travel: pick } : tile;
  });
}
