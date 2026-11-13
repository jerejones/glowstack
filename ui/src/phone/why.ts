// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the light path and a place's screen draw of the server's claim
// (claim.ts gives it only while it is for the house as it is now; WP4
// review 2, R1 and R2). Nothing here works out light: it picks what to
// draw from what the server said.

import type { Why } from '../api/types.gen.ts';
import type { Claim } from './claim.ts';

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
  | { kind: 'part' | 'dark' | 'unknown'; says: string; version: string; why: { strip: string; asks: 'dark' | 'unknown' } | null };

/**
 * placeLine is that line from the claim: "Checking…" while there is no
 * answer for the house as it is; nothing when all of it is lit; else the
 * server's sentence (Why.says), with the light path of a strip that is
 * dark (asked "Why is this dark?"), or of one whose light is not known
 * ("Why is this not known?").
 */
export function placeLine(claim: Claim): PlaceLine {
  if (claim.kind !== 'ok') return { kind: 'checking' };
  const w = claim.why;
  if (w.shows === 'all') return { kind: 'none' };
  const strip = w.dark_strips?.[0] ?? w.unknown_strips?.[0] ?? null;
  const kind = w.shows === 'none' ? 'dark' : w.shows;
  return { kind, says: w.says, version: w.version, why: strip ? { strip, asks: w.shows === 'unknown' ? 'unknown' : 'dark' } : null };
}
