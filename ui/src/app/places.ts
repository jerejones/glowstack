// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The list of places: the house in words (the design's "The list of
// places"). Everything first, then each zone with its places under it in
// the config's order, then any place in no zone. A search shows the
// matching rows flat, each with its zone in the second line. Pure, so
// node --test runs it (places.test.ts).

import type { House, Site, Strip } from '../api/types.gen.ts';
import { count } from '../words.ts';

export interface PlaceRow {
  id: string;
  name: string;
  /** 0 for Everything and a zone, 1 for a place under its zone. */
  depth: 0 | 1;
  lights: number;
  /** How many places it holds (a zone), or 0. */
  places: number;
  /** The zone's name, for a flat search result. */
  zone: string | null;
  /** None of its strips can light. */
  unwired: boolean;
  /** Why none can light: their one condition, or "mixed"; null when it can light. */
  condition: 'not_wired' | 'repair' | 'replace' | 'mixed' | null;
  /** Its strips, when it is made of more than one: each its own row, under it when opened. */
  strips: { id: string; name: string; lights: number; condition: Strip['condition'] }[];
  /**
   * What shows on it, as the server works it out (house.places; FX1, D2):
   * one look on all of it, one look on part of it, several looks, or null
   * for nothing. Never one look's name for a place it covers only part of.
   */
  showing: Showing | null;
  /** In a search, how it was found when not by its own name: "Also called Doorstep", "Has Porch rail" (FX1, D19). */
  found?: string;
}

export type Showing =
  | { kind: 'one'; id: string; name: string; look: string }
  | { kind: 'part'; id: string; name: string; look: string }
  | { kind: 'mixed'; count: number; top: string | null };

/** showingOf reads what shows on a place from the house topic's places and looks. */
export function showingOf(house: Pick<House, 'looks' | 'places'> | null | undefined, place: string): Showing | null {
  const hp = (house?.places ?? []).find((x) => x.id === place);
  const ids = hp?.looks ?? [];
  if (!hp || ids.length === 0) return null;
  // Several: the top one's look too, whose dots the row shows (FX1c, PT32).
  if (ids.length > 1) return { kind: 'mixed', count: ids.length, top: (house?.looks ?? []).find((x) => x.id === ids[0])?.look ?? null };
  const l = (house?.looks ?? []).find((x) => x.id === ids[0]);
  if (!l) return null;
  return { kind: hp.whole ? 'one' : 'part', id: l.id, name: l.name, look: l.look };
}

/** showingWords says it in a row's second line: "White", "White on part", "3 looks". */
export function showingWords(s: Showing): string {
  if (s.kind === 'one') return s.name;
  if (s.kind === 'part') return `${s.name} on part`;
  return `${count(s.count)} looks`;
}

type Spans = readonly (readonly [number, number])[] | null | undefined;

/** conditionOf says why none of a place's strips can light: their one condition, "mixed", or null when any can. */
export function conditionOf(own: readonly Pick<Strip, 'condition'>[]): PlaceRow['condition'] {
  if (own.length === 0 || own.some((s) => s.condition === 'working')) return null;
  const first = own[0]?.condition;
  return own.every((s) => s.condition === first) && first !== 'working' && first !== undefined ? first : 'mixed';
}

/** The words for a place none of whose strips can light. */
export const CONDITION_WORDS: Record<NonNullable<PlaceRow['condition']>, string> = {
  not_wired: 'Not wired yet',
  repair: 'Needs repair',
  replace: 'To be replaced',
  mixed: "Can't light yet",
};

/** placeRows lists the places of a site, as the list draws them. */
export function placeRows(site: Pick<Site, 'places' | 'zones' | 'strips'>, house: Pick<House, 'looks' | 'places'> | null | undefined, query = ''): PlaceRow[] {
  const places = site.places ?? [];
  const zones = site.zones ?? [];
  const strips = site.strips ?? [];
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const inZoneOf = (p: { spans: Spans }, zonePlaceId: string) => {
    const zp = places.find((x) => x.id === zonePlaceId);
    return Boolean(zp) && (p.spans ?? []).length > 0 && (p.spans ?? []).every(([lo, hi]) => (zp?.spans ?? []).some(([a, b]) => a <= lo && hi <= b));
  };
  const row = (id: string, depth: 0 | 1): PlaceRow | null => {
    const p = places.find((x) => x.id === id);
    if (!p) return null;
    const own = (p.strips ?? []).map((i) => strips[i]).filter((s) => s !== undefined);
    const zone = zones.find((z) => z.place === id);
    return {
      id,
      name: p.name,
      depth,
      lights: p.lights,
      places: zone ? places.filter((q) => q.zone === zone.id && q.id !== id && !q.everything).length : 0,
      zone: p.zone ? (zoneName.get(p.zone) ?? null) : (zones.find((z) => z.place !== id && inZoneOf(p, z.place))?.name ?? null),
      unwired: own.length > 0 && own.every((s) => s.condition !== 'working'),
      condition: conditionOf(own),
      strips: own.length > 1 ? own.map((s) => ({ id: s.id, name: s.name, lights: s.lights, condition: s.condition })) : [],
      showing: showingOf(house, id),
    };
  };
  const out: PlaceRow[] = [];
  const seen = new Set<string>();
  const add = (r: PlaceRow | null) => {
    if (r && !seen.has(r.id)) {
      seen.add(r.id);
      out.push(r);
    }
  };
  for (const p of places) if (p.everything) add(row(p.id, 0));
  // A place sits under the zone it names, else under the zone whose lights hold all of its own.
  const zonePlace = new Map(zones.map((z) => [z.id, places.find((p) => p.id === z.place)]));
  const inZone = (p: (typeof places)[number], z: (typeof zones)[number]) => {
    if (p.zone) return p.zone === z.id;
    const zp = zonePlace.get(z.id);
    return Boolean(zp) && (p.spans ?? []).length > 0 && (p.spans ?? []).every(([lo, hi]) => (zp?.spans ?? []).some(([a, b]) => a <= lo && hi <= b));
  };
  for (const z of zones) {
    add(row(z.place, 0));
    for (const p of places) if (!p.everything && p.id !== z.place && !seen.has(p.id) && inZone(p, z)) add(row(p.id, 1));
  }
  for (const p of places) add(row(p.id, 0));
  const q = query.trim().toLowerCase();
  if (!q) return out;
  return search(out, places, q);
}

