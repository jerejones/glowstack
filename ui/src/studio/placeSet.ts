// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a look is, as the server keeps it (plan 3.2, "Where a look is"):
// a set of places, targets less except, whose lights are the union of the
// targets less the union of the excepted. Working a row in the stack
// (D3a) adds a place to it or takes one away: an end of its bar dragged,
// "Put back here" on a gap, what "Take off here" leaves. Pure, so node
// --test runs it (placeSet.test.ts).
//
// Every change is checked against the lights it must give, exactly: a
// place added must leave every light of the set and of the place lit and
// nothing else; a place taken away, the set's lights less the place's. A
// change the set cannot say that way (an excepted place larger than the
// one put back, which no columns divide exactly) is none: null, and the
// caller offers nothing. So no edit made here can light, or leave dark,
// a light the person did not move an end over.

import type { PlaceRef, Site, Where } from '../api/types.gen.ts';

/** A look's place: targets less except, by id (a place, a group, a zone's place, a strip's own). */
export interface PlaceSet {
  targets: string[];
  except: string[];
}

export type Range = readonly [number, number];

/** What the algebra needs of the site: each id's lights and name, and the columns (one division of the house). */
export interface Lookup {
  /** The lights of an id, or null when the site has no such place. */
  spans(id: string): Range[] | null;
  name(id: string): string;
  /** The places that are columns, in the site's order. */
  columns: readonly string[];
}

/** lookupOf reads the site document: places, groups and strips' own places. */
export function lookupOf(site: Pick<Site, 'places' | 'groups' | 'strips' | 'columns'>): Lookup {
  const spans = new Map<string, Range[]>();
  const names = new Map<string, string>();
  for (const s of site.strips ?? []) {
    if (s.last < s.first) continue;
    for (const id of [s.place, s.id]) {
      if (!id || spans.has(id)) continue;
      spans.set(id, [[s.first, s.last]]);
      names.set(id, s.name);
    }
  }
  for (const g of site.groups ?? []) {
    spans.set(g.id, norm(g.spans ?? []));
    names.set(g.id, g.name);
  }
  for (const p of site.places ?? []) {
    spans.set(p.id, norm(p.spans ?? []));
    names.set(p.id, p.name);
  }
  for (const c of site.columns ?? []) if (!names.has(c.place)) names.set(c.place, c.name);
  return {
    spans: (id) => spans.get(id) ?? null,
    name: (id) => names.get(id) ?? id,
    columns: (site.columns ?? []).map((c) => c.place),
  };
}

