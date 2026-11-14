// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A length of time or an end time typed in the panel's time list (S18,
// S30), read by the command bar's own forms ("10 min", "1 h", "for 2
// hours", "until 10pm", "until 22:00"), so any length is reachable
// without the bar and both say it the same way. Pure: the bar's reader
// with no names, and the bar's own lifetime (barTry.ts's form).

import type { LifetimeSet } from '../api/types.gen.ts';
import { timeWordsOf, untilOf } from './bar.ts';
import { read } from './reader.ts';

const NO_NAMES = { looks: [], places: [], on: [] } as const;
export const TIME_HINT = 'A length or an end time: 45 min, 2 h, until 10pm.';

/** typedTime is what was typed as a lifetime, with its words ("for 45 minutes"), or the line that says what is wrong. */
export function typedTime(text: string, now: Date): { lifetime: LifetimeSet; words: string } | { error: string } | null {
  if (text.trim() === '') return null;
  const r = read(text, NO_NAMES);
  if (r.kind === 'invalid') return { error: r.line.startsWith('No look or place') ? TIME_HINT : r.line };
  if (r.kind === 'empty') return null;
  const t = r.reading.time;
  if (!t || r.reading.level !== null || r.reading.pieces.length > 0) return { error: TIME_HINT };
  const lifetime: LifetimeSet = 'for' in t ? { for: `${t.for} ${t.unit}` } : { until: untilOf(t.until.h, t.until.m, now).toISOString() };
  return { lifetime, words: timeWordsOf(t) };
}
