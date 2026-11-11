// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The list of places: the house in words (the design's "The list of
// places"). Everything first, then each zone with its places under it in
// the config's order, then any place in no zone. A search shows the
// matching rows flat, each with its zone in the second line. Pure, so
// node --test runs it (places.test.ts).

import type { HouseLook, Site } from '../api/types.gen.ts';

export interface PlaceRow {
  id: string;
  name: string;
  /** 0 for Everything and a zone, 1 for a place under its zone, 2 for a strip opened under its place. */
  depth: 0 | 1 | 2;
  /** How many whole strips it is made of: one with more opens to show them. */
  strips: number;
  lights: number;
  /** How many places it holds (a zone), or 0. */
  places: number;
  /** The zone's name, for a flat search result. */
  zone: string | null;
  /** None of its strips can light. */
  unwired: boolean;
  /** The newest look on the house showing anywhere in it, or null. */
  showing: { id: string; name: string; look: string } | null;
}

type Spans = readonly (readonly [number, number])[] | null | undefined;

const overlaps = (a: Spans, b: Spans) => (a ?? []).some(([lo, hi]) => (b ?? []).some(([p, q]) => lo <= q && hi >= p));

/** placeRows lists the places of a site, as the list draws them. */
export function placeRows(site: Pick<Site, 'places' | 'zones' | 'strips'>, looks: readonly Pick<HouseLook, 'id' | 'name' | 'look' | 'place'>[] | null | undefined, query = ''): PlaceRow[] {
  const places = site.places ?? [];
  const zones = site.zones ?? [];
  const strips = site.strips ?? [];
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const row = (id: string, depth: 0 | 1): PlaceRow | null => {
    const p = places.find((x) => x.id === id);
    if (!p) return null;
    const own = (p.strips ?? []).map((i) => strips[i]).filter((s) => s !== undefined);
    const top = (looks ?? []).find((l) => overlaps(l.place.spans, p.spans));
    const zone = zones.find((z) => z.place === id);
    return {
      id,
      name: p.name,
      depth,
      lights: p.lights,
      places: zone ? places.filter((q) => q.zone === zone.id && q.id !== id && !q.everything).length : 0,
      strips: own.length,
      zone: p.zone ? (zoneName.get(p.zone) ?? null) : null,
      unwired: own.length > 0 && own.every((s) => s.condition !== 'working'),
      showing: top ? { id: top.id, name: top.name, look: top.look } : null,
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
  for (const z of zones) {
    add(row(z.place, 0));
    for (const p of places) if (p.zone === z.id && !p.everything && p.id !== z.place) add(row(p.id, 1));
  }
  for (const p of places) add(row(p.id, 0));
  const q = query.trim().toLowerCase();
  if (!q) return out;
  return out.filter((r) => r.name.toLowerCase().includes(q)).map((r) => ({ ...r, depth: 0 }));
}

/** placeSub is a row's second line: "6 places · 2,410 lights", "Not wired yet · 1,180 lights", "540 lights · Tide breath". */
export function placeSub(r: PlaceRow, flat: boolean): string {
  const lights = `${r.lights.toLocaleString('en-US')} ${r.lights === 1 ? 'light' : 'lights'}`;
  const parts: string[] = [];
  if (flat && r.zone && r.depth === 0 && r.places === 0) parts.push(r.zone);
  if (r.unwired) parts.push('Not wired yet');
  if (r.places > 0) parts.push(`${r.places} places`);
  parts.push(lights);
  if (r.showing && !r.unwired) parts.push(r.showing.name);
  return parts.join(' · ');
}

/** stripRows are the strips a place is made of, as rows under it (depth 2), each by its own id. */
export function stripRows(site: Pick<Site, 'places' | 'strips'>, place: string, looks: readonly Pick<HouseLook, 'id' | 'name' | 'look' | 'place'>[] | null | undefined): PlaceRow[] {
  const p = (site.places ?? []).find((x) => x.id === place);
  const strips = site.strips ?? [];
  return (p?.strips ?? []).flatMap((i) => {
    const st = strips[i];
    if (!st) return [];
    const spans: [number, number][] = [[st.first, st.last]];
    const top = (looks ?? []).find((l) => overlaps(l.place.spans, spans));
    return [{
      id: st.place,
      name: st.name,
      depth: 2 as const,
      strips: 1,
      lights: st.lights,
      places: 0,
      zone: null,
      unwired: st.condition !== 'working',
      showing: top ? { id: top.id, name: top.name, look: top.look } : null,
    }];
  });
}
