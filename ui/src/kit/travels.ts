// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The six ways a pattern travels: each pictogram (kit/Icon.tsx draws them)
// and its word, for the design's Adjust and the studio's panel. Pure, so
// the screens' tested modules can use it.

export type TravelIcon = 'travel-roofline' | 'travel-sweep' | 'travel-ripple' | 'travel-around' | 'travel-route' | 'travel-each';

export const TRAVELS: readonly { icon: TravelIcon; word: string }[] = [
  { icon: 'travel-roofline', word: 'Roofline' },
  { icon: 'travel-sweep', word: 'Sweep' },
  { icon: 'travel-ripple', word: 'Ripple' },
  { icon: 'travel-around', word: 'Around' },
  { icon: 'travel-route', word: 'Route' },
  { icon: 'travel-each', word: 'Each strip' },
];
