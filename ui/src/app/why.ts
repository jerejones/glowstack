// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the light path and a place's screen draw of the server's claim
// (claim.ts gives it only while it is for the house as it is now; WP4
// review 2, R1 and R2). Nothing here works out light: it picks what to
// draw from what the server said.

import type { Why } from '../api/types.gen.ts';
import type { Claim } from './claim.ts';
import { count } from '../words.ts';

/**
 * flowTo is the step the warm line flows down to on the light path: all of
 * it when every light is lit (-1), to the first step that stops the light,
 * to the house (the last step) when nothing is lit and no step is to
 * blame, and nowhere (0) while what the lights do is not known: not known
 * is never drawn as lit (decision 20).
 */
export function flowTo(w: Pick<Why, 'shows' | 'first'>, steps: number): number {
  if (w.shows === 'unknown') return 0;
  if (w.first >= 0) return w.first;
  return w.shows === 'all' ? -1 : steps - 1;
}

/** PlaceLine is a place's own line under its looks: none when it is all lit. */
export type PlaceLine =
  | { kind: 'none' }
  | { kind: 'checking' }
  | { kind: 'part' | 'dark' | 'unknown'; says: string; version: string; why: { strip: string; asks: 'dark' | 'unknown' } | null; warn: boolean };

/** The causes that are unexpectedly wrong, said in amber (FX1, D20); a place off on purpose, dimmed or not wired yet is said plainly. */
const UNEXPECTED = new Set(['not_answering', 'not_sent', 'power', 'repair', 'replace']);

/**
 * placeLine is that line from the claim: "Checking…" while there is no
 * answer for the house as it is; nothing when all of it is lit; else the
 * server's sentence (Why.says), with the light path of a strip that is
 * dark (asked "Why is this dark?"), or of one whose light is not known
 * (asked why it is not showing).
 */
export function placeLine(claim: Claim): PlaceLine {
  if (claim.kind !== 'ok') return { kind: 'checking' };
  const w = claim.why;
  if (w.shows === 'all') return { kind: 'none' };
  const strip = w.dark_strips?.[0] ?? w.unknown_strips?.[0] ?? null;
  const kind = w.shows === 'none' ? 'dark' : w.shows;
  const warn = (w.steps ?? []).some((st) => st.status === 'blocking' && UNEXPECTED.has(st.cause));
  return { kind, says: w.says, version: w.version, why: strip ? { strip, asks: w.shows === 'unknown' ? 'unknown' : 'dark' } : null, warn };
}

/**
 * whyHeading is the light path's heading, true of its subject's state
 * (FX1, D11): a lit thing is not asked why it is dark, a partly lit one is
 * asked about its part, and one whose light is not known says so.
 */
export function whyHeading(name: string, w: Pick<Why, 'shows' | 'lit' | 'first' | 'steps'> | Why['shows']): string {
  const shows = typeof w === 'string' ? w : w.shows;
  // A confirmed cause (no look, a dimmer, the power limit) that is the first step stopping the light, with nothing
  // lit: the lights are dark, and the heading says so, whatever share of the rest cannot light yet or is not
  // measured (FX1b, P3; decision 20). "Not known" heads the screen only with nothing confirmed stopping them.
  const confirmed = typeof w !== 'string' && w.first >= 0 && ['look', 'dimmers', 'power'].includes(w.steps?.[w.first]?.step ?? '') && w.steps?.[w.first]?.status === 'blocking';
  if (confirmed && typeof w !== 'string' && w.lit === 0) return `Why is ${name} dark?`;
  // Nothing lit, and the first step that stops it is strips recorded as not working (not wired yet, needing repair, to
  // be replaced): its cause is known, and lights on strips that cannot light stay dark, as the server says (claim.go
  // Checking; FX2b, SB18: a look or a place none of whose strips is wired was headed "not known").
  const unwired = typeof w !== 'string' && w.first >= 0 && w.steps?.[w.first]?.step === 'strips' && ['not_wired', 'repair', 'replace'].includes(w.steps?.[w.first]?.cause ?? '') && w.steps?.[w.first]?.status === 'blocking';
  // Only when no controller step stops lights too: lights that could light and are not measured keep "not known",
  // whichever step is first (FX2b, review 1, M6; FX1c, PT5).
  const unmeasured = typeof w !== 'string' && (w.steps ?? []).some((st) => st.step === 'controllers' && st.status === 'blocking');
  if (unwired && !unmeasured && typeof w !== 'string' && w.lit === 0) return `Why is ${name} dark?`;
  switch (shows) {
    case 'all':
      return `${name} is lit`;
    case 'part':
      return `Why is part of ${name} dark?`;
    case 'unknown':
      return `What ${name} shows is not known`;
  }
  return `Why is ${name} dark?`;
}

/** The words for a strip's state on a place's light path, one phrase for one state (FX1, D11). */
export const STRIP_STATE = {
  not_wired: 'Not wired yet',
  repair: 'Needs repair',
  replace: 'To be replaced',
  dark: 'Dark',
  unknown: 'Not known',
  lit: 'Lit',
} as const;

export type StripState = keyof typeof STRIP_STATE;

/**
 * placeStrips is a place's strips on its light path (FX1, D18): each by
 * name with its state (a strip's own condition first, then what the
 * server measured: dark, not known, else lit), and a line counting them by
 * state, "8 of its 8 strips: not wired yet", or "Of its 8 strips: 3 not
 * wired yet, 5 lit". Empty for a place of one strip or none.
 */
export function placeStrips(
  strips: readonly { id: string; name: string; condition: string }[],
  w: Pick<Why, 'dark_strips' | 'unknown_strips'>,
): { rows: { id: string; name: string; state: StripState }[]; line: string } | null {
  if (strips.length < 2) return null;
  const dark = new Set(w.dark_strips ?? []);
  const unknown = new Set(w.unknown_strips ?? []);
  const rows = strips.map((s) => {
    const state: StripState = s.condition === 'not_wired' || s.condition === 'repair' || s.condition === 'replace' ? s.condition : dark.has(s.id) ? 'dark' : unknown.has(s.id) ? 'unknown' : 'lit';
    return { id: s.id, name: s.name, state };
  });
  const order: StripState[] = ['not_wired', 'repair', 'replace', 'dark', 'unknown', 'lit'];
  const counts = order.map((k) => [k, rows.filter((r) => r.state === k).length] as const).filter(([, n]) => n > 0);
  const only = counts.length === 1 ? counts[0] : undefined;
  const line = only
    ? `${count(only[1])} of its ${count(rows.length)} strips: ${STRIP_STATE[only[0]].toLowerCase()}`
    : `Of its ${count(rows.length)} strips: ${counts.map(([k, n]) => `${count(n)} ${STRIP_STATE[k].toLowerCase()}`).join(', ')}`;
  return { rows, line };
}
