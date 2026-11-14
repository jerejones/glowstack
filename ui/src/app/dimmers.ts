// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the dimmers sheet says (p-dimmers): the whole house, then each
// zone, each with its level; a zone with how many looks show in it; a
// dimmer at 0% with who set it and when, and when that is not known, that
// it is not known (never a guess). Pure, so node --test runs it
// (dimmers.test.ts).

import type { Dimmer, HouseLook, Site, ZoneDimmer } from '../api/types.gen.ts';

export interface DimmerRow {
  /** The zone's id; "" is the whole house. */
  zone: string;
  name: string;
  level: number;
  /** The second line: "3 looks showing", or at 0% who set it. */
  sub: string;
  /** At 0%: the line is amber. */
  off: boolean;
}

type Spans = readonly (readonly [number, number])[] | null | undefined;
const overlaps = (a: Spans, b: Spans) => (a ?? []).some(([lo, hi]) => (b ?? []).some(([p, q]) => lo <= q && hi >= p));

/** offLine is a dimmer at 0%: "Off · by Home Assistant, 10:00 pm". */
export function offLine(d: Pick<Dimmer, 'by' | 'at'>, clock: (ms: number) => string): string {
  if (!d.by) return 'Off · who set it is not known';
  const at = d.at ? Date.parse(d.at) : NaN;
  return Number.isNaN(at) ? `Off · by ${d.by.label}` : `Off · by ${d.by.label}, ${clock(at)}`;
}

/** showingLine is "3 looks showing", "1 look showing" or "Nothing showing". */
export function showingLine(n: number): string {
  if (n === 0) return 'Nothing showing';
  return `${n} ${n === 1 ? 'look' : 'looks'} showing`;
}

/** dimmerRows are the sheet's rows, whole house first. */
export function dimmerRows(
  dimmers: { house: Dimmer; zones: readonly ZoneDimmer[] | null },
  site: Pick<Site, 'zones' | 'places'> | null,
  looks: readonly Pick<HouseLook, 'place' | 'showing'>[] | null | undefined,
  clock: (ms: number) => string,
): DimmerRow[] {
  const shown = (looks ?? []).filter((l) => l.showing === 'all' || l.showing === 'part');
  const house: DimmerRow = {
    zone: '',
    name: 'Whole house',
    level: dimmers.house.level,
    off: dimmers.house.level === 0,
    sub: dimmers.house.level === 0 ? offLine(dimmers.house, clock) : '',
  };
  const zones = (dimmers.zones ?? []).map((z): DimmerRow => {
    const zone = site?.zones?.find((x) => x.id === z.zone);
    const place = zone && site?.places?.find((p) => p.id === zone.place);
    const n = place ? shown.filter((l) => overlaps(l.place.spans, place.spans)).length : 0;
    return { zone: z.zone, name: z.name, level: z.level, off: z.level === 0, sub: z.level === 0 ? offLine(z, clock) : place ? showingLine(n) : '' };
  });
  return [house, ...zones];
}
