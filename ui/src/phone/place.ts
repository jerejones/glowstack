// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a place's sheet says (p-place; slice P5). Pure, so node --test runs
// it (place.test.ts).
//
// The core sample: the looks on the house that reach the place, top
// first, each with what it does there. A look covers the lights of its
// place that it reaches unless it is see-through (plan 3.2: coverage is
// structural, from place sets, never from a frame); a look under it shows
// on whatever is left.
//
// The ladder: a strip's rungs come from the site document (its own id,
// then the named places that hold all of it, widening to Everything) and
// are not rebuilt here. Tapping the house again on the same strip widens
// one rung; tapping another strip chooses that strip.

import type { HouseLook, Site, Strip } from '../api/types.gen.ts';

type Span = readonly [number, number];
type Spans = readonly Span[] | null | undefined;

export type Here = 'showing' | 'part' | 'through' | 'hidden';

export interface SampleRow {
  id: string;
  name: string;
  look: string;
  here: Here;
}

/** sample is the core sample of a place (its lights as spans), top first. */
export function sample(place: Spans, looks: readonly Pick<HouseLook, 'id' | 'name' | 'look' | 'place' | 'see_through'>[] | null | undefined): SampleRow[] {
  const spans = place ?? [];
  let max = -1;
  for (const [, b] of spans) max = Math.max(max, b);
  if (max < 0) return [];
  const inPlace = new Uint8Array(max + 1);
  for (const [a, b] of spans) inPlace.fill(1, Math.max(0, a), b + 1);
  const covered = new Uint8Array(max + 1);
  const out: SampleRow[] = [];
  let through = false; // a see-through look above reaches it
  for (const l of looks ?? []) {
    let mine = 0;
    let open = 0;
    const lit: Span[] = [];
    for (const [a, b] of l.place.spans ?? []) {
      for (let i = Math.max(0, a); i <= Math.min(b, max); i++) {
        if (!inPlace[i]) continue;
        mine++;
        if (!covered[i]) open++;
      }
      lit.push([a, b]);
    }
    if (mine === 0) continue;
    const here: Here = open === 0 ? 'hidden' : open < mine ? 'part' : through ? 'through' : 'showing';
    out.push({ id: l.id, name: l.name, look: l.look, here });
    if (l.see_through.mode === 'off') {
      for (const [a, b] of lit) if (a <= max) covered.fill(1, Math.max(0, a), Math.min(b, max) + 1);
    } else through = true;
  }
  return out;
}

/** hereWords is a sample row's second line. */
export function hereWords(r: Pick<SampleRow, 'here'>, first: boolean): string {
  switch (r.here) {
    case 'showing':
      return first ? 'Showing here' : 'Showing here too';
    case 'through':
      return 'Underneath, showing through';
    case 'part':
      return first ? 'Showing on part of it' : 'Underneath, showing on part of it';
    case 'hidden':
      return 'Underneath, hidden for now';
  }
}

/** stripOf is the strip whose ladder a place is shown on: the one asked for, else the first of the place's strips that has it as a rung. */
export function stripOf(site: Pick<Site, 'strips' | 'places'>, place: string, asked?: string): Strip | null {
  const strips = site.strips ?? [];
  const has = (s: Strip) => (s.ladder ?? []).some((r) => r.place === place || (r.also ?? []).includes(place));
  const a = asked !== undefined ? strips.find((s) => s.id === asked) : undefined;
  if (a && has(a)) return a;
  const own = strips.find((s) => s.place === place || s.id === place);
  if (own) return own;
  const p = (site.places ?? []).find((x) => x.id === place);
  for (const i of p?.strips ?? []) {
    const s = strips[i];
    if (s && has(s)) return s;
  }
  return null;
}

/** rungIndex is where a place is on a strip's ladder, or -1. */
export function rungIndex(strip: Pick<Strip, 'ladder'>, place: string): number {
  return (strip.ladder ?? []).findIndex((r) => r.place === place || (r.also ?? []).includes(place));
}

