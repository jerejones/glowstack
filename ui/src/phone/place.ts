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
import { count } from '../words.ts';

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
export function aboutPlace(p: { lights: number; strips: readonly string[]; zone: string | null; name?: string }): string {
  const parts: string[] = [];
  // One strip named as the place is: its name is the title already, said once (FX1c, PT35).
  const same = p.strips.length === 1 && p.name !== undefined && p.strips[0]?.trim().toLowerCase() === p.name.trim().toLowerCase();
  if (same) {
    // nothing: the title names it
  } else if (p.strips.length > 0 && p.strips.length <= 2) parts.push(p.strips.join(' and '));
  else if (p.strips.length > 2) parts.push(`${count(p.strips.length)} strips`);
  parts.push(`${p.lights.toLocaleString('en-US')} ${p.lights === 1 ? 'light' : 'lights'}`);
  if (p.zone) parts.push(`part of ${p.zone}`);
  return parts.join(' · ');
}


// The server's sentence for a look hidden whole under the looks above (claim.go), and the design's words for it.
const HIDDEN = 'Hidden here under the looks above.';
const UNDER_HIDDEN = 'Underneath, hidden for now.';

/** Each look's line on a place, when its claim is in: the server's words, and how much of it shows. */
type LookClaim = { shows: string; text: string } | null;

/**
 * hereWords is a look's line on a place's screen (FX1, D28): the server's claim over its lights there,
 * "Underneath · …" only for a look that a look above it hides there (in whole or in part), never for one that shows
 * beside or through it. For the place's one look, when the place's own line is said under it, nothing: that line
 * speaks for it, so nothing is said twice and the place's actions keep their room on its first screen (FX1c, PT3,
 * PT6; before, D29's short form, "Not known here." over "What it shows is not known: …").
 */
export function hereWords(index: number, here: Here, claim: LookClaim, placeSays: boolean): string {
  if (!claim) return 'Checking…';
  if (placeSays) return '';
  const text = claim.text;
  // Hidden whole under the looks above: the design's one line (FX1c, M4), "Underneath, hidden for now", with what the
  // server adds after its sentence (lights that cannot light, or are not known) kept whole.
  if (index > 0 && here === 'hidden' && text.startsWith(HIDDEN)) return `${UNDER_HIDDEN}${text.slice(HIDDEN.length)}`;
  return index > 0 && (here === 'hidden' || here === 'part') ? `Underneath · ${text}` : text;
}
