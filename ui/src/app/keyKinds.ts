// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which kinds of mark a phone's key lists (FX1c, M4, the council's arrangement): on a place, only those its own strips
// can draw; on Tonight, the house's, the commonest first. From the strips' conditions and answers, never from what is
// lit in a frame, so the key's form depends on the house and the width alone, never on the picture's height or on a
// look coming on. Pure, so node --test runs it.

import { KEY_ORDER, type KeyEntry } from '../house/states.ts';

/** A strip as the key reads it: its condition (the strips topic's, else the site's) and whether its controller answers. */
export interface KindStrip {
  condition: 'working' | 'not_wired' | 'repair' | 'replace';
  answers?: boolean | null | undefined;
}

/** The kinds one strip can draw: a working strip, lit or off; a condition, its own; and the outline when unanswered. */
function kindsOf(s: KindStrip): KeyEntry[] {
  const own: KeyEntry[] = s.condition === 'working' ? ['lit', 'off'] : [s.condition];
  return s.answers === false ? [...own, 'unanswered'] : own;
}

/** placeKinds is what a place's key lists: the kinds its own strips can draw, in the key's order. */
export function placeKinds(strips: readonly KindStrip[]): KeyEntry[] {
  const seen = new Set(strips.flatMap(kindsOf));
  return KEY_ORDER.filter((k) => seen.has(k));
}

/**
 * houseKinds is what Tonight's key lists: every kind the house's strips can draw, the commonest first (by how many
 * strips draw it; a tie in the key's order). Lit and off count every working strip, whichever a frame shows.
 */
export function houseKinds(strips: readonly KindStrip[]): KeyEntry[] {
  const count = new Map<KeyEntry, number>();
  for (const s of strips) for (const k of kindsOf(s)) count.set(k, (count.get(k) ?? 0) + 1);
  return KEY_ORDER.filter((k) => count.has(k)).sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || KEY_ORDER.indexOf(a) - KEY_ORDER.indexOf(b));
}

/** kindStrips joins the site's strips (by index, or all) with the strips topic's live condition and answer. */
export function kindStrips(site: readonly { id: string; condition: KindStrip['condition'] }[], live: readonly { id: string; condition: KindStrip['condition']; answers: boolean | null }[] | null | undefined, only?: readonly number[]): KindStrip[] {
  const byId = new Map((live ?? []).map((s) => [s.id, s]));
  const of = only ? only.map((i) => site[i]).filter((s) => s !== undefined) : site;
  return of.map((s) => {
    const l = byId.get(s.id);
    return { condition: l?.condition ?? s.condition, answers: l?.answers ?? null };
  });
}
