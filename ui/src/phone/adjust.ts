// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Adjust (slice P6a), as data: what the look's own screen shows itself,
// and so what More settings leaves out; the six travels as tiles; the
// words of its rows. Pure, so node --test runs it (adjust.test.ts).
//
// Order is by how often a control is used (the design, "Adjusting a look
// that is on"): brightness; the look's own main controls, at most three;
// the six travels; then See-through, Stays on and More settings.

import type { ConflictSettle, Setting, Travel } from '../api/types.gen.ts';
import { TRAVELS, type TravelIcon } from '../kit/travels.ts';
import type { Section } from '../kit/settings.ts';
import { timeLeft } from '../app/tonight.ts';

/** Settings Adjust has its own control for, whatever the look's main ones are: brightness, travel, See-through. */
export const ADJUST_OWN: readonly string[] = ['brightness', 'mapping', 'blend', 'opacity'];

/** The most main controls Adjust shows (the design: "at most three"). */
export const MAIN_MOST = 3;

/** mainSettings is the look's main settings Adjust shows: those its pattern has, not one Adjust shows anyway, at most three. */
export function mainSettings(main: readonly string[] | null | undefined, schema: readonly Setting[]): string[] {
  const have = new Set(schema.map((s) => s.name));
  const out: string[] = [];
  for (const n of main ?? []) {
    if (out.length === MAIN_MOST) break;
    if (have.has(n) && !ADJUST_OWN.includes(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/** shownOnAdjust is every setting Adjust has a control for: what More settings leaves out (WP5's `exclude`). */
export function shownOnAdjust(main: readonly string[] | null | undefined, schema: readonly Setting[]): Set<string> {
  return new Set([...ADJUST_OWN, ...mainSettings(main, schema)]);
}

/** moreWords names what More settings holds, the first three: "Tail, fades, white light"; null when it holds nothing. */
export function moreWords(sections: readonly Section[]): string | null {
  const labels = sections.flatMap((s) => s.rows.map((r) => r.label));
  if (labels.length === 0) return null;
  const words = labels.slice(0, 3).map((l, i) => (i === 0 ? l : l.charAt(0).toLowerCase() + l.slice(1)));
  return words.join(', ');
}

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

/** stayWords is the Stays on row's value: "Until I take it off", "9 min left", "ends at 11:30 pm". */
export function stayWords(until: string | null, now: number, clock: (ms: number) => string): string {
  const left = timeLeft(until, now, clock);
  return left ? left.charAt(0).toUpperCase() + left.slice(1) : 'Until I take it off';
}

/**
 * settleCommand is conflict.settle as pressed (decision 19; WP6 review 1,
 * R2): it names the conflict the screen showed, so the server settles that
 * one or nothing.
 */
export function settleCommand(look: string, keep: 'theirs' | 'mine', shown: { version: string }): ConflictSettle {
  return { look, keep, expect: shown.version };
}
