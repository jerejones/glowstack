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
