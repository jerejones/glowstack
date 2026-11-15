// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the dimmers sheet says (p-dimmers): the whole house, then each
// zone, each with its level; a zone with how many looks show in it; a
// dimmer at 0% with who set it and when, and when that is not known, that
// it is not known (never a guess). Pure, so node --test runs it
// (dimmers.test.ts).

import type { Dimmer, Dimmers, HouseLook, Site, Strip, StripState, Zone, ZoneDimmer } from '../api/types.gen.ts';
import type { KeyEntry } from '../house/states.ts';
import { CONDITION_WORDS, conditionOf } from './places.ts';

export interface DimmerRow {
  /** The zone's id; "" is the whole house. */
  zone: string;
  name: string;
  level: number;
  /** The second line: "3 looks showing", or at 0% who set it. */
  sub: string;
  /** At 0%: the line is amber. */
  off: boolean;
  /** The key's mark for the zone's state, when none of its lights can light or it is not known (FX1c, PT1). */
  mark?: KeyEntry;
}


/** offLine is a dimmer at 0%: "Off · by Home Assistant, 8:17 pm". */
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

/** A look as the zone's line reads it: where it is per column of the site, and how much of it is covered there. */
export type ZoneLook = Pick<HouseLook, 'cells' | 'covered'>;

/** The site as the zone's line reads it. */
export type ZoneSite = Pick<Site, 'zones' | 'strips' | 'columns'>;

/**
 * zoneLine is a zone's second line on Dimmers (FX1c, PT1; decision 20): what the server measured for that zone, never
 * an overlap of places. A look is said as showing there only when it shows on a light of the zone that can light: it
 * is in a column (the site's) holding one of the zone's strips that can light and answers, and is not wholly covered
 * there. A zone none of whose strips can light says so in the key's words, with its mark, and a look laid on it is said
 * as on it ("Not wired yet · 1 look on it"), never as showing. A zone whose strips that could light do not answer is
 * "Not known". A zone some of whose strips cannot light says so beside its count. At 0%: the off line (offLine).
 */
export function zoneLine(z: Pick<Zone, 'strips'>, site: ZoneSite, looks: readonly ZoneLook[], states: readonly Pick<StripState, 'id' | 'answers'>[] | null | undefined): { sub: string; mark?: KeyEntry } {
  const own = (z.strips ?? []).map((i) => ({ i, strip: site.strips?.[i] })).filter((x) => x.strip !== undefined) as { i: number; strip: Strip }[];
  const answers = new Map((states ?? []).map((s) => [s.id, s.answers]));
  const columns = site.columns ?? [];
  const columnOf = new Map<number, number>();
  columns.forEach((c, k) => (c.strips ?? []).forEach((i) => columnOf.set(i, k)));
  // The columns where a look on this zone would be: those holding any of its strips; and those holding one that can light and answers.
  const where = new Set(own.map((x) => columnOf.get(x.i)).filter((k): k is number => k !== undefined));
  const on = (l: ZoneLook, cols: Set<number>) => [...cols].some((k) => (l.cells?.[k] ?? 'off') !== 'off');
  const cannot = conditionOf(own.map((x) => x.strip));
  if (cannot) {
    const n = looks.filter((l) => on(l, where)).length;
    const mark: KeyEntry = cannot === 'mixed' ? 'not_wired' : cannot;
    return { sub: n ? `${CONDITION_WORDS[cannot]} · ${n} ${n === 1 ? 'look' : 'looks'} on it` : CONDITION_WORDS[cannot], mark };
  }
  const working = own.filter((x) => x.strip.condition === 'working');
  const lighting = working.filter((x) => answers.get(x.strip.id) === true);
  if (lighting.length === 0) return { sub: 'Not known · not answering', mark: 'unanswered' };
  const can = new Set(lighting.map((x) => columnOf.get(x.i)).filter((k): k is number => k !== undefined));
  const shown = looks.filter((l) => [...can].some((k) => (l.cells?.[k] ?? 'off') !== 'off' && l.covered?.[k] !== 'all')).length;
  const unable = own.length - working.length;
  return { sub: unable ? `${showingLine(shown)} · ${unable} ${unable === 1 ? 'strip' : 'strips'} can't light` : showingLine(shown) };
}

/** dimmerRows are the sheet's rows, whole house first. */
export function dimmerRows(
  dimmers: { house: Dimmer; zones: readonly ZoneDimmer[] | null },
  site: ZoneSite | null,
  looks: readonly ZoneLook[] | null | undefined,
  states: readonly Pick<StripState, 'id' | 'answers'>[] | null | undefined,
  clock: (ms: number) => string,
): DimmerRow[] {
  const house: DimmerRow = {
    zone: '',
    name: 'Whole house',
    level: dimmers.house.level,
    off: dimmers.house.level === 0,
    sub: dimmers.house.level === 0 ? offLine(dimmers.house, clock) : '',
  };
  const zones = (dimmers.zones ?? []).map((z): DimmerRow => {
    const zone = site?.zones?.find((x) => x.id === z.zone);
    if (z.level === 0) return { zone: z.zone, name: z.name, level: z.level, off: true, sub: offLine(z, clock) };
    if (!zone || !site) return { zone: z.zone, name: z.name, level: z.level, off: false, sub: '' };
    const line = zoneLine(zone, site, looks ?? [], states);
    return { zone: z.zone, name: z.name, level: z.level, off: false, sub: line.sub, ...(line.mark ? { mark: line.mark } : {}) };
  });
  return [house, ...zones];
}

/**
 * loweredBy says which dimmers under 100% cover a look's lights (FX1b, P35):
 * "Whole house at 61%", "Porch at 40%", or null when none. The card's number
 * stays the look's own brightness (the design: brightness belongs to the
 * look); this is the few words beside it, and the slider says it too.
 */
export function loweredBy(
  spans: readonly (readonly [number, number])[] | null | undefined,
  d: Pick<Dimmers, 'house' | 'zones'> | null | undefined,
  zonePlaces: readonly { zone: string; spans: readonly (readonly [number, number])[] | null | undefined }[],
): string | null {
  if (!d) return null;
  const meet = (a: typeof spans, b: typeof spans) => (a ?? []).some(([lo, hi]) => (b ?? []).some(([p, q]) => lo <= q && hi >= p));
  const out: string[] = [];
  if (d.house.level < 1) out.push(`Whole house at ${Math.round(d.house.level * 100)}%`);
  for (const z of d.zones ?? []) {
    const place = zonePlaces.find((x) => x.zone === z.zone);
    if (z.level < 1 && place && meet(spans, place.spans)) out.push(`${z.name} at ${Math.round(z.level * 100)}%`);
  }
  return out.length ? out.join(', ') : null;
}
