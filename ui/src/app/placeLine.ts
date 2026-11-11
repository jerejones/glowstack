// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one function that writes where a look is, everywhere (Tonight's
// cards, the stack, a sentence). It arranges the names the server sends
// and makes none of its own:
//
//   - The shortest way that is true: a set whose lights are exactly one
//     named place's lights is written as that place ("Everything" for the
//     whole house).
//   - A group the owner made counts as one thing: when every member of a
//     group is in the set, the group's name stands for them, in the place
//     of its first member.
//   - The phone's sentences join the parts with "and" ("Shed and Porch
//     steps"; "Fence, except Cart gate and Loft eave"); the stack
//     uses commas ("Fence, except Cart gate, Loft eave").
//
// Pure, so node --test runs it (placeLine.test.ts).

import type { Place, Where } from '../api/types.gen.ts';

/** A group of places the owner made (the places overlay); none until it exists. */
export interface Group {
  name: string;
  members: readonly string[];
}

export type Joiner = 'and' | 'commas';

/** joinNames writes a list: "A", "A and B", "A, B and C" (or "A, B, C" with commas). */
export function joinNames(names: readonly string[], joiner: Joiner = 'and'): string {
  if (joiner === 'commas' || names.length < 2) return names.join(', ');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

type Spans = readonly (readonly [number, number])[] | null | undefined;

/** sameSpans says whether two lists of inclusive ranges hold the same lights. */
export function sameSpans(a: Spans, b: Spans): boolean {
  const x = normal(a);
  const y = normal(b);
  return x.length === y.length && x.every(([lo, hi], i) => lo === y[i]?.[0] && hi === y[i]?.[1]);
}

/** normal sorts ranges and joins the ones that touch, so two ways of writing a set compare equal. */
function normal(s: Spans): [number, number][] {
  const out: [number, number][] = [];
  for (const [lo, hi] of [...(s ?? [])].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

/** withGroups puts a group's name in the place of its members when the list holds all of them. */
function withGroups(refs: readonly { id: string; name: string }[], groups: readonly Group[]): string[] {
  const ids = new Set(refs.map((r) => r.id));
  const covered = new Map<string, Group>();
  for (const g of groups) {
    if (g.members.length > 1 && g.members.every((m) => ids.has(m))) for (const m of g.members) if (!covered.has(m)) covered.set(m, g);
  }
  const out: string[] = [];
  const said = new Set<Group>();
  for (const r of refs) {
    const g = covered.get(r.id);
    if (!g) out.push(r.name);
    else if (!said.has(g)) {
      said.add(g);
      out.push(g.name);
    }
  }
  return out;
}

export interface PlaceLineOptions {
  /** The site's places, to find one whose lights are exactly the set's. */
  places?: readonly Pick<Place, 'name' | 'spans'>[] | null | undefined;
  groups?: readonly Group[];
  joiner?: Joiner;
}

/**
 * placeLine writes where a look is: "Porch", "Shed and Porch steps",
 * "Fence, except Cart gate and Loft eave". It falls back to the
 * server's own words for the set when it has no parts to arrange.
 */
export function placeLine(where: Pick<Where, 'targets' | 'except' | 'name' | 'spans'>, opts: PlaceLineOptions = {}): string {
  const { places, groups = [], joiner = 'and' } = opts;
  const on = where.targets ?? [];
  const off = where.except ?? [];
  if (on.length === 0) return where.name;
  if (on.length === 1 && off.length === 0) return on[0]?.name ?? where.name;
  // The shortest way that is true: one named place with exactly these lights.
  if (places && (where.spans?.length ?? 0) > 0) {
    const same = places.find((p) => sameSpans(p.spans, where.spans));
    if (same) return same.name;
  }
  const text = joinNames(withGroups(on, groups), joiner);
  return off.length === 0 ? text : `${text}, except ${joinNames(withGroups(off, groups), joiner)}`;
}
