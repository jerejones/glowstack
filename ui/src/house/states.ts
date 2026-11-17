// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The six states of a strip (the design's "Night Glass"): each is a
// different shape as well as a different color, so they survive a glance,
// a grayscale screenshot and color blindness.
//
//   lit         bright dots with a glow
//   off         dim gray dots: working, nothing on it
//   not_wired   a thin dashed line, no dots
//   tried_on    not wired yet, lit by this screen's try-on: a dashed
//               line with faint dots, how it would look
//   repair      a dashed line with a small amber tick at its middle
//   replace     the same with a red tick
//
// and, over any of them, its controller not answering: an amber outline.
// A dead light is a gap in the dots. Pure, so node --test runs it.

export type Condition = 'working' | 'not_wired' | 'repair' | 'replace';
export type State = 'lit' | 'off' | 'not_wired' | 'tried_on' | 'repair' | 'replace';

/** What the house shows: the live house, this screen's try-on, or a Workshop view. */
export type Mode = 'live' | 'tryOn' | 'view';

/**
 * The device's choice of what the picture draws (app/layers.ts) names the runs not wired yet by this, beside the
 * model's layers (FX13, the owner: "Add a toggle to the Show popup for showing/hiding unwired runs."): false hides
 * them. A name no model layer has (it starts with a colon).
 */
export const NOT_WIRED_LAYER = ':not-wired';

export interface StripLook {
  state: State;
  /** Its controller did not answer its last check: the amber outline. */
  unanswered: boolean;
}

/**
 * stripLook is how a strip is drawn: from its condition, whether its
 * controller answered (null: not known, which is not an outline), whether
 * any of its lights is lit in what is shown, and the mode.
 */
export function stripLook(condition: Condition, answers: boolean | null, lit: boolean, mode: Mode): StripLook {
  let state: State;
  switch (condition) {
    case 'working':
      state = lit ? 'lit' : 'off';
      break;
    case 'repair':
    case 'replace':
      state = condition;
      break;
    default:
      state = mode === 'tryOn' && lit ? 'tried_on' : 'not_wired';
  }
  return { state, unanswered: answers === false };
}

/** Whether a state draws dots (lit, off, and faintly tried_on) or a dashed line. */
export function hasDots(s: State): boolean {
  return s === 'lit' || s === 'off' || s === 'tried_on';
}
export function isDashed(s: State): boolean {
  return !(s === 'lit' || s === 'off');
}

/** A line of the key: a state, or the outline. */
export type KeyEntry = State | 'unanswered';

/** The key's order: what is lit first, then what needs someone. */
export const KEY_ORDER: readonly KeyEntry[] = ['lit', 'off', 'tried_on', 'not_wired', 'repair', 'replace', 'unanswered'];

/** keyOf lists, in the key's order, the entries some strip shows. */
export function keyOf(looks: readonly StripLook[]): KeyEntry[] {
  const seen = new Set<KeyEntry>();
  for (const l of looks) {
    seen.add(l.state);
    if (l.unanswered) seen.add('unanswered');
  }
  return KEY_ORDER.filter((k) => seen.has(k));
}

/** sameLooks says whether two lists of strip looks draw the same. */
export function sameLooks(a: readonly StripLook[], b: readonly StripLook[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]!.state !== b[i]!.state || a[i]!.unanswered !== b[i]!.unanswered) return false;
  return true;
}
