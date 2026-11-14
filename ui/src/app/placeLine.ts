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
  /** The site's places, in the list of places' order: the one with exactly the set's lights, and the parts its shortest form names. */
  places?: readonly (Pick<Place, 'name' | 'spans'> & Partial<Pick<Place, 'id' | 'zone' | 'everything'>>)[] | null | undefined;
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
  // The shortest way that is true (the design's "The place line", S36): the zones it holds whole and then its other
  // places, or "X, except a, b" where that names fewer things; worked out from the lights, whatever made the set.
  const shortest = places && (where.spans?.length ?? 0) > 0 ? shortestOf(normal(where.spans), places) : null;
  if (shortest) {
    const list = joinNames(shortest.names, joiner);
    return shortest.except.length === 0 ? list : `${list}, except ${joinNames(shortest.except, joiner)}`;
  }
  const text = joinNames(withGroups(on, groups), joiner);
  return off.length === 0 ? text : `${text}, except ${joinNames(withGroups(off, groups), joiner)}`;
}

type Ranges = [number, number][];

const size = (a: Ranges) => a.reduce((n, [lo, hi]) => n + hi - lo + 1, 0);
/** within says every light of b is in a (both normal). */
const within = (a: Ranges, b: Ranges) => b.every(([lo, hi]) => a.some(([l, h]) => l <= lo && hi <= h));
/** apart says a and b share no light. */
const apart = (a: Ranges, b: Ranges) => a.every(([lo, hi]) => b.every(([l, h]) => hi < l || h < lo));
/** minus is the lights of a that are not in b (both normal). */
function minus(a: Ranges, b: Ranges): Ranges {
  let out: Ranges = a.map(([lo, hi]) => [lo, hi]);
  for (const [l, h] of b) {
    out = out.flatMap(([lo, hi]): Ranges => (h < lo || hi < l ? [[lo, hi]] : [...(lo < l ? [[lo, l - 1] as [number, number]] : []), ...(h < hi ? [[h + 1, hi] as [number, number]] : [])]));
  }
  return out;
}

type Unit = { name: string; at: number; spans: Ranges; zone: boolean; everything: boolean };

/**
 * cover writes a set of lights as the fewest named parts that make it exactly: zones whole first, then the largest
 * other places inside what is left, in the list's order; null when the parts cannot make it exactly.
 */
function cover(set: Ranges, units: readonly Unit[]): Unit[] | null {
  if (set.length === 0) return [];
  const inside = units.filter((u) => !u.everything && u.spans.length > 0 && within(set, u.spans));
  const chosen: Unit[] = [];
  let left = set;
  const take = (list: Unit[]) => {
    for (const u of list) {
      if (left.length === 0) break;
      if (within(left, u.spans) && chosen.every((c) => apart(c.spans, u.spans))) {
        chosen.push(u);
        left = minus(left, u.spans);
      }
    }
  };
  take(inside.filter((u) => u.zone));
  take(inside.filter((u) => !u.zone).sort((a, b) => size(b.spans) - size(a.spans) || a.at - b.at));
  return left.length === 0 ? chosen.sort((a, b) => a.at - b.at) : null;
}

/** shortestOf is the set's shortest true line: a list of parts, or a part less some others (only when fewer); null with no form. */
function shortestOf(set: Ranges, places: NonNullable<PlaceLineOptions['places']>): { names: string[]; except: string[] } | null {
  const units: Unit[] = places.map((p, at) => ({ name: p.name, at, spans: normal(p.spans), zone: !!p.zone && p.zone === p.id, everything: !!p.everything }));
  const list = cover(set, units);
  let best: { names: string[]; except: string[]; n: number } | null = list && list.length > 0 ? { names: list.map((u) => u.name), except: [], n: list.length } : null;
  for (const x of units) {
    if (x.spans.length === 0 || !within(x.spans, set) || size(x.spans) === size(set)) continue;
    const rest = cover(minus(x.spans, set), units);
    if (!rest) continue;
    const n = 1 + rest.length;
    if (!best || n < best.n) best = { names: [x.name], except: rest.map((u) => u.name), n };
  }
  return best ? { names: best.names, except: best.except } : null;
}
