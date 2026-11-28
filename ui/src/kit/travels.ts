// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The six ways a pattern travels: each pictogram (kit/Icon.tsx draws them)
// and its word, for the design's Adjust and the studio's panel. Pure, so
// the screens' tested modules can use it.

import type { Travel } from '../api/types.gen.ts';

export type TravelIcon = 'travel-roofline' | 'travel-sweep' | 'travel-ripple' | 'travel-around' | 'travel-route' | 'travel-each';

export const TRAVELS: readonly { icon: TravelIcon; word: string }[] = [
  { icon: 'travel-roofline', word: 'Roofline' },
  { icon: 'travel-sweep', word: 'Sweep' },
  { icon: 'travel-ripple', word: 'Ripple' },
  { icon: 'travel-around', word: 'Around' },
  { icon: 'travel-route', word: 'Route' },
  { icon: 'travel-each', word: 'Each strip' },
];

/** The pictogram for each kind of travel (kit/Icon.tsx's six). */
export const TRAVEL_ICON: Readonly<Record<Travel['kind'], TravelIcon>> = {
  flow: 'travel-roofline',
  axis: 'travel-sweep',
  plan: 'travel-sweep',
  radial: 'travel-ripple',
  angular: 'travel-around',
  route: 'travel-route',
  index: 'travel-each',
  local: 'travel-each',
};

export interface Tile {
  icon: TravelIcon;
  word: string;
  /** The travel the tile chooses, or null when the house has none of its kind. */
  travel: Travel | null;
}

/**
 * travelTiles gives the six ways to travel, each with the travel it puts
 * the look on: the look's own when it is of that kind, else the house's
 * default when it is, else the first of that kind the house has. A kind
 * the house has none of has no travel: its tile says so and does nothing.
 */
export function travelTiles(travels: readonly Travel[], current: string, house: string): Tile[] {
  return TRAVELS.map(({ icon, word }) => {
    const ofKind = travels.filter((t) => TRAVEL_ICON[t.kind] === icon);
    const travel = ofKind.find((t) => t.id === current) ?? ofKind.find((t) => t.id === house) ?? ofKind[0] ?? null;
    return { icon, word, travel };
  });
}

/** A travel's kind, as the site's list of travels gives it. */
export type TravelKind = 'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular';

/**
 * motionOf says in one line what a travel's motion is (S25: a list of saved travels names "Local", "Index", "Plan"
 * and says nothing of how each moves). From its kind, and the point it starts from or spreads from when its
 * definition names one, in a person's words; never the definition's own field names.
 */
export function motionOf(kind: string, def?: Readonly<Record<string, unknown>> | null, nameOf: (node: string) => string = (n) => n): string {
  const node = (k: string) => (typeof def?.[k] === 'string' && def[k] !== '' ? nameOf(def[k] as string) : null);
  switch (kind) {
    case 'flow': {
      const from = node('origin');
      return from ? `Along the roofline, from ${from}` : 'Along the roofline, from its start';
    }
    case 'axis':
      return 'Sweeps across the property in one direction';
    case 'radial': {
      const from = node('center');
      return from ? `Spreads out in rings from ${from}` : 'Spreads out in rings from a point';
    }
    case 'angular':
      return 'Turns around a center, like a clock hand';
    case 'route':
      return 'Along a drawn route, strip after strip';
    case 'index':
      return 'In the order the lights are wired';
    case 'plan':
      return 'Across the plan’s drawing, in its own order';
    case 'local':
      return 'Each strip by itself, from its own start';
    default:
      return 'Its own way of moving';
  }
}
