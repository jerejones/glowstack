// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// See-through: how a look combines with what is underneath (the build's
// decisions, section 3, and its addendum; plan 3.2). The list's rows, how
// a look reads, and what choosing a row writes. Pure, so node --test runs
// it; SeeThrough.tsx draws the list and its slider.
//
// Writing. Off writes `replace` at full strength, so "Covers what is
// underneath" is true for every pattern after the tap. Mixes with it is
// `over`; Adds its light, Keeps the brighter and Tints it are `add`, `max`
// and `multiply`. Choosing Mixes with it from Off sets 50%; the other
// three keep 100%; changing among the four keeps the amount; Off sets
// 100%. The interface never writes `replace` below full strength.
//
// Reading. `replace` at full strength is Off. `over` at full strength is
// Off only when the look paints every light; when it leaves gaps (from
// its pattern and its settings: the engine's answer, E2) it is "Mixes with
// it". `over` below full strength is Mixes with it. `replace` below full
// strength, which the list never writes, reads by what the engine does
// with it: if the look underneath shows at that strength it reads Mixes
// with it, otherwise Off; E2 records which.

export type Row = 'off' | 'over' | 'add' | 'max' | 'multiply';

export const ROWS: readonly { id: Row; name: string; says: string }[] = [
  { id: 'off', name: 'Off', says: 'Covers what is underneath' },
  { id: 'over', name: 'Mixes with it', says: 'Both show, by the amount you set' },
  { id: 'add', name: 'Adds its light', says: 'The two add up: brightest where both are lit' },
  { id: 'max', name: 'Keeps the brighter', says: 'Each light shows whichever is brighter' },
  { id: 'multiply', name: 'Tints it', says: 'Its colors filter what is underneath' },
];

/** The slider's least: a look is never applied at less than 5%. */
export const LEAST = 0.05;

export interface Reading {
  /** Whether this look leaves gaps (from its pattern and settings); null when the engine has not said. */
  leavesGaps: boolean | null;
  /** What `replace` below full strength does, as the engine was found to do it: the look underneath shows ("over"), or it does not ("off"). */
  replaceBelowFull?: 'over' | 'off';
}

const FULL = 0.9995;

/** rowOf reads a look's blend and opacity as a row of the list. */
export function rowOf(blend: string, opacity: number, r: Reading): Row {
  switch (blend) {
    case 'replace':
      return opacity >= FULL ? 'off' : (r.replaceBelowFull ?? 'over');
    case 'over':
      return opacity >= FULL && r.leavesGaps !== true ? 'off' : 'over';
    case 'add':
    case 'max':
    case 'multiply':
      return blend;
  }
  return 'over';
}

/** The settings a choice writes. */
export interface Written {
  blend: 'replace' | 'over' | 'add' | 'max' | 'multiply';
  opacity: number;
}

/** choose says what choosing a row writes, from the row chosen now and the amount set now. */
export function choose(from: Row, opacity: number, to: Row): Written {
  if (to === 'off') return { blend: 'replace', opacity: 1 };
  const amount = from === 'off' ? (to === 'over' ? 0.5 : 1) : Math.max(LEAST, Math.min(1, opacity));
  return { blend: to, opacity: amount };
}

/** amount says what the slider writes: the row's blend, at the amount, never under 5%. Off has no slider. */
export function amount(row: Exclude<Row, 'off'>, opacity: number): Written {
  return { blend: row, opacity: Math.max(LEAST, Math.min(1, Math.round(opacity * 100) / 100)) };
}

/** rowWords is what a look's See-through row says: "Off", or "On" with what shows through it. */
export function rowWords(row: Row, underneath: string | null): { value: string; sub: string | null } {
  if (row === 'off') return { value: 'Off', sub: null };
  return { value: 'On', sub: underneath ? `${underneath} shows through it` : 'Nothing is underneath it' };
}

/** The blend each row writes. */
const BLEND: Readonly<Record<Row, string>> = { off: 'replace', over: 'over', add: 'add', max: 'max', multiply: 'multiply' };

/**
 * reconcile is the row a list open on a look shows, from the row chosen
 * on it and what the house now has (review 1, M5). The row is kept while
 * the house holds the blend it writes, or reads as that row, so dragging
 * Mixes with it to 100% leaves it chosen. Otherwise the house has changed
 * it (another screen, or this one's choice refused), and the row is what
 * the house reads: a value here never outlives the state that contradicts
 * it.
 */
export function reconcile(chosen: Row, blend: string, opacity: number, r: Reading): Row {
  if (BLEND[chosen] === blend) return chosen;
  const read = rowOf(blend, opacity, r);
  return read === chosen ? chosen : read;
}