/**
 * tapped is the place a tap on the house chooses: on the strip already
 * chosen, the next rung out (Everything stays Everything); on another
 * strip, that strip.
 */
export function tapped(strips: readonly Strip[], picked: number | null, now: { strip: string | null; place: string | null }): { strip: string; place: string } | null {
  if (picked === null) return null;
  const s = strips[picked];
  if (!s || s.unassigned) return null;
  const ladder = s.ladder ?? [];
  if (now.strip === s.id && now.place !== null) {
    const i = rungIndex(s, now.place);
    if (i >= 0) {
      const next = ladder[Math.min(i + 1, ladder.length - 1)];
      if (next) return { strip: s.id, place: next.place };
    }
  }
  return { strip: s.id, place: ladder[0]?.place ?? s.place };
}

/** lightAt is the global id of a strip's light by its number along the strip (1 to its count), or null. */
export function lightAt(s: Pick<Strip, 'first' | 'last' | 'lights' | 'reversed'>, n: number): number | null {
  if (!Number.isInteger(n) || n < 1 || n > s.lights) return null;
  return s.reversed ? s.last - (n - 1) : s.first + (n - 1);
}

/** placeLineWords is the line under a place's name: its strips (or how many), its lights, the zone it is part of. */
export function aboutPlace(p: { lights: number; strips: readonly string[]; zone: string | null }): string {
  const parts: string[] = [];
  if (p.strips.length > 0 && p.strips.length <= 2) parts.push(p.strips.join(' and '));
  else if (p.strips.length > 2) parts.push(`${p.strips.length} strips`);
  parts.push(`${p.lights.toLocaleString('en-US')} ${p.lights === 1 ? 'light' : 'lights'}`);
  if (p.zone) parts.push(`part of ${p.zone}`);
  return parts.join(' · ');
}

/**
 * StripMeasure is what WP2's light path measured for one strip (GET
 * /why?strip=): its lights, how many are lit, how many are not known
 * (no frame behind them yet: decision 20, item 4), and its first blocking
 * step.
 */
export interface StripMeasure {
  id: string;
  lights: number;
  lit: number;
  unknown: number;
  /** The first step that stops its light (not the last step, "The house", which reports the outcome), or null. */
  block: string | null;
}

/**
 * PlaceLight is what is measured of a place, from its strips (WP4 review
 * 1, M5): lit, dark (with the first reason and a strip to explain it),
 * part dark, or not known yet. Coverage says which looks are on a place;
 * only this says whether it gives light.
 */
export type PlaceLight =
  | { kind: 'lit' }
  | { kind: 'dark'; why: string | null; strip: string }
  | { kind: 'part'; why: string | null; strip: string }
  | { kind: 'unknown' };

export function placeLight(ms: readonly StripMeasure[]): PlaceLight {
  if (ms.length === 0) return { kind: 'unknown' };
  const lights = ms.reduce((n, m) => n + m.lights, 0);
  const lit = ms.reduce((n, m) => n + m.lit, 0);
  const unknown = ms.reduce((n, m) => n + m.unknown, 0);
  const dark = ms.find((m) => m.lit < m.lights - m.unknown);
  if (lit === lights && lights > 0) return { kind: 'lit' };
  if (lit === 0 && unknown === 0) return { kind: 'dark', why: (dark ?? ms[0]!).block, strip: (dark ?? ms[0]!).id };
  if (dark) return { kind: 'part', why: dark.block, strip: dark.id };
  return { kind: 'unknown' };
}

/** hereWords is a sample row's second line: what the look does here, as far as the light measured says. */
export function lookHere(r: Pick<SampleRow, 'here'>, first: boolean, light: PlaceLight['kind'] | null): string {
  if (light === 'dark') return first ? 'On here, dark' : 'Underneath, dark';
  if (light === 'unknown' && r.here !== 'hidden') return first ? 'On here; whether it shows is not known yet' : 'Underneath; whether it shows is not known yet';
  return hereWords(r, first);
}
