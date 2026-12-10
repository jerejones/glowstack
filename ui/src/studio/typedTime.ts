// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A length of time or an end time typed in the panel's time list (S18,
// S30): "10 min", "1 h", "for 2 hours", "until 10pm", "until 22:00", so
// any length is reachable. Pure.

import type { LifetimeSet } from '../api/types.gen.ts';

export const TIME_HINT = 'A length or an end time: 45 min, 2 h, until 10pm.';

const UNITS: Record<string, 'min' | 'h'> = {
  m: 'min', min: 'min', mins: 'min', minute: 'min', minutes: 'min',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
};

/** clockOf is minutes after midnight, or null for a time of day that is not one. */
function clockOf(h: number, m: number, ampm: string | undefined): number | null {
  if (m > 59) return null;
  if (ampm) {
    if (h < 1 || h > 12) return null;
    return ((h % 12) + (ampm === 'pm' ? 12 : 0)) * 60 + m;
  }
  if (h > 23) return null;
  return h * 60 + m;
}

/** clockWords says a time of day: "10 pm", "10:30 pm", "midnight", "noon". */
function clockWords(h: number, m: number): string {
  if (h === 0 && m === 0) return 'midnight';
  if (h === 12 && m === 0) return 'noon';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** untilOf is the next moment at that time of day, from now: today if still ahead, else tomorrow. */
function untilOf(h: number, m: number, now: Date): Date {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

/** typedTime is what was typed as a lifetime, with its words ("for 45 minutes"), or the line that says what is wrong. */
export function typedTime(text: string, now: Date): { lifetime: LifetimeSet; words: string } | { error: string } | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === '') return null;
  const span = /^(?:for )?(\d+) ?([a-z]+)$/.exec(s);
  const unit = span ? UNITS[span[2] as string] : undefined;
  if (span && unit) {
    const n = Number(span[1]);
    if (!(n > 0)) return { error: 'How long? A time is more than 0, like 10 min.' };
    const word = unit === 'h' ? (n === 1 ? 'hour' : 'hours') : n === 1 ? 'minute' : 'minutes';
    return { lifetime: { for: `${n} ${unit}` }, words: `for ${n} ${word}` };
  }
  if (/^\d+$/.test(s)) return { error: `${s} what? Type ${s} min.` };
  if (s === 'until' || s.startsWith('until ')) {
    const at = /^until (\d{1,2})(?::(\d{2}))? ?(am|pm)?$/.exec(s);
    const mins = at && (at[2] !== undefined || at[3] !== undefined) ? clockOf(Number(at[1]), Number(at[2] ?? 0), at[3]) : null;
    if (mins === null) return { error: 'Until when? Type until 10pm or until 22:00.' };
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return { lifetime: { until: untilOf(h, m, now).toISOString() }, words: `until ${clockWords(h, m)}` };
  }
  return { error: TIME_HINT };
}