/** norm sorts and merges ranges (inclusive, of whole lights). */
export function norm(rs: readonly Range[]): Range[] {
  const s = [...rs].filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export const union = (a: readonly Range[], b: readonly Range[]): Range[] => norm([...a, ...b]);

/** minus is the lights of a not in b. */
export function minus(a: readonly Range[], b: readonly Range[]): Range[] {
  const cut = norm(b);
  const out: Range[] = [];
  for (const [lo, hi] of norm(a)) {
    let at = lo;
    for (const [c0, c1] of cut) {
      if (c1 < at || c0 > hi) continue;
      if (c0 > at) out.push([at, c0 - 1]);
      at = Math.max(at, c1 + 1);
      if (at > hi) break;
    }
    if (at <= hi) out.push([at, hi]);
  }
  return out;
}

export const size = (a: readonly Range[]): number => norm(a).reduce((n, [lo, hi]) => n + hi - lo + 1, 0);
export const sameLights = (a: readonly Range[], b: readonly Range[]): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
/** within: every light of a is in b. */
export const within = (a: readonly Range[], b: readonly Range[]): boolean => size(minus(a, b)) === 0;
export const meets = (a: readonly Range[], b: readonly Range[]): boolean => size(minus(a, b)) < size(a);

/** lightsOf is a set's lights: its targets' less its excepted places'. */
export function lightsOf(set: PlaceSet, look: Lookup): Range[] {
  const on = set.targets.reduce<Range[]>((acc, id) => union(acc, look.spans(id) ?? []), []);
  const off = set.except.reduce<Range[]>((acc, id) => union(acc, look.spans(id) ?? []), []);
  return minus(on, off);
}

/** setOf is a look's place as the house topic gives it. */
export function setOf(w: Pick<Where, 'targets' | 'except'>): PlaceSet {
  return { targets: (w.targets ?? []).map((r) => r.id), except: (w.except ?? []).map((r) => r.id) };
}

/**
 * handsOf is a place set as another hand's is told from this screen's own (kit/members.ts's useWholeList): its ids in
 * order, since the server keeps a place's ids in its own order (lit first) and an echo of what this screen sent is
 * its own.
 */
export const handsOf = (set: PlaceSet): PlaceSet => ({ targets: [...set.targets].sort(), except: [...set.except].sort() });

export const sameSet = (a: PlaceSet, b: PlaceSet): boolean => a.targets.join('\n') === b.targets.join('\n') && a.except.join('\n') === b.except.join('\n');

/**
 * without takes a place off a set: the targets it holds whole go, and the
 * place is excepted if the rest still reaches it. An empty set (the look
 * would be on nothing) is none: taking a look off its last place is Take
 * off, not an edit. Null when the set is not on the place, or the result would not be exactly the set's
 * lights less the place's.
 */
export function without(set: PlaceSet, place: string, look: Lookup): PlaceSet | null {
  const p = look.spans(place);
  if (!p) return null;
  const has = lightsOf(set, look);
  if (!meets(has, p)) return null; // not on it: nothing to take off
  const want = minus(has, p);
  if (size(want) === 0) return null;
  const targets = set.targets.filter((t) => !within(look.spans(t) ?? [], p));
  const rest = lightsOf({ targets, except: set.except }, look);
  const except = meets(rest, p) && !set.except.includes(place) ? [...set.except, place] : set.except;
  const out = { targets, except };
  return sameLights(lightsOf(out, look), want) ? out : null;
}

/**
 * withPlace puts a set on a place as well: the excepted places inside it
 * stop being excepted; one that reaches beyond it is replaced by the
 * columns it holds that the place does not touch; then the place is a
 * target unless the set's targets already reach all of it. Null when the
 * result would not be exactly the set's lights and the place's.
 */
export function withPlace(set: PlaceSet, place: string, look: Lookup): PlaceSet | null {
  const p = look.spans(place);
  if (!p) return null;
  const want = union(lightsOf(set, look), p);
  let except: string[] = [];
  for (const e of set.except) {
    const es = look.spans(e) ?? [];
    if (!meets(es, p)) except.push(e);
    else if (!within(es, p)) {
      // Larger than the place, or across it: the columns of it the place leaves alone stay excepted.
      except = [...except, ...look.columns.filter((c) => !except.includes(c) && within(look.spans(c) ?? [], es) && !meets(look.spans(c) ?? [], p))];
    }
  }
  const reach = set.targets.reduce<Range[]>((acc, id) => union(acc, look.spans(id) ?? []), []);
  const targets = within(p, reach) ? set.targets : [...set.targets, place];
  const out = { targets, except };
  return sameLights(lightsOf(out, look), want) ? out : null;
}

/** whereOf is a set as the house topic would give it, for app/placeLine.ts: its places' names and its lights. */
export function whereOf(set: PlaceSet, look: Lookup): Pick<Where, 'targets' | 'except' | 'name' | 'spans'> {
  const ref = (id: string): PlaceRef => ({ id, name: look.name(id), listed: true });
  const spans = lightsOf(set, look).map(([a, b]) => [a, b] as [number, number]);
  return { targets: set.targets.map(ref), except: set.except.map(ref), name: set.targets.map((t) => look.name(t)).join(', '), spans };
}