/**
 * search finds a place by its name, then by any other name it is given
 * (the places section's also), then by the name of a place inside it, each said
 * as such (FX1, D19): flat, in that order. Everything is never found
 * only for holding a match: it holds them all.
 */
function search(rows: readonly PlaceRow[], places: Site['places'], q: string): PlaceRow[] {
  const doc = new Map((places ?? []).map((p) => [p.id, p]));
  const has = (s: string) => s.toLowerCase().includes(q);
  const inside = (outer: Spans, inner: Spans) => (inner ?? []).length > 0 && (inner ?? []).every(([lo, hi]) => (outer ?? []).some(([a, b]) => a <= lo && hi <= b));
  const named: PlaceRow[] = [];
  const also: PlaceRow[] = [];
  const holds: PlaceRow[] = [];
  for (const r of rows) {
    const p = doc.get(r.id);
    if (has(r.name)) {
      named.push({ ...r, depth: 0 });
      continue;
    }
    const other = (p?.also ?? []).find(has);
    if (other) {
      also.push({ ...r, depth: 0, found: `Also called ${other}` });
      continue;
    }
    if (!p || p.everything) continue;
    const child = (places ?? []).find((c) => c.id !== p.id && !c.everything && (has(c.name) || (c.also ?? []).some(has)) && inside(p.spans, c.spans) && !inside(c.spans, p.spans));
    if (child) holds.push({ ...r, depth: 0, found: `Has ${child.name}` });
  }
  return [...named, ...also, ...holds];
}

/** placeSub is a row's second line: "6 places · 2,410 lights", "Not wired yet · 1,180 lights", "Needs repair · 300 lights", "540 lights · Tide breath", "18,640 lights · 3 looks". */
export function placeSub(r: PlaceRow, flat: boolean): string {
  const lights = `${r.lights.toLocaleString('en-US')} ${r.lights === 1 ? 'light' : 'lights'}`;
  const parts: string[] = [];
  if (r.found) parts.push(r.found);
  if (flat && r.zone && r.depth === 0 && r.places === 0) parts.push(r.zone);
  if (r.condition) parts.push(CONDITION_WORDS[r.condition]);
  if (r.places > 0) parts.push(`${count(r.places)} places`);
  parts.push(lights);
  if (r.showing && !r.condition) parts.push(showingWords(r.showing));
  return parts.join(' · ');
}

/** chosenPlace is the one place a look is on, when its place is exactly one target with nothing excepted; else null. */
export function chosenPlace(place: { targets?: readonly { id: string }[] | null; except?: readonly unknown[] | null } | null | undefined): string | null {
  if (!place || (place.targets?.length ?? 0) !== 1 || (place.except?.length ?? 0) !== 0) return null;
  return place.targets?.[0]?.id ?? null;
}

/**
 * parentOfChosen is the row the list of places opens when it is reopened
 * on a chosen strip (run:<strip id>): of the rows that hold that strip,
 * the one with the fewest strips, the nearest, not Everything (the first
 * of them in the list on a tie). Null for a chosen place, or a strip no
 * row holds.
 */
export function parentOfChosen(rows: readonly { id: string; strips: readonly { id: string }[] }[], chosen: string | null): string | null {
  if (!chosen?.startsWith('run:')) return null;
  const holding = rows.filter((r) => r.strips.some((st) => `run:${st.id}` === chosen));
  return [...holding].sort((a, b) => a.strips.length - b.strips.length)[0]?.id ?? null;
}

/**
 * holders are the places that hold every light of the chosen one (a place's id, or run:<strip id>), nearest first
 * (the fewest lights), Everything last: the rungs a look's list of places shows above its rows, each one tap, as the
 * ladder on a place's sheet has them (FX1c, PT12). Empty for nothing chosen.
 */
export function holders(site: Pick<Site, 'places' | 'strips'>, chosen: string | null): { id: string; name: string }[] {
  if (!chosen) return [];
  const strip = chosen.startsWith('run:') ? (site.strips ?? []).find((st) => st.id === chosen.slice(4)) : undefined;
  const own: readonly (readonly [number, number])[] = strip ? [[strip.first, strip.last]] : ((site.places ?? []).find((p) => p.id === chosen)?.spans ?? []);
  if (own.length === 0) return [];
  const holds = (spans: readonly (readonly [number, number])[] | null | undefined) => own.every(([lo, hi]) => (spans ?? []).some(([a, b]) => a <= lo && hi <= b));
  return (site.places ?? [])
    .filter((p) => p.id !== chosen && holds(p.spans))
    .sort((a, b) => (a.everything ? 1 : 0) - (b.everything ? 1 : 0) || a.lights - b.lights)
    .map((p) => ({ id: p.id, name: p.name }));
}
