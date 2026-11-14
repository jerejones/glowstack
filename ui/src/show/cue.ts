// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a cue's See-through reads (WP20 review 1, S3): the list's rule
// (kit/seeThrough.ts, rowOf) on the cue's blend and strength, with whether
// its pattern leaves gaps as the engine declares it for the pattern
// (Pattern.gaps, decision E2.1): never, always, or while one on-or-off
// setting is on. A pattern whose gaps depend on several settings has its
// answer only for a look on the house (About.SeeThrough.Gaps); a cue has
// none on the wire, so it reads as unknown (null). Strength 0 is a strength:
// the default when a cue gives none is the engine's 1. Pure, so node --test
// runs it.

import { rowOf, type Row } from '../kit/seeThrough.ts';
import { clockText } from './timeline.ts';

export interface PatternGaps {
  gaps: 'never' | 'always' | 'setting' | 'depends';
  gaps_when?: string | undefined;
  settings?: readonly { name: string; default?: unknown }[] | null | undefined;
}

/** cueGaps is whether a cue's pattern leaves gaps with its settings, or null when that is not known. */
export function cueGaps(p: PatternGaps | undefined, settings: Readonly<Record<string, unknown>> | null | undefined): boolean | null {
  if (!p) return null;
  switch (p.gaps) {
    case 'never':
      return false;
    case 'always':
      return true;
    case 'setting': {
      const k = p.gaps_when;
      if (!k) return null;
      const v = settings?.[k] ?? p.settings?.find((s) => s.name === k)?.default;
      return v === true;
    }
    default:
      return null;
  }
}

/** cueSeeThrough is the row a cue's See-through reads. */
export function cueSeeThrough(cue: { blend: string; opacity: number | null | undefined; settings: Readonly<Record<string, unknown>> | null | undefined }, p: PatternGaps | undefined): Row {
  return rowOf(cue.blend || 'over', cue.opacity ?? 1, { leavesGaps: cueGaps(p, cue.settings), replaceBelowFull: 'over' });
}

/** cueLength is how long a cue plays: its own length, else to its end. */
export const cueLength = (c: { at: number; for: number; end: number }): number => (c.for > 0 ? c.for : Math.max(c.end - c.at, 0));

/**
 * playsOf is what a show placed in a show says when the cue is shorter than the show (FX4, T17): "plays 0:22 of 3:00",
 * on its plate and beside Lasts; null when it plays all of it, or the show has no length of its own (it never ends).
 */
export function playsOf(cue: { at: number; for: number; end: number }, showLength: number | null | undefined): string | null {
  if (!showLength || showLength <= 0) return null;
  const len = cueLength(cue);
  if (len <= 0 || len >= showLength - 0.05) return null;
  return `plays ${clockText(len, len % 1 !== 0)} of ${clockText(showLength, showLength % 1 !== 0)}`;
}

/** firstLength is how long a new cue of a look is (FX4, T17): a show's own length, when it has one, else the default. */
export const firstLength = (showLength: number | null | undefined, otherwise: number): number => (showLength && showLength > 0 ? showLength : otherwise);

/**
 * CUE_OWN are the settings a cue's panel has its own control for, left out of its look's settings below (FX4, T29):
 * its brightness (WP20b), and its See-through (the look's blend and opacity: "the only control for how a look combines
 * with what is underneath; More settings has no second one"). A part's own See-through, inside the look, stays.
 */
export const CUE_OWN: ReadonlySet<string> = new Set(['brightness', 'blend', 'opacity']);
