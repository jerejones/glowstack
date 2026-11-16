// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What is chosen in the studio, and how a click on the picture of the
// house changes it (FX7, the owner's rule of the old interface, kept):
//
//   - A plain click on a strip chooses that strip alone, unless what is
//     chosen is that strip or a rung of its ladder: then the next rung up
//     (the strip, the place it belongs to, each larger one, its zone,
//     everything), and past the top the strip again.
//   - A plain click where there is no strip chooses nothing.
//   - Shift and a click on a strip adds it to what is chosen, which is then
//     a set of places (targets less excepted places, as the server keeps a
//     look's place: placeSet.ts). A strip that is a target by itself comes
//     out again; a strip inside a wider chosen place is excepted from it
//     ("East fence, except Fence e5"). Shift and a click where there is no
//     strip changes nothing.
//
// The names over the stack's columns do the same with Shift (toggle); a
// plain click on one chooses that place alone, as before. Enter on the
// strip the keyboard walks to is a plain click on it, and Shift Enter a
// Shift click. Pure, so node --test runs it (choice.test.ts).

import { lightsOf, sameLights, size, within, without, withPlace, type Lookup, type PlaceSet } from './placeSet.ts';

/** What is chosen: a set of places, or nothing. One place is a set of one target. */
export type Choice = PlaceSet | null;

/** A strip as a click reads it: its own place and its ladder, smallest first (the site document's). */
export interface StripIn {
  place: string;
  ladder?: readonly { place: string; also?: readonly string[] | null }[] | null;
}

/** one is a choice of the one place id. */
export const one = (id: string): PlaceSet => ({ targets: [id], except: [] });

/** onlyOf is the one place a choice is, or null when it is nothing or a set of several (or with exceptions). */
export function onlyOf(c: Choice): string | null {
  return c && c.targets.length === 1 && c.except.length === 0 ? (c.targets[0] as string) : null;
}

/** ladderOf is a strip's ladder, never empty: the strip's own place when the site gives none. */
function ladderOf(s: StripIn): readonly { place: string; also?: readonly string[] | null }[] {
  return s.ladder && s.ladder.length > 0 ? s.ladder : [{ place: s.place }];
}

/** rungOf is the rung of the strip's ladder the choice is (a rung's place or one of its others), or -1. */
export function rungOf(c: Choice, s: StripIn): number {
  const id = onlyOf(c);
  if (id === null) return -1;
  return ladderOf(s).findIndex((r) => r.place === id || (r.also ?? []).includes(id));
}

/** climb is what a plain click on the strip chooses (rule A): the strip, or the next rung up when the choice is on its ladder. */
export function climb(c: Choice, s: StripIn): PlaceSet {
  const ladder = ladderOf(s);
  const base = (ladder[0] as { place: string }).place;
  const i = rungOf(c, s);
  if (i < 0) return one(base);
  return one(ladder[i + 1]?.place ?? base);
}

/**
 * toggle is what Shift and a click on a place does (rule C): nothing chosen, the place alone; a target by itself in the
 * set, out of it (nothing, when it was the last); inside what is chosen, excepted from it (nothing, when it is all of
 * it); otherwise added. A change the set cannot say exactly (placeSet.ts's without and withPlace) changes nothing.
 */
export function toggle(c: Choice, id: string, look: Lookup): Choice {
  if (!c) return one(id);
  const p = look.spans(id);
  if (!p || p.length === 0) return c;
  if (c.targets.includes(id)) {
    const targets = c.targets.filter((t) => t !== id);
    if (targets.length === 0) return null;
    // An exception that lay only in the place taken out is no exception any more.
    const on = lightsOf({ targets, except: [] }, look);
    const except = c.except.filter((e) => meetsAny(on, look.spans(e) ?? []));
    return { targets, except };
  }
  const has = lightsOf(c, look);
  if (within(p, has)) {
    if (sameLights(p, has)) return null;
    return without(c, id, look) ?? c;
  }
  return withPlace(c, id, look) ?? c;
}

function meetsAny(a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[]): boolean {
  return a.some(([lo, hi]) => b.some(([c0, c1]) => c0 <= hi && c1 >= lo));
}

/** What a click on a strip does: a plain click, or one with Shift (or Enter and Shift Enter on the walked strip). */
export function click(c: Choice, s: StripIn, shift: boolean, look: Lookup): Choice {
  return shift ? toggle(c, ladderOf(s)[0]?.place ?? s.place, look) : climb(c, s);
}

/** miss is what a click where there is no strip does (rule B, and C's): nothing chosen; with Shift, no change. */
export function miss(c: Choice, shift: boolean): Choice {
  return shift ? c : null;
}

/** widen is Escape's: one place one rung wider on its ladder (null past the top); a set of several lets go whole. */
export function widen(c: Choice, wider: (place: string) => string | null): Choice {
  const id = onlyOf(c);
  if (id === null) return null;
  const w = wider(id);
  return w === null ? null : one(w);
}

/**
 * Says is what the pointer over a strip says a click there would do (rule F): choose (a plain click: the strip or the
 * next rung), add or take out (Shift), or nothing (Shift, where the set cannot say the change). place is what the
 * picture outlines for it: the place chosen, or the strip added or taken out.
 */
export interface Says {
  does: 'choose' | 'add' | 'takeOut' | 'none';
  place: string;
  next: Choice;
}

export function says(c: Choice, s: StripIn, shift: boolean, look: Lookup): Says {
  const next = click(c, s, shift, look);
  if (!shift) return { does: 'choose', place: onlyOf(next) as string, next };
  const strip = ladderOf(s)[0]?.place ?? s.place;
  const was = c ? lightsOf(c, look) : [];
  const now = next ? lightsOf(next, look) : [];
  const does = sameChoice(next, c) ? 'none' : size(now) > size(was) ? 'add' : 'takeOut';
  return { does, place: strip, next };
}

/** sameChoice says whether two choices are the same places, in the same order. */
export function sameChoice(a: Choice, b: Choice): boolean {
  return forOf(a) === forOf(b);
}

/** spansOf is a choice's lights (inclusive ranges), for the outline on the picture. */
export function spansOf(c: Choice, look: Lookup): [number, number][] {
  return c ? lightsOf(c, look).map(([a, b]) => [a, b] as [number, number]) : [];
}

// ---- the address: /looks?for= ----
//
// One place is its id, as before FX7, so every address made before reads the same. A set is its targets' ids and its
// excepted places' ids marked with "!", joined by commas: for=porch-steps,shed-door or for=east-fence,!fence-e5. A
// place's id never holds a comma or starts with "!".

/** forOf is a choice's address value, or null for nothing chosen. */
export function forOf(c: Choice): string | null {
  if (!c || c.targets.length === 0) return null;
  return [...c.targets, ...c.except.map((e) => `!${e}`)].join(',');
}

/** choiceOf reads an address value; null (nothing chosen) when it names no target. */
export function choiceOf(v: string | null | undefined): Choice {
  if (!v) return null;
  const parts = v.split(',').filter((p) => p !== '' && p !== '!');
  const targets = parts.filter((p) => !p.startsWith('!'));
  const except = parts.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  return targets.length > 0 ? { targets, except } : null;
}
