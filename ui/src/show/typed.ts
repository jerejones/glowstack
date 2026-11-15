// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A typed field of the show editor's panels (FX4, T3): what its text does
// when the field is left, by each way of leaving it. A field never shows a
// value its subject does not have unless it is marked as being typed:
//
//   enter     a value that reads is applied, the keyboard stays in it
//   tab       (and Shift Tab) applied, as any way of leaving
//   away      the keyboard leaving it: a click elsewhere, choosing another cue: applied
//   unmount   the panel going (another cue chosen, the show left): applied
//             to the subject it was typed for (decision 31: the panel's)
//   escape    the subject's value put back, nothing applied
//
// A text that does not read is said at the field (bad) and is not applied;
// on unmount it cannot be said, so it is dropped. A value the same as the
// subject's applies nothing. An applied value stays shown, marked as typed,
// until the subject has it. Pure, so node --test runs it (typed.test.ts).

export type Leave = 'enter' | 'tab' | 'away' | 'unmount' | 'escape';

export interface Left<T> {
  /** The value to apply, or null for none. */
  apply: T | null;
  /** The text the field keeps (marked as typed), or null to show the subject's value. */
  typed: string | null;
  /** The text could not be read: said at the field. */
  bad: boolean;
}

export function leave<T>(typed: string | null, value: T, parse: (text: string) => T | null, how: Leave, same: (a: T, b: T) => boolean = Object.is): Left<T> {
  if (typed === null || how === 'escape') return { apply: null, typed: null, bad: false };
  const v = parse(typed);
  if (v === null) return how === 'unmount' ? { apply: null, typed: null, bad: false } : { apply: null, typed, bad: true };
  if (same(v, value)) return { apply: null, typed: null, bad: false };
  return { apply: v, typed: how === 'unmount' ? null : typed, bad: false };
}
